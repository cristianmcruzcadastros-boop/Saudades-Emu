import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { subscribeDatCatalogImported, useOptionalDatCatalog } from "@/lib/dat-catalog";
import type { DatGameEntry } from "@/lib/dat-parser";
import { useLibrary } from "@/lib/library";
import type { Game } from "@/lib/library-core";
import {
  buildDatCatalogEnrichmentCandidates,
  buildEnricherCacheKey,
  clearPersistedEnrichmentJobsForSystem,
  clearScreenScraperPauseState,
  enrichGameCascade,
  getEnricherCacheEntriesBySystem,
  getMediaSourcesStatus,
  getScreenScraperPauseState,
  hasRemainingSourcesToAttempt,
  listPersistedEnrichmentJobs,
  listPersistedSystemQueueMeta,
  removePersistedEnrichmentJob,
  savePersistedEnrichmentJobs,
  savePersistedSystemQueueMeta,
  type CascadeEnrichResult,
  type CascadeQuotaPolicy,
  type CascadeStage,
  type CascadeStepReport,
  type EnrichedMetadataPatch,
  type EnrichmentSourceId,
  type PersistedEnrichmentJob,
  type PersistedSystemQueueMeta,
  type ScreenScraperPauseState,
} from "@/lib/media-enricher";
import type { MediaSourcesStatus } from "@/lib/media-sources.server";
import { usePreferences } from "@/lib/preferences";
import { testScreenScraperCredentials } from "@/lib/screenscraper";

export type EnrichmentPriority = 1 | 2 | 3;

export interface EnrichmentActivityItem {
  id: string;
  gameId: string;
  gameTitle: string;
  systemId: string;
  usedSources: EnrichmentSourceId[];
  sourceLogs: CascadeStepReport[];
  addedScreenshots: number;
  addedCover: boolean;
  addedSynopsis: boolean;
  addedGameplayShots: number;
  fieldsAdded: string[];
  fromCache: boolean;
  error?: string | undefined;
  at: string;
}

export interface ActiveEnrichmentTask {
  jobKey: string;
  gameId: string;
  gameTitle: string;
  systemId: string;
  lane: CascadeStage;
  priority: EnrichmentPriority;
  stageLabel: string;
  startedAt: number;
}

export interface SessionEnrichmentStats {
  processed: number;
  coversAdded: number;
  screenshotsAdded: number;
  synopsesAdded: number;
  noNewData: number;
  startedAt: number | null;
  lastCompletedAt: number | null;
  /** Average throughput in games/second calculated over active session window. */
  gamesPerSecond: number;
}

export interface SystemEnrichmentProgress {
  systemId: string;
  completed: number;
  total: number;
  pending: number;
  paused: boolean;
  active: boolean;
  policy: CascadeQuotaPolicy;
}

interface QueueTask<T> {
  key: string;
  priority: EnrichmentPriority;
  seq: number;
  systemId?: string | undefined;
  policy?: CascadeQuotaPolicy | undefined;
  task: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

/**
 * Deterministic P1 > P2 > P3 priority queue with configurable concurrency.
 * P1 (selected/manual) always jumps ahead of P2 (owned/favorited/neighbors) and P3 (.dat catalog)
 * and upgrades policy from "free-mass" to "full".
 */
export class PriorityEnrichmentQueue {
  private readonly concurrency: number;
  private readonly backgroundDelayMs: number;
  private readonly isSystemPaused?: ((systemId: string) => boolean) | undefined;
  private queue: QueueTask<unknown>[] = [];
  private activeCount = 0;
  private seqCounter = 0;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private backgroundWindowOpen = false;

  constructor(opts?: {
    concurrency?: number | undefined;
    backgroundDelayMs?: number | undefined;
    isSystemPaused?: ((systemId: string) => boolean) | undefined;
  }) {
    this.concurrency = Math.max(1, opts?.concurrency ?? 1);
    this.backgroundDelayMs = Math.max(0, opts?.backgroundDelayMs ?? 120);
    this.isSystemPaused = opts?.isSystemPaused;
  }

  size(): number {
    return this.queue.length;
  }

  active(): number {
    return this.activeCount;
  }

  clearBackground(): void {
    this.queue = this.queue.filter((item) => item.priority === 1);
  }

  clearSystem(systemId: string): number {
    let removed = 0;
    const kept: QueueTask<unknown>[] = [];
    for (const item of this.queue) {
      if (item.systemId === systemId && item.priority > 1) {
        removed += 1;
        item.resolve(undefined);
      } else {
        kept.push(item);
      }
    }
    this.queue = kept;
    return removed;
  }

  notify(): void {
    this.pump();
  }

  enqueue<T>(
    key: string,
    priority: EnrichmentPriority,
    task: () => Promise<T>,
    meta?: {
      systemId?: string | undefined;
      policy?: CascadeQuotaPolicy | undefined;
    },
  ): Promise<T> {
    const existing = this.queue.find((q) => q.key === key);
    if (existing) {
      const shouldUpgradePriority = priority < existing.priority;
      const shouldUpgradePolicy = meta?.policy === "full" && existing.policy !== "full";
      if (shouldUpgradePriority || shouldUpgradePolicy) {
        if (shouldUpgradePriority) existing.priority = priority;
        if (meta?.policy) existing.policy = meta.policy;
        if (meta?.systemId) existing.systemId = meta.systemId;
        existing.task = task as () => Promise<unknown>;
        this.sortQueue();
        this.pump();
      }
      return new Promise<T>((resolve, reject) => {
        const prevResolve = existing.resolve;
        const prevReject = existing.reject;
        existing.resolve = (val) => {
          prevResolve(val);
          resolve(val as T);
        };
        existing.reject = (err) => {
          prevReject(err);
          reject(err);
        };
      });
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        key,
        priority,
        seq: (this.seqCounter += 1),
        systemId: meta?.systemId,
        policy: meta?.policy,
        task: task as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.sortQueue();
      this.pump();
    });
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
  }

  private findRunnableIndex(): number {
    for (let i = 0; i < this.queue.length; i += 1) {
      const item = this.queue[i]!;
      if (item.priority === 1 || !item.systemId || !this.isSystemPaused?.(item.systemId)) {
        return i;
      }
    }
    return -1;
  }

