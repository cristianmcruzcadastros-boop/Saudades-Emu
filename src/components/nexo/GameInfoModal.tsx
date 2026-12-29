import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Cloud,
  Database,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Timer,
  Trash2,
  Trophy,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { GameGallery, type GameGalleryStepCommand } from "@/components/nexo/GameGallery";
import { PhysicalMedia } from "@/components/nexo/PhysicalMedia";
import { SpeedrunSetupModal } from "@/components/nexo/SpeedrunSetupModal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { VerifiedSource } from "@/data/dat-sources";
import { buildLibretroArtUrls } from "@/data/seed-art";
import type { GameSystem } from "@/data/systems";
import { isDesktopOnlySystem } from "@/data/web-cores";
import { useDesktopAgent } from "@/lib/agent-client";
import { useOptionalCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import type { DatGameEntry, DatVariantEntry } from "@/lib/dat-parser";
import { formatBytes, getDesktopBridge } from "@/lib/desktop-bridge";
import { useOptionalEnrichment } from "@/lib/enrichment-orchestrator";
import { LARGE_ROM_WARNING_BYTES } from "@/lib/google-drive";
import {
  decideLaunchRoute,
  normalizeExecutionMode,
  readBrowserHardwareProfile,
  readSystemFpsAverage,
} from "@/lib/launch-router";
import {
  appendGameAchievements,
  buildLaunchGameForVariant,
  cleanScreenshots,
  clearGameAchievements,
  fileBaseName,
  formatPlayTime,
  hasLocalRomCopy,
  hasRomFile,
  isCloudOnlyGame,
  isGameHack,
  isPcLocalIndexedGame,
  removeGameAchievement,
  replaceGameAchievements,
  resolveGameVariantsWithStatus,
  sanitizeHttpUrl,
  toggleGameAchievement,
  type AchievementDifficulty,
  type Game,
  type GameAchievement,
  type GameAchievementSource,
  type VariantRomRecord,
} from "@/lib/library-core";
import { requestGameAchievements } from "@/lib/achievements-client";
import { useOptionalLibrary } from "@/lib/library";
import {
  analyzeGameMetadataGaps,
  enrichGameCascade,
  type EnrichedMetadataPatch,
} from "@/lib/media-enricher";
import { usePreferences } from "@/lib/preferences";
import {
  DEFAULT_SPEEDRUN_SETTINGS_CONFIG,
  formatSpeedrunTime,
  getActiveSpeedrunCategory,
  resetSpeedrunCategoryAttempts,
  sanitizeGameSpeedrunData,
  type GameSpeedrunData,
} from "@/lib/speedrun";
import { cn } from "@/lib/utils";

function formatVerifiedSourceLabel(source?: VerifiedSource): string {
  switch (source) {
    case "redump":
      return "Redump";
    case "fbneo":
      return "FBNeo / MAME";
    case "mame":
      return "MAME";
    case "custom-dat":
      return "DAT Importado";
    case "dat-o-matic":
    default:
      return "Dat-o-Matic (No-Intro)";
  }
}

export interface GameInfoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  game: Game | null | undefined;
  system: GameSystem;
  allGamesInSystem: readonly Game[];
  datEntries: readonly DatGameEntry[];
  preferredVariants: Record<string, string>;
  verifiedSource?: VerifiedSource | undefined;
  showGallery?: boolean | undefined;
  preferLinkWhenNoFile?: boolean | undefined;
  closeOnLink?: boolean | undefined;
  autoEnrichOnOpen?: boolean | undefined;
  onPlayPrincipal: (game: Game) => void;
  onPlayVariant: (launchGame: Game) => void;
  onSetPrincipalVariant: (groupKey: string, variant: DatVariantEntry) => void;
  onToggleFavorite: (game: Game) => void;
  onApplyMedia: (game: Game, media: EnrichedMetadataPatch) => void;
  onEdit?: (() => void) | undefined;
  onLinkGame?: ((game: Game) => void) | undefined;
  onRemoveLocalCache?: ((game: Game) => void) | undefined;
  onOpenInConsole?: ((game: Game) => void) | undefined;
  onUpdateAchievements?:
    ((game: Game, patch: Pick<Game, "achievements" | "achievementSources">) => void) | undefined;
  onUpdateSpeedrun?: ((game: Game, speedrun: GameSpeedrunData | undefined) => void) | undefined;
}

