import {
  CheckCircle2,
  Cloud,
  CornerDownLeft,
  Download,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Loader2,
  Play,
  RotateCcw,
  Square,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ConsoleBackground } from "@/components/nexo/ConsoleBackground";
import { ControllerConfigModal } from "@/components/nexo/ControllerConfigModal";
import { GameCoverTile } from "@/components/nexo/GameCoverTile";
import { Logo } from "@/components/nexo/Logo";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { getEmulatorForSystem, systemNeedsBios } from "@/data/emulators";
import { getBiosFolderId, getRomFolderId, getSaveFolderId, type GameSystem } from "@/data/systems";
import { isWebPlayableSystem } from "@/data/web-cores";
import { useInputDevice } from "@/hooks/use-controls";
import {
  AGENT_OFFLINE_ERROR_MESSAGE,
  AGENT_ROM_PLACEHOLDER,
  focusAgentEmulator,
  getAgentJobStatus,
  launchViaAgent,
  normalizeAgentErrorMessage,
  resolveAgentEmulatorInstallSpec,
  stopAgentJob,
  updateAgentSessionControls,
  useDesktopAgent,
  type AgentJobSnapshot,
} from "@/lib/agent-client";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { serializeSystemControllerPayload } from "@/lib/controller-mapping";
import { cleanGameDisplayTitle } from "@/lib/dat-parser";
import { DEMO_NO_ROM_DESCRIPTION, DEMO_NO_ROM_TITLE, IS_DEMO_MODE } from "@/lib/demo-mode";
import { formatBytes, getDesktopBridge } from "@/lib/desktop-bridge";
import {
  EXIT_SHORTCUT_OPTIONS,
  buildEmulatorConfigPatches,
  buildInvisibleLaunchArgs,
  resolveEmulatorConfig,
} from "@/lib/emulator-config";
import { useEmulatorManager } from "@/lib/emulator-manager";
import { listActiveGamepads } from "@/lib/gamepad-universal";
import { getGoogleDriveAccessToken } from "@/lib/google-drive";
import { useOptionalLibrary } from "@/lib/library";
import { isPcFilesystemPath, type Game } from "@/lib/library-core";
import { useModalGamepadNavigation } from "@/lib/modal-gamepad-nav";
import { usePreferences } from "@/lib/preferences";
import { getAllowedRomExtensions } from "@/lib/rom-folder-scan";

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error(timeoutMessage));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(timeoutMessage));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

type LaunchPhase =
  | "checking-emulator"
  | "downloading-emulator"
  | "checking-bios"
  | "checking-saves"
  | "checking-rom"
  | "downloading-rom"
  | "needs-rom"
  | "launching"
  | "running"
  | "syncing-saves"
  | "error";

