import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileCode2,
  FileUp,
  FolderSearch,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { VerifiedSource } from "@/data/dat-sources";
import type { GameSystem } from "@/data/systems";
import { useControls } from "@/hooks/use-controls";
import { consoleStyle } from "@/lib/console-theme";
import type { DatGameEntry } from "@/lib/dat-parser";
import type { DesktopBridge } from "@/lib/desktop-bridge";
import type { Game, ScannedRomBatchMutation } from "@/lib/library-core";
import {
  ConnectorCancelledError,
  FILE_NOT_READABLE_MESSAGE,
  isFileNotReadableError,
  persistStrictConnectedRoms,
  pickFolderEntriesForConnector,
  pickSingleRomFileForConnector,
  startStrictDatConnectorJob,
  type ConnectorPickedInput,
  type ConnectorWorkerJob,
} from "@/lib/rom-connector-client";
import type { ConnectedRomMatchItem, ConnectorProgressSnapshot } from "@/lib/strict-dat-connector";

function formatConnectorReadError(err: unknown): string {
  if (isFileNotReadableError(err)) {
    return FILE_NOT_READABLE_MESSAGE;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return "Erro ao verificar os arquivos com o .dat.";
}

type ConnectModalStep = "chooser" | "progress" | "summary";

interface ConnectSummaryState {
  sourceLabel: string;
  usedHandles: boolean;
  filesRead: number;
  connectedCount: number;
  addedCount: number;
  updatedCount: number;
  ignoredCount: number;
  rarIgnoredCount: number;
  matchedItems: ConnectedRomMatchItem[];
  ignoredNames: string[];
  quotaError?: string | undefined;
  abortedReason?: string | undefined;
}

export interface ConnectRomsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  system: GameSystem;
  hasDatCatalog: boolean;
  datCatalogCount: number;
  verifiedSource: VerifiedSource;
  datLoading: boolean;
  datEntries: DatGameEntry[];
  libraryGames: readonly Game[];
  cacheLimitBytes: number | null;
  bridge: DesktopBridge;
  onDownloadDat: () => Promise<unknown>;
  onImportDatClick: () => void;
  onApplyBatch: (mutations: ScannedRomBatchMutation[]) => {
    addedCount: number;
    updatedCount: number;
    primaryGame?: Game | undefined;
  };
  onNavigateToAvailable: () => void;
  onSingleRomConnected?: ((game: Game) => void) | undefined;
}

export function ConnectRomsModal(props: ConnectRomsModalProps) {
  if (!props.open) return null;
  return <ConnectRomsModalContent {...props} />;
}

