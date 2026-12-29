import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Database,
  Download,
  FileUp,
  FolderSearch,
  Gamepad2,
  Globe,
  HardDrive,
  Info,
  Link2,
  Loader2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Clock } from "@/components/nexo/Clock";
import { ConnectRomsModal } from "@/components/nexo/ConnectRomsModal";
import { ConsoleBackground } from "@/components/nexo/ConsoleBackground";
import { TourHelpButton, useOptionalContextualTour } from "@/components/nexo/ContextualTour";
import { EmbeddedWebPlayer } from "@/components/nexo/EmbeddedWebPlayer";
import { EmulatorConfigDialog } from "@/components/nexo/EmulatorConfigTab";
import { HeaderDriveButton } from "@/components/nexo/HeaderDriveButton";
import { GameCoverTile } from "@/components/nexo/GameCoverTile";
import { GameDialog } from "@/components/nexo/GameDialog";
import { GameGallery, type GameGalleryStepCommand } from "@/components/nexo/GameGallery";
import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { ControlsDialog } from "@/components/nexo/HomeModals";
import { LaunchOverlay } from "@/components/nexo/LaunchOverlay";
import { LetterJumpPopover } from "@/components/nexo/LetterJumpPopover";
import { Logo } from "@/components/nexo/Logo";
import {
  RomFolderScanDialog,
  type RomFolderScanModalState,
} from "@/components/nexo/RomFolderScanDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { computeCoverBoxSize, getCoverTemplate } from "@/data/cover-templates";
import { getDatSource } from "@/data/dat-sources";
import { getEmulatorForSystem } from "@/data/emulators";
import { buildLibretroArtUrls } from "@/data/seed-art";
import { CATEGORIES, getSystem } from "@/data/systems";
import {
  getDesktopCompanionContract,
  getWebCoreSpec,
  isDesktopOnlySystem,
  isWebPlayableSystem,
} from "@/data/web-cores";
import { useControls } from "@/hooks/use-controls";
import { scanFolderViaAgent, useDesktopAgent } from "@/lib/agent-client";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { useDatCatalog } from "@/lib/dat-catalog";
import { cleanGameDisplayTitle } from "@/lib/dat-parser";
import { getOrBuildDatIndexes } from "@/lib/dat-storage";
import { formatBytes, getDesktopBridge, type PickedFile } from "@/lib/desktop-bridge";
import { useEmulatorManager } from "@/lib/emulator-manager";
import { useEnrichment, type EnrichmentActivityItem } from "@/lib/enrichment-orchestrator";
import {
  decideLaunchRoute,
  normalizeExecutionMode,
  readBrowserHardwareProfile,
  readSystemFpsAverage,
} from "@/lib/launch-router";
import { useLibrary } from "@/lib/library";
import {
  buildEnricherCacheKey,
  countSystemMissingMediaStats,
  type EnrichedMetadataPatch,
} from "@/lib/media-enricher";
import {
  REGION_RELEASE_FILTERS,
  buildCollectionGames,
  fileBaseName,
  filterGamesCombined,
  hasRomFile,
  isCloudOnlyGame,
  type Game,
  type GameSource,
  type LibraryFilter,
  type RegionReleaseFilterId,
  type ScannedRomBatchMutation,
} from "@/lib/library-core";
import { resolveDeepLinkTarget } from "@/lib/recommendations";
import {
  TYPE_AHEAD_BADGE_MS,
  buildLetterIndex,
  getInitialLetterBucket,
  resolveTypeAheadJump,
  stepAvailableLetterBucket,
  type LetterBucket,
} from "@/lib/letter-index";
import { usePreferences } from "@/lib/preferences";
import {
  FAST_CRC32_MAX_BYTES,
  buildBatchGamePatchOrDraft,
  filterAndDeduplicateScannedFiles,
  getAllowedRomExtensions,
  matchScannedFilesToLibraryAndDat,
  type FolderScanMatchSummary,
  type ScannedFileWithHash,
  type ScannedRawFile,
} from "@/lib/rom-folder-scan";
import { cn } from "@/lib/utils";

const FILTER_TABS: { id: LibraryFilter; label: string }[] = [
  { id: "available", label: "Disponíveis" },
  { id: "collection", label: "Coleção completa" },
  { id: "favorites", label: "Favoritos" },
  { id: "hacks", label: "Hacks" },
];

type FocusZone = "covers" | "letter" | "tabs" | "regions";

const BATCH_SIZE = 80;
const SHELF_OFFSETS = [-3, -2, -1, 0, 1, 2, 3] as const;

const SOURCE_LABELS: Record<string, string> = {
  libretro: "Libretro",
  wikipedia: "Wikipedia",
  igdb: "IGDB",
  thegamesdb: "TheGamesDB",
  screenscraper: "ScreenScraper",
};

