import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Compass,
  HardDrive,
  Loader2,
  Monitor,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useOptionalContextualTour } from "@/components/nexo/ContextualTour";
import { EmbeddedWebPlayer } from "@/components/nexo/EmbeddedWebPlayer";
import { GameCoverTile } from "@/components/nexo/GameCoverTile";
import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { HintBar } from "@/components/nexo/HintBar";
import {
  HubScreenHeader,
  sanitizeHubReturnTo,
  type HubScreenId,
} from "@/components/nexo/HubScreenHeader";
import { LaunchOverlay } from "@/components/nexo/LaunchOverlay";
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
import { computeCoverBoxSize, getCoverTemplate } from "@/data/cover-templates";
import { getDatSource } from "@/data/dat-sources";
import { getEmulatorForSystem } from "@/data/emulators";
import { SYSTEMS, getSystem, type GameSystem } from "@/data/systems";
import { getWebCoreSpec, isWebPlayableSystem } from "@/data/web-cores";
import { useControls } from "@/hooks/use-controls";
import { useDesktopAgent } from "@/lib/agent-client";
import { useOptionalCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { useDatCatalog } from "@/lib/dat-catalog";
import { cleanGameDisplayTitle, type DatGameEntry } from "@/lib/dat-parser";
import { formatBytes, getDesktopBridge } from "@/lib/desktop-bridge";
import { useEnrichment } from "@/lib/enrichment-orchestrator";
import {
  decideLaunchRoute,
  normalizeExecutionMode,
  readBrowserHardwareProfile,
  readSystemFpsAverage,
} from "@/lib/launch-router";
import { useLibrary } from "@/lib/library";
import { fileBaseName, hasRomFile, type Game, type GameSource } from "@/lib/library-core";
import type { EnrichedMetadataPatch } from "@/lib/media-enricher";
import { usePreferences } from "@/lib/preferences";
import {
  DEFAULT_SEARCH_RESULT_LIMIT,
  buildGlobalSearchIndex,
  buildPersonalizedRecommendations,
  searchGlobalGames,
  type GlobalIndexedGame,
  type RecommendedGame,
  type SearchAvailabilityFilter,
} from "@/lib/recommendations";
import { getAllowedRomExtensions } from "@/lib/rom-folder-scan";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/pesquisar")({
  validateSearch: (search: Record<string, unknown>): { returnTo?: string | undefined } => ({
    returnTo: sanitizeHubReturnTo(search["returnTo"]),
  }),
  head: () => ({
    meta: [
      { title: "Pesquisar & Recomendações — SAUDADES" },
      {
        name: "description",
        content:
          "Pesquisa global entre todos os consoles e recomendações personalizadas baseadas no seu perfil de jogador no SAUDADES.",
      },
      { property: "og:title", content: "Pesquisar & Recomendações — SAUDADES" },
      {
        property: "og:description",
        content:
          "Encontre qualquer jogo da sua coleção ou catálogo e descubra títulos que combinam com você.",
      },
    ],
  }),
  component: SearchPage,
});

function computeLargeCardCoverSize(
  systemId: string,
  slotWidth = 196,
): { width: number; height: number } {
  const clampedMax = Math.max(124, Math.min(252, Math.round(slotWidth)));
  const ratio = getCoverTemplate(systemId).aspectRatio;
  return computeCoverBoxSize(ratio, true, {
    maxWidth: clampedMax,
    maxHeight: Math.round(clampedMax * 1.02),
  });
}

function mergeMissingOverlay(
  game: Game,
  localPatch: EnrichedMetadataPatch | undefined,
  globalPatch: EnrichedMetadataPatch | undefined,
): Game {
  if (!localPatch && !globalPatch) return game;
  const mergedShots =
    localPatch?.screenshots && localPatch.screenshots.some(Boolean)
      ? localPatch.screenshots
      : globalPatch?.screenshots && globalPatch.screenshots.some(Boolean)
        ? globalPatch.screenshots
        : game.screenshots;
  return {
    ...game,
    ...(globalPatch ?? {}),
    ...(localPatch ?? {}),
    coverUrl: localPatch?.coverUrl || globalPatch?.coverUrl || game.coverUrl,
    mediaUrl: localPatch?.mediaUrl || globalPatch?.mediaUrl || game.mediaUrl,
    screenshots: mergedShots,
  };
}