function ConnectRomsModalContent({
  open,
  onOpenChange,
  system,
  hasDatCatalog,
  datCatalogCount,
  verifiedSource,
  datLoading,
  datEntries,
  libraryGames,
  cacheLimitBytes,
  bridge,
  onDownloadDat,
  onImportDatClick,
  onApplyBatch,
  onNavigateToAvailable,
  onSingleRomConnected,
}: ConnectRomsModalProps) {
  const [step, setStep] = useState<ConnectModalStep>("chooser");
  const [sourceLabel, setSourceLabel] = useState("");
  const [totalInputs, setTotalInputs] = useState<number>(0);
  const [progress, setProgress] = useState<ConnectorProgressSnapshot>({
    filesRead: 0,
    matchedCount: 0,
    ignoredCount: 0,
    currentFileName: "",
  });
  const [summary, setSummary] = useState<ConnectSummaryState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showMatchedList, setShowMatchedList] = useState(false);
  const [showIgnoredList, setShowIgnoredList] = useState(false);

  const activeJobRef = useRef<ConnectorWorkerJob | null>(null);
  const sessionRef = useRef(0);
  const modalRootRef = useRef<HTMLDivElement | null>(null);

  const cancelActiveJob = useCallback(() => {
    sessionRef.current += 1;
    if (activeJobRef.current) {
      activeJobRef.current.cancel();
      activeJobRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      cancelActiveJob();
      setStep("chooser");
      setSummary(null);
      setErrorMessage(null);
      setShowMatchedList(false);
      setShowIgnoredList(false);
    }
  }, [cancelActiveJob, open]);

  const moveModalFocus = useCallback((delta: number) => {
    const root = modalRootRef.current;
    if (!root) return;
    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-connect-rom-action="true"]:not(:disabled)'),
    );
    if (buttons.length === 0) return;
    const activeIdx = buttons.findIndex((b) => b === document.activeElement);
    const nextIdx =
      activeIdx < 0
        ? delta >= 0
          ? 0
          : buttons.length - 1
        : (activeIdx + delta + buttons.length) % buttons.length;
    buttons[nextIdx]?.focus();
  }, []);

  useControls(
    {
      up: () => moveModalFocus(-1),
      down: () => moveModalFocus(1),
      left: () => moveModalFocus(-1),
      right: () => moveModalFocus(1),
      confirm: () => {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLButtonElement &&
          modalRootRef.current?.contains(activeEl) &&
          !activeEl.disabled
        ) {
          activeEl.click();
          return;
        }
        const firstBtn = modalRootRef.current?.querySelector<HTMLButtonElement>(
          '[data-connect-rom-action="true"]:not(:disabled)',
        );
        firstBtn?.click();
      },
      back: () => {
        if (step === "progress") {
          cancelActiveJob();
          setStep("chooser");
          return;
        }
        onOpenChange(false);
      },
    },
    open,
    { allowWhenModalOpen: true },
  );

  const executeConnectionPipeline = useCallback(
    async (params: {
      inputs: ConnectorPickedInput[];
      label: string;
      usedDirectoryHandles: boolean;
      isSingleFile?: boolean | undefined;
    }) => {
      const { inputs, label, usedDirectoryHandles, isSingleFile } = params;
      if (inputs.length === 0) {
        toast("Nenhum arquivo encontrado", {
          description: "A seleção estava vazia.",
        });
        return;
      }

      const sessionId = ++sessionRef.current;
      setErrorMessage(null);
      setSourceLabel(label);
      setTotalInputs(inputs.length);
      setProgress({
        filesRead: 0,
        matchedCount: 0,
        ignoredCount: 0,
        currentFileName: inputs[0]?.relativePath ?? "",
      });
      setStep("progress");

      const job = startStrictDatConnectorJob({
        systemId: system.id,
        datEntries,
        inputs,
        keepFolderHandlesWithoutCopying: usedDirectoryHandles,
        onProgress: (snap) => {
          if (sessionRef.current !== sessionId) return;
          setProgress(snap);
        },
      });
      activeJobRef.current = job;

      try {
        const result = await job.promise;
        if (sessionRef.current !== sessionId) return;
        activeJobRef.current = null;

        const persisted = await persistStrictConnectedRoms({
          matched: result.matched,
          inputs,
          systemId: system.id,
          libraryGames,
          verifiedSource,
          cacheLimitBytes,
          bridge,
        });
        if (sessionRef.current !== sessionId) return;

        let addedCount = 0;
        let updatedCount = 0;
        let primaryGame: Game | undefined;
        if (persisted.mutations.length > 0) {
          const applied = onApplyBatch(persisted.mutations);
          addedCount = applied.addedCount;
          updatedCount = applied.updatedCount;
          primaryGame = applied.primaryGame;
        }

        if (
          isSingleFile &&
          persisted.connectedCount === 1 &&
          !persisted.quotaError &&
          primaryGame &&
          onSingleRomConnected
        ) {
          toast("ROM conectada", {
            description: `${primaryGame.title} vinculado a ${system.name}. Abrindo jogo…`,
          });
          onOpenChange(false);
          onSingleRomConnected(primaryGame);
          return;
        }

        setSummary({
          sourceLabel: label,
          usedHandles: usedDirectoryHandles,
          filesRead: result.filesRead,
          connectedCount: persisted.connectedCount,
          addedCount,
          updatedCount,
          ignoredCount: result.ignoredCount,
          rarIgnoredCount: result.rarIgnoredCount,
          matchedItems: result.matched,
          ignoredNames: result.ignoredNames,
          quotaError: persisted.quotaError,
          abortedReason: result.abortedReason,
        });
        setShowMatchedList(result.matched.length > 0 && result.matched.length <= 8);
        setShowIgnoredList(persisted.connectedCount === 0 && result.ignoredNames.length > 0);
        setStep("summary");

        if (persisted.connectedCount > 0) {
          toast("ROMs conectadas", {
            description: `${persisted.connectedCount} jogo(s) compatível(is) vinculado(s) a ${system.name}.`,
          });
        }
      } catch (err) {
        if (err instanceof ConnectorCancelledError || sessionRef.current !== sessionId) {
          return;
        }
        activeJobRef.current = null;
        const message = formatConnectorReadError(err);
        setErrorMessage(message);
        setStep("chooser");
        toast.error("Não foi possível analisar a seleção", {
          description: message,
        });
      }
    },
    [
      bridge,
      cacheLimitBytes,
      datEntries,
      libraryGames,
      onApplyBatch,
      onOpenChange,
      onSingleRomConnected,
      system.id,
      system.name,
      verifiedSource,
    ],
  );

  const handlePickerError = useCallback((err: unknown) => {
    if (err instanceof ConnectorCancelledError) return;
    const message = formatConnectorReadError(err);
    setErrorMessage(message);
    setStep("chooser");
    toast.error("Não foi possível ler o arquivo", {
      description: message,
    });
  }, []);

  const handlePickFolder = async () => {
    setErrorMessage(null);
    try {
      const picked = await pickFolderEntriesForConnector(system.id);
      if (!picked) return;
      await executeConnectionPipeline({
        inputs: picked.entries,
        label: picked.folderLabel,
        usedDirectoryHandles: picked.usedDirectoryHandles,
        isSingleFile: false,
      });
    } catch (err) {
      handlePickerError(err);
    }
  };

  const handlePickSingleRom = async () => {
    setErrorMessage(null);
    try {
      const inputs = await pickSingleRomFileForConnector(system.id);
      if (!inputs || inputs.length === 0) return;
      await executeConnectionPipeline({
        inputs,
        label: inputs[0]!.fileName,
        usedDirectoryHandles: false,
        isSingleFile: true,
      });
    } catch (err) {
      handlePickerError(err);
    }
  };

  const progressPct =
    totalInputs > 0
      ? Math.min(95, Math.max(8, Math.round((progress.filesRead / Math.max(1, totalInputs)) * 100)))
      : 45;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && step === "progress") {
          cancelActiveJob();
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        ref={modalRootRef}
        data-connect-roms-modal=""
        style={consoleStyle(system)}
        className="max-h-[90dvh] max-w-xl overflow-y-auto border-brand/40 bg-popover text-white"
      >
        {step === "chooser" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-display text-xl uppercase tracking-wider">
                <FolderSearch className="h-5 w-5 text-brand" />
                Conectar ROMs — {system.short}
              </DialogTitle>
              <DialogDescription className="text-white/75">
                Conecta somente jogos que correspondem exatamente ao catálogo .dat de{" "}
                <span className="font-semibold text-white">{system.name}</span>.
              </DialogDescription>
            </DialogHeader>

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-400/50 bg-red-500/15 p-3.5 text-xs leading-relaxed text-red-100"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
                <p className="flex-1">{errorMessage}</p>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="shrink-0 cursor-pointer rounded p-0.5 text-red-200 hover:bg-red-500/20 hover:text-white"
                  aria-label="Dispensar aviso"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {!hasDatCatalog ? (
              <div className="grid gap-4 py-2">
                <div className="flex items-start gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 p-4">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                  <div className="space-y-1 text-xs leading-relaxed text-amber-100">
                    <p className="font-display text-sm font-bold uppercase tracking-wide text-white">
                      Catálogo .dat ainda não carregado
                    </p>
                    <p>
                      Para impedir que arquivos extras, manuais, hacks desconhecidos ou ROMs de
                      outros consoles entrem na sua biblioteca, baixe ou importe primeiro o .dat de{" "}
                      <strong>{system.name}</strong>.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="brand"
                    data-connect-rom-action="true"
                    disabled={datLoading}
                    onClick={() => void onDownloadDat()}
                    className="flex-1 justify-center font-display text-xs font-bold uppercase tracking-wider shadow-glow"
                  >
                    {datLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    {datLoading ? "Baixando .dat..." : `Baixar .dat de ${system.short}`}
                  </Button>

                  <Button
                    type="button"
                    variant="console"
                    data-connect-rom-action="true"
                    disabled={datLoading}
                    onClick={onImportDatClick}
                    className="border-white/20 bg-black/60 text-white hover:border-brand/60"
                  >
                    <FileUp className="h-4 w-4" />
                    Importar .dat
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-3 py-1">
                <p className="flex items-center gap-1.5 text-xs text-white/70">
                  <Database className="h-3.5 w-3.5 text-brand" />
                  <span>
                    Catálogo ativo:{" "}
                    <strong className="tabular-nums text-white">
                      {datCatalogCount.toLocaleString("pt-BR")}
                    </strong>{" "}
                    jogos oficiais no .dat
                  </span>
                </p>

                <button
                  type="button"
                  data-connect-rom-action="true"
                  onClick={() => void handlePickFolder()}
                  className="group flex cursor-pointer items-center gap-3.5 rounded-xl border border-white/15 bg-black/55 p-4 text-left transition-all hover:border-brand/75 hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-brand/40 bg-brand/20 text-brand">
                    <FolderSearch className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-sm font-bold uppercase tracking-wide text-white">
                      Conectar Pasta
                    </p>
                    <p className="mt-0.5 text-xs text-white/65">
                      Lê jogos descompactados (ou .zip individuais) direto da pasta sem duplicar
                      arquivos no navegador.
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
                </button>

                <button
                  type="button"
                  data-connect-rom-action="true"
                  onClick={() => void handlePickSingleRom()}
                  className="group flex cursor-pointer items-center gap-3.5 rounded-xl border border-white/15 bg-black/55 p-4 text-left transition-all hover:border-brand/75 hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white">
                    <FileCode2 className="h-5 w-5 text-brand" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-sm font-bold uppercase tracking-wide text-white">
                      Conectar Jogo Avulso
                    </p>
                    <p className="mt-0.5 text-xs text-white/65">
                      Verifica um único arquivo de ROM pelo hash/nome oficial do .dat antes de
                      vincular.
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
                </button>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                data-connect-rom-action="true"
                onClick={() => onOpenChange(false)}
              >
                Fechar
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "progress" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-display text-xl uppercase tracking-wider">
                <Loader2 className="h-5 w-5 animate-spin text-brand" />
                Analisando arquivos
              </DialogTitle>
              <DialogDescription className="truncate text-white/70">
                {sourceLabel || system.name}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 py-3">
              <p
                data-testid="connect-roms-progress-text"
                className="text-sm font-medium tabular-nums text-white"
              >
                Analisando seleção... {progress.filesRead.toLocaleString("pt-BR")} arquivos lidos ·{" "}
                {progress.matchedCount.toLocaleString("pt-BR")} compatíveis com o .dat
              </p>

              <Progress value={progressPct} className="h-2 bg-secondary" />

              <p className="truncate text-xs text-white/60">
                {progress.currentFileName || "Calculando CRC32 / SHA1 e conferindo o .dat..."}
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                data-connect-rom-action="true"
                onClick={() => {
                  cancelActiveJob();
                  setStep("chooser");
                }}
              >
                <X className="h-4 w-4" />
                Cancelar
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "summary" && summary && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-display text-xl uppercase tracking-wider">
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                Conexão concluída
              </DialogTitle>
              <DialogDescription className="truncate text-white/70">
                {summary.sourceLabel} · {summary.filesRead.toLocaleString("pt-BR")} arquivo(s)
                analisado(s)
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 py-1">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-3">
                  <p className="font-display text-2xl font-bold tabular-nums text-white">
                    {summary.connectedCount.toLocaleString("pt-BR")}
                  </p>
                  <p className="text-xs text-emerald-200">Conectados ao catálogo</p>
                </div>
                <div className="rounded-xl border border-white/15 bg-black/45 px-3.5 py-3">
                  <p className="font-display text-2xl font-bold tabular-nums text-white/85">
                    {summary.ignoredCount.toLocaleString("pt-BR")}
                  </p>
                  <p className="text-xs text-white/65">Ignorados (fora do .dat)</p>
                </div>
              </div>

              <p className="text-xs text-white/70">
                {summary.usedHandles
                  ? "Pasta vinculada sob demanda: nenhum gigabyte foi duplicado no armazenamento do navegador."
                  : "Somente os arquivos compatíveis com o .dat foram armazenados no cache local."}
              </p>

              {summary.rarIgnoredCount > 0 && (
                <p className="text-xs text-amber-200/90">
                  {summary.rarIgnoredCount.toLocaleString("pt-BR")} arquivo(s) .rar ignorado(s) —
                  descompacte-os na pasta para conectá-los.
                </p>
              )}

              {summary.connectedCount === 0 && !summary.quotaError && !summary.abortedReason && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/10 p-3 text-xs text-amber-100"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p>
                    Nenhuma ROM compatível encontrada no catálogo .dat oficial de{" "}
                    <strong>{system.name}</strong>. Verifique se o arquivo corresponde ao console
                    correto ou descompacte caso esteja em .rar.
                  </p>
                </div>
              )}

              {summary.quotaError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/10 p-3 text-xs text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p>{summary.quotaError}</p>
                </div>
              )}

              {summary.abortedReason && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/10 p-3 text-xs text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p>{summary.abortedReason}</p>
                </div>
              )}

              {summary.matchedItems.length > 0 && (
                <div className="rounded-xl border border-white/15 bg-black/45">
                  <button
                    type="button"
                    onClick={() => setShowMatchedList((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                  >
                    <span className="flex items-center gap-2 font-display text-xs font-bold uppercase tracking-wider text-white">
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      Jogos conectados ({summary.matchedItems.length})
                    </span>
                    {showMatchedList ? (
                      <ChevronDown className="h-4 w-4 text-white/60" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-white/60" />
                    )}
                  </button>
                  {showMatchedList && (
                    <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-white/10 px-3 py-2 text-xs">
                      {summary.matchedItems.map((m) => (
                        <li
                          key={m.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-white">{m.displayTitle}</p>
                            <p className="truncate text-[11px] text-white/55">{m.officialName}</p>
                          </div>
                          <span className="shrink-0 text-[10px] font-semibold uppercase text-emerald-300">
                            {m.verified ? "Verified ✓" : "Nome exato"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {summary.ignoredNames.length > 0 && (
                <div className="rounded-xl border border-white/15 bg-black/45">
                  <button
                    type="button"
                    onClick={() => setShowIgnoredList((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left"
                  >
                    <span className="font-display text-xs font-semibold uppercase tracking-wider text-white/75">
                      Arquivos ignorados ({summary.ignoredCount})
                    </span>
                    {showIgnoredList ? (
                      <ChevronDown className="h-4 w-4 text-white/60" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-white/60" />
                    )}
                  </button>
                  {showIgnoredList && (
                    <ul className="max-h-32 space-y-1 overflow-y-auto border-t border-white/10 px-3 py-2 text-[11px] text-white/60">
                      {summary.ignoredNames.map((name, idx) => (
                        <li key={`${name}-${idx}`} className="truncate">
                          {name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 pt-2 sm:justify-between">
              <Button
                type="button"
                variant="ghost"
                data-connect-rom-action="true"
                onClick={() => setStep("chooser")}
              >
                Conectar outra pasta ou jogo
              </Button>

              <Button
                type="button"
                variant="brand"
                data-connect-rom-action="true"
                onClick={() => {
                  onOpenChange(false);
                  if (summary.connectedCount > 0) {
                    onNavigateToAvailable();
                  }
                }}
                className="font-display text-xs font-bold uppercase tracking-wider shadow-glow"
              >
                {summary.connectedCount > 0 ? "Ver em Disponíveis" : "Concluir"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