function formatEtaRemaining(pending: number, gamesPerSecond: number): string {
  if (pending <= 0 || gamesPerSecond <= 0) return "—";
  const sec = Math.ceil(pending / gamesPerSecond);
  if (sec < 10) return "< 10 s";
  if (sec < 60) return `~${sec} s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `~${min} min ${rem} s` : `~${min} min`;
}

function formatActivitySummary(item: EnrichmentActivityItem): string {
  const hitParts = item.sourceLogs
    .filter((l) => l.status === "hit" && l.fieldsAdded.length > 0)
    .map((l) => {
      const label = SOURCE_LABELS[l.source] ?? l.source;
      return `${l.fieldsAdded.join(", ")} (${label})`;
    });
  if (hitParts.length > 0) return hitParts.join(" · ");
  if (item.fieldsAdded.length > 0) return item.fieldsAdded.join(", ");
  return item.fromCache ? "cache local" : "sem novidades";
}

export const Route = createFileRoute("/sistema/$systemId")({
  validateSearch: (search: Record<string, unknown>): { game?: string | undefined } => ({
    game:
      typeof search["game"] === "string" && search["game"].trim().length > 0
        ? search["game"]
        : undefined,
  }),
  loader: ({ params }) => {
    const system = getSystem(params.systemId);
    if (!system) throw notFound();
    return { systemName: system.name, year: system.year };
  },
  head: ({ loaderData }) => {
    const name = loaderData ? `${loaderData.systemName} (${loaderData.year})` : "Console";
    return {
      meta: [
        { title: `${name} — SAUDADES` },
        { name: "description", content: `Sua biblioteca de jogos de ${name} no SAUDADES.` },
        { property: "og:title", content: `${name} — SAUDADES` },
        { property: "og:description", content: `Sua biblioteca de jogos de ${name} no SAUDADES.` },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: SystemPage,
});

function SystemPage() {
  const { systemId } = Route.useParams();
  const { game: deepLinkGameId } = Route.useSearch();
  const system = getSystem(systemId)!;
  const navigate = useNavigate();
  const lib = useLibrary();
  const { settings, recordVisitedSystem, upsertPcLocalFolder } = usePreferences();
  const emuMgr = useEmulatorManager();
  const cloud = useCloudSync();
  const dat = useDatCatalog();
  const enrichment = useEnrichment();
  const bridge = useMemo(() => getDesktopBridge(), []);
  const agent = useDesktopAgent(!bridge.isElectron);

  const emulator = useMemo(() => getEmulatorForSystem(systemId), [systemId]);
  const emulatorUpdate = emulator ? emuMgr.updates[emulator.id] : undefined;
  const emulatorDownload = emulator ? emuMgr.activeDownloads[emulator.id] : undefined;
  const datSummary = dat.summaries[systemId];
  const datLoading = Boolean(dat.loadingSystemIds[systemId]);
  const datSpec = useMemo(() => getDatSource(systemId), [systemId]);

  const [filter, setFilter] = useState<LibraryFilter>("available");
  const [regionFilter, setRegionFilter] = useState<RegionReleaseFilterId>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(BATCH_SIZE);
  const [index, setIndex] = useState(0);
  const [dialog, setDialog] = useState<"add" | "edit" | "link" | null>(null);
  const [scanModal, setScanModal] = useState<RomFolderScanModalState>({ step: "closed" });
  const [connectRomsOpen, setConnectRomsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [regionPopoverOpen, setRegionPopoverOpen] = useState(false);
  const [mobileRegionPopoverOpen, setMobileRegionPopoverOpen] = useState(false);
  const [letterPopoverOpen, setLetterPopoverOpen] = useState(false);
  const [mobileLetterPopoverOpen, setMobileLetterPopoverOpen] = useState(false);
  const [typeAheadBadge, setTypeAheadBadge] = useState<string | null>(null);
  const [emuConfigOpen, setEmuConfigOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const tour = useOptionalContextualTour();
  const [launching, setLaunching] = useState<Game | null>(null);
  const [launchingViaAgent, setLaunchingViaAgent] = useState(false);
  const [fpsRevision, setFpsRevision] = useState(0);
  const [webPlayerSession, setWebPlayerSession] = useState<{
    game: Game;
    romBytes: Uint8Array;
    romFileName: string;
  } | null>(null);
  const [driveDownloadState, setDriveDownloadState] = useState<{
    game: Game;
    pct: number;
    received: number;
    total: number;
    error?: string | undefined;
  } | null>(null);
  const driveDownloadSessionRef = useRef(0);
  const driveDownloadAbortRef = useRef<AbortController | null>(null);
  const [desktopRequiredGame, setDesktopRequiredGame] = useState<Game | null>(null);
  const [focusZone, setFocusZone] = useState<FocusZone>("covers");
  const [galleryFullscreenOpen, setGalleryFullscreenOpen] = useState(false);
  const [galleryStep, setGalleryStep] = useState<GameGalleryStepCommand>({ seq: 0, delta: 1 });
  const [shelfSize, setShelfSize] = useState<{ width: number; height: number }>({
    width: 320,
    height: 640,
  });
  const scanSessionRef = useRef(0);
  const pointerInCoversOrLetterRef = useRef(false);
  const typeAheadStateRef = useRef({ buffer: "", lastAt: 0 });
  const typeAheadTimerRef = useRef<number | null>(null);
  const [missingMediaMap, setMissingMediaMap] = useState<Record<string, EnrichedMetadataPatch>>({});
  const [includeQuotaSources, setIncludeQuotaSources] = useState(false);
  const [completeMediaMenuOpen, setCompleteMediaMenuOpen] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);

  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const datImportInputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastSearchInputAtRef = useRef(0);
  const arcRef = useRef<HTMLDivElement | null>(null);
  const wheelAccRef = useRef(0);
  const wheelLastStepRef = useRef(0);
  const dragStateRef = useRef<{ active: boolean; startY: number; accY: number; dragged: boolean }>({
    active: false,
    startY: 0,
    accY: 0,
    dragged: false,
  });

  const appliedDeepLinkRef = useRef<string>("");
  const pendingSelectGameIdRef = useRef<string | null>(null);

  useEffect(() => {
    appliedDeepLinkRef.current = "";
    pendingSelectGameIdRef.current = null;
    setIndex(0);
    setFilter(deepLinkGameId?.startsWith("dat-missing-") ? "collection" : "available");
    setRegionFilter("all");
    setSearchQuery("");
    setVisibleLimit(BATCH_SIZE);
    setInfoOpen(false);
    setGalleryFullscreenOpen(false);
    setEmuConfigOpen(false);
    setControlsOpen(false);
    setRegionPopoverOpen(false);
    setMobileRegionPopoverOpen(false);
    setLetterPopoverOpen(false);
    setMobileLetterPopoverOpen(false);
    setTypeAheadBadge(null);
    typeAheadStateRef.current = { buffer: "", lastAt: 0 };
    if (typeAheadTimerRef.current !== null) {
      window.clearTimeout(typeAheadTimerRef.current);
      typeAheadTimerRef.current = null;
    }
    setScanModal({ step: "closed" });
    setConnectRomsOpen(false);
    setWebPlayerSession(null);
    setDriveDownloadState(null);
    setDesktopRequiredGame(null);
    driveDownloadSessionRef.current += 1;
    scanSessionRef.current += 1;
    setFocusZone("covers");
    lib.setLastSystemId(systemId);
    recordVisitedSystem(systemId);
    void dat.ensureCatalogLoaded(systemId);
    void enrichment.hydrateSystemFromCache(systemId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [systemId, deepLinkGameId]);

  useEffect(() => {
    return () => {
      if (typeAheadTimerRef.current !== null) {
        window.clearTimeout(typeAheadTimerRef.current);
      }
    };
  }, []);

  const datEntries = dat.getCatalogEntries(systemId);

  const {
    items: rawList,
    stats: collectionStats,
    regionCounts,
  } = useMemo(
    () =>
      filterGamesCombined(lib.games, systemId, {
        tab: filter,
        regionFilter,
        searchQuery,
        datEntries,
        use1G1R: settings.catalog1G1R,
        preferredVariants: lib.preferredVariants,
        resolveArt: (officialName) => buildLibretroArtUrls(systemId, officialName),
      }),
    [
      lib.games,
      lib.preferredVariants,
      systemId,
      filter,
      regionFilter,
      searchQuery,
      datEntries,
      settings.catalog1G1R,
    ],
  );

  const list = useMemo(() => {
    const hasLocalOverride = Object.keys(missingMediaMap).length > 0;
    const hasGlobalOverlay = Object.keys(enrichment.missingOverlayMap).length > 0;
    const hasCacheOverlay = Object.keys(enrichment.cacheOverlayByKey).length > 0;
    if (!hasLocalOverride && !hasGlobalOverlay && !hasCacheOverlay) return rawList;
    return rawList.map((g) => {
      const isMissingEntry = g.availability === "missing" || g.id.startsWith("dat-missing-");
      const cacheKey =
        isMissingEntry && hasCacheOverlay
          ? buildEnricherCacheKey({
              systemId: g.systemId,
              crc32: g.crc32,
              sha1: g.sha1,
              datGroupKey: g.datGroupKey,
              officialName: g.officialName,
              title: g.title,
            })
          : "";
      const cacheOv = cacheKey ? enrichment.cacheOverlayByKey[cacheKey] : undefined;
      const globalOv = isMissingEntry ? enrichment.missingOverlayMap[g.id] : undefined;
      const localOv = missingMediaMap[g.id];
      if (!cacheOv && !globalOv && !localOv) return g;

      const mergedShots =
        localOv?.screenshots && localOv.screenshots.some(Boolean)
          ? localOv.screenshots
          : globalOv?.screenshots && globalOv.screenshots.some(Boolean)
            ? globalOv.screenshots
            : cacheOv?.screenshots && cacheOv.screenshots.some(Boolean)
              ? cacheOv.screenshots
              : g.screenshots;

      return {
        ...g,
        ...(cacheOv ?? {}),
        ...(globalOv ?? {}),
        ...(localOv ?? {}),
        coverUrl: localOv?.coverUrl || globalOv?.coverUrl || cacheOv?.coverUrl || g.coverUrl,
        mediaUrl: localOv?.mediaUrl || globalOv?.mediaUrl || cacheOv?.mediaUrl || g.mediaUrl,
        screenshots: mergedShots,
      };
    });
  }, [rawList, missingMediaMap, enrichment.missingOverlayMap, enrichment.cacheOverlayByKey]);

  const visibleRegionFilters = useMemo(
    () => REGION_RELEASE_FILTERS.filter((opt) => opt.id === "all" || regionCounts[opt.id] > 0),
    [regionCounts],
  );

  useEffect(() => {
    if (regionFilter !== "all" && regionCounts[regionFilter] === 0) {
      setRegionFilter("all");
    }
  }, [regionFilter, regionCounts]);

  useEffect(() => {
    setVisibleLimit(BATCH_SIZE);
    setIndex(0);
    setLetterPopoverOpen(false);
    setMobileLetterPopoverOpen(false);
    typeAheadStateRef.current = { buffer: "", lastAt: 0 };
    setTypeAheadBadge(null);
  }, [filter, regionFilter, searchQuery, systemId]);

  useEffect(() => {
    if (!deepLinkGameId) return;
    const targetKey = `${systemId}::${deepLinkGameId}`;
    if (appliedDeepLinkRef.current === targetKey) return;

    const collectionGames =
      filter === "collection"
        ? rawList
        : buildCollectionGames(lib.games, systemId, datEntries, {
            use1G1R: settings.catalog1G1R,
            preferredVariants: lib.preferredVariants,
          }).items;

    const resolution = resolveDeepLinkTarget({
      targetGameId: deepLinkGameId,
      currentFilter: filter,
      currentList: list,
      collectionGames,
    });

    if (resolution.status === "switch-filter" && resolution.nextFilter) {
      setFilter(resolution.nextFilter);
      setRegionFilter("all");
      setSearchQuery("");
      return;
    }

    if (resolution.status === "resolved" && resolution.index !== undefined) {
      appliedDeepLinkRef.current = targetKey;
      const targetIdx = resolution.index;
      setVisibleLimit((prev) => Math.max(prev, targetIdx + 20));
      setIndex(targetIdx);
      setFocusZone("covers");
    }
  }, [
    deepLinkGameId,
    systemId,
    filter,
    list,
    rawList,
    lib.games,
    lib.preferredVariants,
    datEntries,
    settings.catalog1G1R,
  ]);

  useEffect(() => {
    const pendingId = pendingSelectGameIdRef.current;
    if (!pendingId) return;
    const idx = list.findIndex((g) => g.id === pendingId);
    if (idx < 0) return;
    pendingSelectGameIdRef.current = null;
    setVisibleLimit((prev) => Math.max(prev, idx + 20));
    setIndex(idx);
    setFocusZone("covers");
  }, [list]);

  const safeIndex = Math.min(index, Math.max(0, list.length - 1));
  const current = list[safeIndex];
  const isMissingCurrent = current?.availability === "missing";
  const isCloudOnlyCurrent = Boolean(current && isCloudOnlyGame(current));
  const visibleList = useMemo(() => list.slice(0, visibleLimit), [list, visibleLimit]);
  const letterIndex = useMemo(() => buildLetterIndex(list), [list]);
  const activeLetterBucket: LetterBucket = current ? getInitialLetterBucket(current.title) : "#";

  useEffect(() => {
    if (safeIndex >= visibleLimit - 5 && visibleLimit < list.length) {
      setVisibleLimit((prev) => Math.min(list.length, Math.max(prev + BATCH_SIZE, safeIndex + 20)));
    }
  }, [safeIndex, visibleLimit, list.length]);

  useEffect(() => {
    rows.current[safeIndex]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [safeIndex]);

  const enrichmentSourcesReady = enrichment.sourcesStatusReady;
  const requestPriorityOne = enrichment.requestPriorityOne;
  const queueSystemCatalog = enrichment.queueSystemCatalog;

  // Priority 1: enrich currently selected game (plus visible shelf neighbors at P2) after ~450ms idle
  useEffect(() => {
    if (!current || !settings.autoEnrichMetadata || !enrichmentSourcesReady || launching) {
      return;
    }
    const timer = window.setTimeout(() => {
      const neighbors = list.slice(Math.max(0, safeIndex - 3), safeIndex + 4);
      requestPriorityOne(current, neighbors);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    current,
    list,
    safeIndex,
    settings.autoEnrichMetadata,
    enrichmentSourcesReady,
    launching,
    requestPriorityOne,
  ]);

  // Priority 3: enqueue missing .dat catalog entries around the active viewport + top of list
  useEffect(() => {
    if (!settings.autoEnrichMetadata || !enrichmentSourcesReady || list.length === 0) {
      return;
    }
    const missingNearViewport: Game[] = [];
    const seen = new Set<string>();
    const pushIfMissing = (g: Game | undefined) => {
      if (!g || g.availability !== "missing" || seen.has(g.id)) return;
      seen.add(g.id);
      missingNearViewport.push(g);
    };
    const start = Math.max(0, safeIndex - 6);
    const end = Math.min(list.length, safeIndex + 24);
    for (let i = start; i < end; i += 1) pushIfMissing(list[i]);
    for (let i = 0; i < Math.min(list.length, 30); i += 1) pushIfMissing(list[i]);

    if (missingNearViewport.length > 0) {
      queueSystemCatalog(systemId, missingNearViewport);
    }
  }, [
    list,
    safeIndex,
    systemId,
    settings.autoEnrichMetadata,
    enrichmentSourcesReady,
    queueSystemCatalog,
  ]);

  const sysProgress = enrichment.systemProgressBySystem[systemId];

  const missingMediaCounts = useMemo(
    () =>
      countSystemMissingMediaStats({
        systemId,
        libraryGames: lib.games,
        datEntries,
        cacheOverlayByKey: enrichment.cacheOverlayByKey,
        sourcesStatus: enrichment.sourcesStatus,
        hasScreenScraperAccount: Boolean(
          settings.screenScraper.username.trim() && settings.screenScraper.password,
        ),
      }),
    [
      systemId,
      lib.games,
      datEntries,
      enrichment.cacheOverlayByKey,
      enrichment.sourcesStatus,
      settings.screenScraper.username,
      settings.screenScraper.password,
    ],
  );

  const activeCurrentTask = current
    ? enrichment.activeTasks.find((t) => t.gameId === current.id)
    : undefined;
  const currentEnrichingLabel = activeCurrentTask
    ? `Buscando prints e ficha (${activeCurrentTask.stageLabel})…`
    : undefined;

  const handleCompleteSystemMedia = useCallback(
    async (opts: { scope: "owned-only" | "full-catalog"; includeQuotaLimitedSources: boolean }) => {
      const result = await enrichment.completeSystemMediaNow(systemId, list, opts);
      if (result.enqueued === 0) {
        toast("Catálogo já completo", {
          description:
            opts.scope === "owned-only"
              ? "Seus jogos disponíveis deste console já estão completos."
              : "Os itens deste console já possuem mídias e ficha preenchidas.",
        });
        return;
      }
      const modeTitle =
        opts.scope === "owned-only"
          ? "Completando mídias dos seus jogos"
          : opts.includeQuotaLimitedSources
            ? "Completando catálogo inteiro (com ScreenScraper e TheGamesDB)"
            : "Completando catálogo em segundo plano";
      toast(modeTitle, {
        description: `${result.enqueued.toLocaleString("pt-BR")} ${result.enqueued === 1 ? "jogo na fila" : "jogos na fila"} para ${system.name}.`,
      });
    },
    [enrichment, list, system.name, systemId],
  );

  const back = useCallback(() => navigate({ to: "/" }), [navigate]);

  const webCoreSpec = useMemo(() => getWebCoreSpec(system.id), [system.id]);
  const desktopCompanion = useMemo(() => getDesktopCompanionContract(), []);
  const isPcExclusiveSystem =
    isDesktopOnlySystem(system.id) && !bridge.isElectron && !agent.connected;
  const currentRoutingDecision = useMemo(() => {
    if (!current) return null;
    const measuredSystemFps = fpsRevision >= 0 ? readSystemFpsAverage(system.id) : null;
    const executionMode = normalizeExecutionMode(
      settings?.executionMode,
      settings?.preferPcAgentForWebGames,
    );
    const hw = readBrowserHardwareProfile();
    return decideLaunchRoute({
      game: current,
      executionMode,
      agentConnected: agent.readyToExecute,
      isElectron: bridge.isElectron,
      overrideTarget: settings?.gameExecutionOverrides?.[current.id],
      measuredSystemFps,
      hardwareThreads: hw.hardwareThreads,
      deviceMemoryGb: hw.deviceMemoryGb,
    });
  }, [
    agent.readyToExecute,
    bridge.isElectron,
    current,
    fpsRevision,
    settings?.executionMode,
    settings?.gameExecutionOverrides,
    settings?.preferPcAgentForWebGames,
    system.id,
  ]);

  const openWebPlayerForGame = useCallback(
    async (target: Game) => {
      if (target.availability === "missing" || !hasRomFile(target)) {
        setLaunchingViaAgent(false);
        setLaunching(target);
        return;
      }

      const localPath = target.localRomPath ?? target.romPath;
      const romFileName = target.romFileName || fileBaseName(localPath) || `${target.id}.rom`;

      try {
        let romBytes = bridge.readCachedRomBytes
          ? await bridge.readCachedRomBytes({ gameId: target.id, localPath })
          : null;

        if (!romBytes && target.driveFileId && cloud.downloadDriveRomToCache) {
          const dlId = ++driveDownloadSessionRef.current;
          driveDownloadAbortRef.current?.abort();
          const controller = new AbortController();
          driveDownloadAbortRef.current = controller;
          setDriveDownloadState({
            game: target,
            pct: 5,
            received: 0,
            total: target.fileSize ?? target.romSizeBytes ?? 0,
          });
          const cached = await cloud.downloadDriveRomToCache(
            target,
            (pct, received, total) => {
              if (driveDownloadSessionRef.current !== dlId) return;
              setDriveDownloadState({ game: target, pct, received, total });
            },
            controller.signal,
          );
          if (driveDownloadSessionRef.current !== dlId) return;
          if (driveDownloadAbortRef.current === controller) {
            driveDownloadAbortRef.current = null;
          }
          setDriveDownloadState(null);
          romBytes = bridge.readCachedRomBytes
            ? await bridge.readCachedRomBytes({ gameId: target.id, localPath: cached.localPath })
            : await bridge.readLocalFileBytes(cached.localPath);
        } else if (!romBytes && target.romUrl) {
          const dlId = ++driveDownloadSessionRef.current;
          driveDownloadAbortRef.current?.abort();
          const controller = new AbortController();
          driveDownloadAbortRef.current = controller;
          setDriveDownloadState({
            game: target,
            pct: 15,
            received: 0,
            total: target.romSizeBytes ?? 0,
          });
          const res = await fetch(target.romUrl, { signal: controller.signal });
          if (!res.ok) {
            throw new Error(`Falha ao baixar ROM (${res.status}).`);
          }
          const downloaded = new Uint8Array(await res.arrayBuffer());
          if (driveDownloadSessionRef.current !== dlId) return;
          const cached = await (bridge.writeCachedRomBytesStrict ?? bridge.writeCachedRomBytes)({
            gameId: target.id,
            systemId: system.id,
            title: target.title,
            fileName: romFileName,
            bytes: downloaded,
            cacheLimitBytes:
              settings.cacheLimitGb === null ? null : settings.cacheLimitGb * 1024 ** 3,
          });
          if (driveDownloadAbortRef.current === controller) {
            driveDownloadAbortRef.current = null;
          }
          lib.setGameFields(target.id, {
            localRomPath: cached.localPath,
            romPath: cached.localPath,
            source: target.driveFileId ? "both" : "local",
            fileSize: cached.bytes,
          });
          setDriveDownloadState(null);
          romBytes = downloaded;
        }

        if (!romBytes || romBytes.byteLength === 0) {
          toast("Arquivo ROM indisponível neste navegador", {
            description: "Selecione o arquivo novamente ou sincronize via Google Drive.",
          });
          void linkOrReplaceRom(target);
          return;
        }

        if (cloud.ensureBiosAvailable) {
          void cloud.ensureBiosAvailable(system.id).catch(() => {
            // Optional BIOS download failure does not block classic cores that work with HLE.
          });
        }

        setWebPlayerSession({
          game: target,
          romBytes,
          romFileName,
        });
      } catch (err) {
        driveDownloadAbortRef.current = null;
        if (err instanceof DOMException && err.name === "AbortError") {
          setDriveDownloadState(null);
          return;
        }
        const message =
          err instanceof Error ? err.message : "Erro ao carregar ROM para execução no navegador.";
        if (target.driveFileId || target.romUrl) {
          setDriveDownloadState({
            game: target,
            pct: 0,
            received: 0,
            total: target.fileSize ?? target.romSizeBytes ?? 0,
            error: message,
          });
        } else {
          setDriveDownloadState(null);
        }
        toast.error("Não foi possível preparar a ROM", {
          description: message,
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bridge, cloud, lib, settings.cacheLimitGb, system.id],
  );

  const launchGameTarget = useCallback(
    async (target: Game) => {
      const executionMode = normalizeExecutionMode(
        settings?.executionMode,
        settings?.preferPcAgentForWebGames,
      );
      const hw = readBrowserHardwareProfile();
      const measuredSystemFps = readSystemFpsAverage(system.id);
      const overrideTarget = settings?.gameExecutionOverrides?.[target.id];
      let decision = decideLaunchRoute({
        game: target,
        executionMode,
        agentConnected: agent.readyToExecute,
        isElectron: bridge.isElectron,
        overrideTarget,
        measuredSystemFps,
        hardwareThreads: hw.hardwareThreads,
        deviceMemoryGb: hw.deviceMemoryGb,
      });

      if (!bridge.isElectron && decision.target === "pc" && agent.readyToExecute && agent.refresh) {
        const liveSnap = await agent.refresh({
          preferredPortOnly: true,
          timeoutMs: 900,
        });
        if (liveSnap && !(liveSnap.connected && liveSnap.paired)) {
          decision = decideLaunchRoute({
            game: target,
            executionMode,
            agentConnected: false,
            isElectron: false,
            overrideTarget,
            measuredSystemFps,
            hardwareThreads: hw.hardwareThreads,
            deviceMemoryGb: hw.deviceMemoryGb,
          });
        }
      }

      if (decision.requiresAgentDialog) {
        setDesktopRequiredGame(target);
        void agent.refresh?.({ force: true });
        return;
      }

      if (decision.target === "pc") {
        setLaunchingViaAgent(!bridge.isElectron);
        setLaunching(target);
        return;
      }

      if (target.availability === "missing" || !hasRomFile(target)) {
        setLaunchingViaAgent(false);
        setLaunching(target);
        return;
      }

      if (decision.lowPerformanceWarning) {
        toast(decision.lowPerformanceWarning);
      }

      await openWebPlayerForGame(target);
    },
    [
      agent,
      bridge.isElectron,
      openWebPlayerForGame,
      settings?.executionMode,
      settings?.gameExecutionOverrides,
      settings?.preferPcAgentForWebGames,
      system.id,
    ],
  );

  const launch = useCallback(() => {
    if (!current) return;
    void launchGameTarget(current);
  }, [current, launchGameTarget]);

  const toggleFavoriteGame = useCallback(
    (target: Game) => {
      if (target.availability === "missing") return;
      lib.favorite(target.id);
      toast(target.favorite ? "Removido dos favoritos" : "Adicionado aos favoritos", {
        description: target.title,
      });
    },
    [lib],
  );

  const fav = useCallback(() => {
    if (!current || current.availability === "missing") return;
    toggleFavoriteGame(current);
  }, [current, toggleFavoriteGame]);

  const cycleFilter = useCallback(
    (delta: number) => {
      const pos = FILTER_TABS.findIndex((t) => t.id === filter);
      const next = FILTER_TABS[(pos + delta + FILTER_TABS.length) % FILTER_TABS.length]!;
      setFilter(next.id);
    },
    [filter],
  );

  const cycleRegionFilter = useCallback(
    (delta: number) => {
      if (visibleRegionFilters.length <= 1) return;
      const pos = visibleRegionFilters.findIndex((t) => t.id === regionFilter);
      const currentPos = pos >= 0 ? pos : 0;
      const next =
        visibleRegionFilters[
          (currentPos + delta + visibleRegionFilters.length) % visibleRegionFilters.length
        ]!;
      setRegionFilter(next.id);
    },
    [visibleRegionFilters, regionFilter],
  );

  const stepCarousel = useCallback(
    (delta: number) => {
      if (list.length === 0) return;
      setIndex((i) => (i + delta + list.length) % list.length);
    },
    [list.length],
  );

  const jumpToLetterBucket = useCallback(
    (bucket: LetterBucket) => {
      const entry = letterIndex.buckets[bucket];
      if (!entry || entry.firstIndex < 0) return;
      typeAheadStateRef.current = { buffer: "", lastAt: 0 };
      setIndex(entry.firstIndex);
    },
    [letterIndex],
  );

  const cycleLetterBucket = useCallback(
    (delta: number) => {
      const next = stepAvailableLetterBucket(
        letterIndex.availableBuckets,
        activeLetterBucket,
        delta,
      );
      if (next) jumpToLetterBucket(next);
    },
    [activeLetterBucket, jumpToLetterBucket, letterIndex.availableBuckets],
  );

  const closeLetterPopoverAndFocusCovers = useCallback(() => {
    setLetterPopoverOpen(false);
    setMobileLetterPopoverOpen(false);
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement &&
      (activeEl.closest("[data-letter-popover]") ||
        activeEl.getAttribute("aria-label")?.startsWith("Pular para letra inicial:"))
    ) {
      activeEl.blur();
    }
    setFocusZone("covers");
  }, []);

  const isScanModalOpen = scanModal.step !== "closed";

  // Observe left shelf container dimensions for fluid cover scaling across 720p–4K.
  useEffect(() => {
    const el = arcRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setShelfSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Wheel scrolling over the vertical cover shelf.
  useEffect(() => {
    const el = arcRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (
        list.length <= 1 ||
        infoOpen ||
        galleryFullscreenOpen ||
        dialog !== null ||
        isScanModalOpen ||
        connectRomsOpen ||
        launching ||
        Boolean(webPlayerSession) ||
        Boolean(driveDownloadState) ||
        Boolean(desktopRequiredGame)
      ) {
        return;
      }
      if (Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      wheelAccRef.current += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      const now = performance.now();
      if (Math.abs(wheelAccRef.current) < 42 || now - wheelLastStepRef.current < 70) return;
      const dir = wheelAccRef.current > 0 ? 1 : -1;
      wheelAccRef.current = 0;
      wheelLastStepRef.current = now;
      stepCarousel(dir);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [
    list.length,
    infoOpen,
    galleryFullscreenOpen,
    dialog,
    isScanModalOpen,
    connectRomsOpen,
    launching,
    webPlayerSession,
    driveDownloadState,
    desktopRequiredGame,
    stepCarousel,
  ]);

  // Capture-phase type-ahead jump when pointer is over covers/letter selector or letter popover is open.
  // Takes priority over global F/I/N shortcuts in this zone so typing jumps alphabetically.
  useEffect(() => {
    const onTypeAheadKeyDown = (e: KeyboardEvent) => {
      if (
        launching ||
        webPlayerSession ||
        driveDownloadState ||
        desktopRequiredGame ||
        infoOpen ||
        galleryFullscreenOpen ||
        emuConfigOpen ||
        controlsOpen ||
        dialog !== null ||
        isScanModalOpen ||
        connectRomsOpen ||
        cloud.activeConflict ||
        regionPopoverOpen ||
        mobileRegionPopoverOpen ||
        list.length === 0
      ) {
        return;
      }
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!/^[a-zA-Z0-9]$/.test(e.key)) return;

      const overCoversOrLetter =
        pointerInCoversOrLetterRef.current || letterPopoverOpen || mobileLetterPopoverOpen;
      if (!overCoversOrLetter) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const res = resolveTypeAheadJump({
        items: list,
        key: e.key,
        buffer: typeAheadStateRef.current.buffer,
        lastTypedAt: typeAheadStateRef.current.lastAt,
        now: Date.now(),
      });
      if (!res) return;

      typeAheadStateRef.current = { buffer: res.buffer, lastAt: res.timestamp };
      if (res.matchedIndex >= 0) {
        setIndex(res.matchedIndex);
      }
      if (letterPopoverOpen || mobileLetterPopoverOpen) {
        closeLetterPopoverAndFocusCovers();
      }

      setTypeAheadBadge(res.badge);
      if (typeAheadTimerRef.current !== null) {
        window.clearTimeout(typeAheadTimerRef.current);
      }
      typeAheadTimerRef.current = window.setTimeout(() => {
        setTypeAheadBadge(null);
        typeAheadTimerRef.current = null;
      }, TYPE_AHEAD_BADGE_MS);
    };

    window.addEventListener("keydown", onTypeAheadKeyDown, true);
    return () => window.removeEventListener("keydown", onTypeAheadKeyDown, true);
  }, [
    launching,
    webPlayerSession,
    driveDownloadState,
    desktopRequiredGame,
    infoOpen,
    galleryFullscreenOpen,
    emuConfigOpen,
    controlsOpen,
    dialog,
    isScanModalOpen,
    connectRomsOpen,
    cloud.activeConflict,
    regionPopoverOpen,
    mobileRegionPopoverOpen,
    letterPopoverOpen,
    mobileLetterPopoverOpen,
    closeLetterPopoverAndFocusCovers,
    list,
  ]);

  // Extra keyboard shortcuts: 'i' opens Informações, Home/End/PageUp/PageDown jump in long catalogs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        launching ||
        webPlayerSession ||
        driveDownloadState ||
        desktopRequiredGame ||
        infoOpen ||
        galleryFullscreenOpen ||
        emuConfigOpen ||
        controlsOpen ||
        dialog !== null ||
        isScanModalOpen ||
        connectRomsOpen ||
        cloud.activeConflict
      ) {
        return;
      }
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === "i" || e.key === "I") && current) {
        e.preventDefault();
        setInfoOpen(true);
      } else if (e.key === "Home" && list.length > 0) {
        e.preventDefault();
        setIndex(0);
      } else if (e.key === "End" && list.length > 0) {
        e.preventDefault();
        setIndex(list.length - 1);
      } else if (e.key === "PageUp" && list.length > 0) {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 10));
      } else if (e.key === "PageDown" && list.length > 0) {
        e.preventDefault();
        setIndex((i) => Math.min(list.length - 1, i + 10));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    launching,
    webPlayerSession,
    driveDownloadState,
    desktopRequiredGame,
    infoOpen,
    galleryFullscreenOpen,
    emuConfigOpen,
    controlsOpen,
    dialog,
    isScanModalOpen,
    connectRomsOpen,
    cloud.activeConflict,
    current,
    list.length,
  ]);

  const selectAndLaunchGame = useCallback(
    (target: Game) => {
      if (target.availability === "missing") return;
      pendingSelectGameIdRef.current = target.id;
      setInfoOpen(false);
      setScanModal({ step: "closed" });
      setConnectRomsOpen(false);
      if (filter !== "available") setFilter("available");
      if (regionFilter !== "all") setRegionFilter("all");
      if (searchQuery !== "") setSearchQuery("");
      const existingIdx = list.findIndex((g) => g.id === target.id);
      if (
        existingIdx >= 0 &&
        filter === "available" &&
        regionFilter === "all" &&
        searchQuery === ""
      ) {
        pendingSelectGameIdRef.current = null;
        setVisibleLimit((prev) => Math.max(prev, existingIdx + 20));
        setIndex(existingIdx);
        setFocusZone("covers");
      }
      void launchGameTarget(target);
    },
    [filter, launchGameTarget, list, regionFilter, searchQuery],
  );

  const linkSinglePickedRom = useCallback(
    async (target: Game, picked: PickedFile) => {
      let linkedGame: Game;
      if (target.availability === "missing" || target.id.startsWith("dat-missing-")) {
        linkedGame = lib.addGame(systemId, {
          title: cleanGameDisplayTitle(target.title || target.officialName || ""),
          officialName: target.officialName,
          region: target.region,
          regions: target.regions,
          releaseTypes: target.releaseTypes,
          year: target.year,
          genre: target.genre,
          coverUrl: target.coverUrl,
          screenshots: target.screenshots,
          romPath: picked.path,
          localRomPath: picked.path,
          romFileName: picked.name,
          romSizeBytes: picked.sizeBytes,
          fileSize: picked.sizeBytes,
          source: "local",
          availability: "available",
          datGroupKey: target.datGroupKey,
          preferredVariantName: target.preferredVariantName,
        });
      } else {
        const source: GameSource = target.driveFileId ? "both" : "local";
        const patch = {
          romPath: picked.path,
          localRomPath: picked.path,
          romFileName: picked.name,
          romSizeBytes: picked.sizeBytes,
          fileSize: picked.sizeBytes,
          source,
          availability: "available" as const,
        };
        lib.setGameFields(target.id, patch);
        linkedGame = { ...target, ...patch };
      }

      const hasDatCatalog = Boolean(datSummary) && datEntries.length > 0;
      const verified = await dat.verifySingleGame(linkedGame, { autoDownloadDat: false });
      if (hasDatCatalog && !verified) {
        return;
      }

      if (!hasDatCatalog) {
        toast(
          target.availability === "missing" || target.id.startsWith("dat-missing-")
            ? "Jogo vinculado"
            : "Arquivo atualizado",
          { description: picked.name },
        );
      }

      selectAndLaunchGame({
        ...linkedGame,
        ...(verified ? { verificationStatus: "verified" as const } : {}),
      });
    },
    [dat, datEntries.length, datSummary, lib, selectAndLaunchGame, systemId],
  );

  const runFolderScanPipeline = useCallback(
    async (params: {
      targetGame: Game;
      folderPath: string;
      rawFiles: ScannedRawFile[];
      clickedPickedFile?: PickedFile | undefined;
      prehashedByPath?:
        Map<string, { crc32s: string[]; headerlessCrc32?: string | undefined }> | undefined;
    }) => {
      const { targetGame, folderPath, rawFiles, clickedPickedFile, prehashedByPath } = params;
      const compatibleFiles = filterAndDeduplicateScannedFiles(
        rawFiles,
        systemId,
        clickedPickedFile?.path,
      );

      if (clickedPickedFile) {
        const otherCompatible = compatibleFiles.filter((f) => f.path !== clickedPickedFile.path);
        if (otherCompatible.length === 0) {
          await linkSinglePickedRom(targetGame, clickedPickedFile);
          return;
        }
      } else if (compatibleFiles.length === 0) {
        setScanModal({ step: "closed" });
        toast("Nenhuma ROM compatível encontrada", {
          description: `Nenhum arquivo compatível com ${system.name} foi detectado na pasta selecionada.`,
        });
        return;
      }

      const sessionId = ++scanSessionRef.current;
      setScanModal({
        step: "scanning",
        targetGame,
        folderPath,
        current: 0,
        total: compatibleFiles.length,
        currentFileName: compatibleFiles[0]?.name ?? "",
      });

      const catalog = await dat.ensureCatalogLoaded(systemId, { fetchIfMissing: false });
      if (scanSessionRef.current !== sessionId) return;

      const loadedEntries = catalog?.entries ?? datEntries;
      const indexes = catalog ? getOrBuildDatIndexes(catalog) : null;
      const hashedFiles: ScannedFileWithHash[] = [];

      for (let i = 0; i < compatibleFiles.length; i += 1) {
        if (scanSessionRef.current !== sessionId) return;
        const file = compatibleFiles[i]!;
        if (i === 0 || compatibleFiles.length <= 100 || i % 4 === 0) {
          setScanModal({
            step: "scanning",
            targetGame,
            folderPath,
            current: i,
            total: compatibleFiles.length,
            currentFileName: file.name,
          });
        }

        const pre = prehashedByPath?.get(file.path);
        let crc32s: string[] = pre?.crc32s ?? [];
        let headerlessCrc32: string | undefined = pre?.headerlessCrc32;
        if (!pre) {
          try {
            const quick = await bridge.readRomQuickCrc32({
              filePath: file.path,
              systemId,
              maxHashBytes: FAST_CRC32_MAX_BYTES,
            });
            crc32s = quick.crc32s;
            headerlessCrc32 = quick.headerlessCrc32;
          } catch {
            // Skip unreadable hash and fall back to title/region or uncataloged
          }
        }

        hashedFiles.push({
          ...file,
          crc32s,
          headerlessCrc32,
        });

        if (i % 8 === 7) {
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }

      if (scanSessionRef.current !== sessionId) return;

      const summary = matchScannedFilesToLibraryAndDat({
        files: hashedFiles,
        systemId,
        libraryGames: lib.games,
        datEntries: loadedEntries,
        datIndexes: indexes,
        clickedGame: targetGame,
        clickedFilePath: clickedPickedFile?.path,
      });

      setScanModal({
        step: "preview",
        targetGame,
        folderPath,
        summary,
      });
    },
    [bridge, dat, datEntries, lib.games, linkSinglePickedRom, system.name, systemId],
  );

  const linkOrReplaceRom = async (target: Game) => {
    const allowedExts = getAllowedRomExtensions(systemId);
    if (bridge.isElectron) {
      const picked = await bridge.pickRomFile(systemId, allowedExts);
      if (!picked) return;
      try {
        const folder = await bridge.listRomParentFolder({
          filePath: picked.path,
          extensions: allowedExts,
        });
        await runFolderScanPipeline({
          targetGame: target,
          folderPath: folder.folderPath,
          rawFiles: folder.files,
          clickedPickedFile: picked,
        });
      } catch {
        await linkSinglePickedRom(target, picked);
      }
      return;
    }

    setScanModal({ step: "web-chooser", targetGame: target });
  };

  const handleWebPickSingleFile = useCallback(
    async (targetGame: Game) => {
      const allowedExts = getAllowedRomExtensions(systemId);
      const picked = await bridge.pickRomFile(systemId, allowedExts);
      if (!picked) return;
      setScanModal({ step: "closed" });
      await linkSinglePickedRom(targetGame, picked);
    },
    [bridge, linkSinglePickedRom, systemId],
  );

  const handleWebPickFolder = useCallback(
    async (targetGame: Game) => {
      const allowedExts = getAllowedRomExtensions(systemId);
      if (!bridge.isElectron && agent.readyToExecute) {
        try {
          const agentScan = await scanFolderViaAgent({
            systemId,
            extensions: allowedExts,
          });
          if (agentScan.canceled || !agentScan.folderPath) return;
          const prehashedByPath = new Map(
            agentScan.files.map((f) => [
              f.path,
              { crc32s: f.crc32s, headerlessCrc32: f.headerlessCrc32 },
            ]),
          );
          upsertPcLocalFolder?.({
            systemId,
            folderPath: agentScan.folderPath,
            fileCount: agentScan.files.length,
            scannedAt: new Date().toISOString(),
          });
          await runFolderScanPipeline({
            targetGame,
            folderPath: agentScan.folderPath,
            rawFiles: agentScan.files,
            prehashedByPath,
          });
        } catch (err) {
          toast.error("Não foi possível ler a pasta no PC", {
            description:
              err instanceof Error ? err.message : "Verifique a conexão com o SAUDADES Desktop.",
          });
        }
        return;
      }

      const folder = await bridge.pickRomFolder({
        systemId,
        extensions: allowedExts,
      });
      if (!folder) return;
      await runFolderScanPipeline({
        targetGame,
        folderPath: folder.folderPath,
        rawFiles: folder.files,
      });
    },
    [agent.readyToExecute, bridge, runFolderScanPipeline, systemId, upsertPcLocalFolder],
  );

  const handleConfirmSingleFromScan = useCallback(
    (targetGame: Game, summary: FolderScanMatchSummary) => {
      const clickedFile = summary.clickedTargetFileMatch?.file;
      setScanModal({ step: "closed" });
      if (!clickedFile) return;
      void linkSinglePickedRom(targetGame, {
        path: clickedFile.path,
        name: clickedFile.name,
        sizeBytes: clickedFile.sizeBytes,
      });
    },
    [linkSinglePickedRom],
  );

  const handleConfirmBatchFromScan = useCallback(
    (targetGame: Game, summary: FolderScanMatchSummary, includeUncataloged: boolean) => {
      const verifiedSource = datSummary?.verifiedSource ?? datSpec?.verifiedSource ?? "dat-o-matic";
      const artResolver = (officialName: string) => buildLibretroArtUrls(systemId, officialName);
      const mutations: ScannedRomBatchMutation[] = [];

      if (summary.clickedTargetFileMatch) {
        const built = buildBatchGamePatchOrDraft({
          item: summary.clickedTargetFileMatch,
          overrideTargetGame: targetGame,
          verifiedSource,
          artResolver,
        });
        mutations.push({ ...built, isPrimaryClicked: true });
      }

      for (const item of summary.recognized) {
        const built = buildBatchGamePatchOrDraft({
          item,
          verifiedSource,
          artResolver,
        });
        mutations.push(built);
      }

      if (includeUncataloged) {
        for (const item of summary.uncataloged) {
          const built = buildBatchGamePatchOrDraft({
            item,
            verifiedSource,
            artResolver,
          });
          mutations.push(built);
        }
      }

      const res = lib.applyRomScanBatch(systemId, mutations);
      setScanModal({ step: "closed" });

      const totalLinked = res.addedCount + res.updatedCount;
      toast("Pasta vinculada na biblioteca", {
        description: `${totalLinked} jogo(s) atualizado(s) ou adicionado(s) na aba Disponíveis.`,
      });
    },
    [datSpec?.verifiedSource, datSummary?.verifiedSource, lib, systemId],
  );

  const playRef = useRef(lib.play);
  playRef.current = lib.play;
  const launchingId = launching?.id;
  const finishLaunch = useCallback(
    (played: boolean) => {
      if (played && launchingId && !launchingId.startsWith("dat-missing-")) {
        playRef.current(launchingId);
      }
      setLaunchingViaAgent(false);
      setLaunching(null);
    },
    [launchingId],
  );

  const activateZone = useCallback(
    (zone: FocusZone, forceBlurSearch = false) => {
      setFocusZone(zone);
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement) {
        if (activeEl === searchInputRef.current) {
          if (forceBlurSearch || Date.now() - lastSearchInputAtRef.current > 400) {
            activeEl.blur();
          }
        } else if (
          activeEl.tagName === "BUTTON" &&
          !regionPopoverOpen &&
          !mobileRegionPopoverOpen &&
          !letterPopoverOpen &&
          !mobileLetterPopoverOpen &&
          !activeEl.closest("[data-region-popover]") &&
          !activeEl.closest("[data-letter-popover]")
        ) {
          activeEl.blur();
        }
      }
    },
    [regionPopoverOpen, mobileRegionPopoverOpen, letterPopoverOpen, mobileLetterPopoverOpen],
  );

  const controlsActive =
    !launching &&
    !webPlayerSession &&
    !driveDownloadState &&
    !desktopRequiredGame &&
    !infoOpen &&
    !galleryFullscreenOpen &&
    !emuConfigOpen &&
    !controlsOpen &&
    dialog === null &&
    !isScanModalOpen &&
    !connectRomsOpen &&
    !cloud.activeConflict;

  useControls(
    {
      up: () => {
        if (focusZone === "regions") {
          setFocusZone("tabs");
          return;
        }
        if (focusZone === "covers" || focusZone === "letter") {
          stepCarousel(-1);
        }
      },
      down: () => {
        if (focusZone === "tabs" || focusZone === "regions") {
          setFocusZone("covers");
          return;
        }
        stepCarousel(1);
      },
      left: () => {
        if (focusZone === "tabs") {
          cycleFilter(-1);
        } else if (focusZone === "regions") {
          cycleRegionFilter(-1);
        } else if (letterPopoverOpen || mobileLetterPopoverOpen) {
          cycleLetterBucket(-1);
        } else {
          setGalleryStep((prev) => ({ seq: prev.seq + 1, delta: -1 }));
        }
      },
      right: () => {
        if (focusZone === "tabs") {
          cycleFilter(1);
        } else if (focusZone === "regions") {
          cycleRegionFilter(1);
        } else if (letterPopoverOpen || mobileLetterPopoverOpen) {
          cycleLetterBucket(1);
        } else {
          setGalleryStep((prev) => ({ seq: prev.seq + 1, delta: 1 }));
        }
      },
      confirm: () => {
        if (letterPopoverOpen || mobileLetterPopoverOpen) {
          const activeEl = document.activeElement;
          if (activeEl instanceof HTMLButtonElement && activeEl.closest("[data-letter-popover]")) {
            activeEl.click();
          } else {
            closeLetterPopoverAndFocusCovers();
          }
          return;
        }
        launch();
      },
      back: () => {
        if (letterPopoverOpen || mobileLetterPopoverOpen) {
          closeLetterPopoverAndFocusCovers();
          return;
        }
        if (regionPopoverOpen || mobileRegionPopoverOpen) {
          setRegionPopoverOpen(false);
          setMobileRegionPopoverOpen(false);
          return;
        }
        back();
      },
      x: fav,
      y: () => setDialog("add"),
      lb: () => cycleFilter(-1),
      rb: () => cycleFilter(1),
      lt: () => cycleRegionFilter(-1),
      rt: () => cycleRegionFilter(1),
    },
    controlsActive,
  );

  const shelfGeometry = useMemo(() => {
    const template = getCoverTemplate(system.id);
    const activeMaxWidth = Math.max(220, Math.min(430, shelfSize.width * 0.88));
    const activeMaxHeight = Math.max(170, Math.min(360, shelfSize.height * 0.36));
    const activeBox = computeCoverBoxSize(template.aspectRatio, true, {
      maxWidth: activeMaxWidth,
      maxHeight: activeMaxHeight,
    });
    const neighborBox = computeCoverBoxSize(template.aspectRatio, false, {
      maxWidth: activeMaxWidth * 0.72,
      maxHeight: activeMaxHeight * 0.72,
    });
    const gap1 = Math.max(14, Math.round(shelfSize.height * 0.025));
    const y1 = Math.round(activeBox.height * 0.5 + neighborBox.height * 0.5 + gap1);
    const y2 = y1 + Math.round(neighborBox.height * 0.84 + Math.max(10, gap1 * 0.7));
    const y3 = y2 + Math.round(neighborBox.height * 0.7 + Math.max(8, gap1 * 0.55));
    return {
      activeBox,
      neighborBox,
      yByAbsOffset: [0, y1, y2, y3] as const,
    };
  }, [system.id, shelfSize.width, shelfSize.height]);

  const activeRegionOption = useMemo(
    () =>
      visibleRegionFilters.find((opt) => opt.id === regionFilter) ??
      visibleRegionFilters[0] ??
      REGION_RELEASE_FILTERS[0]!,
    [visibleRegionFilters, regionFilter],
  );

  const renderRegionPopover = (
    isOpen: boolean,
    setIsOpen: (open: boolean) => void,
    compact = false,
  ) => (
    <div
      onMouseEnter={() => {
        pointerInCoversOrLetterRef.current = false;
        activateZone("regions");
      }}
      onClick={(e) => {
        e.stopPropagation();
        activateZone("regions", true);
      }}
      className="shrink-0"
    >
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Filtrar por região: ${activeRegionOption.label} (${regionCounts[activeRegionOption.id]})`}
            className={cn(
              "inline-flex h-[clamp(34px,2.4vw,44px)] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border bg-black/65 font-display font-semibold tracking-wide text-white backdrop-blur-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
              compact
                ? "px-[clamp(10px,0.85vw,16px)] text-[clamp(11px,0.7vw,13px)]"
                : "px-3 text-xs",
              focusZone === "regions" || isOpen || regionFilter !== "all"
                ? "border-brand/75 ring-1 ring-brand/55 shadow-[0_0_20px_color-mix(in_oklab,var(--brand)_26%,transparent)]"
                : "border-white/15 hover:border-white/35",
            )}
          >
            <Globe className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
            <span>{activeRegionOption.label}</span>
            <span className="tabular-nums text-[clamp(10px,0.64vw,12px)] text-white/70">
              ({regionCounts[activeRegionOption.id].toLocaleString("pt-BR")})
            </span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 text-white/60 transition-transform",
                isOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          avoidCollisions={false}
          collisionPadding={12}
          data-region-popover=""
          className="w-60 rounded-2xl border border-white/15 bg-black/90 p-1.5 text-white shadow-2xl backdrop-blur-xl"
        >
          <div
            role="radiogroup"
            aria-label="Região ou tipo de lançamento"
            className="flex max-h-64 flex-col gap-0.5 overflow-y-auto"
          >
            {visibleRegionFilters.map((opt) => {
              const selected = regionFilter === opt.id;
              const count = regionCounts[opt.id];
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setRegionFilter(opt.id);
                    setIsOpen(false);
                    activateZone("regions", true);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left font-display text-xs font-semibold transition-colors",
                    selected
                      ? "bg-brand/25 text-white"
                      : "text-white/80 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Check
                      className={cn(
                        "h-3.5 w-3.5 text-brand transition-opacity",
                        selected ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span>{opt.label}</span>
                  </span>
                  <span
                    className={cn(
                      "tabular-nums text-[11px]",
                      selected ? "text-brand" : "text-white/55",
                    )}
                  >
                    {count.toLocaleString("pt-BR")}
                  </span>
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );

  const consoleTourBlocked = Boolean(
    dialog ||
    scanModal.step !== "closed" ||
    connectRomsOpen ||
    infoOpen ||
    emuConfigOpen ||
    controlsOpen ||
    launching ||
    webPlayerSession ||
    driveDownloadState ||
    desktopRequiredGame ||
    galleryFullscreenOpen,
  );
  useEffect(() => {
    if (!tour || !lib.ready) return;
    tour.maybeStartTour("console", { blocked: consoleTourBlocked });
  }, [consoleTourBlocked, lib.ready, tour]);

  return (
    <div
      style={consoleStyle(system)}
      onMouseDown={(e) => {
        if (
          searchInputRef.current &&
          document.activeElement === searchInputRef.current &&
          !(e.target instanceof Node && searchWrapperRef.current?.contains(e.target))
        ) {
          searchInputRef.current.blur();
        }
      }}
      className="relative isolate flex min-h-dvh flex-col overflow-x-hidden select-none lg:h-dvh lg:overflow-hidden"
    >
      <ConsoleBackground themeKey={system.id} background={system.background} />

      {/* Identical 4-side Safe-Zone Container (720p to 4K 16:9, capped only on >2:1 ultrawide) */}
      <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-[min(100%,200vh)] flex-1 flex-col gap-4 p-[clamp(16px,min(3vw,4.2vh),52px)] lg:grid lg:h-full lg:grid-cols-[clamp(280px,min(24vw,38vh),540px)_minmax(0,1fr)] lg:gap-[clamp(20px,min(2.5vw,3.5vh),52px)]">
        {/* Mobile compact header bar (< lg): Back button (left) + Clock & Logo (right) */}
        <header className="flex items-center justify-between gap-4 lg:hidden">
          <button
            type="button"
            onClick={back}
            aria-label="Voltar"
            className="group inline-flex h-[clamp(46px,min(6.8vw,10.2vh),165px)] w-[clamp(46px,min(6.8vw,10.2vh),165px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/55 text-white shadow-[0_6px_18px_rgba(0,0,0,0.45)] backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <ArrowLeft
              strokeWidth={2.5}
              className="h-[clamp(20px,min(3vw,4.5vh),72px)] w-[clamp(20px,min(3vw,4.5vh),72px)] transition-transform group-hover:-translate-x-0.5"
            />
          </button>
          <div className="flex items-center gap-[clamp(8px,min(1.1vw,1.6vh),20px)] leading-none">
            <HeaderDriveButton
              size="header"
              onClick={() =>
                navigate({ to: "/", search: { hub: "config", returnTo: `/sistema/${system.id}` } })
              }
            />
            <TourHelpButton screenId="console" size="header" />
            <Clock />
            <Logo variant="mark" size="compact" />
          </div>
        </header>

        {/* LEFT COLUMN: Top-Left Back Button + Masked Fluid Cover Shelf + 2-Row Action & Search Block (lg+) */}
        <aside
          data-tour="console-shelf"
          onMouseEnter={() => {
            pointerInCoversOrLetterRef.current = true;
            if (focusZone !== "letter") activateZone("covers");
          }}
          onMouseLeave={() => {
            pointerInCoversOrLetterRef.current = false;
          }}
          onClick={() => activateZone("covers", true)}
          className="relative hidden min-h-0 lg:flex lg:h-full lg:flex-col lg:gap-[clamp(8px,1vh,16px)]"
        >
          {/* Top-Left Stylized Back Button aligned with Top-Right Clock + Logo */}
          <div className="flex min-h-[clamp(46px,min(6.8vw,10.2vh),170px)] shrink-0 items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                back();
              }}
              aria-label="Voltar"
              title="Voltar (Esc)"
              className="group inline-flex h-[clamp(46px,min(6.8vw,10.2vh),165px)] w-[clamp(46px,min(6.8vw,10.2vh),165px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/55 text-white shadow-[0_6px_18px_rgba(0,0,0,0.45)] backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <ArrowLeft
                strokeWidth={2.5}
                className="h-[clamp(20px,min(3vw,4.5vh),72px)] w-[clamp(20px,min(3vw,4.5vh),72px)] transition-transform group-hover:-translate-x-0.5"
              />
            </button>
          </div>

          {/* Windowed Straight Vertical Cover Art Carousel with clean top/bottom mask */}
          <div
            ref={arcRef}
            role="listbox"
            aria-label={`Capas dos jogos de ${system.name}`}
            onMouseEnter={() => {
              pointerInCoversOrLetterRef.current = true;
              activateZone("covers");
            }}
            onPointerDown={(e) => {
              activateZone("covers", true);
              if (list.length <= 1 || e.button !== 0) return;
              dragStateRef.current = {
                active: true,
                startY: e.clientY,
                accY: 0,
                dragged: false,
              };
            }}
            onPointerMove={(e) => {
              const st = dragStateRef.current;
              if (!st.active) return;
              const dy = e.clientY - st.startY;
              st.startY = e.clientY;
              st.accY += dy;
              if (Math.abs(st.accY) >= 48) {
                const steps = Math.trunc(st.accY / 48);
                st.accY -= steps * 48;
                st.dragged = true;
                stepCarousel(-steps);
              }
            }}
            onPointerUp={() => {
              dragStateRef.current.active = false;
            }}
            onPointerCancel={() => {
              dragStateRef.current.active = false;
              dragStateRef.current.dragged = false;
            }}
            className={cn(
              "relative z-10 flex min-h-0 w-full flex-1 touch-none items-center justify-center overflow-hidden",
              list.length > 0 &&
                "[mask-image:linear-gradient(to_bottom,transparent_0%,black_10%,black_90%,transparent_100%)]",
            )}
          >
            {typeAheadBadge && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full border border-brand/75 bg-black/85 px-4 py-1 font-display text-sm font-bold uppercase tracking-[0.22em] text-white shadow-[0_0_24px_color-mix(in_oklab,var(--brand)_45%,transparent)] backdrop-blur-md"
              >
                {typeAheadBadge}
              </div>
            )}
            {list.length === 0 ? (
              <div className="mx-auto max-w-[250px] rounded-2xl border border-dashed border-white/15 bg-black/50 p-5 text-center">
                <p className="font-display text-sm font-bold uppercase tracking-wider text-white">
                  {searchQuery
                    ? "Nenhum resultado"
                    : filter === "favorites"
                      ? "Sem favoritos"
                      : filter === "hacks"
                        ? "Nenhuma hack"
                        : filter === "collection"
                          ? "Catálogo vazio"
                          : "Biblioteca vazia"}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {searchQuery
                    ? "Tente buscar outro título, região ou CRC32."
                    : filter === "collection"
                      ? "Baixe ou importe o .dat na barra ao lado."
                      : "Adicione um jogo ou altere o filtro."}
                </p>
                {filter === "available" && !searchQuery && regionFilter === "all" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="brand"
                    className="mt-3"
                    onClick={() => setDialog("add")}
                  >
                    <Plus className="h-3.5 w-3.5" /> Adicionar jogo
                  </Button>
                )}
                {regionFilter !== "all" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="console"
                    className="mt-3"
                    onClick={() => setRegionFilter("all")}
                  >
                    Mostrar todas
                  </Button>
                )}
              </div>
            ) : (
              SHELF_OFFSETS.map((offset) => {
                const idx = safeIndex + offset;
                if (idx < 0 || idx >= list.length) return null;
                const g = list[idx]!;
                const active = offset === 0;
                const absOffset = Math.abs(offset);
                const sign = offset < 0 ? -1 : 1;

                const yOffset = active
                  ? 0
                  : sign * (shelfGeometry.yByAbsOffset[absOffset] ?? absOffset * 150);
                const scale = active ? 1 : Math.max(0.68, 1 - (absOffset - 1) * 0.14);
                const opacity = active ? 1 : Math.max(0.28, 1 - absOffset * 0.24);
                const tileBox = active ? shelfGeometry.activeBox : shelfGeometry.neighborBox;

                return (
                  <button
                    key={`${g.id}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    aria-label={g.title}
                    onClick={() => {
                      activateZone("covers", true);
                      if (dragStateRef.current.dragged) {
                        dragStateRef.current.dragged = false;
                        return;
                      }
                      if (active) launch();
                      else setIndex(idx);
                    }}
                    style={{
                      transform: `translate3d(0px, ${yOffset}px, 0) scale(${scale})`,
                      opacity,
                      zIndex: active ? 20 : 10 - absOffset,
                    }}
                    className="group absolute flex cursor-pointer items-center justify-center rounded-xl transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <GameCoverTile game={g} system={system} active={active} boxSize={tileBox} />
                  </button>
                );
              })
            )}
          </div>

          {/* Bottom-Left 3-Row Controls Block aligned flush with bottom console identity */}
          <div
            data-testid="system-left-bottom-controls"
            onClick={(e) => e.stopPropagation()}
            className="flex w-full shrink-0 flex-col gap-[clamp(8px,1vh,12px)]"
          >
            {/* Row 1: [ ▶ Jogar / 🔗 Vincular jogo ] + [ # ▾ ] + [ ★ ] + [ ⓘ ] */}
            <div
              data-testid="system-left-action-row"
              onMouseEnter={() => {
                pointerInCoversOrLetterRef.current = true;
                if (focusZone !== "letter") activateZone("covers");
              }}
              className="flex items-center gap-[clamp(6px,0.55vw,10px)]"
            >
              {isMissingCurrent ? (
                <Button
                  type="button"
                  variant="brand"
                  disabled={!current}
                  onClick={() => current && void linkOrReplaceRom(current)}
                  className="h-[clamp(38px,2.7vw,48px)] min-w-0 flex-1 rounded-xl px-[clamp(12px,1vw,18px)] font-display text-[clamp(11px,0.75vw,14px)] font-bold uppercase tracking-wider shadow-glow"
                >
                  <Link2 className="h-[clamp(15px,1vw,18px)] w-[clamp(15px,1vw,18px)] shrink-0" />
                  <span className="truncate">Vincular jogo</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="brand"
                  disabled={!current}
                  title={
                    currentRoutingDecision
                      ? `${currentRoutingDecision.shortBadge} — ${currentRoutingDecision.reasonLabel}`
                      : undefined
                  }
                  onClick={launch}
                  className="h-[clamp(38px,2.7vw,48px)] min-w-0 flex-1 rounded-xl px-[clamp(12px,1vw,18px)] font-display text-[clamp(11px,0.75vw,14px)] font-bold uppercase tracking-wider shadow-glow"
                >
                  {isCloudOnlyCurrent ? (
                    <Cloud className="h-[clamp(15px,1vw,18px)] w-[clamp(15px,1vw,18px)] shrink-0" />
                  ) : (
                    <Play className="h-[clamp(15px,1vw,18px)] w-[clamp(15px,1vw,18px)] shrink-0 fill-current" />
                  )}
                  <span className="truncate">
                    {isCloudOnlyCurrent ? "Baixar e Jogar" : "Jogar"}
                  </span>
                </Button>
              )}

              <LetterJumpPopover
                open={letterPopoverOpen}
                onOpenChange={(nextOpen) => {
                  if (nextOpen) {
                    setLetterPopoverOpen(true);
                    pointerInCoversOrLetterRef.current = true;
                    activateZone("letter", true);
                  } else {
                    closeLetterPopoverAndFocusCovers();
                  }
                }}
                activeBucket={activeLetterBucket}
                letterIndex={letterIndex}
                disabled={list.length === 0}
                isFocused={letterPopoverOpen}
                onSelectBucket={(bucket) => jumpToLetterBucket(bucket)}
                onStepBucket={cycleLetterBucket}
                onReturnToCovers={closeLetterPopoverAndFocusCovers}
                onZoneEnter={() => {
                  pointerInCoversOrLetterRef.current = true;
                }}
                triggerClassName="h-[clamp(38px,2.7vw,48px)] min-w-[clamp(50px,3.5vw,64px)] text-[clamp(11px,0.75vw,14px)]"
              />

              <Button
                type="button"
                variant="console"
                size="icon"
                disabled={!current || isMissingCurrent}
                onClick={fav}
                aria-label={current?.favorite ? "Remover dos favoritos" : "Favoritar"}
                title={current?.favorite ? "Remover dos favoritos (F / X)" : "Favoritar (F / X)"}
                className="h-[clamp(38px,2.7vw,48px)] w-[clamp(38px,2.7vw,48px)] shrink-0 rounded-xl border border-white/20 bg-black/70 text-white backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
              >
                <Star
                  className={cn(
                    "h-[clamp(15px,1vw,18px)] w-[clamp(15px,1vw,18px)]",
                    current?.favorite && "fill-hint-y text-hint-y",
                  )}
                />
              </Button>

              <Button
                type="button"
                variant="console"
                size="icon"
                disabled={!current}
                onClick={() => setInfoOpen(true)}
                aria-label="Informações do jogo"
                title="Informações do jogo (I)"
                className="h-[clamp(38px,2.7vw,48px)] w-[clamp(38px,2.7vw,48px)] shrink-0 rounded-xl border border-white/20 bg-black/70 text-white backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
              >
                <Info className="h-[clamp(15px,1vw,18px)] w-[clamp(15px,1vw,18px)]" />
              </Button>
            </div>

            {/* Row 2: [ 🔍 Buscar jogo ou CRC... ] + [ 🌐 Todos (X) ▾ ] */}
            <div
              data-testid="system-left-search-row"
              className="flex items-center gap-[clamp(6px,0.55vw,10px)]"
            >
              <div
                ref={searchWrapperRef}
                onMouseEnter={() => {
                  pointerInCoversOrLetterRef.current = true;
                  activateZone("covers");
                }}
                className="relative min-w-0 flex-1"
              >
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/60" />
                <Input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(e) => {
                    lastSearchInputAtRef.current = Date.now();
                    setSearchQuery(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    lastSearchInputAtRef.current = Date.now();
                    if (e.key === "Escape" || e.key === "Enter" || e.key === "ArrowDown") {
                      e.currentTarget.blur();
                      activateZone("covers", true);
                    }
                  }}
                  placeholder="Buscar jogo ou CRC..."
                  aria-label="Buscar jogos na lista"
                  className="h-[clamp(34px,2.4vw,44px)] w-full rounded-full border-white/15 bg-black/65 pl-8 pr-7 text-[clamp(11px,0.72vw,14px)] text-white placeholder:text-white/50 backdrop-blur-md"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/60 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {renderRegionPopover(regionPopoverOpen, setRegionPopoverOpen, true)}
            </div>

            {/* Row 3: Execution target indicator */}
            {current && !isMissingCurrent && currentRoutingDecision && (
              <p
                data-testid="play-cta-routing-hint"
                className="flex min-w-0 items-center gap-1.5 text-[10px] font-medium leading-[1.2] text-white/65"
              >
                {currentRoutingDecision.target === "pc" ? (
                  <Monitor className="h-3 w-3 shrink-0 text-emerald-300/90" />
                ) : (
                  <Globe className="h-3 w-3 shrink-0 text-sky-300/90" />
                )}
                <span className="shrink-0 font-semibold text-white/85">
                  {currentRoutingDecision.shortBadge}
                </span>
                <span className="shrink-0 text-white/35">·</span>
                <span className="min-w-0 truncate">{currentRoutingDecision.reasonLabel}</span>
              </p>
            )}
          </div>
        </aside>

        {/* RIGHT COLUMN: Slim Top (.dat bar + Tabs/Icon Actions | Clock + S Mark) + Expanded GameGallery + Bottom Console Identity */}
        <div
          data-testid="system-right-column"
          onMouseEnter={() => {
            pointerInCoversOrLetterRef.current = false;
            if (focusZone === "letter" && !letterPopoverOpen && !mobileLetterPopoverOpen) {
              activateZone("covers");
            }
          }}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-[clamp(10px,1.2vh,18px)] lg:h-full"
        >
          {/* Top Header Area of Right Column */}
          <div
            data-testid="system-top-header"
            className="flex flex-wrap items-start justify-between gap-3 lg:min-h-[clamp(46px,min(6.8vw,10.2vh),170px)] lg:flex-nowrap lg:items-end"
          >
            {/* Compact system title on < lg */}
            <div className="flex w-full flex-wrap items-center justify-between gap-2 lg:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="text-glow truncate font-display text-xl font-bold text-white">
                  {system.name}
                </h1>
                {isPcExclusiveSystem && (
                  <span
                    data-testid="system-pc-only-badge-mobile"
                    title="Metadados, capa, saves e ROM podem ficar no Google Drive, mas executar este console exige emulador nativo no PC."
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                  >
                    <Monitor className="h-3 w-3" />
                    Exclusivo PC
                  </span>
                )}
              </div>
              <span className="shrink-0 font-display text-[10px] uppercase tracking-[0.22em] text-brand">
                {CATEGORIES[system.category].label} · {system.maker} · {system.year}
              </span>
            </div>

            {/* Left Stack: 2-row compact bar (.dat actions above + Tabs, icon actions, and status below) */}
            <div className="flex min-w-0 flex-1 flex-col gap-[clamp(6px,0.75vh,12px)]">
              {/* Row 1: .dat actions + Conectar ROMs + Completar mídias */}
              <div
                data-testid="system-dat-row"
                className="flex flex-wrap items-center gap-[clamp(5px,0.5vw,9px)] lg:flex-nowrap"
              >
                <input
                  ref={datImportInputRef}
                  type="file"
                  accept=".dat,.xml"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    await dat.importManualCatalog(systemId, file);
                  }}
                />
                <Button
                  type="button"
                  variant="console"
                  size="sm"
                  disabled={datLoading}
                  onClick={() => void dat.downloadOfficialCatalog(systemId)}
                  className="h-[clamp(28px,2vw,36px)] shrink-0 whitespace-nowrap rounded-full border-white/15 bg-black/60 px-[clamp(9px,0.8vw,15px)] text-[clamp(10px,0.64vw,12.5px)] backdrop-blur-md"
                >
                  <Download className="h-[clamp(13px,0.9vw,15px)] w-[clamp(13px,0.9vw,15px)] shrink-0" />
                  {datLoading ? "Carregando…" : datSummary ? "Atualizar .dat" : "Baixar .dat"}
                </Button>
                <Button
                  type="button"
                  variant="console"
                  size="sm"
                  disabled={datLoading}
                  onClick={() => datImportInputRef.current?.click()}
                  className="h-[clamp(28px,2vw,36px)] shrink-0 whitespace-nowrap rounded-full border-white/15 bg-black/60 px-[clamp(9px,0.8vw,15px)] text-[clamp(10px,0.64vw,12.5px)] backdrop-blur-md"
                >
                  <FileUp className="h-[clamp(13px,0.9vw,15px)] w-[clamp(13px,0.9vw,15px)] shrink-0" />
                  Importar .dat
                </Button>
                <Button
                  type="button"
                  variant="console"
                  size="sm"
                  disabled={!datSummary || dat.verifying}
                  title={
                    datSummary
                      ? "Verificar hashes dos jogos pelo catálogo .dat"
                      : "Baixe ou importe um .dat para verificar"
                  }
                  onClick={() => void dat.verifySystemGames(systemId)}
                  className="h-[clamp(28px,2vw,36px)] shrink-0 whitespace-nowrap rounded-full border-white/15 bg-black/60 px-[clamp(9px,0.8vw,15px)] text-[clamp(10px,0.64vw,12.5px)] backdrop-blur-md"
                >
                  <ShieldCheck className="h-[clamp(13px,0.9vw,15px)] w-[clamp(13px,0.9vw,15px)] shrink-0" />
                  {dat.verifying ? "Verificando…" : "Verificar"}
                </Button>
                <Button
                  type="button"
                  variant="console"
                  size="sm"
                  onClick={() => setConnectRomsOpen(true)}
                  title="Conectar pasta ou ROM avulsa filtrada pelo .dat"
                  className="h-[clamp(28px,2vw,36px)] shrink-0 whitespace-nowrap rounded-full border-white/15 bg-black/60 px-[clamp(9px,0.8vw,15px)] text-[clamp(10px,0.64vw,12.5px)] backdrop-blur-md hover:border-brand/70 hover:bg-brand/15"
                >
                  <FolderSearch className="h-[clamp(13px,0.9vw,15px)] w-[clamp(13px,0.9vw,15px)] shrink-0 text-brand" />
                  Conectar ROMs
                </Button>

                {/* Direct "Completar mídias" menu with clear choice: owned-only vs full catalog */}
                <Popover open={completeMediaMenuOpen} onOpenChange={setCompleteMediaMenuOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="console"
                      size="sm"
                      disabled={list.length === 0 && missingMediaCounts.ownedMissing === 0}
                      className="h-[clamp(28px,2vw,36px)] shrink-0 whitespace-nowrap rounded-full border-white/15 bg-black/60 px-[clamp(9px,0.8vw,15px)] text-[clamp(10px,0.64vw,12.5px)] backdrop-blur-md"
                    >
                      <Sparkles className="h-[clamp(12px,0.85vw,14px)] w-[clamp(12px,0.85vw,14px)] shrink-0 text-brand" />
                      <span>Completar mídias</span>
                      <ChevronDown className="h-3 w-3 shrink-0 text-white/70" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[340px] border-brand/45 bg-popover/95 p-3.5 backdrop-blur-xl"
                  >
                    <div className="space-y-3">
                      <div>
                        <p className="font-display text-xs font-semibold uppercase tracking-wider text-white">
                          Completar mídias de {system.short}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Escolha o alcance da busca automática:
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={missingMediaCounts.ownedMissing === 0}
                        onClick={() => {
                          setCompleteMediaMenuOpen(false);
                          void handleCompleteSystemMedia({
                            scope: "owned-only",
                            includeQuotaLimitedSources: true,
                          });
                        }}
                        className="flex w-full cursor-pointer flex-col items-start rounded-xl border border-brand/40 bg-brand/10 px-3 py-2.5 text-left transition-colors hover:bg-brand/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="text-xs font-semibold text-white">
                          Completar só meus jogos (
                          {missingMediaCounts.ownedMissing.toLocaleString("pt-BR")} disponíveis)
                        </span>
                        <span className="mt-0.5 text-[10px] leading-snug text-white/75">
                          Rápido — usa todas as fontes liberadas (incl. ScreenScraper e TheGamesDB).
                        </span>
                      </button>

                      <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                        <div>
                          <p className="text-xs font-semibold text-foreground">
                            Completar catálogo inteiro (
                            {missingMediaCounts.catalogMissing.toLocaleString("pt-BR")} jogos)
                          </p>
                          <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                            Varredura paralela com Libretro, Wikipedia/Wikidata e IGDB.
                          </p>
                        </div>

                        <label
                          htmlFor="include-quota-sources-chk"
                          className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-background/50 px-2.5 py-2"
                        >
                          <Checkbox
                            id="include-quota-sources-chk"
                            checked={includeQuotaSources}
                            onCheckedChange={(checked) => setIncludeQuotaSources(checked === true)}
                            className="mt-0.5"
                          />
                          <span className="text-[11px] leading-snug text-foreground/90">
                            Incluir ScreenScraper / TheGamesDB (respeitando cota diária)
                          </span>
                        </label>

                        <Button
                          type="button"
                          size="sm"
                          variant="brand"
                          disabled={missingMediaCounts.catalogMissing === 0}
                          onClick={() => {
                            setCompleteMediaMenuOpen(false);
                            void handleCompleteSystemMedia({
                              scope: "full-catalog",
                              includeQuotaLimitedSources: includeQuotaSources,
                            });
                          }}
                          className="w-full justify-center text-xs"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Iniciar catálogo inteiro
                        </Button>
                      </div>

                      {enrichment.screenScraperPause && (
                        <p className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                          ScreenScraper pausado por limite diário; seguindo com Libretro, Wikipedia
                          e IGDB.
                        </p>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>

                {emulator && emulatorUpdate?.status === "update-available" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="brand"
                    disabled={Boolean(emulatorDownload)}
                    onClick={() => void emuMgr.installOrUpdate(emulator.id)}
                    className="h-[clamp(26px,1.8vw,34px)] shrink-0 whitespace-nowrap rounded-full px-2.5 text-[clamp(10px,0.64vw,12px)]"
                  >
                    <Download className="h-3 w-3 shrink-0" />
                    {emulatorDownload
                      ? `${emulatorDownload.progress}%`
                      : `Atualizar ${emulator.name}`}
                  </Button>
                )}
              </div>

              {/* Row 2: [ Disponíveis | Coleção Completa | Favoritos | Hacks ] + [+] [⚙] [🎮] + [Mídias] [X / Y verificados] */}
              <div
                data-testid="system-tabs-row"
                className="flex flex-wrap items-center gap-[clamp(5px,0.5vw,10px)] lg:flex-nowrap"
              >
                <div
                  role="tablist"
                  aria-label="Filtros da biblioteca"
                  onMouseEnter={() => activateZone("tabs")}
                  onClick={() => activateZone("tabs", true)}
                  className={cn(
                    "flex shrink-0 flex-wrap gap-1 rounded-full border bg-black/65 p-1 backdrop-blur-md transition-all lg:flex-nowrap",
                    focusZone === "tabs"
                      ? "border-brand/75 ring-1 ring-brand/55 shadow-[0_0_22px_color-mix(in_oklab,var(--brand)_24%,transparent)]"
                      : "border-white/15",
                  )}
                >
                  {FILTER_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={filter === t.id}
                      onClick={() => setFilter(t.id)}
                      className={cn(
                        "cursor-pointer whitespace-nowrap rounded-full px-[clamp(8px,0.75vw,16px)] py-[clamp(4px,0.45vh,7px)] font-display text-[clamp(10px,0.63vw,12.5px)] font-semibold uppercase tracking-wider transition-colors",
                        filter === t.id
                          ? "bg-white text-black shadow-sm"
                          : "text-white/75 hover:text-white",
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div
                  data-tour="console-actions"
                  className="flex shrink-0 items-center gap-[clamp(5px,0.45vw,9px)]"
                >
                  <Button
                    type="button"
                    variant="console"
                    size="icon"
                    onClick={() => setDialog("add")}
                    aria-label="Adicionar jogo"
                    title="Adicionar jogo (N / Y)"
                    className="h-[clamp(28px,2.1vw,38px)] w-[clamp(28px,2.1vw,38px)] shrink-0 rounded-full border-white/15 bg-black/65 backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
                  >
                    <Plus className="h-[clamp(14px,1vw,18px)] w-[clamp(14px,1vw,18px)]" />
                  </Button>

                  <Button
                    type="button"
                    variant="console"
                    size="icon"
                    onClick={() => setEmuConfigOpen(true)}
                    aria-label={
                      emulator
                        ? `Configurações do emulador (${emulator.name})`
                        : "Configurações dos emuladores"
                    }
                    title={
                      emulator
                        ? `Configurações do emulador (${emulator.name})`
                        : "Configurações dos emuladores"
                    }
                    className="relative h-[clamp(28px,2.1vw,38px)] w-[clamp(28px,2.1vw,38px)] shrink-0 rounded-full border-white/15 bg-black/65 backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
                  >
                    <Settings className="h-[clamp(14px,1vw,18px)] w-[clamp(14px,1vw,18px)] text-brand" />
                    {emulatorUpdate?.status === "update-available" && (
                      <span
                        aria-hidden="true"
                        className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-brand shadow-glow"
                      />
                    )}
                  </Button>

                  <Button
                    type="button"
                    variant="console"
                    size="icon"
                    onClick={() => setControlsOpen(true)}
                    aria-label="Controles"
                    title="Controles e Entrada"
                    className="h-[clamp(28px,2.1vw,38px)] w-[clamp(28px,2.1vw,38px)] shrink-0 rounded-full border-white/15 bg-black/65 backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
                  >
                    <Gamepad2 className="h-[clamp(14px,1vw,18px)] w-[clamp(14px,1vw,18px)]" />
                  </Button>

                  {cloud.isConnected && (
                    <Button
                      type="button"
                      variant="console"
                      size="icon"
                      disabled={cloud.isSyncing}
                      onClick={() => void cloud.syncLibraryNow({ silent: false })}
                      aria-label="Sincronizar Google Drive"
                      title="Sincronizar biblioteca com Google Drive"
                      className="h-[clamp(28px,2.1vw,38px)] w-[clamp(28px,2.1vw,38px)] shrink-0 rounded-full border-white/15 bg-black/65 backdrop-blur-md hover:border-brand/70 hover:bg-brand/20"
                    >
                      <RefreshCw
                        className={cn(
                          "h-[clamp(13px,0.9vw,16px)] w-[clamp(13px,0.9vw,16px)]",
                          cloud.isSyncing && "animate-spin",
                        )}
                      />
                    </Button>
                  )}
                </div>

                {/* Clickable live mini-monitor trigger + Popover */}
                {(Boolean(
                  sysProgress &&
                  (sysProgress.active || sysProgress.pending > 0 || sysProgress.paused),
                ) ||
                  enrichment.sessionStats.processed > 0 ||
                  enrichment.activeTasks.length > 0) && (
                  <Popover open={monitorOpen} onOpenChange={setMonitorOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        data-testid="system-enrichment-progress"
                        title="Abrir monitor ao vivo do enriquecimento"
                        className="inline-flex h-[clamp(28px,2.1vw,38px)] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-brand/45 bg-black/75 px-2.5 text-[clamp(10px,0.63vw,12px)] tabular-nums text-white/95 backdrop-blur-md transition-colors hover:border-brand hover:bg-brand/15"
                      >
                        {sysProgress &&
                        (sysProgress.active || sysProgress.pending > 0 || sysProgress.paused) ? (
                          <>
                            <RefreshCw
                              className={cn(
                                "h-3 w-3 shrink-0 text-brand",
                                !sysProgress.paused && "animate-spin",
                              )}
                            />
                            <span>
                              Mídias:{" "}
                              <strong className="text-white">
                                {sysProgress.completed.toLocaleString("pt-BR")}
                              </strong>{" "}
                              / {sysProgress.total.toLocaleString("pt-BR")}
                            </span>
                          </>
                        ) : (
                          <>
                            <Activity className="h-3 w-3 shrink-0 text-emerald-300" />
                            <span>
                              Mídias:{" "}
                              <strong className="text-white">
                                {enrichment.sessionStats.processed.toLocaleString("pt-BR")}
                              </strong>{" "}
                              proc.
                            </span>
                          </>
                        )}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      collisionPadding={16}
                      data-testid="live-enrichment-monitor"
                      className="w-[390px] max-w-[calc(100vw-2rem)] border-brand/50 bg-popover/95 p-3.5 backdrop-blur-xl"
                    >
                      <div className="space-y-3">
                        {/* Header + Speed + ETA */}
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="flex items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-wider text-white">
                              <Activity className="h-3.5 w-3.5 text-brand" />
                              Monitor ao vivo
                            </p>
                            <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                              {enrichment.sessionStats.gamesPerSecond > 0
                                ? `${enrichment.sessionStats.gamesPerSecond.toFixed(1).replace(".", ",")} jogos/s`
                                : "0,0 jogos/s"}
                              {sysProgress && sysProgress.pending > 0
                                ? ` · ${formatEtaRemaining(sysProgress.pending, enrichment.sessionStats.gamesPerSecond)} restantes`
                                : ""}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {sysProgress &&
                              (sysProgress.pending > 0 || sysProgress.paused) &&
                              (sysProgress.paused ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="console"
                                  onClick={() => enrichment.resumeSystemEnrichment(systemId)}
                                  className="h-7 gap-1 px-2 text-[11px] text-emerald-300"
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                  Retomar
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="console"
                                  onClick={() => enrichment.pauseSystemEnrichment(systemId)}
                                  className="h-7 gap-1 px-2 text-[11px]"
                                >
                                  <Pause className="h-3 w-3" />
                                  Pausar
                                </Button>
                              ))}

                            {sysProgress && (sysProgress.pending > 0 || sysProgress.paused) && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void enrichment.cancelSystemEnrichment(systemId)}
                                className="h-7 px-2 text-[11px] text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
                              >
                                Cancelar fila
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Active Tasks */}
                        <div className="rounded-lg border border-border bg-background/55 px-2.5 py-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Em processamento agora
                          </p>
                          {enrichment.activeTasks.length > 0 ? (
                            <div className="mt-1 space-y-1">
                              {enrichment.activeTasks.map((t) => (
                                <div
                                  key={t.jobKey}
                                  className="flex items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="min-w-0 truncate font-medium text-white">
                                    {t.gameTitle} ·{" "}
                                    <span className="text-brand">consultando {t.stageLabel}…</span>
                                  </span>
                                  <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[9px] uppercase text-white/75">
                                    {t.lane === "fast" ? "rápida" : "cota"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {sysProgress?.paused
                                ? "Fila pausada para este console."
                                : "Nenhuma consulta ativa neste instante."}
                            </p>
                          )}
                        </div>

                        {/* Session Accumulated Counters */}
                        <div className="grid grid-cols-4 gap-1.5 text-center">
                          <div className="rounded-lg border border-border bg-background/45 px-1.5 py-1.5">
                            <p className="font-display text-sm font-bold tabular-nums text-white">
                              +{enrichment.sessionStats.coversAdded}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Capas</p>
                          </div>
                          <div className="rounded-lg border border-border bg-background/45 px-1.5 py-1.5">
                            <p className="font-display text-sm font-bold tabular-nums text-white">
                              +{enrichment.sessionStats.screenshotsAdded}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Prints</p>
                          </div>
                          <div className="rounded-lg border border-border bg-background/45 px-1.5 py-1.5">
                            <p className="font-display text-sm font-bold tabular-nums text-white">
                              +{enrichment.sessionStats.synopsesAdded}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Sinopses</p>
                          </div>
                          <div className="rounded-lg border border-border bg-background/45 px-1.5 py-1.5">
                            <p className="font-display text-sm font-bold tabular-nums text-white/80">
                              {enrichment.sessionStats.noNewData}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Sem novos</p>
                          </div>
                        </div>

                        {/* Paused source status */}
                        {enrichment.screenScraperPause && (
                          <p className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                            ScreenScraper pausado por limite diário; seguindo com
                            Libretro/Wikipedia/IGDB.
                          </p>
                        )}

                        {/* Live short log of last 8 processed games */}
                        <div>
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Últimos jogos processados
                          </p>
                          {enrichment.recentActivity.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-border px-2.5 py-3 text-center text-[11px] text-muted-foreground">
                              Os resultados aparecerão aqui assim que os primeiros jogos forem
                              verificados.
                            </p>
                          ) : (
                            <ul className="max-h-44 space-y-1 overflow-y-auto pr-1 text-[11px]">
                              {enrichment.recentActivity.slice(0, 8).map((item) => (
                                <li
                                  key={item.id}
                                  className="flex items-start gap-1.5 rounded-md border border-border/60 bg-background/40 px-2 py-1"
                                >
                                  {item.fieldsAdded.length > 0 ? (
                                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                                  ) : (
                                    <span className="mt-0.5 inline-block h-3 w-3 shrink-0 text-center text-muted-foreground">
                                      —
                                    </span>
                                  )}
                                  <span className="min-w-0 flex-1 text-foreground/90">
                                    <strong className="text-white">{item.gameTitle}</strong> —{" "}
                                    {formatActivitySummary(item)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                )}

                <span
                  data-testid="system-verified-counter"
                  title={
                    !datSummary && !datLoading && datSpec?.notes
                      ? `Catálogo .dat ainda não baixado (${datSpec.notes})`
                      : undefined
                  }
                  className="inline-flex h-[clamp(28px,2.1vw,38px)] shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 text-[clamp(10px,0.63vw,12px)] tabular-nums text-white/70"
                >
                  <Database className="h-3.5 w-3.5 shrink-0 text-brand" />
                  <span>
                    <strong className="text-white">
                      {collectionStats.verifiedCount.toLocaleString("pt-BR")}
                    </strong>{" "}
                    / {collectionStats.totalOfficial.toLocaleString("pt-BR")} verificados
                  </span>
                </span>
              </div>
            </div>

            {/* Top-Right: Drive + Tour + Clock + Reduced S Mark Logo (lg+) */}
            <div className="ml-auto hidden min-h-[clamp(46px,min(6.8vw,10.2vh),170px)] shrink-0 items-center gap-[clamp(10px,min(1.2vw,1.8vh),24px)] leading-none lg:flex">
              <div className="flex items-center gap-[clamp(6px,min(0.8vw,1.2vh),14px)]">
                <HeaderDriveButton
                  size="header"
                  onClick={() =>
                    navigate({
                      to: "/",
                      search: { hub: "config", returnTo: `/sistema/${system.id}` },
                    })
                  }
                />
                <TourHelpButton screenId="console" size="header" />
              </div>
              <Clock />
              <Logo variant="mark" size="compact" />
            </div>
          </div>

          {/* Mobile Search + Region Row (< lg) */}
          <div className="flex items-center gap-2 lg:hidden">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/60" />
              <Input
                value={searchQuery}
                onChange={(e) => {
                  lastSearchInputAtRef.current = Date.now();
                  setSearchQuery(e.target.value);
                }}
                placeholder="Buscar jogo ou CRC..."
                aria-label="Buscar jogos na lista (mobile)"
                className="h-9 w-full rounded-full border-white/15 bg-black/65 pl-8 pr-7 text-xs text-white placeholder:text-white/50 backdrop-blur-md"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/60 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {renderRegionPopover(mobileRegionPopoverOpen, setMobileRegionPopoverOpen, true)}
          </div>

          {/* Expanded Gameplay Showcase occupying remaining vertical height down to bottom console line */}
          <div
            data-testid="system-gallery-frame"
            data-tour="console-hero"
            onMouseEnter={() => activateZone("covers")}
            onClick={() => activateZone("covers", true)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <GameGallery
              game={current}
              system={system}
              stepCommand={galleryStep}
              enrichingLabel={currentEnrichingLabel}
              onFullscreenChange={setGalleryFullscreenOpen}
              className={cn(
                "min-h-[300px] flex-1 transition-all lg:min-h-0",
                focusZone === "covers" && "ring-1 ring-brand/40",
              )}
            />
          </div>

          {/* Bottom-Right Console Metadata + Name aligned flush with bottom-left CTA row (lg+) */}
          <footer
            data-testid="system-bottom-identity"
            className="hidden h-[clamp(38px,2.7vw,48px)] shrink-0 items-center justify-end gap-[clamp(10px,0.9vw,16px)] lg:flex"
          >
            {isPcExclusiveSystem && (
              <span
                data-testid="system-pc-only-badge"
                title="Metadados, capa, saves e ROM podem ficar no Google Drive, mas executar este console exige emulador nativo no PC."
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 text-[clamp(10px,0.62vw,12px)] font-semibold text-amber-200 backdrop-blur-md"
              >
                <Monitor className="h-3.5 w-3.5" />
                Exclusivo PC
              </span>
            )}
            <span className="rounded-md border border-brand/35 bg-black/55 px-[clamp(8px,0.7vw,14px)] py-[clamp(4px,0.4vh,7px)] font-display text-[clamp(9px,0.62vw,12px)] uppercase tracking-[0.22em] text-brand backdrop-blur-md">
              {CATEGORIES[system.category].label} · {system.maker} · {system.year}
            </span>
            <h1 className="text-glow max-w-[clamp(240px,28vw,560px)] truncate font-display text-[clamp(1.25rem,1.75vw,2.25rem)] font-bold leading-none text-white">
              {system.name}
            </h1>
          </footer>

          {/* Mobile Quick Action Bar (< lg) */}
          {current && (
            <div className="flex items-center gap-2 lg:hidden">
              {isMissingCurrent ? (
                <Button
                  type="button"
                  variant="brand"
                  onClick={() => void linkOrReplaceRom(current)}
                  className="h-10 flex-1 rounded-xl font-display text-xs font-bold uppercase tracking-wider shadow-glow"
                >
                  <Link2 className="h-4 w-4" />
                  Vincular jogo
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="brand"
                  title={
                    currentRoutingDecision
                      ? `${currentRoutingDecision.shortBadge} — ${currentRoutingDecision.reasonLabel}`
                      : undefined
                  }
                  onClick={launch}
                  className="h-10 flex-1 rounded-xl font-display text-xs font-bold uppercase tracking-wider shadow-glow"
                >
                  {isCloudOnlyCurrent ? (
                    <Cloud className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  {isCloudOnlyCurrent ? "Baixar e Jogar" : "Jogar"}
                </Button>
              )}
              <LetterJumpPopover
                open={mobileLetterPopoverOpen}
                onOpenChange={(nextOpen) => {
                  if (nextOpen) {
                    setMobileLetterPopoverOpen(true);
                    pointerInCoversOrLetterRef.current = true;
                    activateZone("letter", true);
                  } else {
                    closeLetterPopoverAndFocusCovers();
                  }
                }}
                activeBucket={activeLetterBucket}
                letterIndex={letterIndex}
                disabled={list.length === 0}
                isFocused={mobileLetterPopoverOpen}
                onSelectBucket={(bucket) => jumpToLetterBucket(bucket)}
                onStepBucket={cycleLetterBucket}
                onReturnToCovers={closeLetterPopoverAndFocusCovers}
                onZoneEnter={() => {
                  pointerInCoversOrLetterRef.current = true;
                }}
                onZoneLeave={() => {
                  if (!mobileLetterPopoverOpen) {
                    pointerInCoversOrLetterRef.current = false;
                  }
                }}
              />
              <Button
                type="button"
                variant="console"
                size="icon"
                disabled={isMissingCurrent}
                onClick={fav}
                aria-label={current.favorite ? "Remover dos favoritos" : "Favoritar"}
                className="h-10 w-10 shrink-0 rounded-xl"
              >
                <Star className={cn("h-4 w-4", current.favorite && "fill-hint-y text-hint-y")} />
              </Button>
              <Button
                type="button"
                variant="console"
                size="icon"
                onClick={() => setInfoOpen(true)}
                aria-label="Informações do jogo"
                className="h-10 w-10 shrink-0 rounded-xl"
              >
                <Info className="h-4 w-4" />
              </Button>
            </div>
          )}

          {/* Responsive Game List Fallback for < lg viewports */}
          <section
            onMouseEnter={() => {
              pointerInCoversOrLetterRef.current = true;
            }}
            onMouseLeave={() => {
              pointerInCoversOrLetterRef.current = false;
            }}
            className="lg:hidden"
          >
            <div
              role="listbox"
              aria-label="Jogos"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (
                  visibleLimit < list.length &&
                  el.scrollHeight - el.scrollTop - el.clientHeight < 140
                ) {
                  setVisibleLimit((prev) => Math.min(list.length, prev + BATCH_SIZE));
                }
              }}
              className="no-scrollbar max-h-[38dvh] overflow-y-auto rounded-xl border border-border bg-black/75 backdrop-blur-md"
            >
              {visibleList.map((g, i) => {
                const active = i === safeIndex;
                const missing = g.availability === "missing";
                return (
                  <button
                    key={g.id}
                    ref={(el) => {
                      rows.current[i] = el;
                    }}
                    role="option"
                    aria-selected={active}
                    type="button"
                    onClick={() => (active ? launch() : setIndex(i))}
                    className={cn(
                      "flex w-full items-center gap-2 border-l-4 px-3.5 py-2.5 text-left transition-colors",
                      active
                        ? "border-brand bg-brand/20 text-white"
                        : missing
                          ? "border-transparent text-white/55 hover:bg-white/5"
                          : "border-transparent text-white/80 hover:bg-white/10",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-display text-sm font-semibold">
                      {g.title}
                    </span>
                    {g.verificationStatus === "verified" && (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                    )}
                    {g.favorite && (
                      <Star className="h-3.5 w-3.5 shrink-0 fill-hint-y text-hint-y" />
                    )}
                    <span className="shrink-0 text-xs tabular-nums text-white/60">
                      {g.year ?? "—"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      <GameInfoModal
        open={infoOpen}
        onOpenChange={setInfoOpen}
        game={current}
        system={system}
        allGamesInSystem={lib.games}
        datEntries={datEntries}
        preferredVariants={lib.preferredVariants}
        verifiedSource={datSummary?.verifiedSource ?? datSpec?.verifiedSource}
        onPlayPrincipal={(target) => void launchGameTarget(target)}
        onPlayVariant={(target) => void launchGameTarget(target)}
        onSetPrincipalVariant={(groupKey, variant) => {
          lib.setPreferredVariant(systemId, groupKey, variant.name, current?.id);
          toast("Versão principal definida", {
            description: variant.name,
          });
        }}
        onToggleFavorite={toggleFavoriteGame}
        onApplyMedia={(target, media) => {
          if (target.availability === "missing") {
            setMissingMediaMap((prev) => ({
              ...prev,
              [target.id]: media,
            }));
          } else {
            lib.setGameFields(target.id, media);
          }
        }}
        onEdit={() => setDialog(isMissingCurrent ? "link" : "edit")}
        onLinkGame={(target) => void linkOrReplaceRom(target)}
        onRemoveLocalCache={
          cloud.removeLocalCachedRom
            ? (target) => {
                void cloud.removeLocalCachedRom(target).then(({ freedBytes }) => {
                  toast("Cópia local removida do cache", {
                    description: `${target.title}${freedBytes > 0 ? ` (${formatBytes(freedBytes)} liberados)` : ""} · mantido na nuvem.`,
                  });
                });
              }
            : undefined
        }
      />

      <GameDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        system={system}
        game={dialog === "edit" || dialog === "link" ? current : null}
        onSave={(draft) => {
          if (dialog === "edit" && current && current.availability !== "missing") {
            lib.updateGame(current.id, draft);
            toast("Jogo atualizado", { description: draft.title });
            if (draft.localRomPath || draft.romPath || draft.driveFileId) {
              void dat.verifySingleGame({ ...current, ...draft }, { silent: true });
            }
          } else {
            const g = lib.addGame(systemId, draft);
            if (filter === "favorites" || filter === "hacks") setFilter("available");
            toast("Jogo adicionado", { description: g.title });
            if (hasRomFile(g)) {
              void dat.verifySingleGame(g, { silent: true });
            }
          }
        }}
        onDelete={
          current && current.availability !== "missing"
            ? () => {
                lib.removeGame(current.id);
                toast("Jogo removido", { description: current.title });
              }
            : undefined
        }
      />

      <RomFolderScanDialog
        state={scanModal}
        system={system}
        agentReady={agent.readyToExecute}
        onClose={() => {
          scanSessionRef.current += 1;
          setScanModal({ step: "closed" });
        }}
        onWebPickSingleFile={(target) => void handleWebPickSingleFile(target)}
        onWebPickFolder={(target) => void handleWebPickFolder(target)}
        onConfirmSingle={handleConfirmSingleFromScan}
        onConfirmBatch={handleConfirmBatchFromScan}
      />

      <ConnectRomsModal
        open={connectRomsOpen}
        onOpenChange={setConnectRomsOpen}
        system={system}
        hasDatCatalog={Boolean(datSummary) && datEntries.length > 0}
        datCatalogCount={datSummary?.entryCount ?? datEntries.length}
        verifiedSource={datSummary?.verifiedSource ?? datSpec?.verifiedSource ?? "dat-o-matic"}
        datLoading={datLoading}
        datEntries={datEntries}
        libraryGames={lib.games}
        cacheLimitBytes={settings.cacheLimitGb == null ? null : settings.cacheLimitGb * 1024 ** 3}
        bridge={bridge}
        onDownloadDat={() => dat.downloadOfficialCatalog(systemId)}
        onImportDatClick={() => datImportInputRef.current?.click()}
        onApplyBatch={(mutations) => lib.applyRomScanBatch(systemId, mutations)}
        onNavigateToAvailable={() => {
          setFilter("available");
          setRegionFilter("all");
          setSearchQuery("");
          setIndex(0);
        }}
        onSingleRomConnected={(connectedGame) => {
          selectAndLaunchGame(connectedGame);
        }}
      />

      <EmulatorConfigDialog
        open={emuConfigOpen}
        onOpenChange={setEmuConfigOpen}
        initialEmulatorId={emulator?.id}
        style={consoleStyle(system)}
      />

      <ControlsDialog
        open={controlsOpen}
        onOpenChange={setControlsOpen}
        initialSystemId={system.id}
        onNavigateHub={(target) => {
          setControlsOpen(false);
          const returnTo = `/sistema/${system.id}`;
          if (target === "search") {
            navigate({ to: "/pesquisar", search: { returnTo } });
            return;
          }
          navigate({ to: "/", search: { hub: target, returnTo } });
        }}
        onGoHome={() => {
          setControlsOpen(false);
          navigate({ to: "/" });
        }}
        style={consoleStyle(system)}
      />

      {launching && (
        <LaunchOverlay
          game={launching}
          system={system}
          viaAgent={launchingViaAgent}
          onDone={finishLaunch}
          onPlayInBrowser={
            isWebPlayableSystem(system.id)
              ? () => {
                  const target = launching;
                  setLaunchingViaAgent(false);
                  setLaunching(null);
                  if (target) void openWebPlayerForGame(target);
                }
              : undefined
          }
          onAttachRom={(romPath, sizeBytes) => {
            const romFileName = fileBaseName(romPath);
            if (launching.id.startsWith("dat-missing-")) {
              const created = lib.addGame(systemId, {
                title: cleanGameDisplayTitle(launching.title || launching.officialName || ""),
                officialName: launching.officialName,
                region: launching.region,
                regions: launching.regions,
                releaseTypes: launching.releaseTypes,
                year: launching.year,
                genre: launching.genre,
                coverUrl: launching.coverUrl,
                screenshots: launching.screenshots,
                romPath,
                localRomPath: romPath,
                romFileName,
                romSizeBytes: sizeBytes,
                fileSize: sizeBytes,
                source: "local",
                availability: "available",
                datGroupKey: launching.datGroupKey,
                preferredVariantName: launching.preferredVariantName,
              });
              setLaunching(created);
              void dat.verifySingleGame(created, { silent: true });
              return;
            }
            const source: GameSource = launching.driveFileId ? "both" : "local";
            const patch = {
              romPath,
              localRomPath: romPath,
              romFileName,
              romSizeBytes: sizeBytes,
              fileSize: sizeBytes,
              source,
              availability: "available" as const,
            };
            lib.setGameFields(launching.id, patch);
            const updatedGame = { ...launching, ...patch };
            setLaunching(updatedGame);
            void dat.verifySingleGame(updatedGame, { silent: true });
          }}
        />
      )}

      <Dialog
        open={Boolean(driveDownloadState)}
        onOpenChange={(open) => {
          if (!open) {
            driveDownloadSessionRef.current += 1;
            driveDownloadAbortRef.current?.abort();
            driveDownloadAbortRef.current = null;
            setDriveDownloadState(null);
          }
        }}
      >
        <DialogContent
          style={consoleStyle(system)}
          className="max-w-md border-brand/50 bg-popover/95 backdrop-blur-xl"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-lg text-white">
              {driveDownloadState?.error ? (
                <Cloud className="h-5 w-5 text-rose-300" />
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-brand" />
              )}
              {driveDownloadState?.error ? "Falha ao baixar ROM" : "Baixando ROM sob demanda"}
            </DialogTitle>
            <DialogDescription>
              {driveDownloadState?.game.title} · cache local no navegador para próximas execuções.
            </DialogDescription>
          </DialogHeader>
          {driveDownloadState?.error ? (
            <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {driveDownloadState.error}
            </div>
          ) : (
            driveDownloadState && (
              <div className="grid gap-3 py-2">
                <Progress value={driveDownloadState.pct} className="h-2" />
                <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                  <span>{driveDownloadState.pct}% concluído</span>
                  <span>
                    {formatBytes(driveDownloadState.received)} /{" "}
                    {driveDownloadState.total > 0 ? formatBytes(driveDownloadState.total) : "—"}
                  </span>
                </div>
              </div>
            )
          )}
          <DialogFooter className="gap-2">
            {driveDownloadState?.error && (
              <Button
                type="button"
                variant="brand"
                onClick={() => {
                  const retryTarget = driveDownloadState.game;
                  setDriveDownloadState(null);
                  void openWebPlayerForGame(retryTarget);
                }}
              >
                Tentar novamente
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                driveDownloadSessionRef.current += 1;
                driveDownloadAbortRef.current?.abort();
                driveDownloadAbortRef.current = null;
                setDriveDownloadState(null);
              }}
            >
              {driveDownloadState?.error ? "Fechar" : "Cancelar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(desktopRequiredGame)}
        onOpenChange={(open) => {
          if (!open) setDesktopRequiredGame(null);
        }}
      >
        <DialogContent
          style={consoleStyle(system)}
          data-testid="desktop-required-dialog"
          className="max-w-md border-brand/50 bg-popover/95 backdrop-blur-xl"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-lg text-white">
              <Monitor className="h-5 w-5 text-brand" />
              Execução via App Desktop
            </DialogTitle>
            <DialogDescription>
              {isWebPlayableSystem(system.id)
                ? `Este jogo está configurado para executar nativamente no PC via SAUDADES Desktop (${emulator?.name ?? "Emulador PC"}).`
                : `${system.name} (${emulator?.name ?? webCoreSpec.label}) exige emulação nativa no PC e não roda diretamente no navegador. Metadados, capas, saves e a ROM ainda podem ficar salvos no Google Drive.`}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-1 text-xs text-muted-foreground">
            {desktopRequiredGame && (
              <div className="rounded-xl border border-border bg-background/55 px-3.5 py-2.5">
                <p className="font-display text-sm font-semibold text-white">
                  {desktopRequiredGame.title}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{webCoreSpec.reason}</p>
              </div>
            )}

            <div
              className={cn(
                "flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5",
                agent.readyToExecute
                  ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-200"
                  : "border-amber-400/35 bg-amber-500/10 text-amber-200",
              )}
            >
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">
                  {agent.readyToExecute
                    ? `SAUDADES Desktop conectado em 127.0.0.1:${agent.port}`
                    : agent.connected
                      ? `SAUDADES Desktop encontrado em 127.0.0.1:${agent.port} (pareamento pendente)`
                      : "App Desktop ainda não conectado"}
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  {agent.readyToExecute
                    ? "Tudo pronto para executar este jogo diretamente no seu computador."
                    : agent.connected
                      ? "Clique em 'Parear PC' e aprove no diálogo do SAUDADES Desktop para iniciar automaticamente."
                      : `${desktopCompanion.statusLabel}. Clique abaixo para acordar o SAUDADES Desktop Agent via saudades://.`}
                </p>
              </div>
            </div>

            {agent.lastError && (
              <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {agent.lastError}
              </p>
            )}
          </div>

          <DialogFooter className="flex-wrap gap-2 sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setDesktopRequiredGame(null)}>
              Cancelar
            </Button>

            {!agent.connected && (
              <Button
                type="button"
                variant="brand"
                disabled={agent.waking}
                onClick={async () => {
                  const target = desktopRequiredGame;
                  const snap = await agent.wakeAndWait("saudades://open");
                  if (snap.connected && snap.paired && target) {
                    setDesktopRequiredGame(null);
                    setLaunchingViaAgent(true);
                    setLaunching(target);
                  }
                }}
              >
                {agent.waking ? "Aguardando PC…" : "Abrir SAUDADES no PC (saudades://)"}
              </Button>
            )}

            {agent.connected && !agent.paired && (
              <Button
                type="button"
                variant="brand"
                disabled={agent.pairing}
                onClick={async () => {
                  const target = desktopRequiredGame;
                  const res = await agent.pair();
                  if (res.paired && target) {
                    setDesktopRequiredGame(null);
                    setLaunchingViaAgent(true);
                    setLaunching(target);
                  }
                }}
              >
                {agent.pairing ? "Pareando…" : "Parear PC"}
              </Button>
            )}

            {agent.readyToExecute && desktopRequiredGame && (
              <Button
                type="button"
                variant="brand"
                onClick={() => {
                  const target = desktopRequiredGame;
                  setDesktopRequiredGame(null);
                  setLaunchingViaAgent(true);
                  setLaunching(target);
                }}
              >
                <Play className="h-4 w-4 fill-current" />
                Jogar no PC
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {webPlayerSession && (
        <EmbeddedWebPlayer
          game={webPlayerSession.game}
          system={system}
          webCore={webCoreSpec}
          romBytes={webPlayerSession.romBytes}
          romFileName={webPlayerSession.romFileName}
          onSyncCloudState={
            cloud.syncWebSaveStateToCloud
              ? (bytes) => cloud.syncWebSaveStateToCloud!(webPlayerSession.game, bytes)
              : undefined
          }
          onCheckCloudState={
            cloud.hasCloudWebSaveState
              ? () => cloud.hasCloudWebSaveState!(webPlayerSession.game)
              : undefined
          }
          onRestoreCloudState={
            cloud.restoreWebSaveStateFromCloud
              ? (opts) => cloud.restoreWebSaveStateFromCloud!(webPlayerSession.game, opts)
              : undefined
          }
          onExit={(played) => {
            const exitedGame = webPlayerSession.game;
            setWebPlayerSession(null);
            setFpsRevision((prev) => prev + 1);
            if (played && !exitedGame.id.startsWith("dat-missing-")) {
              playRef.current(exitedGame.id);
              void cloud.backupSaveAfterExit?.(exitedGame);
            }
          }}
        />
      )}
    </div>
  );
}