  private pump(): void {
    while (this.activeCount < this.concurrency && this.queue.length > 0) {
      const idx = this.findRunnableIndex();
      if (idx < 0) break;
      const next = this.queue[idx]!;

      if (next.priority > 1 && this.backgroundDelayMs > 0 && !this.backgroundWindowOpen) {
        if (this.delayTimer === null) {
          this.delayTimer = setTimeout(() => {
            this.delayTimer = null;
            this.backgroundWindowOpen = true;
            this.pump();
          }, this.backgroundDelayMs);
        }
        break;
      }

      if (next.priority === 1 && this.delayTimer !== null) {
        clearTimeout(this.delayTimer);
        this.delayTimer = null;
      }

      const [item] = this.queue.splice(idx, 1);
      if (!item) break;

      this.activeCount += 1;
      void item
        .task()
        .then((res) => item.resolve(res))
        .catch((err) => item.reject(err))
        .finally(() => {
          this.activeCount -= 1;
          if (this.queue.length === 0 && this.activeCount === 0) {
            this.backgroundWindowOpen = false;
          }
          this.pump();
        });
    }
  }
}

interface EnrichmentContextValue {
  sourcesStatus: MediaSourcesStatus;
  sourcesStatusReady: boolean;
  screenScraperPause: ScreenScraperPauseState | null;
  activeEnrichingGameId: string | null;
  activePriorityOneGameId: string | null;
  activePriorityOneStage: string | null;
  activeTasks: ActiveEnrichmentTask[];
  sessionStats: SessionEnrichmentStats;
  missingOverlayMap: Record<string, EnrichedMetadataPatch>;
  cacheOverlayByKey: Record<string, EnrichedMetadataPatch>;
  recentActivity: EnrichmentActivityItem[];
  enrichedCount: number;
  systemProgressBySystem: Record<string, SystemEnrichmentProgress>;
  refreshSourcesStatus: () => Promise<MediaSourcesStatus>;
  hydrateSystemFromCache: (systemId: string) => Promise<void>;
  enrichGameNow: (
    game: Game,
    opts?: {
      bypassCache?: boolean | undefined;
      allowScreenScraperPhysicalMedia?: boolean | undefined;
      quotaPolicy?: CascadeQuotaPolicy | undefined;
    },
  ) => Promise<CascadeEnrichResult>;
  requestPriorityOne: (game: Game, neighbors?: readonly Game[]) => void;
  queueSystemCatalog: (systemId: string, missingGames: readonly Game[]) => void;
  queueDatCatalogEnrichment: (
    systemId: string,
    entries: readonly DatGameEntry[],
    opts?: { policy?: CascadeQuotaPolicy | undefined },
  ) => Promise<{ enqueued: number; totalCatalog: number }>;
  completeSystemMediaNow: (
    systemId: string,
    gamesInList: readonly Game[],
    opts?: {
      scope?: "owned-only" | "full-catalog" | undefined;
      includeQuotaLimitedSources?: boolean | undefined;
    },
  ) => Promise<{ enqueued: number; policy: CascadeQuotaPolicy }>;
  pauseSystemEnrichment: (systemId: string) => void;
  resumeSystemEnrichment: (systemId: string) => void;
  cancelSystemEnrichment: (systemId: string) => Promise<void>;
  resetScreenScraperPause: () => void;
}

const DEFAULT_SOURCES_STATUS: MediaSourcesStatus = {
  libretro: true,
  wikipedia: true,
  igdb: { configured: false },
  thegamesdb: { configured: false },
  screenscraper: { configured: false },
};

const INITIAL_SESSION_STATS: SessionEnrichmentStats = {
  processed: 0,
  coversAdded: 0,
  screenshotsAdded: 0,
  synopsesAdded: 0,
  noNewData: 0,
  startedAt: null,
  lastCompletedAt: null,
  gamesPerSecond: 0,
};

function parseActivityBreakdown(sourceLogs: readonly CascadeStepReport[]) {
  let addedCover = false;
  let addedSynopsis = false;
  let addedGameplayShots = 0;

  for (const log of sourceLogs) {
    if (log.status !== "hit") continue;
    for (const f of log.fieldsAdded) {
      if (f === "capa") addedCover = true;
      else if (f === "sinopse") addedSynopsis = true;
      else {
        const m = f.match(/^\+(\d+)\s+prints$/);
        if (m?.[1]) {
          addedGameplayShots += Number.parseInt(m[1], 10);
        }
      }
    }
  }
  return { addedCover, addedSynopsis, addedGameplayShots };
}

const EnrichmentContext = createContext<EnrichmentContextValue | null>(null);