export function GameInfoModal({
  open,
  onOpenChange,
  game,
  system,
  allGamesInSystem,
  datEntries,
  preferredVariants,
  verifiedSource,
  showGallery = false,
  preferLinkWhenNoFile = false,
  closeOnLink = true,
  autoEnrichOnOpen = false,
  onPlayPrincipal,
  onPlayVariant,
  onSetPrincipalVariant,
  onToggleFavorite,
  onApplyMedia,
  onEdit,
  onLinkGame,
  onRemoveLocalCache,
  onOpenInConsole,
  onUpdateAchievements,
  onUpdateSpeedrun,
}: GameInfoModalProps) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const agent = useDesktopAgent(open && !bridge.isElectron);
  const { settings, setGameExecutionOverride, updateSpeedrunConfig } = usePreferences();
  const enrichment = useOptionalEnrichment();
  const library = useOptionalLibrary();
  const cloud = useOptionalCloudSync();
  const [searchingMedia, setSearchingMedia] = useState(false);
  const [uploadState, setUploadState] = useState<{
    gameId: string;
    active: boolean;
    pct: number;
    sent: number;
    total: number;
    error?: string | undefined;
  } | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [galleryFullscreenOpen, setGalleryFullscreenOpen] = useState(false);
  const [galleryStep, setGalleryStep] = useState<GameGalleryStepCommand>({ seq: 0, delta: 1 });
  const [speedrunSetupOpen, setSpeedrunSetupOpen] = useState(false);
  const [mediaFeedback, setMediaFeedback] = useState<{
    gameId: string;
    summary: string;
    steps: Array<{ source: string; detail: string; hit: boolean }>;
    warning?: string | undefined;
  } | null>(null);
  const [achievementsBusyMode, setAchievementsBusyMode] = useState<"generate" | "append" | null>(
    null,
  );
  const [achievementsError, setAchievementsError] = useState<string | null>(null);
  const [confirmAchievementAction, setConfirmAchievementAction] = useState<
    "regenerate" | "clear" | null
  >(null);
  const [confirmResetAttempts, setConfirmResetAttempts] = useState(false);
  const [manualFormOpen, setManualFormOpen] = useState(false);
  const [manualTitle, setManualTitle] = useState("");
  const [manualDescription, setManualDescription] = useState("");
  const [manualDifficulty, setManualDifficulty] = useState<AchievementDifficulty>("media");
  const [localAchievementsMap, setLocalAchievementsMap] = useState<
    Record<
      string,
      {
        achievements?: GameAchievement[] | undefined;
        achievementSources?: GameAchievementSource[] | undefined;
      }
    >
  >({});
  const [localSpeedrunMap, setLocalSpeedrunMap] = useState<
    Record<string, GameSpeedrunData | undefined>
  >({});
  const autoEnrichedKeyRef = useRef<string>("");

  useEffect(() => {
    if (!open || !game || (mediaFeedback && mediaFeedback.gameId !== game.id)) {
      setMediaFeedback(null);
    }
    if (!open) {
      autoEnrichedKeyRef.current = "";
      setGalleryFullscreenOpen(false);
      setSpeedrunSetupOpen(false);
      setConfirmAchievementAction(null);
      setConfirmResetAttempts(false);
      setManualFormOpen(false);
      setAchievementsError(null);
    }
  }, [open, game, mediaFeedback]);

  useEffect(() => {
    setConfirmAchievementAction(null);
    setConfirmResetAttempts(false);
    setManualFormOpen(false);
    setAchievementsError(null);
    setManualTitle("");
    setManualDescription("");
    setManualDifficulty("media");
  }, [game?.id]);

  // Suporte às setas ← / → para navegar pelos prints na galeria quando o modal está aberto.
  useEffect(() => {
    if (!open || !showGallery || galleryFullscreenOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setGalleryStep((prev) => ({ seq: prev.seq + 1, delta: -1 }));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setGalleryStep((prev) => ({ seq: prev.seq + 1, delta: 1 }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, showGallery, galleryFullscreenOpen]);

  // Aciona enriquecimento P1 imediato ao abrir o modal caso ainda faltem prints/capa/sinopse.
  useEffect(() => {
    if (!open || !autoEnrichOnOpen || !game || !enrichment?.sourcesStatusReady) return;
    const key = `${system.id}::${game.id}`;
    if (autoEnrichedKeyRef.current === key) return;
    const gaps = analyzeGameMetadataGaps(game);
    if (!gaps.hasAnyGap) {
      autoEnrichedKeyRef.current = key;
      return;
    }
    autoEnrichedKeyRef.current = key;
    enrichment.requestPriorityOne(game);
  }, [open, autoEnrichOnOpen, game, system.id, enrichment]);

  // Fechamento via botão B / Escape e navegação nos botões são tratados por modal-gamepad-nav.

  const variantResolution = useMemo(() => {
    if (!game) {
      return { datEntry: null, groupKey: null, principalVariantName: null, variants: [] };
    }
    return resolveGameVariantsWithStatus(game, allGamesInSystem, datEntries, preferredVariants);
  }, [game, allGamesInSystem, datEntries, preferredVariants]);

  const activeGameOverride = game ? settings?.gameExecutionOverrides?.[game.id] : undefined;
  const routingDecision = useMemo(() => {
    if (!game) return null;
    const executionMode = normalizeExecutionMode(
      settings?.executionMode,
      settings?.preferPcAgentForWebGames,
    );
    const hw = readBrowserHardwareProfile();
    return decideLaunchRoute({
      game,
      executionMode,
      agentConnected: agent.readyToExecute,
      isElectron: bridge.isElectron,
      overrideTarget: activeGameOverride,
      measuredSystemFps: readSystemFpsAverage(system.id),
      hardwareThreads: hw.hardwareThreads,
      deviceMemoryGb: hw.deviceMemoryGb,
    });
  }, [
    activeGameOverride,
    agent.readyToExecute,
    bridge.isElectron,
    game,
    settings?.executionMode,
    settings?.preferPcAgentForWebGames,
    system.id,
  ]);

  const isPersistedInLibrary = Boolean(
    game &&
    library &&
    game.availability !== "missing" &&
    library.games.some((g) => g.id === game.id),
  );

  const activeSpeedrun = useMemo(
    () =>
      game
        ? sanitizeGameSpeedrunData(
            isPersistedInLibrary ? game.speedrun : (localSpeedrunMap[game.id] ?? game.speedrun),
          )
        : undefined,
    [game, isPersistedInLibrary, localSpeedrunMap],
  );

  if (!game) return null;

  const isMissing = game.availability === "missing";
  const hasFile = hasRomFile(game);
  const isCloudOnly = isCloudOnlyGame(game);
  const hasLocalCopy = hasLocalRomCopy(game);
  const isPcLocal = !isCloudOnly && isPcLocalIndexedGame(game);
  const isPcExclusive = isDesktopOnlySystem(system.id) && !bridge.isElectron && !agent.connected;
  const isLargeRom = (game.fileSize ?? game.romSizeBytes ?? 0) > LARGE_ROM_WARNING_BYTES;
  const canUploadToDrive = Boolean(
    cloud?.isConnected && hasLocalCopy && !game.driveFileId && !isMissing,
  );
  const currentUpload = uploadState && uploadState.gameId === game.id ? uploadState : null;
  const isVerified = game.verificationStatus === "verified";
  const isHack = isGameHack(game);

  const handleUploadToDrive = async () => {
    if (!cloud?.uploadGameRomToCloud || currentUpload?.active) return;
    const localPath = game.localRomPath ?? game.romPath;
    if (!localPath) return;
    const fileName = game.romFileName || fileBaseName(localPath) || `${game.id}.rom`;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadState({
      gameId: game.id,
      active: true,
      pct: 2,
      sent: 0,
      total: game.fileSize ?? game.romSizeBytes ?? 0,
    });
    try {
      const res = await cloud.uploadGameRomToCloud(
        game.systemId,
        fileName,
        localPath,
        (pct, sent, total) => {
          if (controller.signal.aborted) return;
          setUploadState({ gameId: game.id, active: true, pct, sent, total });
        },
        { signal: controller.signal, gameId: game.id },
      );
      setUploadState(null);
      toast(
        res.skippedDuplicate ? "ROM já existe no Google Drive" : "ROM enviada para o Google Drive",
        {
          description: res.skippedDuplicate
            ? `${game.title} foi vinculada sem reenviar o arquivo.`
            : `${fileName} (${formatBytes(res.sizeBytes)}) salvo em /SAUDADES/roms/.`,
        },
      );
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        setUploadState(null);
        toast("Envio cancelado");
        return;
      }
      const message =
        err instanceof Error ? err.message : "Não foi possível enviar a ROM para o Google Drive.";
      setUploadState({
        gameId: game.id,
        active: false,
        pct: 0,
        sent: 0,
        total: game.fileSize ?? game.romSizeBytes ?? 0,
        error: message,
      });
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
    }
  };
  const localAchOverride = localAchievementsMap[game.id];
  const activeAchievements: GameAchievement[] = isPersistedInLibrary
    ? (game.achievements ?? [])
    : (localAchOverride?.achievements ?? game.achievements ?? []);
  const activeAchievementSources: GameAchievementSource[] = isPersistedInLibrary
    ? (game.achievementSources ?? [])
    : (localAchOverride?.achievementSources ?? game.achievementSources ?? []);
  const totalAchievements = activeAchievements.length;
  const completedAchievements = activeAchievements.filter((a) => a.completed).length;
  const achievementProgressPct =
    totalAchievements > 0 ? Math.round((completedAchievements / totalAchievements) * 100) : 0;

  const gameForAchHelpers: Game = isPersistedInLibrary
    ? game
    : {
        ...game,
        achievements: activeAchievements.length > 0 ? activeAchievements : undefined,
        achievementSources:
          activeAchievementSources.length > 0 ? activeAchievementSources : undefined,
      };
  const activeSpeedrunCat = getActiveSpeedrunCategory(activeSpeedrun);
  const speedrunTotalAttempts = (activeSpeedrun?.categories ?? []).reduce(
    (sum, c) => sum + (c.attempts || 0),
    0,
  );
  const speedrunTotalCompleted = (activeSpeedrun?.categories ?? []).reduce(
    (sum, c) => sum + (c.completedRuns || 0),
    0,
  );
  const recentSpeedrunHistory = (activeSpeedrun?.history ?? []).slice(0, 5);
  const speedrunConfig = settings?.speedrunConfig ?? DEFAULT_SPEEDRUN_SETTINGS_CONFIG;

  const handleSaveSpeedrun = (next: GameSpeedrunData | undefined) => {
    const clean = sanitizeGameSpeedrunData(next);
    if (isPersistedInLibrary && library?.setGameSpeedrun) {
      library.setGameSpeedrun(game.id, clean);
    } else {
      setLocalSpeedrunMap((prev) => ({
        ...prev,
        [game.id]: clean,
      }));
      onUpdateSpeedrun?.(game, clean);
    }
  };

  const applyLocalAchievementFallback = (nextGame: Game) => {
    setLocalAchievementsMap((prev) => ({
      ...prev,
      [game.id]: {
        achievements: nextGame.achievements,
        achievementSources: nextGame.achievementSources,
      },
    }));
    onUpdateAchievements?.(game, {
      achievements: nextGame.achievements,
      achievementSources: nextGame.achievementSources,
    });
  };

  const handleToggleAchievement = (achievementId: string) => {
    if (isPersistedInLibrary && library) {
      library.toggleAchievement(game.id, achievementId);
      return;
    }
    applyLocalAchievementFallback(toggleGameAchievement(gameForAchHelpers, achievementId));
  };

  const handleRemoveAchievement = (achievementId: string) => {
    if (isPersistedInLibrary && library) {
      library.removeAchievement(game.id, achievementId);
      return;
    }
    applyLocalAchievementFallback(removeGameAchievement(gameForAchHelpers, achievementId));
  };

  const handleClearAchievements = () => {
    setConfirmAchievementAction(null);
    setAchievementsError(null);
    if (isPersistedInLibrary && library) {
      library.clearAchievements(game.id);
    } else {
      applyLocalAchievementFallback(clearGameAchievements(gameForAchHelpers));
    }
    toast("Lista de conquistas excluída", { description: game.title });
  };

  const handleGenerateAchievements = async (mode: "generate" | "append") => {
    if (achievementsBusyMode) return;
    setConfirmAchievementAction(null);
    setAchievementsError(null);
    setAchievementsBusyMode(mode);

    try {
      const result = await requestGameAchievements({
        gameTitle: game.title,
        systemName: system.name,
        officialName: game.officialName,
        year: game.year,
        mode,
        existingTitles: mode === "append" ? activeAchievements.map((a) => a.title) : undefined,
      });

      if (!result.ok) {
        setAchievementsError(result.message);
        toast.error("Não foi possível criar conquistas agora", {
          description: result.message,
        });
        return;
      }

      if (mode === "append") {
        if (isPersistedInLibrary && library) {
          library.appendAchievements(game.id, result.achievements, result.sources);
        } else {
          applyLocalAchievementFallback(
            appendGameAchievements(gameForAchHelpers, result.achievements, result.sources),
          );
        }
        toast("Novas conquistas adicionadas", {
          description: `${result.achievements.length} novos desafios para ${game.title}.`,
        });
      } else {
        if (isPersistedInLibrary && library) {
          library.replaceAchievements(game.id, result.achievements, result.sources);
        } else {
          applyLocalAchievementFallback(
            replaceGameAchievements(gameForAchHelpers, result.achievements, result.sources),
          );
        }
        toast("Lista de conquistas criada", {
          description: `${result.achievements.length} desafios baseados em ${game.title}.`,
        });
      }
    } finally {
      setAchievementsBusyMode(null);
    }
  };

  const handleCreateManualAchievement = (e: FormEvent) => {
    e.preventDefault();
    const title = manualTitle.trim();
    const description = manualDescription.trim();
    if (!title) {
      setAchievementsError("Informe um título para a conquista manual.");
      return;
    }
    if (activeAchievements.some((a) => a.title.trim().toLowerCase() === title.toLowerCase())) {
      setAchievementsError("Já existe uma conquista com esse título nesta lista.");
      return;
    }

    const customItem: GameAchievement = {
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title,
      description: description || "Desafio personalizado adicionado pelo jogador.",
      difficulty: manualDifficulty,
      completed: false,
      source: "custom",
    };

    if (isPersistedInLibrary && library) {
      library.appendAchievements(game.id, [customItem]);
    } else {
      applyLocalAchievementFallback(appendGameAchievements(gameForAchHelpers, [customItem]));
    }

    setManualTitle("");
    setManualDescription("");
    setManualDifficulty("media");
    setManualFormOpen(false);
    setAchievementsError(null);
    toast("Conquista adicionada", { description: customItem.title });
  };

  const enrichingStageLabel =
    enrichment?.activePriorityOneGameId === game.id
      ? (enrichment.activePriorityOneStage ?? "Buscando mídias...")
      : undefined;

  const principalVariantItem =
    variantResolution.variants.find((v) => v.isPrincipal) ?? variantResolution.variants[0];

  const handlePlayPrincipal = () => {
    if (principalVariantItem) {
      const art = buildLibretroArtUrls(system.id, principalVariantItem.variant.name);
      const launchTarget =
        principalVariantItem.linkedRom || isMissing
          ? buildLaunchGameForVariant(
              game,
              principalVariantItem.variant,
              principalVariantItem.linkedRom,
              art,
            )
          : game;
      onOpenChange(false);
      onPlayPrincipal(launchTarget);
      return;
    }
    onOpenChange(false);
    onPlayPrincipal(game);
  };

  const handlePlaySpecificVariant = (variant: DatVariantEntry, linkedRom?: VariantRomRecord) => {
    const art = buildLibretroArtUrls(system.id, variant.name);
    const launchTarget = buildLaunchGameForVariant(game, variant, linkedRom, art);
    onOpenChange(false);
    onPlayVariant(launchTarget);
  };

  const handleSearchMedia = async () => {
    if (searchingMedia) return;
    setSearchingMedia(true);
    try {
      const lookupName = principalVariantItem?.variant.name ?? game.officialName ?? game.title;
      const result = enrichment
        ? await enrichment.enrichGameNow(game, {
            bypassCache: true,
            allowScreenScraperPhysicalMedia: true,
            quotaPolicy: "full",
          })
        : await enrichGameCascade(game, {
            screenScraperAccount: settings.screenScraper,
            allowScreenScraperPhysicalMedia: true,
            bypassCache: true,
            quotaPolicy: "full",
          });

      const libretro = buildLibretroArtUrls(system.id, lookupName);
      const mergedPatch: EnrichedMetadataPatch = { ...result.patch };
      if (!game.coverUrl && !mergedPatch.coverUrl && libretro.coverUrl) {
        mergedPatch.coverUrl = libretro.coverUrl;
      }
      if (!mergedPatch.screenshots && !game.screenshots?.some(Boolean) && libretro.screenshots) {
        mergedPatch.screenshots = cleanScreenshots(libretro.screenshots);
      }

      if (
        Object.keys(mergedPatch).length > 0 &&
        (!enrichment ||
          game.availability === "missing" ||
          mergedPatch.coverUrl !== result.patch.coverUrl ||
          mergedPatch.screenshots !== result.patch.screenshots)
      ) {
        onApplyMedia(game, mergedPatch);
      }

      const sourceLabels: Record<string, string> = {
        libretro: "Libretro",
        wikipedia: "Wikipedia/Wikidata",
        igdb: "IGDB",
        thegamesdb: "TheGamesDB",
        screenscraper: "ScreenScraper",
      };

      const steps = result.sourceLogs.map((log) => ({
        source: sourceLabels[log.source] ?? log.source,
        detail: log.detail,
        hit: log.status === "hit",
      }));

      const hitSteps = steps.filter((s) => s.hit);
      const usedLabel =
        hitSteps.length > 0
          ? hitSteps.map((s) => `${s.source} (${s.detail})`).join(" · ")
          : result.usedSources.length > 0
            ? result.usedSources.map((s) => sourceLabels[s] ?? s).join(" + ")
            : "Nenhuma informação nova encontrada";

      setMediaFeedback({
        gameId: game.id,
        summary:
          hitSteps.length > 0
            ? `Atualizado via ${hitSteps.map((s) => s.source).join(" + ")}`
            : "Busca concluída sem novos campos",
        steps,
        warning: result.screenScraperWarning,
      });

      if (result.screenScraperWarning) {
        toast.warning("ScreenScraper pausado hoje — fontes gratuitas ativas", {
          description: result.screenScraperWarning,
        });
      } else {
        toast("Mídia e ficha atualizadas", {
          description: `${lookupName} · ${usedLabel}`,
        });
      }
    } catch {
      setMediaFeedback({
        gameId: game.id,
        summary: "Falha ao consultar fontes agora",
        steps: [],
      });
      toast.error("Não foi possível buscar mídia agora", {
        description: "Você pode preencher ou ajustar os links em Editar.",
      });
    } finally {
      setSearchingMedia(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={consoleStyle(system)}
        onEscapeKeyDown={(e) => {
          if (galleryFullscreenOpen || speedrunSetupOpen) e.preventDefault();
        }}
        onPointerDownOutside={(e) => {
          if (galleryFullscreenOpen || speedrunSetupOpen) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (galleryFullscreenOpen || speedrunSetupOpen) e.preventDefault();
        }}
        className={cn(
          "overflow-y-auto border-brand/50 bg-popover/95 p-5 sm:p-6 backdrop-blur-xl",
          showGallery ? "max-h-[94dvh] w-[94vw] max-w-[1240px]" : "max-h-[92dvh] max-w-4xl",
        )}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{game.title} — Informações do jogo</DialogTitle>
          <DialogDescription>
            Detalhes, verificação Dat-o-Matic e seleção de versão principal para {system.name}.
          </DialogDescription>
        </DialogHeader>

        {/* Hero Section: Big 16:9 GameGallery protagonist (~62% width when showGallery) + Details */}
        <div
          className={cn(
            "grid gap-5 lg:gap-6",
            showGallery
              ? "lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)] lg:items-start"
              : "md:grid-cols-[240px_minmax(0,1fr)] md:items-start",
          )}
        >
          {showGallery ? (
            <GameGallery
              game={game}
              system={system}
              stepCommand={galleryStep}
              enrichingLabel={enrichingStageLabel}
              onFullscreenChange={setGalleryFullscreenOpen}
              className="aspect-video min-h-[260px] w-full max-h-[540px] shrink-0"
            />
          ) : (
            <PhysicalMedia
              game={game}
              system={system}
              className="mx-auto w-48 max-w-full shrink-0 md:mx-0 md:w-full"
            />
          )}

          <div className="flex min-w-0 flex-col gap-3">
            <div className={cn(showGallery && "flex items-start gap-4")}>
              {showGallery && (
                <PhysicalMedia
                  game={game}
                  system={system}
                  className="hidden w-28 shrink-0 sm:block xl:w-32"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-xs uppercase tracking-[0.28em] text-brand">
                    {system.name} · {game.genre ?? game.region ?? "Catálogo"}
                  </span>

                  {isVerified && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verificado Dat-o-Matic
                    </span>
                  )}

                  {isHack && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-violet-400/50 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
                      <Wrench className="h-3 w-3" />
                      Hack / Fanmade
                    </span>
                  )}

                  {isCloudOnly && (
                    <span
                      data-testid="game-info-cloud-badge"
                      className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300"
                    >
                      <Cloud className="h-3 w-3" />
                      Na nuvem
                    </span>
                  )}

                  {hasLocalCopy && Boolean(game.driveFileId) && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                      <Cloud className="h-3 w-3" />
                      Cache local + Drive
                    </span>
                  )}

                  {isPcLocal && (
                    <span
                      data-testid="game-info-pc-badge"
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300"
                    >
                      <Monitor className="h-3 w-3" />
                      No PC
                    </span>
                  )}

                  {isPcExclusive && (
                    <span
                      data-testid="game-info-pc-only-badge"
                      title="Metadados, capa, saves e ROM podem ficar no Google Drive, mas executar este console exige emulador nativo no PC."
                      className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200"
                    >
                      <Monitor className="h-3 w-3" />
                      Exclusivo PC
                    </span>
                  )}

                  {isMissing && (
                    <span className="inline-flex items-center rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      Sem arquivo
                    </span>
                  )}
                </div>

                <h2 className="font-display text-2xl font-bold leading-tight text-white [text-wrap:balance] sm:text-3xl">
                  {game.title}
                </h2>

                {(game.officialName || game.crc32 || game.sha1 || game.region) && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {game.officialName && game.officialName !== game.title
                      ? `${game.officialName} · `
                      : ""}
                    {game.region ? `${game.region}` : ""}
                    {game.verifiedSource
                      ? ` · ${formatVerifiedSourceLabel(game.verifiedSource)}`
                      : ""}
                    {game.crc32 ? ` · CRC32 ${game.crc32.toUpperCase()}` : ""}
                    {game.sha1 ? ` · SHA-1 ${game.sha1.slice(0, 12)}…` : ""}
                  </p>
                )}
              </div>
            </div>

            <dl className="mt-1 grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/45 p-3 text-xs sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">Ano</dt>
                <dd className="mt-0.5 font-display text-base font-semibold text-foreground tabular-nums">
                  {game.year ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Partidas</dt>
                <dd className="mt-0.5 font-display text-base font-semibold text-foreground tabular-nums">
                  {game.plays}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Tempo jogado</dt>
                <dd
                  data-testid="game-info-play-time"
                  className="mt-0.5 font-display text-sm font-semibold text-foreground tabular-nums"
                >
                  {formatPlayTime(game.playTimeSeconds, game.plays)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Última vez</dt>
                <dd className="mt-0.5 font-display text-sm font-semibold text-foreground">
                  {game.lastPlayed
                    ? new Date(game.lastPlayed).toLocaleDateString("pt-BR", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })
                    : isMissing
                      ? "Sem arquivo"
                      : "Nunca jogado"}
                </dd>
              </div>
            </dl>

            {(game.developer || game.publisher || game.players) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {game.developer && (
                  <span>
                    <strong className="text-foreground/85">Desenvolvedora:</strong> {game.developer}
                  </span>
                )}
                {game.publisher && (
                  <span>
                    <strong className="text-foreground/85">Publicadora:</strong> {game.publisher}
                  </span>
                )}
                {game.players && (
                  <span>
                    <strong className="text-foreground/85">Jogadores:</strong> {game.players}
                  </span>
                )}
              </div>
            )}

            {game.synopsis && (
              <p
                className={cn(
                  "overflow-y-auto rounded-lg border border-border/70 bg-background/35 px-3 py-2 text-xs leading-relaxed text-slate-200/90",
                  showGallery ? "max-h-32" : "max-h-24",
                )}
              >
                {game.synopsis}
              </p>
            )}

            {/* Primary Action Buttons */}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {preferLinkWhenNoFile && !hasFile && onLinkGame ? (
                <Button
                  type="button"
                  variant="brand"
                  size="lg"
                  onClick={() => {
                    if (closeOnLink) onOpenChange(false);
                    onLinkGame(game);
                  }}
                >
                  <Link2 className="h-4 w-4" />
                  Vincular jogo
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="brand"
                  size="lg"
                  title={
                    routingDecision
                      ? `${routingDecision.shortBadge} — ${routingDecision.reasonLabel}`
                      : undefined
                  }
                  onClick={handlePlayPrincipal}
                >
                  {isCloudOnly ? (
                    <Cloud className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  {isCloudOnly
                    ? "Baixar e Jogar"
                    : preferLinkWhenNoFile
                      ? "Jogar"
                      : "Jogar versão principal"}
                </Button>
              )}

              <Button
                type="button"
                variant="console"
                size="lg"
                disabled={isMissing}
                title={isMissing ? "Vincule um arquivo para favoritar este jogo" : undefined}
                onClick={() => onToggleFavorite(game)}
              >
                <Star className={cn("h-4 w-4", game.favorite && "fill-hint-y text-hint-y")} />
                {game.favorite ? "Favorito" : "Favoritar"}
              </Button>

              <Button
                type="button"
                variant="console"
                size="lg"
                disabled={searchingMedia}
                onClick={() => void handleSearchMedia()}
              >
                {searchingMedia ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Atualizar mídias e ficha agora
              </Button>

              {onLinkGame && (!preferLinkWhenNoFile || hasFile) && (
                <Button
                  type="button"
                  variant="console"
                  size="lg"
                  onClick={() => {
                    if (closeOnLink) onOpenChange(false);
                    onLinkGame(game);
                  }}
                >
                  <Link2 className="h-4 w-4" />
                  {isMissing ? "Vincular jogo" : "Trocar arquivo"}
                </Button>
              )}

              {onEdit && (
                <Button
                  type="button"
                  variant="console"
                  size="lg"
                  onClick={() => {
                    onOpenChange(false);
                    onEdit();
                  }}
                >
                  <Pencil className="h-4 w-4" />
                  Editar
                </Button>
              )}

              {canUploadToDrive && (
                <Button
                  type="button"
                  variant="console"
                  size="lg"
                  disabled={Boolean(currentUpload?.active)}
                  data-testid="game-info-upload-drive-btn"
                  onClick={() => void handleUploadToDrive()}
                >
                  {currentUpload?.active ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  {currentUpload?.active
                    ? `Enviando… ${currentUpload.pct}%`
                    : "Enviar para o Google Drive"}
                </Button>
              )}

              {hasLocalCopy && Boolean(game.driveFileId) && onRemoveLocalCache && (
                <Button
                  type="button"
                  variant="ghost"
                  size="lg"
                  onClick={() => onRemoveLocalCache(game)}
                  className="text-muted-foreground hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <Trash2 className="h-4 w-4" />
                  Remover cópia do cache local
                </Button>
              )}

              <Button type="button" variant="ghost" size="lg" onClick={() => onOpenChange(false)}>
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </Button>
            </div>

            {currentUpload && (
              <div
                data-testid="game-info-upload-progress"
                className="grid gap-2 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2.5 text-xs"
              >
                {currentUpload.active ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sky-100 tabular-nums">
                        Enviando para o Google Drive… {currentUpload.pct}%
                        {currentUpload.total > 0
                          ? ` (${formatBytes(currentUpload.sent)} / ${formatBytes(currentUpload.total)})`
                          : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => uploadAbortRef.current?.abort()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-sky-200 hover:bg-white/10"
                      >
                        <X className="h-3 w-3" />
                        Cancelar
                      </button>
                    </div>
                    <Progress value={currentUpload.pct} className="h-1.5" />
                  </>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-rose-200">{currentUpload.error}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleUploadToDrive()}
                    >
                      Tentar novamente
                    </Button>
                  </div>
                )}
              </div>
            )}

            {isLargeRom && (canUploadToDrive || isCloudOnly) && (
              <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                Arquivo grande ({formatBytes(game.fileSize ?? game.romSizeBytes ?? 0)} — acima de
                100 MB).{" "}
                {isCloudOnly
                  ? "Use Wi-Fi e confira o espaço livre do navegador/celular antes de baixar."
                  : "O envio para o Google Drive pode demorar dependendo da sua internet."}
              </p>
            )}

            {!isMissing && routingDecision && (
              <div
                data-testid="game-info-routing-banner"
                className="flex flex-col gap-1 rounded-lg border border-white/10 bg-background/40 px-3 py-2 text-[11px] text-muted-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {routingDecision.target === "pc" ? (
                      <Monitor className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                    ) : (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    )}
                    <span className="font-semibold text-foreground">
                      {routingDecision.shortBadge}
                    </span>
                    <span className="text-white/40">·</span>
                    <span className="truncate">{routingDecision.reasonLabel}</span>
                  </div>

                  {routingDecision.canOverride && setGameExecutionOverride && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setGameExecutionOverride(
                            game.id,
                            routingDecision.target === "browser" ? "pc" : "browser",
                          )
                        }
                        className="cursor-pointer font-medium text-brand underline-offset-2 hover:underline"
                      >
                        {routingDecision.target === "browser"
                          ? "Alternar para PC"
                          : "Alternar para Navegador"}
                      </button>
                      {activeGameOverride && (
                        <button
                          type="button"
                          onClick={() => setGameExecutionOverride(game.id, null)}
                          className="cursor-pointer text-white/55 hover:text-white"
                          title="Voltar para decisão automática"
                        >
                          Auto
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {routingDecision.lowPerformanceWarning && (
                  <p className="text-[11px] text-amber-300/90">
                    {routingDecision.lowPerformanceWarning}
                  </p>
                )}
              </div>
            )}

            {mediaFeedback && mediaFeedback.gameId === game.id && (
              <div
                data-testid="game-info-media-feedback"
                className="mt-1 rounded-xl border border-brand/35 bg-background/55 px-3 py-2.5 text-xs"
              >
                <p className="font-semibold text-foreground">{mediaFeedback.summary}</p>
                {mediaFeedback.warning && (
                  <p className="mt-1 text-[11px] text-amber-300">{mediaFeedback.warning}</p>
                )}
                {mediaFeedback.steps.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {mediaFeedback.steps.map((s) => (
                      <span
                        key={`${s.source}-${s.detail}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]",
                          s.hit
                            ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
                            : "border-border bg-background/60 text-muted-foreground",
                        )}
                      >
                        <strong>{s.source}:</strong> {s.detail}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Speedrun Section */}
        <section
          data-testid="game-info-speedrun-section"
          className="mt-4 grid gap-3 border-t border-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Timer className="h-4 w-4 text-brand" />
              <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                Speedrun
              </h3>
              <span
                data-testid="game-info-speedrun-mode"
                className={cn(
                  "rounded-md border px-2 py-0.5 text-[11px] font-semibold",
                  activeSpeedrun?.mode === "rigorous"
                    ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-300"
                    : activeSpeedrun?.mode === "free"
                      ? "border-sky-400/45 bg-sky-500/15 text-sky-200"
                      : "border-border bg-background/60 text-muted-foreground",
                )}
              >
                {activeSpeedrun?.mode === "rigorous"
                  ? "Modo Rigoroso"
                  : activeSpeedrun?.mode === "free"
                    ? "Modo Livre"
                    : "Desativado"}
              </span>
            </div>

            <Button
              type="button"
              size="sm"
              variant="console"
              data-testid="game-info-speedrun-setup-btn"
              onClick={() => setSpeedrunSetupOpen(true)}
            >
              <Timer className="h-3.5 w-3.5" />
              Configurar Speedrun
            </Button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-border/70 bg-background/45 px-3.5 py-2.5">
              <p className="text-[11px] text-muted-foreground">Personal Best (PB)</p>
              <p
                data-testid="game-info-speedrun-pb"
                className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-300"
              >
                {activeSpeedrunCat?.pbTotalMs
                  ? formatSpeedrunTime(activeSpeedrunCat.pbTotalMs)
                  : "—"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Categoria: {activeSpeedrunCat?.name ?? "Any%"}
              </p>
            </div>

            <div className="rounded-xl border border-border/70 bg-background/45 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">Tentativas</p>
                {activeSpeedrunCat && speedrunTotalAttempts > 0 && !confirmResetAttempts && (
                  <button
                    type="button"
                    data-testid="game-info-speedrun-reset-attempts-btn"
                    onClick={() => setConfirmResetAttempts(true)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Zerar tentativas
                  </button>
                )}
              </div>
              <p
                data-testid="game-info-speedrun-attempts"
                className="mt-0.5 font-mono text-lg font-bold tabular-nums text-white"
              >
                {speedrunTotalAttempts}
              </p>
              <p className="text-[11px] tabular-nums text-muted-foreground">
                {speedrunTotalCompleted} {speedrunTotalCompleted === 1 ? "concluída" : "concluídas"}
              </p>
            </div>

            <div className="rounded-xl border border-border/70 bg-background/45 px-3.5 py-2.5">
              <p className="text-[11px] text-muted-foreground">Splits configurados</p>
              <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-white">
                {activeSpeedrunCat?.splits.length ?? 0}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {activeSpeedrunCat?.splits.slice(0, 2).join(" → ") || "Sem splits"}
              </p>
            </div>
          </div>

          {confirmResetAttempts && activeSpeedrunCat && (
            <div
              data-testid="game-info-speedrun-reset-attempts-confirm"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs"
            >
              <span className="text-amber-100">
                Zerar o contador de tentativas em <strong>{activeSpeedrunCat.name}</strong>? Seu PB
                e histórico continuam salvos.
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid="game-info-speedrun-confirm-reset-attempts-btn"
                  onClick={() => {
                    if (isPersistedInLibrary && library?.resetSpeedrunAttempts) {
                      library.resetSpeedrunAttempts(game.id, activeSpeedrunCat.id);
                    } else {
                      handleSaveSpeedrun(
                        resetSpeedrunCategoryAttempts(activeSpeedrun, activeSpeedrunCat.id),
                      );
                    }
                    setConfirmResetAttempts(false);
                    toast.success("Tentativas zeradas.");
                  }}
                >
                  Confirmar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmResetAttempts(false)}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {recentSpeedrunHistory.length > 0 && (
            <div className="space-y-1.5" data-testid="game-info-speedrun-history">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Histórico recente
              </p>
              <div className="space-y-1">
                {recentSpeedrunHistory.map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/40 px-3 py-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                          run.mode === "rigorous"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-sky-500/15 text-sky-200",
                        )}
                      >
                        {run.mode === "rigorous" ? "Rigoroso" : "Livre"}
                      </span>
                      <span className="font-medium text-white">{run.categoryName}</span>
                      {!run.valid && (
                        <span
                          className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300"
                          title={run.invalidationReason}
                        >
                          Invalidada
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums text-white/90">
                      <span>{formatSpeedrunTime(run.totalMs)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Achievements / Challenges Section */}
        <section
          data-testid="game-info-achievements-section"
          className="mt-4 grid gap-3 border-t border-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-brand" />
              <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                Conquistas / Desafios do Jogo
              </h3>
              {totalAchievements > 0 && (
                <span
                  data-testid="achievements-progress-badge"
                  className="rounded-md border border-brand/40 bg-brand/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-brand"
                >
                  {completedAchievements} / {totalAchievements} concluídas
                </span>
              )}
            </div>

            {totalAchievements > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="brand"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => void handleGenerateAchievements("append")}
                >
                  {achievementsBusyMode === "append" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Criar mais conquistas
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="console"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => {
                    if (completedAchievements > 0) {
                      setConfirmAchievementAction("regenerate");
                    } else {
                      void handleGenerateAchievements("generate");
                    }
                  }}
                >
                  {achievementsBusyMode === "generate" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Refazer lista
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="console"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => {
                    setConfirmAchievementAction(null);
                    setManualFormOpen((prev) => !prev);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Manual
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => setConfirmAchievementAction("clear")}
                  className="text-muted-foreground hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir lista
                </Button>
              </div>
            )}
          </div>

          {totalAchievements > 0 && (
            <div className="grid gap-1">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>Progresso neste título</span>
                <span className="font-semibold text-foreground">{achievementProgressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-background/75 ring-1 ring-white/10">
                <div
                  data-testid="achievements-progress-bar"
                  className="h-full rounded-full bg-brand transition-[width] duration-300"
                  style={{ width: `${achievementProgressPct}%` }}
                />
              </div>
            </div>
          )}

          {confirmAchievementAction && (
            <div
              data-testid="achievements-confirm-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2.5 text-xs"
            >
              <span className="text-amber-100">
                {confirmAchievementAction === "regenerate"
                  ? "Refazer a lista substituirá os desafios atuais e o progresso marcado. Deseja continuar?"
                  : "Excluir todas as conquistas e o progresso marcado neste jogo?"}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={confirmAchievementAction === "clear" ? "destructive" : "brand"}
                  onClick={() => {
                    if (confirmAchievementAction === "clear") {
                      handleClearAchievements();
                    } else {
                      void handleGenerateAchievements("generate");
                    }
                  }}
                >
                  {confirmAchievementAction === "clear"
                    ? "Confirmar exclusão"
                    : "Confirmar refazer"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmAchievementAction(null)}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {achievementsError && (
            <div
              data-testid="achievements-error-banner"
              className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {achievementsError}
            </div>
          )}

          {manualFormOpen && (
            <form
              data-testid="achievements-manual-form"
              onSubmit={handleCreateManualAchievement}
              className="grid gap-2.5 rounded-xl border border-brand/35 bg-background/55 p-3"
            >
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px]">
                <label className="grid gap-1 text-[11px] text-muted-foreground">
                  <span>Título da conquista</span>
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Ex.: Mestre da primeira fase"
                    maxLength={140}
                    className="h-9 rounded-lg border border-border bg-background/80 px-2.5 text-xs text-foreground outline-none focus:border-brand"
                  />
                </label>

                <label className="grid gap-1 text-[11px] text-muted-foreground">
                  <span>Dificuldade</span>
                  <select
                    value={manualDifficulty}
                    onChange={(e) => setManualDifficulty(e.target.value as AchievementDifficulty)}
                    className="h-9 rounded-lg border border-border bg-background/80 px-2.5 text-xs text-foreground outline-none focus:border-brand"
                  >
                    <option value="facil">Fácil</option>
                    <option value="media">Média</option>
                    <option value="dificil">Desafiadora</option>
                  </select>
                </label>
              </div>

              <label className="grid gap-1 text-[11px] text-muted-foreground">
                <span>Descrição do objetivo</span>
                <input
                  type="text"
                  value={manualDescription}
                  onChange={(e) => setManualDescription(e.target.value)}
                  placeholder="Descreva o que o jogador precisa fazer para concluir"
                  maxLength={400}
                  className="h-9 rounded-lg border border-border bg-background/80 px-2.5 text-xs text-foreground outline-none focus:border-brand"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setManualFormOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" size="sm" variant="brand">
                  <Plus className="h-3.5 w-3.5" />
                  Salvar conquista
                </Button>
              </div>
            </form>
          )}

          {totalAchievements === 0 ? (
            <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-dashed border-border bg-background/40 px-4 py-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <p className="text-xs font-medium text-foreground">
                  Nenhuma conquista cadastrada para este jogo ainda.
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {achievementsBusyMode === "generate"
                    ? "Pesquisando dados reais do jogo na web e montando desafios equilibrados…"
                    : "Pesquise desafios reais do jogo na internet ou crie os seus manualmente."}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="brand"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => void handleGenerateAchievements("generate")}
                >
                  {achievementsBusyMode === "generate" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {achievementsBusyMode === "generate"
                    ? "Buscando conquistas…"
                    : "Criar lista de conquistas"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="console"
                  disabled={achievementsBusyMode !== null}
                  onClick={() => setManualFormOpen((prev) => !prev)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Criar conquista manual
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid max-h-[34dvh] gap-2 overflow-y-auto pr-1">
              {activeAchievements.map((ach) => {
                const difficultyBadge =
                  ach.difficulty === "facil"
                    ? {
                        label: "Fácil",
                        className: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
                      }
                    : ach.difficulty === "dificil"
                      ? {
                          label: "Desafiadora",
                          className: "border-rose-400/40 bg-rose-500/15 text-rose-300",
                        }
                      : {
                          label: "Média",
                          className: "border-amber-400/40 bg-amber-500/15 text-amber-300",
                        };

                const categoryLabel =
                  ach.category === "progressao"
                    ? "Progressão"
                    : ach.category === "exploracao"
                      ? "Exploração"
                      : ach.category === "habilidade"
                        ? "Habilidade"
                        : ach.category === "colecao"
                          ? "Coleção"
                          : null;

                return (
                  <div
                    key={ach.id}
                    data-testid={`achievement-row-${ach.id}`}
                    className={cn(
                      "flex items-start gap-2 rounded-xl border p-2.5 transition-colors",
                      ach.completed
                        ? "border-emerald-400/45 bg-emerald-500/10"
                        : "border-border bg-background/50 hover:border-border/85",
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={ach.completed}
                      aria-label={`Marcar conquista ${ach.title}`}
                      onClick={() => handleToggleAchievement(ach.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg p-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                          ach.completed
                            ? "border-emerald-400 bg-emerald-500 text-slate-950"
                            : "border-white/25 bg-background/70 text-transparent",
                        )}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "font-display text-sm font-semibold",
                              ach.completed
                                ? "text-emerald-200 line-through decoration-emerald-400/70"
                                : "text-foreground",
                            )}
                          >
                            {ach.title}
                          </span>
                          <span
                            className={cn(
                              "rounded-md border px-1.5 py-0.5 text-[10px] font-semibold",
                              difficultyBadge.className,
                            )}
                          >
                            {difficultyBadge.label}
                          </span>
                          {categoryLabel && (
                            <span className="rounded-md border border-white/10 bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {categoryLabel}
                            </span>
                          )}
                          {ach.source === "custom" && (
                            <span className="rounded-md border border-brand/35 bg-brand/15 px-1.5 py-0.5 text-[10px] text-brand">
                              Manual
                            </span>
                          )}
                        </div>
                        {ach.description && (
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {ach.description}
                          </p>
                        )}
                      </div>
                    </button>

                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Excluir conquista ${ach.title}`}
                      title="Excluir conquista"
                      onClick={() => handleRemoveAchievement(ach.id)}
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:bg-rose-500/15 hover:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          {activeAchievementSources.length > 0 && (
            <div
              data-testid="achievements-sources"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/10 bg-background/35 px-3 py-2 text-[11px] text-muted-foreground"
            >
              <span className="font-medium text-foreground/80">Fontes consultadas:</span>
              {activeAchievementSources.map((src) => {
                const safeHref = sanitizeHttpUrl(src.url);
                if (!safeHref) return null;
                let hostLabel = safeHref;
                try {
                  hostLabel = new URL(safeHref).hostname.replace(/^www\./, "");
                } catch {
                  // Keep fallback label.
                }
                const displayTitle = src.title?.trim() || hostLabel;
                return (
                  <a
                    key={safeHref}
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-brand underline-offset-2 hover:underline"
                  >
                    <span className="max-w-[220px] truncate">{displayTitle}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                );
              })}
            </div>
          )}
        </section>

        {/* Variants Section */}
        <section className="mt-4 grid gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-brand" />
              <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                Versões disponíveis no .dat
              </h3>
              {variantResolution.variants.length > 0 && (
                <span className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                  {variantResolution.variants.length}{" "}
                  {variantResolution.variants.length === 1 ? "versão" : "versões"}
                </span>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">
              Base: {formatVerifiedSourceLabel(game.verifiedSource ?? verifiedSource)}
            </span>
          </div>

          {variantResolution.variants.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-background/40 px-4 py-5 text-center text-xs text-muted-foreground">
              Nenhuma variante agrupada encontrada no catálogo `.dat` para este título. Baixe ou
              importe o `.dat` oficial na aba <strong>Coleção completa</strong> para listar todas as
              regiões e revisões.
            </div>
          ) : (
            <div className="grid max-h-[34dvh] gap-2 overflow-y-auto pr-1">
              {variantResolution.variants.map(({ variant, isPrincipal, status, linkedRom }) => (
                <div
                  key={`${variant.name}-${variant.crc32 ?? ""}-${variant.sha1 ?? ""}`}
                  className={cn(
                    "flex flex-col gap-2.5 rounded-xl border p-3 transition-colors sm:flex-row sm:items-center sm:justify-between",
                    isPrincipal
                      ? "border-brand/70 bg-brand/10"
                      : "border-border bg-background/50 hover:border-border/80",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-display text-sm font-semibold text-foreground">
                        {variant.name}
                      </span>

                      {isPrincipal && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-brand/60 bg-brand/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand">
                          <Sparkles className="h-3 w-3" />
                          Principal
                        </span>
                      )}

                      {status === "verified" ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          Verificada
                        </span>
                      ) : status === "available" ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-sky-400/45 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Disponível
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md border border-border bg-background/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                          Sem arquivo
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Globe className="h-3 w-3 text-brand/80" />
                        {variant.region !== "Unknown" ? variant.region : "Região não marcada"}
                      </span>
                      {variant.revision && (
                        <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-foreground/85">
                          {variant.revision}
                        </span>
                      )}
                      {variant.releaseTypes && variant.releaseTypes.some((t) => t !== "Retail") && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                          {variant.releaseTypes.join(" / ")}
                        </span>
                      )}
                      {variant.crc32 && <span>CRC32 {variant.crc32.toUpperCase()}</span>}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="brand"
                      onClick={() => handlePlaySpecificVariant(variant, linkedRom)}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Jogar esta versão
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant={isPrincipal ? "secondary" : "console"}
                      disabled={isPrincipal || !variantResolution.groupKey}
                      onClick={() => {
                        if (!variantResolution.groupKey) return;
                        onSetPrincipalVariant(variantResolution.groupKey, variant);
                      }}
                    >
                      {isPrincipal ? "Principal atual" : "Definir como principal"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {onOpenInConsole && (
          <div className="mt-2 flex items-center justify-between gap-3 border-t border-border/70 pt-3">
            <span className="text-xs text-muted-foreground">
              Plataforma: <strong className="text-foreground/85">{system.name}</strong>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onOpenInConsole(game);
              }}
              className="gap-1.5 text-xs text-white/70 hover:text-white"
            >
              <span>Abrir no console</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </DialogContent>

      <SpeedrunSetupModal
        open={speedrunSetupOpen}
        onOpenChange={setSpeedrunSetupOpen}
        gameTitle={game.title}
        speedrunData={activeSpeedrun}
        speedrunConfig={speedrunConfig}
        onSaveGameSpeedrun={handleSaveSpeedrun}
        onUpdateSpeedrunConfig={(patch) => updateSpeedrunConfig?.(patch)}
      />
    </Dialog>
  );
}