export function LaunchOverlay({
  game,
  system,
  viaAgent = false,
  onDone,
  onAttachRom,
  onPlayInBrowser,
  onAddPlayTime,
}: {
  game: Game;
  system: GameSystem;
  viaAgent?: boolean | undefined;
  onDone: (played: boolean) => void;
  onAttachRom?: ((romPath: string, sizeBytes: number) => void) | undefined;
  onPlayInBrowser?: (() => void) | undefined;
  onAddPlayTime?: ((deltaSeconds: number) => void) | undefined;
}) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const optionalLibrary = useOptionalLibrary();
  const agent = useDesktopAgent(false);
  const { manifest, installOrUpdate, activeDownloads, refreshState } = useEmulatorManager();
  const {
    activeConflict,
    ensureBiosAvailable,
    prepareSaveBeforeLaunch,
    downloadDriveRomToCache,
    backupSaveAfterExit,
    prepareAgentSaveBeforeLaunch,
    backupAgentSaveAfterExit,
  } = useCloudSync();
  const { settings } = usePreferences();
  const inputDevice = useInputDevice(true);
  useModalGamepadNavigation(true);
  const liveGamepads = useMemo(() => {
    if (inputDevice.gamepads.length > 0) return inputDevice.gamepads;
    if (typeof navigator !== "undefined" && typeof navigator.getGamepads === "function") {
      return listActiveGamepads(navigator.getGamepads() ?? []);
    }
    return [];
  }, [inputDevice.gamepads]);
  const connectedGamepadId = useMemo(() => {
    const calibrated = liveGamepads.find((pad) =>
      Boolean(settings.controllerProfiles?.genericCalibrations?.[pad.id]),
    );
    return calibrated?.id ?? liveGamepads[0]?.id ?? null;
  }, [liveGamepads, settings.controllerProfiles?.genericCalibrations]);
  const emulator = useMemo(() => getEmulatorForSystem(system.id), [system.id]);

  const resolvedConfig = useMemo(
    () => (emulator ? resolveEmulatorConfig(settings.emulatorConfig, emulator.id) : null),
    [emulator, settings.emulatorConfig],
  );
  const exitShortcutLabel = useMemo(() => {
    const id = resolvedConfig?.exitShortcut ?? "start-select";
    return EXIT_SHORTCUT_OPTIONS.find((o) => o.value === id)?.label ?? "Start + Select";
  }, [resolvedConfig?.exitShortcut]);

  const cleanTitle = useMemo(
    () => cleanGameDisplayTitle(game.title || game.officialName || "") || game.title,
    [game.officialName, game.title],
  );

  const [phase, setPhase] = useState<LaunchPhase>("checking-emulator");
  const [statusMessage, setStatusMessage] = useState("Iniciando jogo...");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [allowPreviewWithoutRom, setAllowPreviewWithoutRom] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [controlsModalOpen, setControlsModalOpen] = useState(false);
  const [controlsApplyPromptOpen, setControlsApplyPromptOpen] = useState(false);
  const [applyingControlsBusy, setApplyingControlsBusy] = useState(false);
  const [driveDlProgress, setDriveDlProgress] = useState<{
    pct: number;
    received: number;
    total: number;
  } | null>(null);
  const [agentDlProgress, setAgentDlProgress] = useState<{
    pct: number;
    received: number;
    total: number;
    label: string;
  } | null>(null);
  const activeAgentJobIdRef = useRef<string | null>(null);
  const controllerProfilesRef = useRef(settings.controllerProfiles);
  controllerProfilesRef.current = settings.controllerProfiles;
  const connectedGamepadIdRef = useRef(connectedGamepadId);
  connectedGamepadIdRef.current = connectedGamepadId;
  const controlsSnapshotBeforeModalRef = useRef<string | null>(null);
  const lastShortcutAtRef = useRef<number>(0);
  const onAddPlayTimeRef = useRef(onAddPlayTime);
  onAddPlayTimeRef.current = onAddPlayTime;
  const libraryAddPlayTimeRef = useRef(optionalLibrary?.addPlayTime);
  libraryAddPlayTimeRef.current = optionalLibrary?.addPlayTime;
  const runningStartedAtRef = useRef<number | null>(null);

  const flushSessionPlayTime = useCallback((gameId: string) => {
    const startedAt = runningStartedAtRef.current;
    if (startedAt === null) return;
    runningStartedAtRef.current = null;
    const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
    if (elapsedSeconds <= 0) return;
    if (onAddPlayTimeRef.current) {
      onAddPlayTimeRef.current(elapsedSeconds);
      return;
    }
    if (!gameId.startsWith("dat-missing-")) {
      libraryAddPlayTimeRef.current?.(gameId, elapsedSeconds);
    }
  }, []);

  const emuProgress = emulator ? activeDownloads[emulator.id] : undefined;
  const romProgress = activeDownloads[game.id];
  const activeProgress = emuProgress ?? romProgress;

  const openAgentControlsModal = useCallback(() => {
    controlsSnapshotBeforeModalRef.current = JSON.stringify(
      serializeSystemControllerPayload(
        system.id,
        controllerProfilesRef.current,
        connectedGamepadIdRef.current,
      ),
    );
    setControlsApplyPromptOpen(false);
    setControlsModalOpen(true);
  }, [system.id]);

  const handleControlsModalOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        openAgentControlsModal();
        return;
      }
      setControlsModalOpen(false);
      if (phase === "running" && viaAgent && controlsSnapshotBeforeModalRef.current) {
        const afterSig = JSON.stringify(
          serializeSystemControllerPayload(
            system.id,
            controllerProfilesRef.current,
            connectedGamepadIdRef.current,
          ),
        );
        if (afterSig !== controlsSnapshotBeforeModalRef.current) {
          setControlsApplyPromptOpen(true);
        }
      }
      controlsSnapshotBeforeModalRef.current = null;
    },
    [openAgentControlsModal, phase, system.id, viaAgent],
  );

  const handleApplyControlsDecision = useCallback(
    async (restartEmulator: boolean) => {
      if (!emulator) return;
      setApplyingControlsBusy(true);
      try {
        const runtimeConfig = resolveEmulatorConfig(settings.emulatorConfig, emulator.id);
        const configPatches = buildEmulatorConfigPatches(emulator.id, runtimeConfig, {
          systemId: system.id,
          profilesState: controllerProfilesRef.current,
          connectedGamepadId: connectedGamepadIdRef.current,
        });
        const controllerProfile = serializeSystemControllerPayload(
          system.id,
          controllerProfilesRef.current,
          connectedGamepadIdRef.current,
        );
        const res = await updateAgentSessionControls({
          jobId: activeAgentJobIdRef.current ?? undefined,
          emulatorId: emulator.id,
          configPatches,
          controllerProfile,
          restartEmulator,
          focusAfter: !restartEmulator,
        });
        if (restartEmulator && res.newJobId) {
          activeAgentJobIdRef.current = res.newJobId;
        }
        setControlsApplyPromptOpen(false);
        toast(
          restartEmulator
            ? "Controles aplicados! Reiniciando emulador em tela cheia..."
            : "Controles salvos para a próxima abertura!",
          { description: cleanTitle },
        );
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Não foi possível aplicar os controles no PC.",
        );
      } finally {
        setApplyingControlsBusy(false);
      }
    },
    [cleanTitle, emulator, settings.emulatorConfig, system.id],
  );

  const handleFocusEmulator = useCallback(async () => {
    try {
      await focusAgentEmulator({
        jobId: activeAgentJobIdRef.current ?? undefined,
        emulatorId: emulator?.id,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível voltar para o emulador.");
    }
  }, [emulator?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (controlsModalOpen || controlsApplyPromptOpen) return;
      if (
        e.key === "Escape" &&
        !activeConflict &&
        phase !== "downloading-emulator" &&
        phase !== "downloading-rom" &&
        phase !== "syncing-saves"
      ) {
        if (viaAgent && activeAgentJobIdRef.current && phase === "running") {
          void stopAgentJob(activeAgentJobIdRef.current);
          return;
        }
        bridge.stopSimulatedLaunch?.();
        if (phase === "running") {
          flushSessionPlayTime(game.id);
        }
        onDone(phase === "running");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    activeConflict,
    bridge,
    controlsApplyPromptOpen,
    controlsModalOpen,
    flushSessionPlayTime,
    game.id,
    onDone,
    phase,
    viaAgent,
  ]);

  const pipelineDepsRef = useRef({
    agentEmulators: agent.emulators,
    agentPlatform: agent.platform,
    agentReadyToExecute: agent.readyToExecute,
    backupAgentSaveAfterExit,
    backupSaveAfterExit,
    bridge,
    cleanTitle,
    downloadDriveRomToCache,
    emulator,
    ensureBiosAvailable,
    exitShortcutLabel,
    flushSessionPlayTime,
    game,
    installOrUpdate,
    manifestEmulators: manifest.emulators,
    onAttachRom,
    onDone,
    openAgentControlsModal,
    prepareAgentSaveBeforeLaunch,
    prepareSaveBeforeLaunch,
    refreshAgent: agent.refresh,
    refreshState,
    settings,
    system,
  });
  pipelineDepsRef.current = {
    agentEmulators: agent.emulators,
    agentPlatform: agent.platform,
    agentReadyToExecute: agent.readyToExecute,
    backupAgentSaveAfterExit,
    backupSaveAfterExit,
    bridge,
    cleanTitle,
    downloadDriveRomToCache,
    emulator,
    ensureBiosAvailable,
    exitShortcutLabel,
    flushSessionPlayTime,
    game,
    installOrUpdate,
    manifestEmulators: manifest.emulators,
    onAttachRom,
    onDone,
    openAgentControlsModal,
    prepareAgentSaveBeforeLaunch,
    prepareSaveBeforeLaunch,
    refreshAgent: agent.refresh,
    refreshState,
    settings,
    system,
  };

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const runPipeline = async () => {
      const deps = pipelineDepsRef.current;
      const curEmulator = deps.emulator;
      const curGame = deps.game;
      const curSystem = deps.system;
      const curSettings = deps.settings;
      const curBridge = deps.bridge;

      if (!curEmulator) {
        setPhase("error");
        setErrorMessage(`Nenhum emulador configurado para ${curSystem.name}.`);
        return;
      }

      runningStartedAtRef.current = null;

      try {
        if (viaAgent) {
          if (!deps.agentReadyToExecute) {
            setPhase("checking-emulator");
            setStatusMessage("Conectando ao Agente PC...");
            const liveSnap = await withTimeout(
              deps.refreshAgent({
                timeoutMs: 1_800,
                preferredPortOnly: true,
                signal: controller.signal,
              }),
              2_500,
              AGENT_OFFLINE_ERROR_MESSAGE,
              controller.signal,
            );
            if (cancelled) return;
            if (!liveSnap?.connected || !liveSnap?.paired) {
              throw new Error(AGENT_OFFLINE_ERROR_MESSAGE);
            }
          }

          const localCandidate = curGame.localRomPath ?? curGame.romPath;
          const hasPcLocalPath = isPcFilesystemPath(localCandidate);
          if (!hasPcLocalPath && !curGame.driveFileId && !curGame.romUrl) {
            setPhase("needs-rom");
            setStatusMessage("Nenhum arquivo ROM ou ISO vinculado a este jogo.");
            return;
          }

          setPhase("checking-saves");
          setStatusMessage("Sincronizando saves entre PC e Google Drive...");
          await withTimeout(
            deps.prepareAgentSaveBeforeLaunch?.(curGame) ?? Promise.resolve(),
            4_000,
            "Tempo limite excedido ao verificar saves na nuvem.",
            controller.signal,
          ).catch(() => undefined);
          if (cancelled) return;

          setPhase("checking-emulator");
          setStatusMessage(`Preparando ${curEmulator.name} no seu PC...`);

          const runtimeConfig = resolveEmulatorConfig(curSettings.emulatorConfig, curEmulator.id);
          const biosFolderId = getBiosFolderId(curSystem);
          const saveFolderId = getSaveFolderId(curSystem);
          const biosDir =
            curSettings.biosLinks[curSystem.id] ?? curSettings.biosDirectory ?? biosFolderId;
          const args = buildInvisibleLaunchArgs({
            spec: curEmulator,
            systemId: curSystem.id,
            romPath: AGENT_ROM_PLACEHOLDER,
            biosDir,
          });
          const configPatches = buildEmulatorConfigPatches(curEmulator.id, runtimeConfig, {
            systemId: curSystem.id,
            profilesState: controllerProfilesRef.current,
            connectedGamepadId: connectedGamepadIdRef.current,
          });
          const controllerProfile = serializeSystemControllerPayload(
            curSystem.id,
            controllerProfilesRef.current,
            connectedGamepadIdRef.current,
          );
          const accessToken = getGoogleDriveAccessToken() ?? undefined;

          const emulatorInstallReq = !deps.agentEmulators[curEmulator.id]
            ? await withTimeout(
                resolveAgentEmulatorInstallSpec(curEmulator, deps.agentPlatform),
                3_000,
                "Tempo limite ao consultar atualização do emulador.",
                controller.signal,
              ).catch(() => undefined)
            : undefined;
          if (cancelled) return;

          const { jobId } = await withTimeout(
            launchViaAgent({
              gameId: curGame.id,
              systemId: curSystem.id,
              title: deps.cleanTitle,
              emulatorId: curEmulator.id,
              localPath: hasPcLocalPath ? localCandidate : undefined,
              driveFile:
                !hasPcLocalPath && curGame.driveFileId
                  ? {
                      fileId: curGame.driveFileId,
                      fileName: curGame.romFileName || `${curGame.id}.rom`,
                      accessToken,
                      sizeBytes: curGame.fileSize ?? curGame.romSizeBytes,
                    }
                  : undefined,
              romUrl: !hasPcLocalPath && !curGame.driveFileId ? curGame.romUrl : undefined,
              args,
              biosDir,
              saveFolderId,
              coreOptions: curEmulator.coreOptionsBySystem?.[curSystem.id],
              configPatches,
              controllerProfile,
              exitShortcut: runtimeConfig.exitShortcut,
              emulatorInstallReq,
            }),
            4_500,
            AGENT_OFFLINE_ERROR_MESSAGE,
            controller.signal,
          );
          if (cancelled) return;
          activeAgentJobIdRef.current = jobId;

          let finalJob: AgentJobSnapshot | null = null;
          while (!cancelled) {
            const currentJobId: string = activeAgentJobIdRef.current ?? jobId;
            const job: AgentJobSnapshot = await withTimeout(
              getAgentJobStatus(currentJobId),
              4_000,
              AGENT_OFFLINE_ERROR_MESSAGE,
              controller.signal,
            );
            if (cancelled) return;

            if (job.restartedToJobId) {
              activeAgentJobIdRef.current = job.restartedToJobId;
              await new Promise((r) => setTimeout(r, 150));
              continue;
            }

            if (job.controlsShortcutAt && job.controlsShortcutAt > lastShortcutAtRef.current) {
              lastShortcutAtRef.current = job.controlsShortcutAt;
              pipelineDepsRef.current.openAgentControlsModal();
            }

            if (job.phase === "checking-emulator") {
              setPhase("checking-emulator");
              setAgentDlProgress(null);
              setStatusMessage(job.message || `Preparando ${curEmulator.name} no PC...`);
            } else if (job.phase === "downloading-emulator") {
              setPhase("downloading-emulator");
              setStatusMessage(job.message || `Baixando ${curEmulator.name} no PC...`);
              setAgentDlProgress({
                pct: job.progress,
                received: job.receivedBytes,
                total: job.totalBytes,
                label: job.message || `Baixando ${curEmulator.name} no PC...`,
              });
            } else if (job.phase === "downloading-rom") {
              setPhase("downloading-rom");
              setStatusMessage(job.message || `Baixando "${deps.cleanTitle}" no PC...`);
              setAgentDlProgress({
                pct: job.progress,
                received: job.receivedBytes,
                total: job.totalBytes,
                label: job.message || `Baixando "${deps.cleanTitle}" no PC...`,
              });
            } else if (job.phase === "launching") {
              setAgentDlProgress(null);
              setPhase("launching");
              setStatusMessage(job.message || "Abrindo emulador no PC em tela cheia...");
            } else if (job.phase === "running") {
              if (runningStartedAtRef.current === null) {
                runningStartedAtRef.current = Date.now();
              }
              setAgentDlProgress(null);
              setPhase("running");
              setStatusMessage(
                `Jogando no PC via ${curEmulator.name} · Atalho de retorno: ${deps.exitShortcutLabel}`,
              );
            } else if (job.phase === "error") {
              throw new Error(job.error || job.message || "Erro ao executar jogo no PC Agent.");
            } else if (job.phase === "exited") {
              finalJob = job;
              break;
            }
            await new Promise((r) => setTimeout(r, 450));
          }

          activeAgentJobIdRef.current = null;
          setAgentDlProgress(null);
          if (cancelled || !finalJob) return;

          deps.flushSessionPlayTime(curGame.id);

          if (finalJob.localPath && curGame.driveFileId && !hasPcLocalPath) {
            deps.onAttachRom?.(finalJob.localPath, finalJob.totalBytes || curGame.fileSize || 0);
          }

          setPhase("syncing-saves");
          setStatusMessage("Sincronizando saves do PC na nuvem...");
          const syncOutcome = await deps.backupAgentSaveAfterExit?.(curGame);
          if (syncOutcome === "synced") {
            toast("Save sincronizado (PC + Google Drive)", { description: deps.cleanTitle });
          }

          if (!cancelled) deps.onDone(true);
          return;
        }

        // 1. Verificar se emulador está instalado no cache local
        setPhase("checking-emulator");
        setStatusMessage(`Preparando ${curEmulator.name}...`);
        let installed = deps.manifestEmulators[curEmulator.id];

        if (!installed) {
          setPhase("downloading-emulator");
          setStatusMessage(`Baixando ${curEmulator.name} da fonte oficial...`);
          const ok = await deps.installOrUpdate(curEmulator.id);
          if (!ok || cancelled) {
            if (!cancelled) {
              setPhase("error");
              setErrorMessage(`Não foi possível baixar ${curEmulator.name}.`);
            }
            return;
          }
          const fresh = await withTimeout(
            curBridge.getManifest(),
            3_000,
            "Tempo limite excedido ao ler emuladores.",
            controller.signal,
          );
          installed = fresh.emulators[curEmulator.id];
        }

        if (cancelled) return;

        // 2. Verificar BIOS somente para consoles que realmente exigem BIOS obrigatória
        if (systemNeedsBios(curSystem.id)) {
          setPhase("checking-bios");
          setStatusMessage(`Verificando BIOS de ${curSystem.name}...`);
          const biosResult = await withTimeout(
            deps.ensureBiosAvailable(curSystem.id),
            4_000,
            "Tempo limite excedido ao verificar BIOS.",
            controller.signal,
          ).catch(() => ({ status: "not-needed" as const, filesCount: 0 }));
          if (cancelled) return;
          if (biosResult.status === "downloaded-from-drive") {
            toast("BIOS baixada do Google Drive", {
              description: `${biosResult.filesCount} arquivo(s) gravado(s) no cache local de BIOS.`,
            });
          }
        }

        if (cancelled) return;

        // 3. Comparar save local vs Google Drive (abre pop-up de conflito se necessário)
        setPhase("checking-saves");
        setStatusMessage("Verificando saves sincronizados...");
        await deps.prepareSaveBeforeLaunch(curGame);

        if (cancelled) return;

        // 4. Verificar ROM / ISO local, cache do Drive ou URL
        setPhase("checking-rom");
        setStatusMessage("Preparando arquivo do jogo...");

        let resolvedLocalPath = curGame.localRomPath ?? curGame.romPath;
        const hasLocal = resolvedLocalPath
          ? await curBridge.hasLocalFile(resolvedLocalPath)
          : false;

        if (!hasLocal && curGame.driveFileId) {
          setPhase("downloading-rom");
          setStatusMessage(`Baixando "${deps.cleanTitle}" do Google Drive...`);
          const cached = await deps.downloadDriveRomToCache(curGame, (pct, received, total) => {
            setDriveDlProgress({ pct, received, total });
          });
          setDriveDlProgress(null);
          resolvedLocalPath = cached.localPath;
        } else if (!resolvedLocalPath && !curGame.romUrl && !allowPreviewWithoutRom) {
          setPhase("needs-rom");
          setStatusMessage("Nenhum arquivo ROM ou ISO vinculado a este jogo.");
          return;
        }

        const romFolderId = getRomFolderId(curSystem);
        const biosFolderId = getBiosFolderId(curSystem);
        const saveFolderId = getSaveFolderId(curSystem);

        const cachedRom = await curBridge.ensureGameCached({
          gameId: curGame.id,
          systemId: romFolderId,
          title: curGame.title,
          romPath: resolvedLocalPath,
          romUrl: curGame.romUrl,
          cacheLimitBytes:
            curSettings.cacheLimitGb === null ? null : curSettings.cacheLimitGb * 1024 ** 3,
        });

        if (cancelled) return;

        // 5. Sincronizar arquivos reais do emulador e iniciar em Modo Console Invisível
        setPhase("launching");
        setStatusMessage("Iniciando jogo...");

        const runtimeConfig = resolveEmulatorConfig(curSettings.emulatorConfig, curEmulator.id);
        const biosDir =
          curSettings.biosLinks[curSystem.id] ?? curSettings.biosDirectory ?? biosFolderId;
        const args = buildInvisibleLaunchArgs({
          spec: curEmulator,
          systemId: curSystem.id,
          romPath: cachedRom.localPath,
          biosDir,
        });
        const configPatches = buildEmulatorConfigPatches(curEmulator.id, runtimeConfig, {
          systemId: curSystem.id,
          profilesState: controllerProfilesRef.current,
          connectedGamepadId: connectedGamepadIdRef.current,
        });

        if (runningStartedAtRef.current === null) {
          runningStartedAtRef.current = Date.now();
        }
        setPhase("running");
        setStatusMessage(
          curBridge.isElectron
            ? `Iniciando jogo... Pressione ${deps.exitShortcutLabel} para sair direto para o SAUDADES.`
            : `Modo preview web — simulando execução invisível em ${curEmulator.name} (${installed?.version ?? "oficial"}).`,
        );

        await curBridge.launchEmulator({
          emulatorId: curEmulator.id,
          systemId: curSystem.id,
          romPath: cachedRom.localPath,
          args,
          biosDir,
          saveFolderId,
          coreOptions: curEmulator.coreOptionsBySystem?.[curSystem.id],
          configPatches,
          exitShortcut: runtimeConfig.exitShortcut,
        });

        if (cancelled) return;
        deps.flushSessionPlayTime(curGame.id);

        // 6. Backup automático de saves após encerrar o jogo e restaurar o SAUDADES
        setPhase("syncing-saves");
        setStatusMessage("Sincronizando saves no PC e na nuvem...");
        const syncOutcome = await deps.backupSaveAfterExit(curGame);
        if (syncOutcome === "synced") {
          toast("Save sincronizado (PC + Google Drive)", { description: deps.cleanTitle });
        }

        await deps.refreshState();
        if (!cancelled) deps.onDone(true);
      } catch (err) {
        if (!cancelled) {
          runningStartedAtRef.current = null;
          activeAgentJobIdRef.current = null;
          setAgentDlProgress(null);
          setDriveDlProgress(null);
          setPhase("error");
          setErrorMessage(normalizeAgentErrorMessage(err, "Erro ao iniciar emulador."));
        }
      }
    };

    void runPipeline();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [allowPreviewWithoutRom, game.id, retryNonce, system.id, viaAgent]);

  const handlePickRomAndRetry = async () => {
    const picked = await bridge.pickRomFile(system.id, getAllowedRomExtensions(system.id));
    if (!picked) return;
    onAttachRom?.(picked.path, picked.sizeBytes);
    setAllowPreviewWithoutRom(true);
    setRetryNonce((n) => n + 1);
    setPhase("checking-rom");
  };

  const localCandidateForFallback = game.localRomPath ?? game.romPath;
  const hasPcLocalOnlyFallback =
    isPcFilesystemPath(localCandidateForFallback) && !game.driveFileId && !game.romUrl;
  const canPlayInBrowserFallback =
    Boolean(onPlayInBrowser) && isWebPlayableSystem(system.id) && !hasPcLocalOnlyFallback;

  const backdropArtwork = game.coverUrl || game.screenshots?.[0];

  return (
    <div
      style={consoleStyle(system)}
      role="dialog"
      aria-modal="true"
      aria-label={`Iniciando ${cleanTitle}`}
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-black px-6 py-6 select-none sm:px-10 sm:py-8"
    >
      <ConsoleBackground themeKey={system.id} background={system.background} />

      {backdropArtwork && (
        <img
          src={backdropArtwork}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-3xl saturate-150"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-radial-[at_center] from-black/35 via-black/75 to-black/95"
      />

      {/* Topo: Logo SAUDADES + Sistema */}
      <header className="relative z-10 flex items-center justify-between gap-4">
        <Logo />
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/65 px-3.5 py-1.5 backdrop-blur-md">
          <Gamepad2 className="h-3.5 w-3.5 text-brand" />
          <span className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-white/90">
            {system.name}
          </span>
          {emulator && <span className="text-[11px] text-brand">· {emulator.name}</span>}
        </div>
      </header>

      {/* Centro: Capa do jogo + Título + Indicador Iniciando jogo */}
      <main className="animate-rise relative z-10 mx-auto flex w-full max-w-2xl flex-col items-center text-center">
        <div className="mb-5">
          <GameCoverTile game={game} system={system} active />
        </div>

        <p className="font-display text-xs uppercase tracking-[0.32em] text-brand">
          {system.name} · {system.maker}
        </p>
        <h2 className="text-glow mt-2 font-display text-2xl font-bold leading-tight text-white sm:text-4xl">
          {cleanTitle}
        </h2>

        {/* Indicador principal de transição */}
        <div className="mt-5 w-full max-w-md">
          {activeProgress ? (
            <div className="grid gap-2 rounded-2xl border border-white/15 bg-black/70 p-4 text-left backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                <span className="flex items-center gap-1.5 text-foreground">
                  <Download className="h-3.5 w-3.5 text-brand" />
                  {activeProgress.message ?? statusMessage}
                </span>
                <span>{activeProgress.progress}%</span>
              </div>
              <Progress value={activeProgress.progress} className="h-2 bg-secondary" />
              {activeProgress.totalBytes > 0 && (
                <p className="text-right text-[11px] text-muted-foreground tabular-nums">
                  {formatBytes(activeProgress.receivedBytes)} /{" "}
                  {formatBytes(activeProgress.totalBytes)}
                </p>
              )}
            </div>
          ) : agentDlProgress ? (
            <div className="grid gap-2 rounded-2xl border border-white/15 bg-black/70 p-4 text-left backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                <span className="flex items-center gap-1.5 text-foreground">
                  <Download className="h-3.5 w-3.5 text-brand" />
                  {agentDlProgress.label}
                </span>
                <span>{agentDlProgress.pct}%</span>
              </div>
              <Progress value={agentDlProgress.pct} className="h-2 bg-secondary" />
              {agentDlProgress.total > 0 && (
                <p className="text-right text-[11px] text-muted-foreground tabular-nums">
                  {formatBytes(agentDlProgress.received)} / {formatBytes(agentDlProgress.total)}
                </p>
              )}
            </div>
          ) : driveDlProgress ? (
            <div className="grid gap-2 rounded-2xl border border-white/15 bg-black/70 p-4 text-left backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                <span className="flex items-center gap-1.5 text-foreground">
                  <Cloud className="h-3.5 w-3.5 text-brand" />
                  {statusMessage}
                </span>
                <span>{driveDlProgress.pct}%</span>
              </div>
              <Progress value={driveDlProgress.pct} className="h-2 bg-secondary" />
              {driveDlProgress.total > 0 && (
                <p className="text-right text-[11px] text-muted-foreground tabular-nums">
                  {formatBytes(driveDlProgress.received)} / {formatBytes(driveDlProgress.total)}
                </p>
              )}
            </div>
          ) : phase === "error" ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-destructive/45 bg-destructive/15 p-4 text-sm text-destructive backdrop-blur-md">
              <TriangleAlert className="h-5 w-5" />
              <p>{errorMessage}</p>
            </div>
          ) : (
            <div className="grid gap-3 rounded-2xl border border-brand/35 bg-black/65 px-5 py-4 backdrop-blur-md">
              <div className="flex items-center justify-center gap-2.5 text-sm font-medium text-white">
                {phase !== "needs-rom" && (
                  <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
                )}
                <span>
                  {phase === "launching" || phase === "running"
                    ? "Iniciando jogo..."
                    : phase === "needs-rom" && IS_DEMO_MODE
                      ? DEMO_NO_ROM_TITLE
                      : statusMessage}
                </span>
              </div>
              {phase === "needs-rom" && IS_DEMO_MODE && (
                <p className="max-w-md text-center text-xs leading-relaxed text-white/75">
                  {DEMO_NO_ROM_DESCRIPTION}
                </p>
              )}
              {(phase === "launching" || phase === "running" || phase === "syncing-saves") && (
                <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div className="animate-loading-bar h-full w-full bg-brand" />
                </div>
              )}
              {phase === "running" && <p className="text-xs text-white/70">{statusMessage}</p>}
            </div>
          )}
        </div>

        {/* Etapas discretas */}
        <div className="mt-4 grid w-full max-w-md grid-cols-3 gap-2 text-left text-[11px]">
          <StepPill
            label="1. Emulador/BIOS"
            active={
              phase === "checking-emulator" ||
              phase === "downloading-emulator" ||
              phase === "checking-bios"
            }
            done={
              phase === "checking-saves" ||
              phase === "checking-rom" ||
              phase === "downloading-rom" ||
              phase === "needs-rom" ||
              phase === "launching" ||
              phase === "running" ||
              phase === "syncing-saves"
            }
          />
          <StepPill
            label="2. ROM e Saves"
            active={
              phase === "checking-saves" ||
              phase === "checking-rom" ||
              phase === "downloading-rom" ||
              phase === "needs-rom"
            }
            done={phase === "launching" || phase === "running" || phase === "syncing-saves"}
          />
          <StepPill
            label="3. Console/Sync"
            active={phase === "launching" || phase === "running" || phase === "syncing-saves"}
            done={false}
          />
        </div>

        {/* Ações contextuais */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {phase === "needs-rom" && (
            <>
              {!viaAgent && (
                <Button type="button" variant="brand" onClick={handlePickRomAndRetry}>
                  <FolderOpen className="h-4 w-4" />
                  Selecionar ROM / ISO
                </Button>
              )}
              {!bridge.isElectron && !viaAgent && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAllowPreviewWithoutRom(true);
                    setRetryNonce((n) => n + 1);
                    setPhase("checking-rom");
                  }}
                >
                  <Play className="h-4 w-4" />
                  Simular execução (Preview)
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => onDone(false)}>
                Cancelar
              </Button>
            </>
          )}

          {phase === "running" && viaAgent && (
            <>
              <Button
                type="button"
                variant="brand"
                data-testid="agent-edit-controls-btn"
                onClick={openAgentControlsModal}
              >
                <Gamepad2 className="h-4 w-4" />
                Alterar controles
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="agent-focus-emulator-btn"
                onClick={() => void handleFocusEmulator()}
              >
                <CornerDownLeft className="h-4 w-4" />
                Voltar para o jogo
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (activeAgentJobIdRef.current) {
                    void stopAgentJob(activeAgentJobIdRef.current);
                  }
                }}
              >
                <Square className="h-3.5 w-3.5" />
                Encerrar no PC
              </Button>
            </>
          )}

          {phase === "running" && !bridge.isElectron && !viaAgent && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                bridge.stopSimulatedLaunch?.();
              }}
            >
              <Square className="h-3.5 w-3.5" />
              Encerrar e salvar na nuvem
            </Button>
          )}

          {phase === "error" && (
            <>
              {canPlayInBrowserFallback && (
                <Button
                  type="button"
                  variant="brand"
                  data-testid="launch-fallback-browser-btn"
                  onClick={() => onPlayInBrowser?.()}
                >
                  <Play className="h-4 w-4 fill-current" />
                  Jogar no Navegador
                </Button>
              )}
              <Button
                type="button"
                variant={canPlayInBrowserFallback ? "outline" : "brand"}
                data-testid="launch-retry-btn"
                onClick={() => {
                  setErrorMessage(null);
                  setPhase("checking-emulator");
                  setStatusMessage("Iniciando jogo...");
                  setRetryNonce((n) => n + 1);
                }}
              >
                <RotateCcw className="h-4 w-4" />
                Tentar novamente
              </Button>
              <Button
                type="button"
                variant="ghost"
                data-testid="launch-cancel-btn"
                onClick={() => onDone(false)}
              >
                Cancelar
              </Button>
            </>
          )}

          {(phase === "checking-emulator" ||
            phase === "checking-bios" ||
            phase === "checking-saves" ||
            phase === "checking-rom") && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onDone(false)}>
              Cancelar
            </Button>
          )}
        </div>

        {controlsApplyPromptOpen && phase === "running" && viaAgent && (
          <div
            data-testid="agent-controls-apply-prompt"
            className="mt-4 w-full max-w-lg rounded-2xl border border-brand/45 bg-black/85 p-4 text-left shadow-xl backdrop-blur-md"
          >
            <p className="text-sm font-semibold text-white">
              Controles de {system.name} atualizados
            </p>
            <p className="mt-1 text-xs text-white/70">
              O emulador no PC lê os arquivos ao abrir o jogo. Deseja aplicar agora reiniciando só o
              emulador ou salvar para a próxima abertura?
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="brand"
                data-testid="agent-apply-restart-btn"
                disabled={applyingControlsBusy}
                onClick={() => void handleApplyControlsDecision(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Aplicar agora e voltar pro jogo
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="agent-apply-next-focus-btn"
                disabled={applyingControlsBusy}
                onClick={() => void handleApplyControlsDecision(false)}
              >
                <CornerDownLeft className="h-3.5 w-3.5" />
                Salvar para a próxima abertura e voltar pro jogo agora
              </Button>
            </div>
          </div>
        )}
      </main>

      {/* Rodapé informativo */}
      <footer className="relative z-10 flex items-center justify-center">
        <p className="flex items-center gap-1.5 text-xs text-white/60">
          <HardDrive className="h-3.5 w-3.5" />
          {viaAgent
            ? `Executor PC conectado (127.0.0.1) · Retorno: ${exitShortcutLabel} · Controles: Ctrl+Shift+M`
            : bridge.isElectron
              ? `Modo Console Invisível ativo · Atalho de retorno: ${exitShortcutLabel}`
              : "Preview web ativo — no Electron PC o emulador abre direto em tela cheia sem janelas extras."}
        </p>
      </footer>

      <ControllerConfigModal
        open={controlsModalOpen}
        onOpenChange={handleControlsModalOpenChange}
        initialSystemId={system.id}
        showConsolePicker={false}
        showHubNav={false}
        disableHomeNavigation
      />
    </div>
  );
}

function StepPill({ label, active, done }: { label: string; active: boolean; done: boolean }) {
  return (
    <div
      className={
        done
          ? "flex items-center gap-1.5 rounded-lg border border-brand/40 bg-brand/15 px-2.5 py-1.5 font-medium text-foreground backdrop-blur-sm"
          : active
            ? "flex items-center gap-1.5 rounded-lg border border-brand bg-brand/20 px-2.5 py-1.5 font-medium text-white backdrop-blur-sm"
            : "flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-muted-foreground backdrop-blur-sm"
      }
    >
      {done && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-brand" />}
      <span className="truncate">{label}</span>
    </div>
  );
}