function SearchPage() {
  const navigate = useNavigate();
  const routeSearch = Route.useSearch();
  const returnTo = routeSearch?.returnTo;
  const lib = useLibrary();
  const dat = useDatCatalog();
  const enrichment = useEnrichment();
  const cloud = useOptionalCloudSync();
  const bridge = useMemo(() => getDesktopBridge(), []);
  const agent = useDesktopAgent(!bridge.isElectron);
  const { settings, favoriteSystemIds, recentSystemIds, recordVisitedSystem } = usePreferences();

  const [rawQuery, setRawQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [availabilityFilter, setAvailabilityFilter] = useState<SearchAvailabilityFilter>("all");
  const [systemFilter, setSystemFilter] = useState<string>("all");
  const [genreFilter, setGenreFilter] = useState<string>("all");
  const [resultLimit, setResultLimit] = useState(DEFAULT_SEARCH_RESULT_LIMIT);
  const [loadingCatalogs, setLoadingCatalogs] = useState(false);

  const [selectedTarget, setSelectedTarget] = useState<{
    systemId: string;
    gameId: string;
    snapshot: GlobalIndexedGame;
  } | null>(null);
  const [localMediaMap, setLocalMediaMap] = useState<Record<string, EnrichedMetadataPatch>>({});
  const [launching, setLaunching] = useState<{
    game: Game;
    system: GameSystem;
    viaAgent?: boolean | undefined;
  } | null>(null);
  const [webPlayerSession, setWebPlayerSession] = useState<{
    game: Game;
    system: GameSystem;
    romBytes: Uint8Array;
    romFileName: string;
  } | null>(null);
  const [driveDownloadState, setDriveDownloadState] = useState<{
    game: Game;
    system: GameSystem;
    pct: number;
    received: number;
    total: number;
  } | null>(null);
  const driveDownloadSessionRef = useRef(0);
  const [desktopRequired, setDesktopRequired] = useState<{
    game: Game;
    system: GameSystem;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const loadedCatalogsOnceRef = useRef(false);

  // Debounce query ~150ms so fast typing stays fluid even with large .dat indexes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(rawQuery);
      setResultLimit(DEFAULT_SEARCH_RESULT_LIMIT);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [rawQuery]);

  const ensureCatalogLoaded = dat.ensureCatalogLoaded;
  const getCatalogEntries = dat.getCatalogEntries;
  const hydrateSystemFromCache = enrichment.hydrateSystemFromCache;

  // Incrementally hydrate cached .dat catalogs & enrichment cache from IndexedDB on mount
  const datSummaryIds = useMemo(() => Object.keys(dat.summaries).sort(), [dat.summaries]);

  useEffect(() => {
    if (datSummaryIds.length === 0 || loadedCatalogsOnceRef.current) return;
    loadedCatalogsOnceRef.current = true;
    let cancelled = false;

    const loadAllCachedCatalogs = async () => {
      setLoadingCatalogs(true);
      try {
        for (const sysId of datSummaryIds) {
          if (cancelled) return;
          await ensureCatalogLoaded(sysId);
          await hydrateSystemFromCache(sysId);
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 0);
          });
        }
      } finally {
        if (!cancelled) setLoadingCatalogs(false);
      }
    };

    void loadAllCachedCatalogs();
    return () => {
      cancelled = true;
    };
  }, [datSummaryIds, ensureCatalogLoaded, hydrateSystemFromCache]);

  const datCatalogsBySystem = useMemo(() => {
    const map: Record<string, readonly DatGameEntry[]> = {};
    for (const sys of SYSTEMS) {
      const entries = getCatalogEntries(sys.id);
      if (entries.length > 0) {
        map[sys.id] = entries;
      }
    }
    return map;
  }, [getCatalogEntries]);

  const searchIndex = useMemo(
    () =>
      buildGlobalSearchIndex({
        games: lib.games,
        systems: SYSTEMS,
        datCatalogsBySystem,
        cacheOverlayByKey: enrichment.cacheOverlayByKey,
        use1G1R: settings.catalog1G1R,
        preferredVariants: lib.preferredVariants,
      }),
    [
      lib.games,
      datCatalogsBySystem,
      enrichment.cacheOverlayByKey,
      settings.catalog1G1R,
      lib.preferredVariants,
    ],
  );

  const hasActiveCriteria =
    debouncedQuery.trim().length > 0 ||
    availabilityFilter !== "all" ||
    systemFilter !== "all" ||
    genreFilter !== "all";

  const searchOutput = useMemo(() => {
    if (!hasActiveCriteria) return null;
    return searchGlobalGames(searchIndex, {
      query: debouncedQuery,
      availability: availabilityFilter,
      systemId: systemFilter,
      genre: genreFilter,
      limit: resultLimit,
    });
  }, [
    hasActiveCriteria,
    searchIndex,
    debouncedQuery,
    availabilityFilter,
    systemFilter,
    genreFilter,
    resultLimit,
  ]);

  const recommendations = useMemo(
    () =>
      buildPersonalizedRecommendations(searchIndex, {
        favoriteSystemIds,
        recentSystemIds,
        limitPerSection: 12,
      }),
    [searchIndex, favoriteSystemIds, recentSystemIds],
  );

  const liveSelectedEntry = useMemo(() => {
    if (!selectedTarget) return null;
    const found = searchIndex.items.find(
      (item) =>
        item.system.id === selectedTarget.systemId && item.game.id === selectedTarget.gameId,
    );
    const base = found ?? selectedTarget.snapshot;
    const isMissingEntry =
      base.game.availability === "missing" || base.game.id.startsWith("dat-missing-");
    const globalOv = isMissingEntry ? enrichment.missingOverlayMap[base.game.id] : undefined;
    const localOv = localMediaMap[base.game.id];
    if (!globalOv && !localOv) return base;
    return {
      ...base,
      game: mergeMissingOverlay(base.game, localOv, globalOv),
    };
  }, [selectedTarget, searchIndex.items, enrichment.missingOverlayMap, localMediaMap]);

  const themeSystem = useMemo(() => {
    if (liveSelectedEntry) return liveSelectedEntry.system;
    if (systemFilter !== "all") {
      const chosen = getSystem(systemFilter);
      if (chosen) return chosen;
    }
    if (lib.lastSystemId) {
      const last = getSystem(lib.lastSystemId);
      if (last) return last;
    }
    return recommendations.profile.topSystems[0]?.system ?? SYSTEMS[0]!;
  }, [liveSelectedEntry, systemFilter, lib.lastSystemId, recommendations.profile.topSystems]);

  const goBackOrigin = useCallback(() => {
    if (returnTo) {
      if (returnTo.startsWith("/sistema/")) {
        const sysId = returnTo.slice("/sistema/".length);
        if (sysId) {
          navigate({ to: "/sistema/$systemId", params: { systemId: sysId } });
          return;
        }
      }
      navigate({ to: returnTo as "/" });
      return;
    }
    navigate({ to: "/" });
  }, [navigate, returnTo]);

  const goHome = useCallback(() => {
    navigate({ to: "/" });
  }, [navigate]);

  const handleNavigateHub = useCallback(
    (target: HubScreenId) => {
      if (target === "search") return;
      navigate({
        to: "/",
        search: { hub: target, ...(returnTo ? { returnTo } : {}) },
      });
    },
    [navigate, returnTo],
  );

  const resetFilters = useCallback(() => {
    setRawQuery("");
    setDebouncedQuery("");
    setAvailabilityFilter("all");
    setSystemFilter("all");
    setGenreFilter("all");
    setResultLimit(DEFAULT_SEARCH_RESULT_LIMIT);
    searchInputRef.current?.focus();
  }, []);

  const handleOpenDetails = useCallback(
    (entry: GlobalIndexedGame) => {
      setSelectedTarget({
        systemId: entry.system.id,
        gameId: entry.game.id,
        snapshot: entry,
      });
      void dat.ensureCatalogLoaded(entry.system.id);
      void enrichment.hydrateSystemFromCache(entry.system.id);
    },
    [dat, enrichment],
  );

  const handleOpenInConsole = useCallback(
    (systemId: string, gameId: string) => {
      lib.setLastSystemId(systemId);
      recordVisitedSystem(systemId);
      navigate({
        to: "/sistema/$systemId",
        params: { systemId },
        search: { game: gameId },
      });
    },
    [lib, navigate, recordVisitedSystem],
  );

  const openWebPlayerFromSearch = useCallback(
    async (target: Game, sys: GameSystem) => {
      if (target.availability === "missing" || !hasRomFile(target)) {
        setLaunching({ game: target, system: sys, viaAgent: false });
        return;
      }

      const localPath = target.localRomPath ?? target.romPath;
      const romFileName = target.romFileName || fileBaseName(localPath) || `${target.id}.rom`;

      try {
        let romBytes = bridge.readCachedRomBytes
          ? await bridge.readCachedRomBytes({ gameId: target.id, localPath })
          : null;

        if (!romBytes && target.driveFileId && cloud?.downloadDriveRomToCache) {
          const dlId = ++driveDownloadSessionRef.current;
          setDriveDownloadState({
            game: target,
            system: sys,
            pct: 5,
            received: 0,
            total: target.fileSize ?? target.romSizeBytes ?? 0,
          });
          const cached = await cloud.downloadDriveRomToCache(target, (pct, received, total) => {
            if (driveDownloadSessionRef.current !== dlId) return;
            setDriveDownloadState({ game: target, system: sys, pct, received, total });
          });
          if (driveDownloadSessionRef.current !== dlId) return;
          setDriveDownloadState(null);
          romBytes = bridge.readCachedRomBytes
            ? await bridge.readCachedRomBytes({ gameId: target.id, localPath: cached.localPath })
            : await bridge.readLocalFileBytes(cached.localPath);
        } else if (!romBytes && target.romUrl) {
          const dlId = ++driveDownloadSessionRef.current;
          setDriveDownloadState({
            game: target,
            system: sys,
            pct: 15,
            received: 0,
            total: target.romSizeBytes ?? 0,
          });
          const res = await fetch(target.romUrl);
          if (!res.ok) {
            throw new Error(`Falha ao baixar ROM (${res.status}).`);
          }
          const downloaded = new Uint8Array(await res.arrayBuffer());
          if (driveDownloadSessionRef.current !== dlId) return;
          if (bridge.writeCachedRomBytes) {
            const cached = await bridge.writeCachedRomBytes({
              gameId: target.id,
              systemId: sys.id,
              title: target.title,
              fileName: romFileName,
              bytes: downloaded,
              cacheLimitBytes:
                settings?.cacheLimitGb === null || settings?.cacheLimitGb === undefined
                  ? null
                  : settings.cacheLimitGb * 1024 ** 3,
            });
            lib.setGameFields(target.id, {
              localRomPath: cached.localPath,
              romPath: cached.localPath,
              source: target.driveFileId ? "both" : "local",
              fileSize: cached.bytes,
            });
          }
          setDriveDownloadState(null);
          romBytes = downloaded;
        }

        if (!romBytes || romBytes.byteLength === 0) {
          setLaunching({ game: target, system: sys, viaAgent: false });
          return;
        }

        if (cloud?.ensureBiosAvailable) {
          void cloud.ensureBiosAvailable(sys.id).catch(() => undefined);
        }

        setWebPlayerSession({
          game: target,
          system: sys,
          romBytes,
          romFileName,
        });
      } catch (err) {
        setDriveDownloadState(null);
        toast.error("Não foi possível preparar a ROM", {
          description:
            err instanceof Error ? err.message : "Erro ao carregar ROM para execução no navegador.",
        });
      }
    },
    [bridge, cloud, lib, settings?.cacheLimitGb],
  );

  const launchFromSearch = useCallback(
    async (target: Game, sys: GameSystem) => {
      lib.setLastSystemId(sys.id);
      recordVisitedSystem(sys.id);
      setSelectedTarget(null);

      const executionMode = normalizeExecutionMode(
        settings?.executionMode,
        settings?.preferPcAgentForWebGames,
      );
      const hw = readBrowserHardwareProfile();
      const measuredSystemFps = readSystemFpsAverage(sys.id);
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
        setDesktopRequired({ game: target, system: sys });
        void agent.refresh?.({ force: true });
        return;
      }

      if (decision.target === "pc") {
        setLaunching({ game: target, system: sys, viaAgent: !bridge.isElectron });
        return;
      }

      if (decision.lowPerformanceWarning) {
        toast(decision.lowPerformanceWarning);
      }
      await openWebPlayerFromSearch(target, sys);
    },
    [
      agent,
      bridge.isElectron,
      lib,
      openWebPlayerFromSearch,
      recordVisitedSystem,
      settings?.executionMode,
      settings?.gameExecutionOverrides,
      settings?.preferPcAgentForWebGames,
    ],
  );

  const handleLinkGameInModal = useCallback(
    async (target: Game, sys: GameSystem) => {
      const picked = await bridge.pickRomFile(sys.id, getAllowedRomExtensions(sys.id));
      if (!picked) return;

      if (target.availability === "missing" || target.id.startsWith("dat-missing-")) {
        const created = lib.addGame(sys.id, {
          title: cleanGameDisplayTitle(target.title || target.officialName || ""),
          officialName: target.officialName,
          region: target.region,
          regions: target.regions,
          releaseTypes: target.releaseTypes,
          year: target.year,
          genre: target.genre,
          synopsis: target.synopsis,
          developer: target.developer,
          publisher: target.publisher,
          players: target.players,
          coverUrl: target.coverUrl,
          mediaUrl: target.mediaUrl,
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
        toast("Jogo vinculado", { description: created.title });
        void dat.verifySingleGame(created, { autoDownloadDat: false });
        setSelectedTarget((prev) =>
          prev
            ? {
                systemId: sys.id,
                gameId: created.id,
                snapshot: {
                  ...prev.snapshot,
                  game: created,
                  isAvailable: true,
                  hasFile: true,
                },
              }
            : null,
        );
        return;
      }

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
      toast("Arquivo vinculado", { description: picked.name });
      void dat.verifySingleGame({ ...target, ...patch }, { autoDownloadDat: false });
    },
    [bridge, dat, lib],
  );

  useControls(
    {
      back: () => {
        if (
          launching ||
          webPlayerSession ||
          driveDownloadState ||
          selectedTarget ||
          desktopRequired
        )
          return;
        goBackOrigin();
      },
      lb: () => {
        if (
          launching ||
          webPlayerSession ||
          driveDownloadState ||
          selectedTarget ||
          desktopRequired
        )
          return;
        handleNavigateHub("history");
      },
      rb: () => {
        if (
          launching ||
          webPlayerSession ||
          driveDownloadState ||
          selectedTarget ||
          desktopRequired
        )
          return;
        handleNavigateHub("config");
      },
    },
    launching === null &&
      webPlayerSession === null &&
      driveDownloadState === null &&
      selectedTarget === null &&
      desktopRequired === null,
  );

  // Allow "/" or Ctrl+K anywhere outside inputs to focus the search box
  useEffect(() => {
    if (launching || webPlayerSession || driveDownloadState || selectedTarget || desktopRequired)
      return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (typeof e.key !== "string") return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktopRequired, driveDownloadState, launching, selectedTarget, webPlayerSession]);

  const tour = useOptionalContextualTour();
  useEffect(() => {
    if (!tour) return;
    const blocked = Boolean(
      selectedTarget || webPlayerSession || launching || desktopRequired || driveDownloadState,
    );
    tour.maybeStartTour("search", { blocked });
  }, [desktopRequired, driveDownloadState, launching, selectedTarget, tour, webPlayerSession]);

  const modalSystem = liveSelectedEntry?.system;
  const modalAllGamesInSystem = useMemo(() => {
    if (!modalSystem) return [];
    return lib.games.filter((g) => g.systemId === modalSystem.id);
  }, [lib.games, modalSystem]);

  return (
    <div
      style={consoleStyle(themeSystem)}
      data-testid="search-screen"
      className="fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-[#08090c] text-white select-none"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 68% 48% at 50% 0%, color-mix(in oklab, var(--brand) 16%, transparent), transparent 70%)",
        }}
      />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-[clamp(10px,min(1.5vw,2.2vh),30px)] overflow-hidden p-[clamp(12px,min(2vw,2.8vh),48px)]">
        <HubScreenHeader
          screenId="search"
          headerTestId="search-header"
          backTestId="search-back-btn"
          onBack={goBackOrigin}
          onNavigateHub={handleNavigateHub}
          onGoHome={goHome}
        />

        {/* Prominent Hero Search Bar + Compact Filters Strip Below */}
        <section
          aria-label="Pesquisa global"
          className="flex min-w-0 shrink-0 flex-col gap-[clamp(8px,min(1vw,1.45vh),18px)]"
        >
          <div
            data-tour="search-input"
            className="relative flex h-[clamp(44px,min(4.4vw,6.2vh),82px)] items-center rounded-[clamp(14px,min(1.4vw,2vh),24px)] border-2 border-white/20 bg-black/75 shadow-[0_14px_38px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-all duration-150 focus-within:border-brand focus-within:shadow-[0_0_32px_color-mix(in_oklab,var(--brand)_32%,transparent)]"
          >
            <Search
              className="pointer-events-none ml-[clamp(14px,min(1.5vw,2.2vh),28px)] h-[clamp(18px,min(1.6vw,2.3vh),32px)] w-[clamp(18px,min(1.6vw,2.3vh),32px)] shrink-0 text-brand"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              autoFocus
              value={rawQuery}
              onChange={(e) => setRawQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (rawQuery.trim().length > 0) {
                    e.preventDefault();
                    setRawQuery("");
                    setDebouncedQuery("");
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              placeholder="Buscar jogo, console, gênero, desenvolvedora ou ano..."
              aria-label="Pesquisar jogos em todos os consoles"
              className="h-full min-w-0 flex-1 bg-transparent px-[clamp(12px,min(1.2vw,1.8vh),24px)] font-sans text-[clamp(15px,min(1.35vw,2vh),28px)] text-white placeholder:text-white/45 focus:outline-none"
            />
            {rawQuery ? (
              <button
                type="button"
                onClick={() => {
                  setRawQuery("");
                  setDebouncedQuery("");
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                title="Limpar busca"
                className="mr-[clamp(10px,min(1.1vw,1.6vh),22px)] inline-flex h-[clamp(34px,min(2.8vw,4vh),54px)] w-[clamp(34px,min(2.8vw,4vh),54px)] shrink-0 cursor-pointer items-center justify-center rounded-xl bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white"
              >
                <X className="h-[clamp(18px,min(1.4vw,2vh),28px)] w-[clamp(18px,min(1.4vw,2vh),28px)]" />
              </button>
            ) : (
              <kbd className="mr-[clamp(12px,min(1.2vw,1.8vh),24px)] hidden shrink-0 rounded-lg border border-white/15 bg-white/5 px-[clamp(8px,min(0.7vw,1.1vh),16px)] py-[clamp(4px,min(0.35vw,0.5vh),8px)] font-sans text-[clamp(11px,min(0.85vw,1.25vh),18px)] font-medium text-white/45 sm:inline-block">
                /
              </kbd>
            )}
          </div>

          {/* Compact Filters Row + Subtle Index Counter */}
          <div
            aria-label="Filtros de pesquisa"
            className="flex flex-wrap items-center gap-[clamp(8px,min(0.9vw,1.3vh),16px)] text-[clamp(11px,min(0.85vw,1.25vh),18px)]"
          >
            <div
              role="group"
              aria-label="Filtrar por disponibilidade"
              className="inline-flex max-w-full shrink-0 items-center rounded-xl border border-white/15 bg-black/55 p-0.5 backdrop-blur-md"
            >
              {(
                [
                  { id: "all", label: "Todos" },
                  { id: "available", label: "Só disponíveis (com arquivo)" },
                ] as const
              ).map((opt) => {
                const active = availabilityFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setAvailabilityFilter(opt.id);
                      setResultLimit(DEFAULT_SEARCH_RESULT_LIMIT);
                    }}
                    className={cn(
                      "cursor-pointer rounded-lg px-[clamp(10px,min(0.9vw,1.35vh),18px)] py-[clamp(5px,min(0.45vw,0.7vh),10px)] font-display text-[clamp(11px,min(0.85vw,1.25vh),18px)] font-semibold transition-colors",
                      active
                        ? "bg-brand text-brand-foreground"
                        : "text-white/75 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <select
              aria-label="Filtrar por console"
              value={systemFilter}
              onChange={(e) => {
                setSystemFilter(e.target.value);
                setResultLimit(DEFAULT_SEARCH_RESULT_LIMIT);
              }}
              className="h-[clamp(32px,min(2.4vw,3.6vh),48px)] max-w-full min-w-0 cursor-pointer rounded-lg border border-white/15 bg-black/65 px-[clamp(10px,min(0.9vw,1.35vh),18px)] font-sans text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/90 outline-none backdrop-blur-md transition-colors hover:border-white/30 focus:border-brand"
            >
              <option value="all">Console: Todos</option>
              {searchIndex.systemsWithGames.map(({ system, count }) => (
                <option key={system.id} value={system.id}>
                  {system.name} ({count.toLocaleString("pt-BR")})
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por gênero"
              value={genreFilter}
              onChange={(e) => {
                setGenreFilter(e.target.value);
                setResultLimit(DEFAULT_SEARCH_RESULT_LIMIT);
              }}
              className="h-[clamp(32px,min(2.4vw,3.6vh),48px)] max-w-full min-w-0 cursor-pointer rounded-lg border border-white/15 bg-black/65 px-[clamp(10px,min(0.9vw,1.35vh),18px)] font-sans text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/90 outline-none backdrop-blur-md transition-colors hover:border-white/30 focus:border-brand"
            >
              <option value="all">Gênero: Todos</option>
              {searchIndex.genres.map((genre) => (
                <option key={genre} value={genre}>
                  {genre}
                </option>
              ))}
            </select>

            {hasActiveCriteria && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                className="h-[clamp(32px,min(2.4vw,3.6vh),48px)] px-[clamp(10px,min(0.9vw,1.35vh),18px)] text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/70 hover:text-white"
              >
                <RotateCcw className="h-[clamp(14px,min(1vw,1.45vh),22px)] w-[clamp(14px,min(1vw,1.45vh),22px)]" />
                Limpar filtros
              </Button>
            )}

            <p className="ml-auto text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/55 tabular-nums">
              {searchIndex.totalAvailableCount.toLocaleString("pt-BR")} disponíveis
              {searchIndex.totalCatalogCount > 0 &&
                ` · ${searchIndex.totalCatalogCount.toLocaleString("pt-BR")} no catálogo .dat`}
              {` · ${searchIndex.systemsWithGames.length} plataformas`}
              {loadingCatalogs && " · Carregando catálogos..."}
            </p>
          </div>
        </section>

        {/* Main Content: Search Results OR Personalized Recommendations */}
        <main
          data-tour="search-results"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-[clamp(16px,min(2.2vw,3.2vh),44px)] overflow-y-auto pr-1"
        >
          {hasActiveCriteria && searchOutput ? (
            <section aria-label="Resultados da pesquisa" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-[clamp(18px,min(1.5vw,2.2vh),32px)] font-bold text-white">
                  Resultados da pesquisa
                </h2>
                <p className="text-[clamp(12px,min(0.95vw,1.4vh),20px)] text-white/65 tabular-nums">
                  {searchOutput.totalMatches === 0
                    ? "Nenhum título encontrado"
                    : searchOutput.hasMore
                      ? `Exibindo ${searchOutput.results.length} de ${searchOutput.totalMatches.toLocaleString("pt-BR")} resultados`
                      : `${searchOutput.totalMatches.toLocaleString("pt-BR")} ${
                          searchOutput.totalMatches === 1 ? "resultado" : "resultados"
                        }`}
                </p>
              </div>

              {searchOutput.results.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-black/50 px-6 py-12 text-center">
                  <p className="font-display text-base font-semibold text-white">
                    Nenhum jogo encontrado com esses critérios
                  </p>
                  <p className="mt-1.5 text-sm text-white/65">
                    Tente buscar por outro título, ajustar o console/gênero ou alternar para
                    &ldquo;Todos&rdquo;.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={resetFilters}
                    className="mt-4"
                  >
                    Ver recomendações
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-[clamp(12px,min(1.4vw,2vh),28px)] sm:grid-cols-[repeat(auto-fill,minmax(clamp(164px,min(14.5vw,21vh),276px),1fr))]">
                    {searchOutput.results.map((item) => (
                      <MinimalGameCard
                        key={`${item.system.id}::${item.game.id}`}
                        entry={item}
                        onSelect={() => handleOpenDetails(item)}
                      />
                    ))}
                  </div>

                  {searchOutput.hasMore && (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setResultLimit((prev) => prev + 60)}
                      >
                        Carregar mais resultados (
                        {(searchOutput.totalMatches - searchOutput.results.length).toLocaleString(
                          "pt-BR",
                        )}{" "}
                        restantes)
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>
          ) : (
            <div className="flex flex-col gap-[clamp(18px,min(2.4vw,3.4vh),44px)]">
              {/* Detected Gamer Profile Summary */}
              <section
                aria-label="Perfil detectado do jogador"
                className="flex flex-col gap-2 rounded-2xl border border-white/12 bg-black/45 px-[clamp(14px,min(1.5vw,2.2vh),28px)] py-[clamp(10px,min(1vw,1.5vh),20px)] backdrop-blur-md sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-[clamp(10px,min(1vw,1.4vh),18px)]">
                  <Sparkles
                    className="mt-0.5 h-[clamp(18px,min(1.3vw,1.9vh),28px)] w-[clamp(18px,min(1.3vw,1.9vh),28px)] shrink-0 text-brand"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-display text-[clamp(14px,min(1.15vw,1.7vh),24px)] font-bold text-white">
                      {recommendations.profile.summaryHeadline}
                    </h2>
                    <p className="mt-0.5 text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/65">
                      {recommendations.isStarterFallback
                        ? "Jogue alguns títulos ou marque favoritos com ★ para personalizar suas recomendações locais."
                        : [
                            recommendations.profile.topGenres.length > 0 &&
                              `Gêneros em alta: ${recommendations.profile.topGenres
                                .slice(0, 3)
                                .map((g) => g.genre)
                                .join(" · ")}`,
                            recommendations.profile.topSystems.length > 0 &&
                              `Plataformas: ${recommendations.profile.topSystems
                                .slice(0, 3)
                                .map((s) => s.system.short)
                                .join(" · ")}`,
                            recommendations.profile.preferredDecade &&
                              `Era favorita: anos ${
                                recommendations.profile.preferredDecade % 100 === 0
                                  ? "2000"
                                  : String(recommendations.profile.preferredDecade % 100).padStart(
                                      2,
                                      "0",
                                    )
                              }`,
                          ]
                            .filter(Boolean)
                            .join("  |  ")}
                    </p>
                  </div>
                </div>
                {!recommendations.isStarterFallback && (
                  <p className="shrink-0 text-[clamp(11px,min(0.85vw,1.25vh),18px)] text-white/55 tabular-nums">
                    {recommendations.profile.playedCount} jogado(s) ·{" "}
                    {recommendations.profile.favoriteCount} favorito(s)
                  </p>
                )}
              </section>

              {recommendations.isStarterFallback ? (
                <RecommendationShelf
                  title="Sugestões para começar"
                  subtitle="Clássicos selecionados entre diferentes consoles para você explorar agora"
                  icon={<Compass className="h-4 w-4 text-brand" aria-hidden="true" />}
                  items={recommendations.starterSuggestions}
                  onSelect={handleOpenDetails}
                />
              ) : (
                <>
                  {recommendations.readyToPlay.length > 0 && (
                    <RecommendationShelf
                      title="Para jogar agora (na sua coleção)"
                      subtitle="Títulos disponíveis no seu acervo alinhados ao seu gosto que você ainda não jogou recentemente"
                      icon={<Play className="h-4 w-4 text-brand" aria-hidden="true" />}
                      items={recommendations.readyToPlay}
                      onSelect={handleOpenDetails}
                    />
                  )}

                  {recommendations.discoveries.length > 0 && (
                    <RecommendationShelf
                      title="Descobertas que combinam com você"
                      subtitle="Sugestões dos seus catálogos e plataformas por gênero, época e franquia"
                      icon={<Compass className="h-4 w-4 text-brand" aria-hidden="true" />}
                      items={recommendations.discoveries}
                      onSelect={handleOpenDetails}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </main>

        <footer className="hidden shrink-0 justify-center pt-0 md:flex">
          <HintBar
            variant="capsule"
            hints={[{ button: "B", label: "Voltar", onPress: goBackOrigin }]}
          />
        </footer>
      </div>

      {/* Rich Details Modal with Large Screenshots Gallery */}
      {liveSelectedEntry && modalSystem && (
        <GameInfoModal
          open={Boolean(selectedTarget)}
          onOpenChange={(open) => {
            if (!open) setSelectedTarget(null);
          }}
          game={liveSelectedEntry.game}
          system={modalSystem}
          allGamesInSystem={modalAllGamesInSystem}
          datEntries={datCatalogsBySystem[modalSystem.id] ?? []}
          preferredVariants={lib.preferredVariants}
          verifiedSource={
            dat.summaries[modalSystem.id]?.verifiedSource ??
            getDatSource(modalSystem.id)?.verifiedSource
          }
          showGallery
          preferLinkWhenNoFile
          closeOnLink={false}
          autoEnrichOnOpen
          onPlayPrincipal={(target) => launchFromSearch(target, modalSystem)}
          onPlayVariant={(target) => launchFromSearch(target, modalSystem)}
          onSetPrincipalVariant={(groupKey, variant) => {
            lib.setPreferredVariant(
              modalSystem.id,
              groupKey,
              variant.name,
              liveSelectedEntry.game.id,
            );
            toast("Versão principal definida", { description: variant.name });
          }}
          onToggleFavorite={(target) => {
            if (target.availability === "missing") return;
            lib.favorite(target.id);
            toast(target.favorite ? "Removido dos favoritos" : "Adicionado aos favoritos", {
              description: target.title,
            });
          }}
          onApplyMedia={(target, media) => {
            if (target.availability === "missing") {
              setLocalMediaMap((prev) => ({
                ...prev,
                [target.id]: media,
              }));
            } else {
              lib.setGameFields(target.id, media);
            }
          }}
          onLinkGame={(target) => void handleLinkGameInModal(target, modalSystem)}
          onOpenInConsole={(target) => handleOpenInConsole(modalSystem.id, target.id)}
        />
      )}

      {launching && (
        <LaunchOverlay
          game={launching.game}
          system={launching.system}
          viaAgent={launching.viaAgent}
          onPlayInBrowser={
            isWebPlayableSystem(launching.system.id)
              ? () => {
                  const target = launching;
                  setLaunching(null);
                  void openWebPlayerFromSearch(target.game, target.system);
                }
              : undefined
          }
          onDone={(played) => {
            if (played && !launching.game.id.startsWith("dat-missing-")) {
              lib.play(launching.game.id);
            }
            lib.setLastSystemId(launching.system.id);
            recordVisitedSystem(launching.system.id);
            setLaunching(null);
          }}
          onAttachRom={(romPath, sizeBytes) => {
            const romFileName = fileBaseName(romPath);
            const target = launching.game;
            if (target.id.startsWith("dat-missing-")) {
              const created = lib.addGame(launching.system.id, {
                title: cleanGameDisplayTitle(target.title || target.officialName || ""),
                officialName: target.officialName,
                region: target.region,
                regions: target.regions,
                releaseTypes: target.releaseTypes,
                year: target.year,
                genre: target.genre,
                coverUrl: target.coverUrl,
                screenshots: target.screenshots,
                romPath,
                localRomPath: romPath,
                romFileName,
                romSizeBytes: sizeBytes,
                fileSize: sizeBytes,
                source: "local",
                availability: "available",
                datGroupKey: target.datGroupKey,
                preferredVariantName: target.preferredVariantName,
              });
              setLaunching({
                game: created,
                system: launching.system,
                viaAgent: launching.viaAgent,
              });
              return;
            }
            const source: GameSource = target.driveFileId ? "both" : "local";
            const patch = {
              romPath,
              localRomPath: romPath,
              romFileName,
              romSizeBytes: sizeBytes,
              fileSize: sizeBytes,
              source,
              availability: "available" as const,
            };
            lib.setGameFields(target.id, patch);
            setLaunching({
              game: { ...target, ...patch },
              system: launching.system,
              viaAgent: launching.viaAgent,
            });
          }}
        />
      )}

      <Dialog
        open={Boolean(desktopRequired)}
        onOpenChange={(open) => {
          if (!open) setDesktopRequired(null);
        }}
      >
        <DialogContent
          style={desktopRequired ? consoleStyle(desktopRequired.system) : undefined}
          data-testid="search-desktop-required-dialog"
          className="max-w-md border-brand/50 bg-popover/95 backdrop-blur-xl"
        >
          {desktopRequired && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 font-display text-lg text-white">
                  <Monitor className="h-5 w-5 text-brand" />
                  Execução via App Desktop
                </DialogTitle>
                <DialogDescription>
                  {desktopRequired.system.name} (
                  {getEmulatorForSystem(desktopRequired.system.id)?.name ??
                    getWebCoreSpec(desktopRequired.system.id).label}
                  ) usa o Executor PC do SAUDADES Desktop.
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-3 py-1 text-xs text-muted-foreground">
                <div className="rounded-xl border border-border bg-background/55 px-3.5 py-2.5">
                  <p className="font-display text-sm font-semibold text-white">
                    {desktopRequired.game.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {getWebCoreSpec(desktopRequired.system.id).reason}
                  </p>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-amber-200">
                  <HardDrive className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      {agent.connected
                        ? `SAUDADES Desktop encontrado em 127.0.0.1:${agent.port} (pareamento pendente)`
                        : "App Desktop ainda não conectado"}
                    </p>
                    <p className="mt-0.5 text-[11px] opacity-85">
                      {agent.connected
                        ? "Clique em 'Parear PC' e aprove no diálogo do computador para iniciar."
                        : "Clique abaixo para abrir o SAUDADES Desktop Agent via saudades://."}
                    </p>
                  </div>
                </div>
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-end">
                <Button type="button" variant="ghost" onClick={() => setDesktopRequired(null)}>
                  Cancelar
                </Button>
                {!agent.connected && (
                  <Button
                    type="button"
                    variant="brand"
                    disabled={agent.waking}
                    onClick={async () => {
                      const target = desktopRequired;
                      const snap = await agent.wakeAndWait("saudades://open");
                      if (snap.connected && snap.paired && target) {
                        setDesktopRequired(null);
                        setLaunching({ ...target, viaAgent: true });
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
                      const target = desktopRequired;
                      const res = await agent.pair();
                      if (res.paired && target) {
                        setDesktopRequired(null);
                        setLaunching({ ...target, viaAgent: true });
                      }
                    }}
                  >
                    {agent.pairing ? "Pareando…" : "Parear PC"}
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(driveDownloadState)}
        onOpenChange={(open) => {
          if (!open) {
            driveDownloadSessionRef.current += 1;
            setDriveDownloadState(null);
          }
        }}
      >
        <DialogContent
          style={driveDownloadState ? consoleStyle(driveDownloadState.system) : undefined}
          className="max-w-md border-brand/50 bg-popover/95 backdrop-blur-xl"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-lg text-white">
              <Loader2 className="h-5 w-5 animate-spin text-brand" />
              Baixando ROM sob demanda
            </DialogTitle>
            <DialogDescription>
              {driveDownloadState?.game.title} · cache local no navegador para próximas execuções.
            </DialogDescription>
          </DialogHeader>
          {driveDownloadState && (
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
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                driveDownloadSessionRef.current += 1;
                setDriveDownloadState(null);
              }}
            >
              Cancelar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {webPlayerSession && (
        <EmbeddedWebPlayer
          game={webPlayerSession.game}
          system={webPlayerSession.system}
          webCore={getWebCoreSpec(webPlayerSession.system.id)}
          romBytes={webPlayerSession.romBytes}
          romFileName={webPlayerSession.romFileName}
          onSyncCloudState={
            cloud?.syncWebSaveStateToCloud
              ? (bytes) => cloud.syncWebSaveStateToCloud!(webPlayerSession.game, bytes)
              : undefined
          }
          onCheckCloudState={
            cloud?.hasCloudWebSaveState
              ? () => cloud.hasCloudWebSaveState!(webPlayerSession.game)
              : undefined
          }
          onRestoreCloudState={
            cloud?.restoreWebSaveStateFromCloud
              ? (opts) => cloud.restoreWebSaveStateFromCloud!(webPlayerSession.game, opts)
              : undefined
          }
          onExit={(played) => {
            const exitedGame = webPlayerSession.game;
            setWebPlayerSession(null);
            if (played && !exitedGame.id.startsWith("dat-missing-")) {
              lib.play(exitedGame.id);
              void cloud?.backupSaveAfterExit?.(exitedGame);
            }
          }}
        />
      )}
    </div>
  );
}

function RecommendationShelf({
  title,
  subtitle,
  icon,
  items,
  onSelect,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  items: RecommendedGame[];
  onSelect: (entry: GlobalIndexedGame) => void;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-[clamp(10px,min(1.2vw,1.8vh),22px)]">
      <div>
        <h2 className="flex items-center gap-[clamp(6px,min(0.65vw,1vh),14px)] font-display text-[clamp(18px,min(1.5vw,2.2vh),32px)] font-bold text-white">
          {icon}
          <span>{title}</span>
        </h2>
        <p className="text-[clamp(12px,min(0.95vw,1.4vh),20px)] text-white/60">{subtitle}</p>
      </div>

      <div className="grid grid-cols-2 gap-[clamp(12px,min(1.4vw,2vh),28px)] sm:grid-cols-[repeat(auto-fill,minmax(clamp(164px,min(14.5vw,21vh),276px),1fr))]">
        {items.map(({ item, reason }) => (
          <MinimalGameCard
            key={`${item.system.id}::${item.game.id}`}
            entry={item}
            reason={reason}
            onSelect={() => onSelect(item)}
          />
        ))}
      </div>
    </section>
  );
}

function MinimalGameCard({
  entry,
  reason,
  onSelect,
}: {
  entry: GlobalIndexedGame;
  reason?: string | undefined;
  onSelect: () => void;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [slotWidth, setSlotWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 196;
    if (window.innerWidth < 640) return 148;
    if (window.innerWidth >= 2560) return 248;
    if (window.innerWidth >= 1920) return 212;
    return 184;
  });

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) {
        const next = Math.round(el.clientWidth);
        setSlotWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const boxSize = useMemo(
    () => computeLargeCardCoverSize(entry.system.id, slotWidth),
    [entry.system.id, slotWidth],
  );
  const slotHeight = Math.max(132, Math.round(Math.max(124, Math.min(252, slotWidth)) * 1.04));

  return (
    <button
      type="button"
      style={consoleStyle(entry.system)}
      onClick={onSelect}
      aria-label={`${entry.cleanTitle} — ${entry.system.name}`}
      className="group flex cursor-pointer flex-col items-center gap-[clamp(8px,min(0.85vw,1.25vh),18px)] rounded-[clamp(14px,min(1.2vw,1.8vh),24px)] border border-transparent bg-black/30 p-[clamp(10px,min(0.95vw,1.4vh),20px)] text-center transition-all duration-200 hover:-translate-y-0.5 hover:border-brand/55 hover:bg-black/55 focus-visible:border-brand focus-visible:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
    >
      <div
        ref={slotRef}
        style={{ height: slotHeight }}
        className="flex w-full items-center justify-center"
      >
        <div className="transition-transform duration-200 group-hover:scale-[1.04]">
          <GameCoverTile game={entry.game} system={entry.system} active={false} boxSize={boxSize} />
        </div>
      </div>

      <div className="flex w-full min-w-0 flex-col gap-0.5 px-1">
        <h3 className="line-clamp-2 font-display text-[clamp(13px,min(1vw,1.45vh),22px)] font-bold leading-snug text-white transition-colors group-hover:text-brand [text-wrap:balance]">
          {entry.cleanTitle}
        </h3>
        <p className="line-clamp-1 text-[clamp(11px,min(0.78vw,1.15vh),16px)] font-medium text-white/55">
          {reason ? `${entry.system.short} · ${reason}` : entry.system.short}
        </p>
      </div>
    </button>
  );
}