export function EnrichmentProvider({ children }: { children: ReactNode }) {
  const lib = useLibrary();
  const dat = useOptionalDatCatalog();
  const { settings, ready: prefsReady, setScreenScraperAccount } = usePreferences();

  const [sourcesStatus, setSourcesStatus] = useState<MediaSourcesStatus>(DEFAULT_SOURCES_STATUS);
  const [sourcesStatusReady, setSourcesStatusReady] = useState(false);
  const [screenScraperPause, setScreenScraperPause] = useState<ScreenScraperPauseState | null>(() =>
    getScreenScraperPauseState(),
  );
  const [activeTasks, setActiveTasks] = useState<ActiveEnrichmentTask[]>([]);
  const [sessionStats, setSessionStats] = useState<SessionEnrichmentStats>(INITIAL_SESSION_STATS);
  const [missingOverlayMap, setMissingOverlayMap] = useState<Record<string, EnrichedMetadataPatch>>(
    {},
  );
  const [cacheOverlayByKey, setCacheOverlayByKey] = useState<Record<string, EnrichedMetadataPatch>>(
    {},
  );
  const [recentActivity, setRecentActivity] = useState<EnrichmentActivityItem[]>([]);
  const [enrichedCount, setEnrichedCount] = useState(0);
  const [systemProgressBySystem, setSystemProgressBySystem] = useState<
    Record<string, SystemEnrichmentProgress>
  >({});

  const pausedSystemsRef = useRef<Record<string, boolean>>({});
  const systemMetaRef = useRef<Map<string, PersistedSystemQueueMeta>>(new Map());
  const pendingJobsBySystemRef = useRef<Map<string, Set<string>>>(new Map());
  const restoredPersistedQueueRef = useRef(false);
  const completionTimestampsRef = useRef<number[]>([]);

  // Decoupled dual lanes:
  // - Fast Lane (concurrency = 3): Libretro + Wikipedia/Wikidata (parallel) + IGDB (~3 req/s spaced)
  // - Quota Lane (concurrency = 1): TheGamesDB & ScreenScraper (never blocks Fast Lane or user navigation)
  const fastQueueRef = useRef<PriorityEnrichmentQueue | null>(null);
  if (!fastQueueRef.current) {
    fastQueueRef.current = new PriorityEnrichmentQueue({
      concurrency: 3,
      backgroundDelayMs: 25,
      isSystemPaused: (sysId) => Boolean(pausedSystemsRef.current[sysId]),
    });
  }

  const quotaQueueRef = useRef<PriorityEnrichmentQueue | null>(null);
  if (!quotaQueueRef.current) {
    quotaQueueRef.current = new PriorityEnrichmentQueue({
      concurrency: 1,
      backgroundDelayMs: 120,
      isSystemPaused: (sysId) => Boolean(pausedSystemsRef.current[sysId]),
    });
  }

  const attemptedFreeKeysRef = useRef<Set<string>>(new Set());
  const attemptedFullKeysRef = useRef<Set<string>>(new Set());
  const sourcesStatusRef = useRef(sourcesStatus);
  sourcesStatusRef.current = sourcesStatus;
  const sourcesStatusReadyRef = useRef(sourcesStatusReady);
  sourcesStatusReadyRef.current = sourcesStatusReady;
  const sourcesStatusPromiseRef = useRef<Promise<MediaSourcesStatus> | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const gamesRef = useRef(lib.games);
  gamesRef.current = lib.games;
  const setGameFieldsRef = useRef(lib.setGameFields);
  setGameFieldsRef.current = lib.setGameFields;
  const setScreenScraperAccountRef = useRef(setScreenScraperAccount);
  setScreenScraperAccountRef.current = setScreenScraperAccount;
  const getCatalogEntriesRef = useRef(dat?.getCatalogEntries);
  getCatalogEntriesRef.current = dat?.getCatalogEntries;

  const activeEnrichingGameId = activeTasks[0]?.gameId ?? null;
  const activePriorityOneTask = activeTasks.find((t) => t.priority === 1) ?? null;
  const activePriorityOneGameId = activePriorityOneTask?.gameId ?? null;
  const activePriorityOneStage = activePriorityOneTask?.stageLabel ?? null;

  const syncSystemProgressState = useCallback((systemId: string) => {
    const meta = systemMetaRef.current.get(systemId);
    const pendingSet = pendingJobsBySystemRef.current.get(systemId);
    const pending = pendingSet ? pendingSet.size : 0;
    const paused = Boolean(pausedSystemsRef.current[systemId]);

    if (!meta && pending === 0) return;

    const total = Math.max(meta?.total ?? pending, pending);
    const completed = Math.max(meta?.completed ?? 0, total - pending);
    const policy = meta?.policy ?? "free-mass";

    const nextMeta: PersistedSystemQueueMeta = {
      systemId,
      total,
      completed: Math.min(total, completed),
      policy,
      paused,
      updatedAt: Date.now(),
    };
    systemMetaRef.current.set(systemId, nextMeta);
    void savePersistedSystemQueueMeta(nextMeta);

    setSystemProgressBySystem((prev) => ({
      ...prev,
      [systemId]: {
        systemId,
        completed: nextMeta.completed,
        total: nextMeta.total,
        pending,
        paused,
        active: pending > 0 && !paused,
        policy,
      },
    }));
  }, []);

  const refreshSourcesStatus = useCallback(async () => {
    const promise = getMediaSourcesStatus().then((next) => {
      const prev = sourcesStatusRef.current;
      const changed =
        prev.igdb.configured !== next.igdb.configured ||
        prev.thegamesdb.configured !== next.thegamesdb.configured ||
        prev.screenscraper.configured !== next.screenscraper.configured;
      if (changed) {
        attemptedFreeKeysRef.current.clear();
        attemptedFullKeysRef.current.clear();
      }
      sourcesStatusRef.current = next;
      sourcesStatusReadyRef.current = true;
      setSourcesStatus(next);
      setSourcesStatusReady(true);
      setScreenScraperPause(getScreenScraperPauseState());
      return next;
    });
    sourcesStatusPromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    void refreshSourcesStatus();
  }, [refreshSourcesStatus]);

  useEffect(() => {
    if (settings.screenScraper.connectionStatus !== "disconnected") {
      attemptedFullKeysRef.current.clear();
    }
  }, [settings.screenScraper.connectionStatus, settings.screenScraper.username]);

  const hydrateSystemFromCache = useCallback(async (systemId: string) => {
    const records = await getEnricherCacheEntriesBySystem(systemId);
    if (records.length === 0) return;

    setCacheOverlayByKey((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const rec of records) {
        const p = rec.payload;
        const attempted = rec.attemptedSources ?? rec.checkedSources ?? p.attemptedSources;
        if (rec.status === "not-found" && (!attempted || attempted.length === 0)) {
          continue;
        }
        if (
          !p.coverUrl &&
          !p.synopsis &&
          !p.mediaUrl &&
          !p.screenshots?.some(Boolean) &&
          (!attempted || attempted.length === 0)
        ) {
          continue;
        }
        const hydratedPayload: EnrichedMetadataPatch =
          attempted && attempted.length > 0 ? { ...p, attemptedSources: attempted } : p;
        if (JSON.stringify(next[rec.cacheKey]) !== JSON.stringify(hydratedPayload)) {
          next[rec.cacheKey] = hydratedPayload;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const applyEnrichmentPatchAndTelemetry = useCallback(
    (game: Game, result: CascadeEnrichResult) => {
      const patchKeys = Object.keys(result.patch);
      const hasMediaOrMetaPatch =
        result.usedSources.length > 0 ||
        patchKeys.some((k) => k !== "attemptedSources" && k !== "enrichedAt");
      if (patchKeys.length > 0) {
        const cacheKey = buildEnricherCacheKey({
          systemId: game.systemId,
          crc32: game.crc32,
          sha1: game.sha1,
          datGroupKey: game.datGroupKey,
          officialName: game.officialName,
          title: game.title,
        });
        setCacheOverlayByKey((prev) => ({
          ...prev,
          [cacheKey]: {
            ...(prev[cacheKey] ?? {}),
            ...result.patch,
          },
        }));

        if (game.availability === "missing" || game.id.startsWith("dat-missing-")) {
          setMissingOverlayMap((prev) => ({
            ...prev,
            [game.id]: {
              ...(prev[game.id] ?? {}),
              ...result.patch,
            },
          }));
        } else {
          const liveOwned = gamesRef.current.find((g) => g.id === game.id);
          if (liveOwned) {
            setGameFieldsRef.current(game.id, result.patch);
          }
        }

        if (!result.fromCache && hasMediaOrMetaPatch) {
          setEnrichedCount((c) => c + 1);
        }
      }

      if (!result.fromCache) {
        const { addedCover, addedSynopsis, addedGameplayShots } = parseActivityBreakdown(
          result.sourceLogs,
        );
        const now = Date.now();
        completionTimestampsRef.current = [
          ...completionTimestampsRef.current.filter((ts) => now - ts <= 15000),
          now,
        ];
        const recent = completionTimestampsRef.current;
        const spanSec = recent.length >= 2 ? Math.max(0.4, (now - recent[0]!) / 1000) : 1;
        const gamesPerSecond =
          recent.length >= 2
            ? Number(((recent.length - 1) / spanSec).toFixed(1))
            : Number((1 / Math.max(0.4, spanSec)).toFixed(1));

        const hadNewData =
          addedCover || addedSynopsis || addedGameplayShots > 0 || hasMediaOrMetaPatch;
        setSessionStats((prev) => ({
          processed: prev.processed + 1,
          coversAdded: prev.coversAdded + (addedCover ? 1 : 0),
          screenshotsAdded: prev.screenshotsAdded + addedGameplayShots,
          synopsesAdded: prev.synopsesAdded + (addedSynopsis ? 1 : 0),
          noNewData: prev.noNewData + (hadNewData ? 0 : 1),
          startedAt: prev.startedAt ?? now,
          lastCompletedAt: now,
          gamesPerSecond,
        }));

        const addedScreenshots = result.sourceLogs.reduce(
          (sum, log) => sum + log.addedScreenshots,
          0,
        );
        const fieldsAdded = result.sourceLogs.flatMap((log) => log.fieldsAdded);
        const firstError = result.sourceLogs.find((l) => l.status === "error")?.detail;
        setRecentActivity((prev) => [
          {
            id: `${game.id}-${now}-${Math.random().toString(36).slice(2, 6)}`,
            gameId: game.id,
            gameTitle: game.title,
            systemId: game.systemId,
            usedSources: result.usedSources,
            sourceLogs: result.sourceLogs,
            addedScreenshots,
            addedCover,
            addedSynopsis,
            addedGameplayShots,
            fieldsAdded,
            fromCache: result.fromCache,
            error: result.screenScraperWarning || firstError,
            at: new Date(now).toISOString(),
          },
          ...prev.slice(0, 15),
        ]);
      }

      setScreenScraperPause(getScreenScraperPauseState());
    },
    [],
  );

  const executeLaneForGame = useCallback(
    async (
      game: Game,
      opts: {
        lane: CascadeStage;
        priority: EnrichmentPriority;
        jobKey: string;
        bypassCache?: boolean | undefined;
        allowScreenScraperPhysicalMedia?: boolean | undefined;
        quotaPolicy?: CascadeQuotaPolicy | undefined;
      },
    ): Promise<CascadeEnrichResult> => {
      const taskId = `${opts.lane}::${opts.jobKey}`;
      const startedAt = Date.now();
      setActiveTasks((prev) => [
        ...prev.filter((t) => t.jobKey !== taskId),
        {
          jobKey: taskId,
          gameId: game.id,
          gameTitle: game.title,
          systemId: game.systemId,
          lane: opts.lane,
          priority: opts.priority,
          stageLabel: opts.lane === "fast" ? "Libretro + Wikipedia" : "ScreenScraper / TheGamesDB",
          startedAt,
        },
      ]);

      try {
        const resolvedStatus = sourcesStatusReadyRef.current
          ? sourcesStatusRef.current
          : await (sourcesStatusPromiseRef.current ?? refreshSourcesStatus());

        const curSettings = settingsRef.current;
        const ssAcc = curSettings.screenScraper;

        const result = await enrichGameCascade(game, {
          sourcesStatus: resolvedStatus,
          screenScraperAccount: ssAcc,
          quotaPolicy: opts.quotaPolicy ?? "full",
          stages: [opts.lane],
          allowScreenScraperPhysicalMedia: opts.allowScreenScraperPhysicalMedia,
          bypassCache: opts.bypassCache,
          onStageProgress: (stage) => {
            setActiveTasks((prev) =>
              prev.map((t) => (t.jobKey === taskId ? { ...t, stageLabel: stage.label } : t)),
            );
          },
          onQuotaRefresh: async () => {
            if (!ssAcc.username.trim() || !ssAcc.password) return null;
            const checked = await testScreenScraperCredentials({
              username: ssAcc.username,
              password: ssAcc.password,
            });
            if (checked.ok && checked.quota) {
              setScreenScraperAccountRef.current({
                ...settingsRef.current.screenScraper,
                connectionStatus: checked.status,
                quota: checked.quota,
                statusNote: checked.message,
              });
            }
            return checked;
          },
        });

        applyEnrichmentPatchAndTelemetry(game, result);
        return result;
      } finally {
        setActiveTasks((prev) => prev.filter((t) => t.jobKey !== taskId));
      }
    },
    [applyEnrichmentPatchAndTelemetry, refreshSourcesStatus],
  );

  const enqueueQuotaFollowUp = useCallback(
    (
      game: Game,
      opts: {
        jobKey: string;
        priority: EnrichmentPriority;
        allowScreenScraperPhysicalMedia?: boolean | undefined;
        bypassCache?: boolean | undefined;
        trackedInSystemPending?: boolean | undefined;
      },
    ): Promise<CascadeEnrichResult> => {
      const quotaTrackingKey = `quota::${opts.jobKey}`;
      if (opts.trackedInSystemPending) {
        let pendingSet = pendingJobsBySystemRef.current.get(game.systemId);
        if (!pendingSet) {
          pendingSet = new Set<string>();
          pendingJobsBySystemRef.current.set(game.systemId, pendingSet);
        }
        pendingSet.add(quotaTrackingKey);
      }

      return quotaQueueRef.current!.enqueue(
        opts.jobKey,
        opts.priority,
        async () => {
          try {
            return await executeLaneForGame(game, {
              lane: "quota",
              priority: opts.priority,
              jobKey: opts.jobKey,
              quotaPolicy: "full",
              bypassCache: opts.bypassCache,
              allowScreenScraperPhysicalMedia: opts.allowScreenScraperPhysicalMedia,
            });
          } finally {
            if (opts.trackedInSystemPending) {
              pendingJobsBySystemRef.current.get(game.systemId)?.delete(quotaTrackingKey);
              void removePersistedEnrichmentJob(opts.jobKey);
              syncSystemProgressState(game.systemId);
            }
          }
        },
        { systemId: game.systemId, policy: "full" },
      );
    },
    [executeLaneForGame, syncSystemProgressState],
  );

  const enqueuePersistedJobInMemory = useCallback(
    (job: PersistedEnrichmentJob, priorityOverride?: EnrichmentPriority) => {
      const effectivePriority = priorityOverride ?? job.priority;
      if (job.policy === "full") {
        attemptedFullKeysRef.current.add(job.cacheKey);
      } else {
        attemptedFreeKeysRef.current.add(job.cacheKey);
      }

      let pendingSet = pendingJobsBySystemRef.current.get(job.systemId);
      if (!pendingSet) {
        pendingSet = new Set<string>();
        pendingJobsBySystemRef.current.set(job.systemId, pendingSet);
      }
      pendingSet.add(job.jobKey);

      return fastQueueRef.current!.enqueue(
        job.jobKey,
        effectivePriority,
        async () => {
          let dispatchedQuota = false;
          try {
            const fastRes = await executeLaneForGame(job.game, {
              lane: "fast",
              priority: effectivePriority,
              jobKey: job.jobKey,
              quotaPolicy: job.policy,
              allowScreenScraperPhysicalMedia: job.allowScreenScraperPhysicalMedia,
            });

            if (fastRes?.needsQuotaLane && job.policy === "full") {
              dispatchedQuota = true;
              const updatedGame: Game = { ...job.game, ...fastRes.patch };
              void enqueueQuotaFollowUp(updatedGame, {
                jobKey: job.jobKey,
                priority: effectivePriority,
                allowScreenScraperPhysicalMedia: job.allowScreenScraperPhysicalMedia,
                trackedInSystemPending: true,
              });
            }
            return fastRes;
          } finally {
            pendingJobsBySystemRef.current.get(job.systemId)?.delete(job.jobKey);
            if (!dispatchedQuota) {
              void removePersistedEnrichmentJob(job.jobKey);
            }
            syncSystemProgressState(job.systemId);
          }
        },
        { systemId: job.systemId, policy: job.policy },
      );
    },
    [enqueueQuotaFollowUp, executeLaneForGame, syncSystemProgressState],
  );

  const enrichGameNow = useCallback(
    async (
      game: Game,
      opts?: {
        bypassCache?: boolean | undefined;
        allowScreenScraperPhysicalMedia?: boolean | undefined;
        quotaPolicy?: CascadeQuotaPolicy | undefined;
      },
    ): Promise<CascadeEnrichResult> => {
      const cacheKey = buildEnricherCacheKey({
        systemId: game.systemId,
        crc32: game.crc32,
        sha1: game.sha1,
        datGroupKey: game.datGroupKey,
        officialName: game.officialName,
        title: game.title,
      });
      const policy = opts?.quotaPolicy ?? "full";
      if (policy === "full") attemptedFullKeysRef.current.add(cacheKey);
      else attemptedFreeKeysRef.current.add(cacheKey);

      const jobKey = `${game.systemId}::${cacheKey}`;
      const fastRes = await fastQueueRef.current!.enqueue(
        jobKey,
        1,
        async () => {
          try {
            return await executeLaneForGame(game, {
              lane: "fast",
              priority: 1,
              jobKey,
              bypassCache: opts?.bypassCache,
              quotaPolicy: policy,
              allowScreenScraperPhysicalMedia: opts?.allowScreenScraperPhysicalMedia ?? true,
            });
          } finally {
            if (pendingJobsBySystemRef.current.get(game.systemId)?.delete(jobKey)) {
              void removePersistedEnrichmentJob(jobKey);
              syncSystemProgressState(game.systemId);
            }
          }
        },
        { systemId: game.systemId, policy },
      );

      if (policy !== "full" || !fastRes.needsQuotaLane) {
        return fastRes;
      }

      const mergedAfterFast: Game = { ...game, ...fastRes.patch };
      const quotaRes = await enqueueQuotaFollowUp(mergedAfterFast, {
        jobKey,
        priority: 1,
        bypassCache: opts?.bypassCache,
        allowScreenScraperPhysicalMedia: opts?.allowScreenScraperPhysicalMedia ?? true,
        trackedInSystemPending: false,
      });

      return {
        patch: { ...fastRes.patch, ...quotaRes.patch },
        usedSources: [...new Set([...fastRes.usedSources, ...quotaRes.usedSources])],
        sourceLogs: [...fastRes.sourceLogs, ...quotaRes.sourceLogs],
        fromCache: fastRes.fromCache && quotaRes.fromCache,
        screenScraperPaused: quotaRes.screenScraperPaused || fastRes.screenScraperPaused,
        screenScraperWarning: quotaRes.screenScraperWarning || fastRes.screenScraperWarning,
        gapsRemaining: quotaRes.gapsRemaining,
        needsQuotaLane: false,
      };
    },
    [enqueueQuotaFollowUp, executeLaneForGame, syncSystemProgressState],
  );

  const requestPriorityOne = useCallback(
    (game: Game, neighbors?: readonly Game[]) => {
      if (!settingsRef.current.autoEnrichMetadata || !sourcesStatusReadyRef.current) return;
      const enqueueOne = (target: Game, prio: EnrichmentPriority, policy: CascadeQuotaPolicy) => {
        const cacheKey = buildEnricherCacheKey({
          systemId: target.systemId,
          crc32: target.crc32,
          sha1: target.sha1,
          datGroupKey: target.datGroupKey,
          officialName: target.officialName,
          title: target.title,
        });
        if (policy === "full") {
          if (attemptedFullKeysRef.current.has(cacheKey)) return;
          attemptedFullKeysRef.current.add(cacheKey);
        } else {
          if (
            attemptedFreeKeysRef.current.has(cacheKey) ||
            attemptedFullKeysRef.current.has(cacheKey)
          ) {
            return;
          }
          attemptedFreeKeysRef.current.add(cacheKey);
        }

        const ssAcc = settingsRef.current.screenScraper;
        const hasSsAccount = Boolean(ssAcc.username.trim() && ssAcc.password);
        const ssPaused = Boolean(getScreenScraperPauseState());
        const hasPending = hasRemainingSourcesToAttempt({
          game: target,
          sourcesStatus: sourcesStatusRef.current,
          policy,
          hasScreenScraperAccount: hasSsAccount,
          screenScraperPaused: ssPaused,
          allowScreenScraperPhysicalMedia: target.availability !== "missing",
          treatLibretroGuessAsFilled: false,
        });
        if (!hasPending) return;

        const jobKey = `${target.systemId}::${cacheKey}`;
        void fastQueueRef.current!.enqueue(
          jobKey,
          prio,
          async () => {
            try {
              const fastRes = await executeLaneForGame(target, {
                lane: "fast",
                priority: prio,
                jobKey,
                quotaPolicy: policy,
                allowScreenScraperPhysicalMedia: target.availability !== "missing",
              });
              if (fastRes?.needsQuotaLane && policy === "full") {
                void enqueueQuotaFollowUp(
                  { ...target, ...fastRes.patch },
                  {
                    jobKey,
                    priority: prio,
                    allowScreenScraperPhysicalMedia: target.availability !== "missing",
                  },
                );
              }
              return fastRes;
            } finally {
              if (pendingJobsBySystemRef.current.get(target.systemId)?.delete(jobKey)) {
                void removePersistedEnrichmentJob(jobKey);
                syncSystemProgressState(target.systemId);
              }
            }
          },
          { systemId: target.systemId, policy },
        );
      };

      // Selected item jumps straight to Priority 1 with full cascade (when needed after Fast Lane)
      enqueueOne(game, 1, "full");

      // Immediate visible shelf neighbors jump to Priority 2 ahead of the background catalog
      if (neighbors && neighbors.length > 0) {
        for (const n of neighbors.slice(0, 6)) {
          if (n.id === game.id) continue;
          const isOwnedOrFav = n.availability !== "missing" || n.favorite;
          enqueueOne(n, 2, isOwnedOrFav ? "full" : "free-mass");
        }
      }
    },
    [enqueueQuotaFollowUp, executeLaneForGame, syncSystemProgressState],
  );

  const queueDatCatalogEnrichment = useCallback(
    async (
      systemId: string,
      entries: readonly DatGameEntry[],
      opts?: { policy?: CascadeQuotaPolicy | undefined },
    ): Promise<{ enqueued: number; totalCatalog: number }> => {
      const policy: CascadeQuotaPolicy = opts?.policy ?? "free-mass";
      const resolvedStatus = sourcesStatusReadyRef.current
        ? sourcesStatusRef.current
        : await (sourcesStatusPromiseRef.current ?? refreshSourcesStatus());

      const cachedRecords = await getEnricherCacheEntriesBySystem(systemId);
      const ssAcc = settingsRef.current.screenScraper;
      const { totalCatalog, candidates } = buildDatCatalogEnrichmentCandidates({
        systemId,
        datEntries: entries,
        cachedRecords,
        ownedGames: gamesRef.current,
        sourcesStatus: resolvedStatus,
        policy,
        hasScreenScraperAccount: Boolean(ssAcc.username.trim() && ssAcc.password),
        screenScraperPaused: Boolean(getScreenScraperPauseState()),
      });

      if (candidates.length === 0) {
        return { enqueued: 0, totalCatalog };
      }

      pausedSystemsRef.current[systemId] = false;
      const prevMeta = systemMetaRef.current.get(systemId);
      const existingPending = pendingJobsBySystemRef.current.get(systemId)?.size ?? 0;
      const metaTotal =
        prevMeta && existingPending > 0
          ? Math.max(prevMeta.total, candidates.length)
          : candidates.length;

      const nextMeta: PersistedSystemQueueMeta = {
        systemId,
        total: metaTotal,
        completed: prevMeta && existingPending > 0 ? prevMeta.completed : 0,
        policy,
        paused: false,
        updatedAt: Date.now(),
      };
      systemMetaRef.current.set(systemId, nextMeta);

      await savePersistedEnrichmentJobs(candidates);
      await savePersistedSystemQueueMeta(nextMeta);

      for (const job of candidates) {
        void enqueuePersistedJobInMemory(job);
      }
      syncSystemProgressState(systemId);
      fastQueueRef.current?.notify();

      return { enqueued: candidates.length, totalCatalog };
    },
    [enqueuePersistedJobInMemory, refreshSourcesStatus, syncSystemProgressState],
  );

  const completeSystemMediaNow = useCallback(
    async (
      systemId: string,
      gamesInList: readonly Game[],
      opts?: {
        scope?: "owned-only" | "full-catalog" | undefined;
        includeQuotaLimitedSources?: boolean | undefined;
      },
    ): Promise<{ enqueued: number; policy: CascadeQuotaPolicy }> => {
      const scope = opts?.scope ?? "full-catalog";
      const policy: CascadeQuotaPolicy =
        scope === "owned-only" ? "full" : opts?.includeQuotaLimitedSources ? "full" : "free-mass";
      pausedSystemsRef.current[systemId] = false;

      const resolvedStatus = sourcesStatusReadyRef.current
        ? sourcesStatusRef.current
        : await (sourcesStatusPromiseRef.current ?? refreshSourcesStatus());

      const cachedRecords = await getEnricherCacheEntriesBySystem(systemId);
      const cacheByKey = new Map(cachedRecords.map((r) => [r.cacheKey, r]));
      const jobs: PersistedEnrichmentJob[] = [];
      const seenKeys = new Set<string>();
      const now = Date.now();

      const ssAcc = settingsRef.current.screenScraper;
      const hasSsAccount = Boolean(ssAcc.username.trim() && ssAcc.password);
      const ssPaused = Boolean(getScreenScraperPauseState());

      if (scope === "owned-only") {
        const ownedInSystem = gamesRef.current.filter(
          (g) => g.systemId === systemId && g.availability !== "missing",
        );
        for (const g of ownedInSystem) {
          const cacheKey = buildEnricherCacheKey({
            systemId: g.systemId,
            crc32: g.crc32,
            sha1: g.sha1,
            datGroupKey: g.datGroupKey,
            officialName: g.officialName,
            title: g.title,
          });
          const jobKey = `${systemId}::${cacheKey}`;
          if (seenKeys.has(jobKey)) continue;

          const cached = cacheByKey.get(cacheKey);
          const attempted = [
            ...new Set([
              ...(g.attemptedSources ?? []),
              ...(cached?.attemptedSources ?? cached?.checkedSources ?? []),
            ]),
          ];
          const hasPending = hasRemainingSourcesToAttempt({
            game: g,
            attemptedSources: attempted,
            sourcesStatus: resolvedStatus,
            policy: "full",
            hasScreenScraperAccount: hasSsAccount,
            screenScraperPaused: ssPaused,
            allowScreenScraperPhysicalMedia: true,
            treatLibretroGuessAsFilled: false,
          });
          if (!hasPending) continue;

          seenKeys.add(jobKey);
          jobs.push({
            jobKey,
            cacheKey,
            systemId,
            priority: 2,
            policy: "full",
            allowScreenScraperPhysicalMedia: true,
            game: g,
            enqueuedAt: now + jobs.length,
          });
        }
      } else {
        const datEntries = getCatalogEntriesRef.current?.(systemId) ?? [];
        if (datEntries.length > 0) {
          const { candidates } = buildDatCatalogEnrichmentCandidates({
            systemId,
            datEntries,
            cachedRecords,
            ownedGames: gamesRef.current,
            sourcesStatus: resolvedStatus,
            policy,
            hasScreenScraperAccount: hasSsAccount,
            screenScraperPaused: ssPaused,
          });
          for (const c of candidates) {
            seenKeys.add(c.jobKey);
            jobs.push(c);
          }
        }

        for (const g of gamesInList) {
          if (g.systemId !== systemId) continue;
          const cacheKey = buildEnricherCacheKey({
            systemId: g.systemId,
            crc32: g.crc32,
            sha1: g.sha1,
            datGroupKey: g.datGroupKey,
            officialName: g.officialName,
            title: g.title,
          });
          const jobKey = `${systemId}::${cacheKey}`;
          if (seenKeys.has(jobKey)) continue;

          const cached = cacheByKey.get(cacheKey);
          const attempted = [
            ...new Set([
              ...(g.attemptedSources ?? []),
              ...(cached?.attemptedSources ?? cached?.checkedSources ?? []),
            ]),
          ];
          const mergedGame: Game = cached
            ? {
                ...g,
                coverUrl: g.coverUrl || cached.payload.coverUrl,
                screenshots:
                  cached.payload.screenshots && cached.payload.screenshots.some(Boolean)
                    ? cached.payload.screenshots
                    : g.screenshots,
                synopsis: g.synopsis || cached.payload.synopsis,
                year: g.year ?? cached.payload.year,
                genre: g.genre || cached.payload.genre,
                developer: g.developer || cached.payload.developer,
                publisher: g.publisher || cached.payload.publisher,
                attemptedSources: attempted,
              }
            : g;

          const isOwnedOrFav = g.availability !== "missing" || g.favorite;
          const itemPolicy: CascadeQuotaPolicy = isOwnedOrFav ? "full" : policy;
          const hasPending = hasRemainingSourcesToAttempt({
            game: mergedGame,
            attemptedSources: attempted,
            sourcesStatus: resolvedStatus,
            policy: itemPolicy,
            hasScreenScraperAccount: hasSsAccount,
            screenScraperPaused: ssPaused,
            allowScreenScraperPhysicalMedia: g.availability !== "missing",
            treatLibretroGuessAsFilled: false,
          });
          if (!hasPending) continue;

          seenKeys.add(jobKey);
          jobs.push({
            jobKey,
            cacheKey,
            systemId,
            priority: isOwnedOrFav ? 2 : 3,
            policy: isOwnedOrFav ? "full" : policy,
            allowScreenScraperPhysicalMedia: g.availability !== "missing",
            game: mergedGame,
            enqueuedAt: now + jobs.length,
          });
        }
      }

      if (jobs.length === 0) {
        syncSystemProgressState(systemId);
        return { enqueued: 0, policy };
      }

      const nextMeta: PersistedSystemQueueMeta = {
        systemId,
        total: jobs.length,
        completed: 0,
        policy,
        paused: false,
        updatedAt: Date.now(),
      };
      systemMetaRef.current.set(systemId, nextMeta);
      await savePersistedEnrichmentJobs(jobs);
      await savePersistedSystemQueueMeta(nextMeta);

      for (const job of jobs) {
        void enqueuePersistedJobInMemory(job);
      }
      syncSystemProgressState(systemId);
      fastQueueRef.current?.notify();
      quotaQueueRef.current?.notify();
      return { enqueued: jobs.length, policy };
    },
    [enqueuePersistedJobInMemory, refreshSourcesStatus, syncSystemProgressState],
  );

  const pauseSystemEnrichment = useCallback(
    (systemId: string) => {
      pausedSystemsRef.current[systemId] = true;
      syncSystemProgressState(systemId);
    },
    [syncSystemProgressState],
  );

  const resumeSystemEnrichment = useCallback(
    (systemId: string) => {
      pausedSystemsRef.current[systemId] = false;
      syncSystemProgressState(systemId);
      fastQueueRef.current?.notify();
      quotaQueueRef.current?.notify();
    },
    [syncSystemProgressState],
  );

  const cancelSystemEnrichment = useCallback(async (systemId: string) => {
    pausedSystemsRef.current[systemId] = false;
    fastQueueRef.current?.clearSystem(systemId);
    quotaQueueRef.current?.clearSystem(systemId);
    pendingJobsBySystemRef.current.delete(systemId);
    systemMetaRef.current.delete(systemId);
    await clearPersistedEnrichmentJobsForSystem(systemId);
    setSystemProgressBySystem((prev) => {
      const next = { ...prev };
      delete next[systemId];
      return next;
    });
  }, []);

  // Automatic trigger whenever ANY .dat catalog is imported or updated
  useEffect(() => {
    return subscribeDatCatalogImported((catalog) => {
      if (!settingsRef.current.autoEnrichMetadata) return;
      void queueDatCatalogEnrichment(catalog.systemId, catalog.entries, {
        policy: "free-mass",
      });
    });
  }, [queueDatCatalogEnrichment]);

  // Restore persisted IndexedDB queue across reloads / console switches
  useEffect(() => {
    if (
      restoredPersistedQueueRef.current ||
      !lib.ready ||
      !prefsReady ||
      !sourcesStatusReady ||
      !settings.autoEnrichMetadata
    ) {
      return;
    }
    restoredPersistedQueueRef.current = true;

    void Promise.all([listPersistedSystemQueueMeta(), listPersistedEnrichmentJobs()]).then(
      ([metas, jobs]) => {
        for (const m of metas) {
          systemMetaRef.current.set(m.systemId, m);
          pausedSystemsRef.current[m.systemId] = Boolean(m.paused);
        }
        const systemsTouched = new Set<string>();
        for (const job of jobs) {
          systemsTouched.add(job.systemId);
          void enqueuePersistedJobInMemory(job);
        }
        for (const sysId of systemsTouched) {
          syncSystemProgressState(sysId);
        }
        fastQueueRef.current?.notify();
        quotaQueueRef.current?.notify();
      },
    );
  }, [
    lib.ready,
    prefsReady,
    sourcesStatusReady,
    settings.autoEnrichMetadata,
    enqueuePersistedJobInMemory,
    syncSystemProgressState,
  ]);

  // Priority 2: owned & favorited games run via Fast Lane, then Quota Lane if gaps remain
  useEffect(() => {
    if (!lib.ready || !prefsReady || !sourcesStatusReady || !settings.autoEnrichMetadata) return;

    const ssAcc = settings.screenScraper;
    const hasSsAccount = Boolean(ssAcc.username.trim() && ssAcc.password);
    const ssPaused = Boolean(getScreenScraperPauseState());
    const candidates = lib.games
      .filter((g) => {
        if (g.availability === "missing" || g.id.startsWith("dat-missing-")) return false;
        const cacheKey = buildEnricherCacheKey({
          systemId: g.systemId,
          crc32: g.crc32,
          sha1: g.sha1,
          datGroupKey: g.datGroupKey,
          officialName: g.officialName,
          title: g.title,
        });
        if (attemptedFullKeysRef.current.has(cacheKey)) return false;
        return hasRemainingSourcesToAttempt({
          game: g,
          sourcesStatus,
          policy: "full",
          hasScreenScraperAccount: hasSsAccount,
          screenScraperPaused: ssPaused,
          allowScreenScraperPhysicalMedia: true,
          treatLibretroGuessAsFilled: false,
        });
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite));

    for (const g of candidates.slice(0, 60)) {
      const cacheKey = buildEnricherCacheKey({
        systemId: g.systemId,
        crc32: g.crc32,
        sha1: g.sha1,
        datGroupKey: g.datGroupKey,
        officialName: g.officialName,
        title: g.title,
      });
      attemptedFullKeysRef.current.add(cacheKey);
      const jobKey = `${g.systemId}::${cacheKey}`;
      void fastQueueRef.current!.enqueue(
        jobKey,
        2,
        async () => {
          const fastRes = await executeLaneForGame(g, {
            lane: "fast",
            priority: 2,
            jobKey,
            quotaPolicy: "full",
            allowScreenScraperPhysicalMedia: true,
          });
          if (fastRes?.needsQuotaLane) {
            void enqueueQuotaFollowUp(
              { ...g, ...fastRes.patch },
              {
                jobKey,
                priority: 2,
                allowScreenScraperPhysicalMedia: true,
              },
            );
          }
          return fastRes;
        },
        { systemId: g.systemId, policy: "full" },
      );
    }
  }, [
    lib.ready,
    lib.games,
    prefsReady,
    sourcesStatusReady,
    sourcesStatus,
    settings.autoEnrichMetadata,
    settings.screenScraper,
    enqueueQuotaFollowUp,
    executeLaneForGame,
  ]);

  // Priority 3: visible missing .dat entries around current viewport use "free-mass" Fast Lane
  const queueSystemCatalog = useCallback(
    (systemId: string, missingGames: readonly Game[]) => {
      if (!settingsRef.current.autoEnrichMetadata || !sourcesStatusReadyRef.current) return;
      const ssAcc = settingsRef.current.screenScraper;
      const hasSsAccount = Boolean(ssAcc.username.trim() && ssAcc.password);
      const ssPaused = Boolean(getScreenScraperPauseState());
      const eligible = missingGames
        .filter((g) => {
          if (g.systemId !== systemId) return false;
          const cacheKey = buildEnricherCacheKey({
            systemId: g.systemId,
            crc32: g.crc32,
            sha1: g.sha1,
            datGroupKey: g.datGroupKey,
            officialName: g.officialName,
            title: g.title,
          });
          if (
            attemptedFreeKeysRef.current.has(cacheKey) ||
            attemptedFullKeysRef.current.has(cacheKey)
          ) {
            return false;
          }
          const isFav = Boolean(g.favorite);
          return hasRemainingSourcesToAttempt({
            game: g,
            sourcesStatus: sourcesStatusRef.current,
            policy: isFav ? "full" : "free-mass",
            hasScreenScraperAccount: hasSsAccount,
            screenScraperPaused: ssPaused,
            allowScreenScraperPhysicalMedia: false,
            treatLibretroGuessAsFilled: false,
          });
        })
        .slice(0, 35);

      for (const g of eligible) {
        const cacheKey = buildEnricherCacheKey({
          systemId: g.systemId,
          crc32: g.crc32,
          sha1: g.sha1,
          datGroupKey: g.datGroupKey,
          officialName: g.officialName,
          title: g.title,
        });
        const isFav = Boolean(g.favorite);
        const policy: CascadeQuotaPolicy = isFav ? "full" : "free-mass";
        if (policy === "full") attemptedFullKeysRef.current.add(cacheKey);
        else attemptedFreeKeysRef.current.add(cacheKey);

        const jobKey = `${systemId}::${cacheKey}`;
        void fastQueueRef.current!.enqueue(
          jobKey,
          isFav ? 2 : 3,
          () =>
            executeLaneForGame(g, {
              lane: "fast",
              priority: isFav ? 2 : 3,
              jobKey,
              quotaPolicy: policy,
              allowScreenScraperPhysicalMedia: false,
            }),
          { systemId, policy },
        );
      }
    },
    [executeLaneForGame],
  );

  const resetScreenScraperPause = useCallback(() => {
    clearScreenScraperPauseState();
    setScreenScraperPause(null);
  }, []);

  const value = useMemo<EnrichmentContextValue>(
    () => ({
      sourcesStatus,
      sourcesStatusReady,
      screenScraperPause,
      activeEnrichingGameId,
      activePriorityOneGameId,
      activePriorityOneStage,
      activeTasks,
      sessionStats,
      missingOverlayMap,
      cacheOverlayByKey,
      recentActivity,
      enrichedCount,
      systemProgressBySystem,
      refreshSourcesStatus,
      hydrateSystemFromCache,
      enrichGameNow,
      requestPriorityOne,
      queueSystemCatalog,
      queueDatCatalogEnrichment,
      completeSystemMediaNow,
      pauseSystemEnrichment,
      resumeSystemEnrichment,
      cancelSystemEnrichment,
      resetScreenScraperPause,
    }),
    [
      sourcesStatus,
      sourcesStatusReady,
      screenScraperPause,
      activeEnrichingGameId,
      activePriorityOneGameId,
      activePriorityOneStage,
      activeTasks,
      sessionStats,
      missingOverlayMap,
      cacheOverlayByKey,
      recentActivity,
      enrichedCount,
      systemProgressBySystem,
      refreshSourcesStatus,
      hydrateSystemFromCache,
      enrichGameNow,
      requestPriorityOne,
      queueSystemCatalog,
      queueDatCatalogEnrichment,
      completeSystemMediaNow,
      pauseSystemEnrichment,
      resumeSystemEnrichment,
      cancelSystemEnrichment,
      resetScreenScraperPause,
    ],
  );

  return <EnrichmentContext.Provider value={value}>{children}</EnrichmentContext.Provider>;
}

export function useOptionalEnrichment() {
  return useContext(EnrichmentContext);
}

export function useEnrichment() {
  const ctx = useContext(EnrichmentContext);
  if (!ctx) throw new Error("useEnrichment must be used inside EnrichmentProvider");
  return ctx;
}
