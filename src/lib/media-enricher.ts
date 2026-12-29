import { buildLibretroArtUrls } from "@/data/seed-art";
import type {
  ExternalMediaSearchResult,
  MediaDiagnosticSourceId,
  MediaSourceTestResponse,
  MediaSourcesStatus,
} from "@/lib/media-sources.server";
import { getDatEntryGroupKey, type DatGameEntry } from "@/lib/dat-parser";
import { DEMO_EXTERNAL_SOURCE_MESSAGE, isDemoModeActive } from "@/lib/demo-mode";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import {
  cleanGameDisplayTitle,
  cleanScreenshots,
  SCREENSHOT_SLOTS,
  type Game,
} from "@/lib/library-core";
import {
  getScreenScraperSystemId,
  SCREENSCRAPER_SYSTEM_IDS,
  type ScreenScraperQuotaInfo,
  type ScreenScraperTestResult,
} from "@/lib/screenscraper";
import {
  lookupScreenScraperWithCacheAndQueue,
  ScreenScraperAbortError,
} from "@/lib/screenscraper-cache";

export const ENRICHER_CACHE_DB_NAME = "saudades-enricher-cache-v1";
const ENRICHER_CACHE_STORE = "entries";
const ENRICHER_QUEUE_STORE = "queue";
const ENRICHER_QUEUE_META_STORE = "queue_meta";
const SS_QUOTA_PAUSE_KEY = "saudades-ss-quota-pause-v1";

const POSITIVE_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const NEGATIVE_CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

export type EnrichmentSourceId = "libretro" | "wikipedia" | "igdb" | "thegamesdb" | "screenscraper";
export type CascadeQuotaPolicy = "free-mass" | "full";

export interface PersistedEnrichmentJob {
  jobKey: string;
  cacheKey: string;
  systemId: string;
  priority: 1 | 2 | 3;
  policy: CascadeQuotaPolicy;
  allowScreenScraperPhysicalMedia: boolean;
  game: Game;
  enqueuedAt: number;
}

export interface PersistedSystemQueueMeta {
  systemId: string;
  total: number;
  completed: number;
  policy: CascadeQuotaPolicy;
  paused: boolean;
  updatedAt: number;
}

export interface EnrichedMetadataPatch {
  coverUrl?: string | undefined;
  mediaUrl?: string | undefined;
  screenshots?: string[] | undefined;
  synopsis?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
  players?: string | undefined;
  jeuid?: string | undefined;
  igdbId?: string | undefined;
  tgdbId?: string | undefined;
  wikipediaTitle?: string | undefined;
  enrichedSources?: string[] | undefined;
  attemptedSources?: string[] | undefined;
  enrichedAt?: string | undefined;
}

export interface EnricherCacheRecord {
  cacheKey: string;
  systemId: string;
  title: string;
  status: "complete" | "partial" | "not-found";
  checkedSources: string[];
  attemptedSources?: string[] | undefined;
  expiresAt: number;
  updatedAt: string;
  payload: EnrichedMetadataPatch;
}

export interface ScreenScraperPauseState {
  paused: boolean;
  pausedUntilDayUtc: string;
  reason: string;
  message: string;
  triggeredAt: string;
}

export interface GameMetadataGaps {
  needsCover: boolean;
  needsMedia: boolean;
  needsTitleShot: boolean;
  needsGameplayCount: number;
  needsSynopsis: boolean;
  needsYear: boolean;
  needsGenre: boolean;
  needsDeveloper: boolean;
  needsPublisher: boolean;
  needsPlayers: boolean;
  needsCrcVerification: boolean;
  hasCoreGaps: boolean;
  hasAnyGap: boolean;
}

export interface CascadeStepReport {
  source: EnrichmentSourceId;
  status: "hit" | "empty" | "skipped" | "not-configured" | "error";
  detail: string;
  addedScreenshots: number;
  fieldsAdded: string[];
}

type ImageProbeStatus = "ok" | "not-found" | "network-error";

const memoryEnricherCache = new Map<string, EnricherCacheRecord>();
const memoryEnrichmentQueue = new Map<string, PersistedEnrichmentJob>();
const memoryQueueMeta = new Map<string, PersistedSystemQueueMeta>();
const libretroHeadCache = new Map<string, "ok" | "not-found">();
let memoryPauseState: ScreenScraperPauseState | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openEnricherDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ENRICHER_CACHE_DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ENRICHER_CACHE_STORE)) {
        db.createObjectStore(ENRICHER_CACHE_STORE, { keyPath: "cacheKey" });
      }
      if (!db.objectStoreNames.contains(ENRICHER_QUEUE_STORE)) {
        db.createObjectStore(ENRICHER_QUEUE_STORE, { keyPath: "jobKey" });
      }
      if (!db.objectStoreNames.contains(ENRICHER_QUEUE_META_STORE)) {
        db.createObjectStore(ENRICHER_QUEUE_META_STORE, { keyPath: "systemId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir cache de enriquecimento."));
  });
}

export function buildEnricherCacheKey(params: {
  systemId: string;
  crc32?: string | undefined;
  sha1?: string | undefined;
  datGroupKey?: string | undefined;
  officialName?: string | undefined;
  title: string;
}): string {
  const sys = params.systemId.trim().toLowerCase() || "unknown";
  if (params.crc32?.trim()) return `${sys}:crc:${params.crc32.trim().toLowerCase()}`;
  if (params.sha1?.trim()) return `${sys}:sha1:${params.sha1.trim().toLowerCase()}`;
  if (params.datGroupKey?.trim()) return `${sys}:grp:${params.datGroupKey.trim().toLowerCase()}`;
  const clean = cleanGameDisplayTitle(params.officialName || params.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  return `${sys}:title:${clean || "game"}`;
}

export async function getEnricherCacheEntry(
  cacheKey: string,
  now = Date.now(),
): Promise<EnricherCacheRecord | null> {
  const mem = memoryEnricherCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAt > now) return mem;
    memoryEnricherCache.delete(cacheKey);
  }
  if (!hasIndexedDb()) return null;

  try {
    const db = await openEnricherDb();
    return await new Promise<EnricherCacheRecord | null>((resolve) => {
      const tx = db.transaction(ENRICHER_CACHE_STORE, "readonly");
      const req = tx.objectStore(ENRICHER_CACHE_STORE).get(cacheKey);
      req.onsuccess = () => {
        const rec = req.result as EnricherCacheRecord | undefined;
        if (!rec || rec.expiresAt <= now) {
          resolve(null);
          return;
        }
        memoryEnricherCache.set(cacheKey, rec);
        resolve(rec);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function getEnricherCacheEntriesBySystem(
  systemId: string,
  now = Date.now(),
): Promise<EnricherCacheRecord[]> {
  const byKey = new Map<string, EnricherCacheRecord>();
  const targetSys = systemId.trim().toLowerCase();

  for (const [key, rec] of memoryEnricherCache.entries()) {
    if (rec.expiresAt <= now) {
      memoryEnricherCache.delete(key);
      continue;
    }
    if (rec.systemId.trim().toLowerCase() === targetSys) {
      byKey.set(key, rec);
    }
  }

  if (hasIndexedDb()) {
    try {
      const db = await openEnricherDb();
      const diskEntries = await new Promise<EnricherCacheRecord[]>((resolve) => {
        const tx = db.transaction(ENRICHER_CACHE_STORE, "readonly");
        const req = tx.objectStore(ENRICHER_CACHE_STORE).getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? (req.result as EnricherCacheRecord[]) : [];
          resolve(all);
        };
        req.onerror = () => resolve([]);
        tx.oncomplete = () => db.close();
      });

      for (const rec of diskEntries) {
        if (!rec || rec.expiresAt <= now) continue;
        memoryEnricherCache.set(rec.cacheKey, rec);
        if (rec.systemId.trim().toLowerCase() === targetSys && !byKey.has(rec.cacheKey)) {
          byKey.set(rec.cacheKey, rec);
        }
      }
    } catch {
      // Keep memory hits when IndexedDB read fails.
    }
  }

  return Array.from(byKey.values());
}

export async function setEnricherCacheEntry(record: EnricherCacheRecord): Promise<void> {
  memoryEnricherCache.set(record.cacheKey, record);
  if (!hasIndexedDb()) return;

  try {
    const db = await openEnricherDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ENRICHER_CACHE_STORE, "readwrite");
      tx.objectStore(ENRICHER_CACHE_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cache storage error cleanly.
  }
}

export async function savePersistedEnrichmentJobs(
  jobs: readonly PersistedEnrichmentJob[],
): Promise<void> {
  if (jobs.length === 0) return;
  for (const job of jobs) {
    memoryEnrichmentQueue.set(job.jobKey, job);
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openEnricherDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ENRICHER_QUEUE_STORE, "readwrite");
      const store = tx.objectStore(ENRICHER_QUEUE_STORE);
      for (const job of jobs) {
        store.put(job);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Keep memory queue fallback.
  }
}

export async function removePersistedEnrichmentJob(jobKey: string): Promise<void> {
  memoryEnrichmentQueue.delete(jobKey);
  if (!hasIndexedDb()) return;
  try {
    const db = await openEnricherDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ENRICHER_QUEUE_STORE, "readwrite");
      tx.objectStore(ENRICHER_QUEUE_STORE).delete(jobKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore delete failure cleanly.
  }
}

export async function listPersistedEnrichmentJobs(): Promise<PersistedEnrichmentJob[]> {
  const byKey = new Map<string, PersistedEnrichmentJob>(memoryEnrichmentQueue);
  if (hasIndexedDb()) {
    try {
      const db = await openEnricherDb();
      const rows = await new Promise<PersistedEnrichmentJob[]>((resolve) => {
        const tx = db.transaction(ENRICHER_QUEUE_STORE, "readonly");
        const req = tx.objectStore(ENRICHER_QUEUE_STORE).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as PersistedEnrichmentJob[]) : []);
        req.onerror = () => resolve([]);
        tx.oncomplete = () => db.close();
      });
      for (const row of rows) {
        if (row?.jobKey && !byKey.has(row.jobKey)) {
          memoryEnrichmentQueue.set(row.jobKey, row);
          byKey.set(row.jobKey, row);
        }
      }
    } catch {
      // Keep memory snapshot on IDB read error.
    }
  }
  return Array.from(byKey.values()).sort(
    (a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt,
  );
}

export async function clearPersistedEnrichmentJobsForSystem(systemId: string): Promise<void> {
  const keysToDelete: string[] = [];
  for (const [key, job] of memoryEnrichmentQueue.entries()) {
    if (job.systemId === systemId) {
      keysToDelete.push(key);
      memoryEnrichmentQueue.delete(key);
    }
  }
  memoryQueueMeta.delete(systemId);

  if (!hasIndexedDb()) return;
  try {
    const db = await openEnricherDb();
    const existing = await new Promise<PersistedEnrichmentJob[]>((resolve) => {
      const tx = db.transaction(ENRICHER_QUEUE_STORE, "readonly");
      const req = tx.objectStore(ENRICHER_QUEUE_STORE).getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as PersistedEnrichmentJob[]) : []);
      req.onerror = () => resolve([]);
    });
    const idbDeletes = new Set(keysToDelete);
    for (const row of existing) {
      if (row?.systemId === systemId) idbDeletes.add(row.jobKey);
    }
    await new Promise<void>((resolve) => {
      const tx = db.transaction([ENRICHER_QUEUE_STORE, ENRICHER_QUEUE_META_STORE], "readwrite");
      const qStore = tx.objectStore(ENRICHER_QUEUE_STORE);
      for (const k of idbDeletes) qStore.delete(k);
      tx.objectStore(ENRICHER_QUEUE_META_STORE).delete(systemId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore IDB clear failure.
  }
}

export async function savePersistedSystemQueueMeta(meta: PersistedSystemQueueMeta): Promise<void> {
  memoryQueueMeta.set(meta.systemId, meta);
  if (!hasIndexedDb()) return;
  try {
    const db = await openEnricherDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ENRICHER_QUEUE_META_STORE, "readwrite");
      tx.objectStore(ENRICHER_QUEUE_META_STORE).put(meta);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore storage error cleanly.
  }
}

export async function listPersistedSystemQueueMeta(): Promise<PersistedSystemQueueMeta[]> {
  const bySystem = new Map<string, PersistedSystemQueueMeta>(memoryQueueMeta);
  if (hasIndexedDb()) {
    try {
      const db = await openEnricherDb();
      const rows = await new Promise<PersistedSystemQueueMeta[]>((resolve) => {
        const tx = db.transaction(ENRICHER_QUEUE_META_STORE, "readonly");
        const req = tx.objectStore(ENRICHER_QUEUE_META_STORE).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as PersistedSystemQueueMeta[]) : []);
        req.onerror = () => resolve([]);
        tx.oncomplete = () => db.close();
      });
      for (const row of rows) {
        if (row?.systemId && !bySystem.has(row.systemId)) {
          memoryQueueMeta.set(row.systemId, row);
          bySystem.set(row.systemId, row);
        }
      }
    } catch {
      // Keep memory snapshot on IDB read error.
    }
  }
  return Array.from(bySystem.values());
}

export function buildDatCatalogEnrichmentCandidates(params: {
  systemId: string;
  datEntries: readonly DatGameEntry[];
  cachedRecords: readonly EnricherCacheRecord[];
  ownedGames: readonly Game[];
  sourcesStatus: MediaSourcesStatus;
  policy?: CascadeQuotaPolicy | undefined;
  hasScreenScraperAccount?: boolean | undefined;
  screenScraperPaused?: boolean | undefined;
  now?: number | undefined;
}): { totalCatalog: number; candidates: PersistedEnrichmentJob[] } {
  const policy: CascadeQuotaPolicy = params.policy ?? "free-mass";
  const now = params.now ?? Date.now();
  const ssPaused = params.screenScraperPaused ?? Boolean(getScreenScraperPauseState(now));
  const cacheByKey = new Map<string, EnricherCacheRecord>();
  for (const rec of params.cachedRecords) {
    cacheByKey.set(rec.cacheKey, rec);
  }

  const ownedByGroup = new Map<string, Game>();
  const ownedByCrc = new Map<string, Game>();
  const ownedBySha1 = new Map<string, Game>();
  const ownedByOfficial = new Map<string, Game>();

  for (const g of params.ownedGames) {
    if (g.systemId !== params.systemId || g.availability === "missing") continue;
    if (g.datGroupKey) ownedByGroup.set(g.datGroupKey, g);
    if (g.crc32) ownedByCrc.set(g.crc32.toLowerCase(), g);
    if (g.sha1) ownedBySha1.set(g.sha1.toLowerCase(), g);
    if (g.officialName) ownedByOfficial.set(g.officialName.toLowerCase(), g);
  }

  const seenCacheKeys = new Set<string>();
  const candidates: PersistedEnrichmentJob[] = [];
  let totalCatalog = 0;

  for (const entry of params.datEntries) {
    const rep = entry.variants?.[0] ?? entry;
    const groupKey = getDatEntryGroupKey(entry);
    const ownedMatch =
      ownedByGroup.get(groupKey) ??
      (rep.crc32 ? ownedByCrc.get(rep.crc32.toLowerCase()) : undefined) ??
      (rep.sha1 ? ownedBySha1.get(rep.sha1.toLowerCase()) : undefined) ??
      ownedByOfficial.get(rep.name.toLowerCase());

    const cleanTitle = cleanGameDisplayTitle(entry.baseTitle || entry.description || rep.name);
    const gameSnapshot: Game = ownedMatch
      ? { ...ownedMatch }
      : {
          id: `dat-missing-${params.systemId}-${groupKey || rep.name}`,
          systemId: params.systemId,
          title: cleanTitle || rep.name,
          officialName: rep.name,
          region: rep.region !== "Unknown" ? rep.region : undefined,
          regions: rep.regions.length > 0 ? [...rep.regions] : undefined,
          releaseTypes: rep.releaseTypes ? [...rep.releaseTypes] : undefined,
          crc32: rep.crc32,
          sha1: rep.sha1,
          favorite: false,
          plays: 0,
          addedAt: new Date(now).toISOString(),
          availability: "missing",
          datGroupKey: groupKey,
        };

    const cacheKey = buildEnricherCacheKey({
      systemId: params.systemId,
      crc32: gameSnapshot.crc32,
      sha1: gameSnapshot.sha1,
      datGroupKey: gameSnapshot.datGroupKey,
      officialName: gameSnapshot.officialName,
      title: gameSnapshot.title,
    });

    const dedupeKey = groupKey ? `group:${groupKey}` : cacheKey;
    if (seenCacheKeys.has(dedupeKey) || seenCacheKeys.has(cacheKey)) continue;
    seenCacheKeys.add(dedupeKey);
    seenCacheKeys.add(cacheKey);
    totalCatalog += 1;

    const fallbackGroupCacheKey = buildEnricherCacheKey({
      systemId: params.systemId,
      datGroupKey: gameSnapshot.datGroupKey,
      officialName: gameSnapshot.officialName,
      title: gameSnapshot.title,
    });
    const cached = cacheByKey.get(cacheKey) ?? cacheByKey.get(fallbackGroupCacheKey);
    const checked = new Set([
      ...(gameSnapshot.attemptedSources ?? []),
      ...(cached?.attemptedSources ?? cached?.checkedSources ?? []),
    ]);

    const effectiveSnapshot: Game = cached
      ? {
          ...gameSnapshot,
          coverUrl: gameSnapshot.coverUrl || cached.payload.coverUrl,
          mediaUrl: gameSnapshot.mediaUrl || cached.payload.mediaUrl,
          screenshots:
            cached.payload.screenshots && cached.payload.screenshots.some(Boolean)
              ? cached.payload.screenshots
              : gameSnapshot.screenshots,
          synopsis: gameSnapshot.synopsis || cached.payload.synopsis,
          year: gameSnapshot.year ?? cached.payload.year,
          genre: gameSnapshot.genre || cached.payload.genre,
          developer: gameSnapshot.developer || cached.payload.developer,
          publisher: gameSnapshot.publisher || cached.payload.publisher,
          players: gameSnapshot.players || cached.payload.players,
          jeuid: gameSnapshot.jeuid || cached.payload.jeuid,
          attemptedSources: Array.from(checked),
        }
      : gameSnapshot;

    const isOwnedOrFav = gameSnapshot.availability !== "missing" || gameSnapshot.favorite;
    const effectivePolicy: CascadeQuotaPolicy = isOwnedOrFav ? "full" : policy;

    const hasPending = hasRemainingSourcesToAttempt({
      game: effectiveSnapshot,
      attemptedSources: Array.from(checked),
      sourcesStatus: params.sourcesStatus,
      policy: effectivePolicy,
      hasScreenScraperAccount: params.hasScreenScraperAccount,
      screenScraperPaused: ssPaused,
      allowScreenScraperPhysicalMedia: gameSnapshot.availability !== "missing",
      treatLibretroGuessAsFilled: false,
    });

    if (!hasPending) continue;

    const priority: 1 | 2 | 3 = isOwnedOrFav ? 2 : 3;

    candidates.push({
      jobKey: `${params.systemId}::${cacheKey}`,
      cacheKey,
      systemId: params.systemId,
      priority,
      policy: effectivePolicy,
      allowScreenScraperPhysicalMedia: gameSnapshot.availability !== "missing",
      game: gameSnapshot,
      enqueuedAt: now + totalCatalog,
    });
  }

  return { totalCatalog, candidates };
}

export async function clearEnricherCache(): Promise<void> {
  memoryEnricherCache.clear();
  memoryEnrichmentQueue.clear();
  memoryQueueMeta.clear();
  libretroHeadCache.clear();
  memoryPauseState = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(SS_QUOTA_PAUSE_KEY);
    } catch {
      // Ignore storage error.
    }
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openEnricherDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(
        [ENRICHER_CACHE_STORE, ENRICHER_QUEUE_STORE, ENRICHER_QUEUE_META_STORE],
        "readwrite",
      );
      tx.objectStore(ENRICHER_CACHE_STORE).clear();
      tx.objectStore(ENRICHER_QUEUE_STORE).clear();
      tx.objectStore(ENRICHER_QUEUE_META_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore storage cleanup error.
  }
}

export async function seedEnricherCacheFromGames(
  games: readonly Game[],
  now = Date.now(),
): Promise<number> {
  let seeded = 0;
  for (const g of games) {
    if (!g.coverUrl && !g.synopsis && !g.screenshots?.some(Boolean)) continue;
    const cacheKey = buildEnricherCacheKey({
      systemId: g.systemId,
      crc32: g.crc32,
      sha1: g.sha1,
      datGroupKey: g.datGroupKey,
      officialName: g.officialName,
      title: g.title,
    });
    const gaps = analyzeGameMetadataGaps(g);
    const payload: EnrichedMetadataPatch = {
      coverUrl: g.coverUrl,
      mediaUrl: g.mediaUrl,
      screenshots: g.screenshots,
      synopsis: g.synopsis,
      year: g.year,
      genre: g.genre,
      developer: g.developer,
      publisher: g.publisher,
      players: g.players,
      jeuid: g.jeuid,
      igdbId: g.igdbId,
      tgdbId: g.tgdbId,
      wikipediaTitle: g.wikipediaTitle,
      enrichedSources: g.enrichedSources,
      attemptedSources: g.attemptedSources,
      enrichedAt: g.enrichedAt,
    };
    const mergedChecked = [
      ...new Set([...(g.attemptedSources ?? []), ...(g.enrichedSources ?? [])]),
    ];
    await setEnricherCacheEntry({
      cacheKey,
      systemId: g.systemId,
      title: g.title,
      status: gaps.hasCoreGaps ? "partial" : "complete",
      checkedSources: mergedChecked,
      attemptedSources: mergedChecked,
      expiresAt: now + POSITIVE_CACHE_TTL_MS,
      updatedAt: g.enrichedAt ?? new Date(now).toISOString(),
      payload,
    });
    seeded += 1;
  }
  return seeded;
}

export function todayUtcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function shouldPauseScreenScraperForQuota(
  quota: ScreenScraperQuotaInfo | null | undefined,
): boolean {
  if (!quota || quota.maxRequestsPerDay <= 0) return false;
  return quota.requestsToday / quota.maxRequestsPerDay >= 0.9;
}

export function getScreenScraperPauseState(now = Date.now()): ScreenScraperPauseState | null {
  const today = todayUtcDayKey(now);
  let state = memoryPauseState;

  if (!state && typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(SS_QUOTA_PAUSE_KEY);
      if (raw) {
        state = JSON.parse(raw) as ScreenScraperPauseState;
        memoryPauseState = state;
      }
    } catch {
      state = null;
    }
  }

  if (!state || !state.paused) return null;
  if (state.pausedUntilDayUtc < today) {
    // Day rolled over: automatically clear pause.
    clearScreenScraperPauseState();
    return null;
  }
  return state;
}

export function pauseScreenScraperForToday(params: {
  reason: string;
  message: string;
  now?: number | undefined;
}): ScreenScraperPauseState {
  const nowMs = params.now ?? Date.now();
  const state: ScreenScraperPauseState = {
    paused: true,
    pausedUntilDayUtc: todayUtcDayKey(nowMs),
    reason: params.reason,
    message: params.message,
    triggeredAt: new Date(nowMs).toISOString(),
  };
  memoryPauseState = state;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SS_QUOTA_PAUSE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage error.
    }
  }
  return state;
}

export function clearScreenScraperPauseState(): void {
  memoryPauseState = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(SS_QUOTA_PAUSE_KEY);
    } catch {
      // Ignore storage error.
    }
  }
}

export function isKnownLibretroPlaceholderUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith("https://raw.githubusercontent.com/libretro-thumbnails/");
}

export function analyzeGameMetadataGaps(
  game: Pick<
    Game,
    | "coverUrl"
    | "mediaUrl"
    | "screenshots"
    | "synopsis"
    | "year"
    | "genre"
    | "developer"
    | "publisher"
    | "players"
    | "crc32"
    | "sha1"
    | "jeuid"
    | "availability"
  >,
  opts?: { treatLibretroGuessAsFilled?: boolean | undefined },
): GameMetadataGaps {
  const treatGuess = opts?.treatLibretroGuessAsFilled !== false;
  const hasUrl = (u: string | undefined) => {
    const clean = u?.trim();
    if (!clean) return false;
    if (!treatGuess && isKnownLibretroPlaceholderUrl(clean)) return false;
    return true;
  };

  const shots = game.screenshots ?? [];
  const needsCover = !hasUrl(game.coverUrl);
  const needsMedia = !game.mediaUrl?.trim();
  const needsTitleShot = !hasUrl(shots[0]);
  const gameplayFilled = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((i) => hasUrl(shots[i])).length;
  const needsGameplayCount = Math.max(0, 9 - gameplayFilled);
  const needsSynopsis = !game.synopsis?.trim();
  const needsYear = !(typeof game.year === "number" && game.year > 1960);
  const needsGenre = !game.genre?.trim();
  const needsDeveloper = !game.developer?.trim();
  const needsPublisher = !game.publisher?.trim();
  const needsPlayers = !game.players?.trim();
  const needsCrcVerification =
    game.availability !== "missing" && Boolean(game.crc32 || game.sha1) && !game.jeuid;

  const hasCoreGaps =
    needsCover ||
    needsTitleShot ||
    needsGameplayCount > 0 ||
    needsSynopsis ||
    needsYear ||
    needsGenre ||
    needsDeveloper ||
    needsPublisher;

  const hasAnyGap = hasCoreGaps || needsMedia || needsPlayers || needsCrcVerification;

  return {
    needsCover,
    needsMedia,
    needsTitleShot,
    needsGameplayCount,
    needsSynopsis,
    needsYear,
    needsGenre,
    needsDeveloper,
    needsPublisher,
    needsPlayers,
    needsCrcVerification,
    hasCoreGaps,
    hasAnyGap,
  };
}

/**
 * Determines whether any eligible source has NOT yet been attempted for the remaining gaps.
 * Guarantees a game with e.g. only 4 real screenshots stops cleanly without looping in the queue.
 */
export function hasRemainingSourcesToAttempt(params: {
  game: Pick<
    Game,
    | "systemId"
    | "coverUrl"
    | "mediaUrl"
    | "screenshots"
    | "synopsis"
    | "year"
    | "genre"
    | "developer"
    | "publisher"
    | "players"
    | "crc32"
    | "sha1"
    | "jeuid"
    | "availability"
    | "attemptedSources"
  >;
  attemptedSources?: readonly string[] | undefined;
  sourcesStatus: MediaSourcesStatus;
  policy?: CascadeQuotaPolicy | undefined;
  hasScreenScraperAccount?: boolean | undefined;
  screenScraperPaused?: boolean | undefined;
  allowScreenScraperPhysicalMedia?: boolean | undefined;
  treatLibretroGuessAsFilled?: boolean | undefined;
}): boolean {
  const gaps = analyzeGameMetadataGaps(params.game, {
    treatLibretroGuessAsFilled: params.treatLibretroGuessAsFilled,
  });
  if (!gaps.hasAnyGap) return false;

  const policy: CascadeQuotaPolicy = params.policy ?? "full";
  if (policy === "free-mass" && !gaps.hasCoreGaps) return false;

  const attempted = new Set<string>([
    ...(params.game.attemptedSources ?? []),
    ...(params.attemptedSources ?? []),
  ]);

  const needLibretro =
    !attempted.has("libretro") &&
    (gaps.needsCover || gaps.needsTitleShot || gaps.needsGameplayCount > 0);
  if (needLibretro) return true;

  const needWiki =
    !attempted.has("wikipedia") &&
    (gaps.needsSynopsis ||
      gaps.needsYear ||
      gaps.needsGenre ||
      gaps.needsDeveloper ||
      gaps.needsPublisher);
  if (needWiki) return true;

  const needIgdb =
    params.sourcesStatus.igdb.configured && !attempted.has("igdb") && gaps.hasCoreGaps;
  if (needIgdb) return true;

  if (policy === "full") {
    const needTgdb =
      params.sourcesStatus.thegamesdb.configured &&
      !attempted.has("thegamesdb") &&
      (gaps.hasCoreGaps || gaps.needsPlayers);
    if (needTgdb) return true;

    const ssSystemSupported =
      getScreenScraperSystemId(params.game.systemId) !== undefined ||
      SCREENSCRAPER_SYSTEM_IDS[params.game.systemId] !== undefined;
    const needScreenScraper =
      ssSystemSupported &&
      params.sourcesStatus.screenscraper.configured &&
      Boolean(params.hasScreenScraperAccount) &&
      !params.screenScraperPaused &&
      !attempted.has("screenscraper") &&
      (gaps.hasCoreGaps ||
        (params.allowScreenScraperPhysicalMedia !== false && gaps.needsMedia) ||
        gaps.needsCrcVerification);
    if (needScreenScraper) return true;
  }

  return false;
}

export async function getMediaSourcesStatus(
  fetchImpl: typeof fetch = fetch,
): Promise<MediaSourcesStatus> {
  const bridge = getDesktopBridge();
  const fallback: MediaSourcesStatus = {
    libretro: true,
    wikipedia: true,
    igdb: { configured: false },
    thegamesdb: { configured: false },
    screenscraper: { configured: false },
  };

  if (isDemoModeActive()) {
    return fallback;
  }

  try {
    const res = await fetchImpl("/api/sources/status", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const data = (await res.json()) as
        (Partial<MediaSourcesStatus> & { configured?: unknown }) | null;
      if (data && typeof data === "object") {
        let ssConfigured =
          typeof data.screenscraper?.configured === "boolean"
            ? data.screenscraper.configured
            : data.configured === true;
        if (!ssConfigured && bridge.isElectron && bridge.getScreenScraperStatus) {
          try {
            const ipc = await bridge.getScreenScraperStatus();
            ssConfigured = Boolean(ipc?.configured);
          } catch {
            // Keep server flag.
          }
        }
        return {
          libretro: true,
          wikipedia: true,
          igdb: { configured: Boolean(data.igdb?.configured) },
          thegamesdb: { configured: Boolean(data.thegamesdb?.configured) },
          screenscraper: { configured: ssConfigured },
        };
      }
    }
  } catch {
    // Fall through to Electron status check if running standalone offline.
  }

  if (bridge.isElectron && bridge.getScreenScraperStatus) {
    try {
      const ipc = await bridge.getScreenScraperStatus();
      return {
        ...fallback,
        screenscraper: { configured: Boolean(ipc?.configured) },
      };
    } catch {
      return fallback;
    }
  }

  return fallback;
}

export async function testMediaSourceConnection(
  params: {
    source: MediaDiagnosticSourceId;
    username?: string | undefined;
    password?: string | undefined;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<MediaSourceTestResponse> {
  if (isDemoModeActive()) {
    return {
      ok: false,
      source: params.source,
      configured: params.source === "libretro" || params.source === "wikipedia",
      latencyMs: 0,
      message: DEMO_EXTERNAL_SOURCE_MESSAGE,
    };
  }
  try {
    const res = await fetchImpl("/api/sources/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      return {
        ok: false,
        source: params.source,
        configured: false,
        statusCode: res.status,
        latencyMs: 0,
        message: `Servidor respondeu HTTP ${res.status} ao testar ${params.source}.`,
      };
    }
    return (await res.json()) as MediaSourceTestResponse;
  } catch {
    return {
      ok: false,
      source: params.source,
      configured: false,
      latencyMs: 0,
      message: `Não foi possível alcançar /api/sources/test para ${params.source}.`,
    };
  }
}

async function probeImageStatus(url: string, fetchImpl: typeof fetch): Promise<ImageProbeStatus> {
  if (!url) return "not-found";
  const cached = libretroHeadCache.get(url);
  if (cached !== undefined) return cached;

  try {
    const res = await fetchImpl(url, {
      method: "HEAD",
      signal:
        typeof AbortSignal !== "undefined" && AbortSignal.timeout
          ? AbortSignal.timeout(4000)
          : null,
    });
    if (res.ok) {
      libretroHeadCache.set(url, "ok");
      return "ok";
    }
    if (res.status === 404 || res.status === 410) {
      libretroHeadCache.set(url, "not-found");
      return "not-found";
    }
    return "network-error";
  } catch {
    return "network-error";
  }
}

export async function lookupLibretroVerifiedArt(
  systemId: string,
  lookupName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ coverUrl?: string | undefined; screenshots?: string[] | undefined }> {
  const built = buildLibretroArtUrls(systemId, lookupName);
  const candidates = [built.coverUrl, built.screenshots?.[0], built.screenshots?.[1]];

  const [hasCover, hasTitle, hasSnap] = await Promise.all(
    candidates.map((u) =>
      u ? probeImageStatus(u, fetchImpl).then((s) => s === "ok") : Promise.resolve(false),
    ),
  );

  const coverUrl = hasCover ? built.coverUrl : undefined;
  const screenshots = cleanScreenshots([
    hasTitle ? (built.screenshots?.[0] ?? "") : "",
    hasSnap ? (built.screenshots?.[1] ?? "") : "",
  ]);

  return { coverUrl, screenshots };
}

interface WikipediaQueryResult {
  wikipediaTitle?: string | undefined;
  synopsis?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
}

function asRec(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function extractWikidataClaimEntityIds(claims: Record<string, unknown>, prop: string): string[] {
  const list = Array.isArray(claims[prop]) ? (claims[prop] as unknown[]) : [];
  const ids: string[] = [];
  for (const item of list) {
    const main = asRec(asRec(item)?.["mainsnak"]);
    const value = asRec(asRec(main?.["datavalue"])?.["value"]);
    const id = value?.["id"];
    if (typeof id === "string" && /^Q\d+$/.test(id)) {
      ids.push(id);
    }
  }
  return ids;
}

function extractWikidataYear(claims: Record<string, unknown>): number | undefined {
  const list = Array.isArray(claims["P577"]) ? (claims["P577"] as unknown[]) : [];
  let minYear: number | undefined;
  for (const item of list) {
    const main = asRec(asRec(item)?.["mainsnak"]);
    const value = asRec(asRec(main?.["datavalue"])?.["value"]);
    const timeStr = value?.["time"];
    if (typeof timeStr === "string") {
      const m = timeStr.match(/(\d{4})/);
      if (m?.[1]) {
        const y = Number.parseInt(m[1], 10);
        if (y >= 1970 && y <= 2035 && (!minYear || y < minYear)) {
          minYear = y;
        }
      }
    }
  }
  return minYear;
}

const FAST_SOURCE_TIMEOUT_MS = 6000;

function withShortTimeout(init: RequestInit, timeoutMs = FAST_SOURCE_TIMEOUT_MS): RequestInit {
  if (init.signal || typeof AbortSignal === "undefined" || !AbortSignal.timeout) {
    return init;
  }
  return { ...init, signal: AbortSignal.timeout(timeoutMs) };
}

let igdbThrottleChain: Promise<void> = Promise.resolve();
let igdbNextAllowedAt = 0;

export function waitIgdbRateLimitSlot(minIntervalMs = 340): Promise<void> {
  if (minIntervalMs <= 0) return Promise.resolve();
  const next = igdbThrottleChain.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, igdbNextAllowedAt - now);
    igdbNextAllowedAt = Math.max(now, igdbNextAllowedAt) + minIntervalMs;
    if (waitMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    }
  });
  igdbThrottleChain = next.catch(() => {});
  return next;
}

async function resolveWikidataLabels(
  ids: readonly string[],
  fetchImpl: typeof fetch,
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const unique = [...new Set(ids)].slice(0, 12);
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
    unique.join("|"),
  )}&props=labels&languages=pt|pt-br|en&format=json&origin=*`;
  try {
    const res = await fetchImpl(
      url,
      withShortTimeout({
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    );
    if (!res.ok) return {};
    const json = asRec(await res.json().catch(() => null));
    const entities = asRec(json?.["entities"]);
    if (!entities) return {};
    const out: Record<string, string> = {};
    for (const qid of unique) {
      const ent = asRec(entities[qid]);
      const labels = asRec(ent?.["labels"]);
      const ptBr = asRec(labels?.["pt-br"])?.["value"];
      const pt = asRec(labels?.["pt"])?.["value"];
      const en = asRec(labels?.["en"])?.["value"];
      const picked =
        (typeof ptBr === "string" && ptBr) ||
        (typeof pt === "string" && pt) ||
        (typeof en === "string" && en) ||
        "";
      if (picked) out[qid] = picked;
    }
    return out;
  } catch {
    return {};
  }
}

async function fetchWikipediaSummary(
  lang: "pt" | "en",
  rawTitle: string,
  fetchImpl: typeof fetch,
): Promise<{
  title: string;
  extract?: string | undefined;
  wikibaseItem?: string | undefined;
} | null> {
  const cleanTitle = cleanGameDisplayTitle(rawTitle).trim();
  if (!cleanTitle) return null;

  const trySummary = async (pageTitle: string) => {
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      pageTitle.replace(/\s+/g, "_"),
    )}`;
    const res = await fetchImpl(
      url,
      withShortTimeout({
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    );
    if (!res.ok) return null;
    const data = asRec(await res.json().catch(() => null));
    if (!data || data["type"] === "disambiguation") return null;
    const title = typeof data["title"] === "string" ? data["title"] : pageTitle;
    const extract = typeof data["extract"] === "string" ? data["extract"].trim() : undefined;
    const description =
      typeof data["description"] === "string" ? data["description"].toLowerCase() : "";
    const wikibaseItem =
      typeof data["wikibase_item"] === "string" ? data["wikibase_item"] : undefined;

    const combinedText = `${description} ${(extract ?? "").slice(0, 260)}`.toLowerCase();
    const looksLikeGame =
      /video\s?game|jogo\s?eletr|arcade|console|nintendo|sega|playstation|xbox|atari|capcom|konami|square|rpg|plataforma/.test(
        combinedText,
      );
    if (!looksLikeGame) return null;

    return { title, extract, wikibaseItem };
  };

  const direct = await trySummary(cleanTitle);
  if (direct) return direct;

  const searchQuery = lang === "pt" ? `${cleanTitle} jogo eletrônico` : `${cleanTitle} video game`;
  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    searchQuery,
  )}&srlimit=3&format=json&origin=*`;
  try {
    const res = await fetchImpl(
      searchUrl,
      withShortTimeout({
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    );
    if (!res.ok) return null;
    const data = asRec(await res.json().catch(() => null));
    const query = asRec(data?.["query"]);
    const results = Array.isArray(query?.["search"]) ? (query["search"] as unknown[]) : [];
    const normalizedTarget = cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, "");

    for (const item of results) {
      const candidateTitle = asRec(item)?.["title"];
      if (typeof candidateTitle !== "string") continue;
      const normalizedCand = candidateTitle
        .replace(/\([^)]*\)/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      if (
        normalizedCand === normalizedTarget ||
        normalizedCand.startsWith(normalizedTarget) ||
        normalizedTarget.startsWith(normalizedCand)
      ) {
        const hit = await trySummary(candidateTitle);
        if (hit) return hit;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function lookupWikipediaAndWikidata(
  rawTitle: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WikipediaQueryResult | null> {
  try {
    const [ptHit, enHit] = await Promise.all([
      fetchWikipediaSummary("pt", rawTitle, fetchImpl),
      fetchWikipediaSummary("en", rawTitle, fetchImpl),
    ]);

    const best = ptHit ?? enHit;
    if (!best) return null;

    const synopsis = ptHit?.extract || enHit?.extract;
    const qid = ptHit?.wikibaseItem || enHit?.wikibaseItem;

    let year: number | undefined;
    let genre: string | undefined;
    let developer: string | undefined;
    let publisher: string | undefined;

    if (qid && /^Q\d+$/.test(qid)) {
      try {
        const wdRes = await fetchImpl(
          `https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(qid)}.json`,
          withShortTimeout({ method: "GET", headers: { Accept: "application/json" } }),
        );
        if (wdRes.ok) {
          const wdJson = asRec(await wdRes.json().catch(() => null));
          const entities = asRec(wdJson?.["entities"]);
          const entity = asRec(entities?.[qid]);
          const claims = asRec(entity?.["claims"]);
          if (claims) {
            year = extractWikidataYear(claims);
            const genreIds = extractWikidataClaimEntityIds(claims, "P136").slice(0, 2);
            const devIds = extractWikidataClaimEntityIds(claims, "P178").slice(0, 1);
            const pubIds = extractWikidataClaimEntityIds(claims, "P123").slice(0, 1);
            const labelMap = await resolveWikidataLabels(
              [...genreIds, ...devIds, ...pubIds],
              fetchImpl,
            );
            const genreNames = genreIds.map((id) => labelMap[id]).filter(Boolean);
            if (genreNames.length > 0) genre = genreNames.join(" / ");
            if (devIds[0] && labelMap[devIds[0]]) developer = labelMap[devIds[0]];
            if (pubIds[0] && labelMap[pubIds[0]]) publisher = labelMap[pubIds[0]];
          }
        }
      } catch {
        // Wikidata lookup is best-effort.
      }
    }

    return {
      wikipediaTitle: best.title,
      synopsis,
      year,
      genre,
      developer,
      publisher,
    };
  } catch {
    return null;
  }
}

export async function searchIgdbMedia(
  params: { title: string; systemId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalMediaSearchResult> {
  try {
    const res = await fetchImpl(
      "/api/igdb/search",
      withShortTimeout({
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(params),
      }),
    );
    if (!res.ok) return { ok: false, configured: false, source: "igdb", statusCode: res.status };
    return (await res.json()) as ExternalMediaSearchResult;
  } catch {
    return { ok: false, configured: false, source: "igdb" };
  }
}

export async function searchTheGamesDbMedia(
  params: { title: string; systemId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalMediaSearchResult> {
  try {
    const res = await fetchImpl(
      "/api/thegamesdb/search",
      withShortTimeout({
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(params),
      }),
    );
    if (!res.ok)
      return { ok: false, configured: false, source: "thegamesdb", statusCode: res.status };
    return (await res.json()) as ExternalMediaSearchResult;
  } catch {
    return { ok: false, configured: false, source: "thegamesdb" };
  }
}

function mergeGameplayScreenshots(
  existing: readonly string[] | undefined,
  incomingGameplay: readonly string[] | undefined,
  incomingTitleShot?: string | undefined,
): string[] | undefined {
  const slots = SCREENSHOT_SLOTS.map((_, idx) => existing?.[idx]?.trim() ?? "");
  if (!slots[0] && incomingTitleShot?.trim()) {
    slots[0] = incomingTitleShot.trim();
  }
  if (incomingGameplay && incomingGameplay.length > 0) {
    const already = new Set(slots.filter(Boolean));
    for (const url of incomingGameplay) {
      const clean = url?.trim();
      if (!clean || already.has(clean)) continue;
      const emptyIdx = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((idx) => !slots[idx]);
      if (emptyIdx === undefined) break;
      slots[emptyIdx] = clean;
      already.add(clean);
    }
  }
  return cleanScreenshots(slots);
}

export type CascadeStage = "fast" | "quota";

export interface CascadeEnrichContext {
  sourcesStatus?: MediaSourcesStatus | undefined;
  screenScraperAccount?: {
    username: string;
    password: string;
    connectionStatus: string;
    quota?: ScreenScraperQuotaInfo | null | undefined;
  };
  quotaPolicy?: CascadeQuotaPolicy | undefined;
  stages?: readonly CascadeStage[] | undefined;
  igdbMinIntervalMs?: number | undefined;
  allowScreenScraperPhysicalMedia?: boolean | undefined;
  bypassCache?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
  probeLibretro?: boolean | undefined;
  libretroLookup?: typeof lookupLibretroVerifiedArt | undefined;
  wikipediaLookup?: typeof lookupWikipediaAndWikidata | undefined;
  igdbLookup?: typeof searchIgdbMedia | undefined;
  tgdbLookup?: typeof searchTheGamesDbMedia | undefined;
  screenScraperLookup?: typeof lookupScreenScraperWithCacheAndQueue | undefined;
  onStageProgress?: ((stage: { source: EnrichmentSourceId; label: string }) => void) | undefined;
  onQuotaRefresh?: (() => Promise<ScreenScraperTestResult | null>) | undefined;
}

export interface CascadeEnrichResult {
  patch: EnrichedMetadataPatch;
  usedSources: EnrichmentSourceId[];
  sourceLogs: CascadeStepReport[];
  fromCache: boolean;
  screenScraperPaused: boolean;
  screenScraperWarning?: string | undefined;
  gapsRemaining: GameMetadataGaps;
  needsQuotaLane: boolean;
}

export async function enrichGameCascade(
  game: Game,
  ctx: CascadeEnrichContext = {},
): Promise<CascadeEnrichResult> {
  const fetchImpl = ctx.fetchImpl ?? fetch;
  const stages: readonly CascadeStage[] = ctx.stages ?? ["fast", "quota"];
  const runFast = stages.includes("fast");
  const runQuota = stages.includes("quota");
  const cacheKey = buildEnricherCacheKey({
    systemId: game.systemId,
    crc32: game.crc32,
    sha1: game.sha1,
    datGroupKey: game.datGroupKey,
    officialName: game.officialName,
    title: game.title,
  });

  // Start with existing game values; never overwrite real user-provided data.
  const working: Game = {
    ...game,
    screenshots: game.screenshots ? [...game.screenshots] : undefined,
  };
  const initialGaps = analyzeGameMetadataGaps(working, {
    treatLibretroGuessAsFilled: ctx.probeLibretro === false,
  });

  if (!initialGaps.hasAnyGap) {
    return {
      patch: {},
      usedSources: [],
      sourceLogs: [],
      fromCache: false,
      screenScraperPaused: Boolean(getScreenScraperPauseState()),
      gapsRemaining: initialGaps,
      needsQuotaLane: false,
    };
  }

  const sourcesStatus = ctx.sourcesStatus ?? (await getMediaSourcesStatus(fetchImpl));
  const ssAccount = ctx.screenScraperAccount;
  const hasSsCreds = Boolean(ssAccount?.username.trim() && ssAccount?.password);

  const quotaPolicy: CascadeQuotaPolicy = ctx.quotaPolicy ?? "full";
  const cachedCheckedSources = new Set<string>(
    ctx.bypassCache ? [] : (game.attemptedSources ?? []),
  );

  if (!ctx.bypassCache) {
    const cached = await getEnricherCacheEntry(cacheKey);
    if (cached) {
      for (const s of cached.attemptedSources ?? cached.checkedSources) {
        cachedCheckedSources.add(s);
      }

      const mergedShots = mergeGameplayScreenshots(
        working.screenshots,
        cached.payload.screenshots?.slice(1),
        cached.payload.screenshots?.[0],
      );
      const mergedCached: EnrichedMetadataPatch = {
        coverUrl: working.coverUrl || cached.payload.coverUrl,
        mediaUrl: working.mediaUrl || cached.payload.mediaUrl,
        screenshots: mergedShots,
        synopsis: working.synopsis || cached.payload.synopsis,
        year: working.year ?? cached.payload.year,
        genre: working.genre || cached.payload.genre,
        developer: working.developer || cached.payload.developer,
        publisher: working.publisher || cached.payload.publisher,
        players: working.players || cached.payload.players,
        jeuid: working.jeuid || cached.payload.jeuid,
        igdbId: working.igdbId || cached.payload.igdbId,
        tgdbId: working.tgdbId || cached.payload.tgdbId,
        wikipediaTitle: working.wikipediaTitle || cached.payload.wikipediaTitle,
        enrichedSources: cached.payload.enrichedSources,
        attemptedSources: Array.from(cachedCheckedSources),
        enrichedAt: cached.payload.enrichedAt,
      };
      const postCacheGame = { ...working, ...mergedCached };
      const postCacheGaps = analyzeGameMetadataGaps(postCacheGame);
      const ssPaused = Boolean(getScreenScraperPauseState());
      const attemptedArray = Array.from(cachedCheckedSources);

      const remainingFast = hasRemainingSourcesToAttempt({
        game: postCacheGame,
        attemptedSources: attemptedArray,
        sourcesStatus,
        policy: "free-mass",
        treatLibretroGuessAsFilled: ctx.probeLibretro === false,
      });
      const remainingFull = hasRemainingSourcesToAttempt({
        game: postCacheGame,
        attemptedSources: attemptedArray,
        sourcesStatus,
        policy: quotaPolicy,
        hasScreenScraperAccount: hasSsCreds,
        screenScraperPaused: ssPaused,
        allowScreenScraperPhysicalMedia: ctx.allowScreenScraperPhysicalMedia,
        treatLibretroGuessAsFilled: ctx.probeLibretro === false,
      });

      const cacheIsSufficient =
        (cached.status === "complete" && !postCacheGaps.hasCoreGaps) ||
        (!runQuota && !remainingFast) ||
        (quotaPolicy === "free-mass" && !remainingFast) ||
        !remainingFull;

      if (cacheIsSufficient) {
        const pendingQuotaAfterCache =
          quotaPolicy === "full" &&
          hasRemainingSourcesToAttempt({
            game: postCacheGame,
            attemptedSources: attemptedArray,
            sourcesStatus,
            policy: "full",
            hasScreenScraperAccount: hasSsCreds,
            screenScraperPaused: ssPaused,
            allowScreenScraperPhysicalMedia: ctx.allowScreenScraperPhysicalMedia,
          }) &&
          ((sourcesStatus.thegamesdb.configured &&
            !cachedCheckedSources.has("thegamesdb") &&
            (postCacheGaps.hasCoreGaps || postCacheGaps.needsPlayers)) ||
            (sourcesStatus.screenscraper.configured &&
              hasSsCreds &&
              !ssPaused &&
              !cachedCheckedSources.has("screenscraper") &&
              (postCacheGaps.hasCoreGaps ||
                (ctx.allowScreenScraperPhysicalMedia !== false && postCacheGaps.needsMedia) ||
                postCacheGaps.needsCrcVerification)));

        return {
          patch: cached.status === "not-found" ? {} : mergedCached,
          usedSources: [],
          sourceLogs: [],
          fromCache: true,
          screenScraperPaused: ssPaused,
          gapsRemaining: postCacheGaps,
          needsQuotaLane: Boolean(pendingQuotaAfterCache),
        };
      }

      // Pre-apply partial cached results to `working` and continue the cascade to fill remaining slots/fields.
      if (mergedCached.coverUrl) working.coverUrl = mergedCached.coverUrl;
      if (mergedCached.mediaUrl) working.mediaUrl = mergedCached.mediaUrl;
      if (mergedCached.screenshots) working.screenshots = [...mergedCached.screenshots];
      if (mergedCached.synopsis) working.synopsis = mergedCached.synopsis;
      if (mergedCached.year) working.year = mergedCached.year;
      if (mergedCached.genre) working.genre = mergedCached.genre;
      if (mergedCached.developer) working.developer = mergedCached.developer;
      if (mergedCached.publisher) working.publisher = mergedCached.publisher;
      if (mergedCached.players) working.players = mergedCached.players;
      if (mergedCached.jeuid) working.jeuid = mergedCached.jeuid;
      if (mergedCached.igdbId) working.igdbId = mergedCached.igdbId;
      if (mergedCached.tgdbId) working.tgdbId = mergedCached.tgdbId;
      if (mergedCached.wikipediaTitle) working.wikipediaTitle = mergedCached.wikipediaTitle;
    } else if (cachedCheckedSources.size > 0) {
      const ssPaused = Boolean(getScreenScraperPauseState());
      const remainingForGame = hasRemainingSourcesToAttempt({
        game: working,
        attemptedSources: Array.from(cachedCheckedSources),
        sourcesStatus,
        policy: runQuota ? quotaPolicy : "free-mass",
        hasScreenScraperAccount: hasSsCreds,
        screenScraperPaused: ssPaused,
        allowScreenScraperPhysicalMedia: ctx.allowScreenScraperPhysicalMedia,
        treatLibretroGuessAsFilled: ctx.probeLibretro === false,
      });
      if (!remainingForGame) {
        return {
          patch: {},
          usedSources: [],
          sourceLogs: [],
          fromCache: true,
          screenScraperPaused: ssPaused,
          gapsRemaining: initialGaps,
          needsQuotaLane: false,
        };
      }
    }
  }

  // Clear confirmed 404 guessed Libretro URLs on `working` so IGDB/TGDB/ScreenScraper can fill those slots cleanly.
  if (
    runFast &&
    ctx.probeLibretro !== false &&
    !ctx.libretroLookup &&
    !cachedCheckedSources.has("libretro")
  ) {
    const probes: Promise<void>[] = [];
    if (isKnownLibretroPlaceholderUrl(working.coverUrl)) {
      const url = working.coverUrl!;
      probes.push(
        probeImageStatus(url, fetchImpl).then((status) => {
          if (status === "not-found") working.coverUrl = undefined;
        }),
      );
    }
    if (working.screenshots && working.screenshots.length > 0) {
      const nextShots = [...working.screenshots];
      for (const slotIdx of [0, 1] as const) {
        const slotUrl = nextShots[slotIdx];
        if (isKnownLibretroPlaceholderUrl(slotUrl)) {
          probes.push(
            probeImageStatus(slotUrl!, fetchImpl).then((status) => {
              if (status === "not-found") {
                nextShots[slotIdx] = "";
              }
            }),
          );
        }
      }
      if (probes.length > 0) {
        await Promise.all(probes);
        working.screenshots = cleanScreenshots(nextShots);
      }
    } else if (probes.length > 0) {
      await Promise.all(probes);
    }
  }

  const usedSources = new Set<EnrichmentSourceId>();
  const checkedSources = new Set<string>([
    ...(ctx.bypassCache ? [] : (game.attemptedSources ?? [])),
    ...(game.enrichedSources ?? []),
    ...cachedCheckedSources,
  ]);
  const sourceLogs: CascadeStepReport[] = [];
  const lookupName = game.officialName || game.title;
  const cleanTitle = cleanGameDisplayTitle(lookupName);

  const countFilledShots = (shots: readonly string[] | undefined) =>
    shots ? shots.filter((s) => Boolean(s?.trim())).length : 0;

  const applyPartial = (
    incoming: Partial<EnrichedMetadataPatch>,
    src: EnrichmentSourceId,
  ): { addedScreenshots: number; fieldsAdded: string[] } => {
    let changed = false;
    let addedScreenshots = 0;
    const fieldsAdded: string[] = [];

    if (!working.coverUrl && incoming.coverUrl) {
      working.coverUrl = incoming.coverUrl;
      changed = true;
      addedScreenshots += 1;
      fieldsAdded.push("capa");
    }
    if (!working.mediaUrl && incoming.mediaUrl) {
      working.mediaUrl = incoming.mediaUrl;
      changed = true;
      addedScreenshots += 1;
      fieldsAdded.push("mídia física");
    }
    if (!working.synopsis && incoming.synopsis) {
      working.synopsis = incoming.synopsis;
      changed = true;
      fieldsAdded.push("sinopse");
    }
    if (!working.year && incoming.year) {
      working.year = incoming.year;
      changed = true;
      fieldsAdded.push("ano");
    }
    if (!working.genre && incoming.genre) {
      working.genre = incoming.genre;
      changed = true;
      fieldsAdded.push("gênero");
    }
    if (!working.developer && incoming.developer) {
      working.developer = incoming.developer;
      changed = true;
      fieldsAdded.push("desenvolvedora");
    }
    if (!working.publisher && incoming.publisher) {
      working.publisher = incoming.publisher;
      changed = true;
      fieldsAdded.push("publicadora");
    }
    if (!working.players && incoming.players) {
      working.players = incoming.players;
      changed = true;
      fieldsAdded.push("jogadores");
    }
    if (!working.jeuid && incoming.jeuid) {
      working.jeuid = incoming.jeuid;
      changed = true;
    }
    if (!working.igdbId && incoming.igdbId) {
      working.igdbId = incoming.igdbId;
      changed = true;
    }
    if (!working.tgdbId && incoming.tgdbId) {
      working.tgdbId = incoming.tgdbId;
      changed = true;
    }
    if (!working.wikipediaTitle && incoming.wikipediaTitle) {
      working.wikipediaTitle = incoming.wikipediaTitle;
      changed = true;
    }

    if (incoming.screenshots && incoming.screenshots.length > 0) {
      const beforeCount = countFilledShots(working.screenshots);
      const nextShots = mergeGameplayScreenshots(
        working.screenshots,
        incoming.screenshots.slice(1),
        incoming.screenshots[0],
      );
      if (JSON.stringify(nextShots) !== JSON.stringify(working.screenshots)) {
        const afterCount = countFilledShots(nextShots);
        const delta = Math.max(0, afterCount - beforeCount);
        addedScreenshots += delta;
        if (delta > 0) fieldsAdded.push(`+${delta} prints`);
        working.screenshots = nextShots;
        changed = true;
      }
    }

    if (changed) {
      usedSources.add(src);
    }

    return { addedScreenshots, fieldsAdded };
  };

  let gaps = analyzeGameMetadataGaps(working, {
    treatLibretroGuessAsFilled: false,
  });

  if (runFast) {
    // STEP 1A (Libretro) + STEP 1B (Wikipedia/Wikidata) run in parallel since they fill disjoint fields
    const shouldLibretro =
      !cachedCheckedSources.has("libretro") &&
      (gaps.needsCover || gaps.needsTitleShot || gaps.needsGameplayCount > 0);
    const shouldWiki =
      !cachedCheckedSources.has("wikipedia") &&
      (gaps.needsSynopsis ||
        gaps.needsYear ||
        gaps.needsGenre ||
        gaps.needsDeveloper ||
        gaps.needsPublisher);

    if (shouldLibretro && shouldWiki) {
      ctx.onStageProgress?.({ source: "libretro", label: "Libretro + Wikipedia" });
    } else if (shouldLibretro) {
      ctx.onStageProgress?.({ source: "libretro", label: "Libretro" });
    } else if (shouldWiki) {
      ctx.onStageProgress?.({ source: "wikipedia", label: "Wikipedia/Wikidata" });
    }

    const libretroPromise = shouldLibretro
      ? (() => {
          checkedSources.add("libretro");
          const libretroFn = ctx.libretroLookup ?? lookupLibretroVerifiedArt;
          return libretroFn(game.systemId, lookupName, fetchImpl);
        })()
      : Promise.resolve(null);

    const wikiPromise = shouldWiki
      ? (() => {
          checkedSources.add("wikipedia");
          const wikiFn = ctx.wikipediaLookup ?? lookupWikipediaAndWikidata;
          return wikiFn(cleanTitle, fetchImpl);
        })()
      : Promise.resolve(null);

    const [libretroArt, wiki] = await Promise.all([libretroPromise, wikiPromise]);

    if (cachedCheckedSources.has("libretro")) {
      sourceLogs.push({
        source: "libretro",
        status: "skipped",
        detail: "já consultado no cache local",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (shouldLibretro && libretroArt) {
      if (ctx.libretroLookup && ctx.probeLibretro !== false) {
        if (!libretroArt.coverUrl && isKnownLibretroPlaceholderUrl(working.coverUrl)) {
          working.coverUrl = undefined;
        }
        if (working.screenshots && working.screenshots.length > 0) {
          const cleaned = [...working.screenshots];
          if (!libretroArt.screenshots?.[0] && isKnownLibretroPlaceholderUrl(cleaned[0])) {
            cleaned[0] = "";
          }
          if (!libretroArt.screenshots?.[1] && isKnownLibretroPlaceholderUrl(cleaned[1])) {
            cleaned[1] = "";
          }
          working.screenshots = cleanScreenshots(cleaned);
        }
      }

      if (libretroArt.coverUrl || libretroArt.screenshots) {
        const applied = applyPartial(
          {
            coverUrl: libretroArt.coverUrl,
            screenshots: libretroArt.screenshots,
          },
          "libretro",
        );
        sourceLogs.push({
          source: "libretro",
          status: applied.fieldsAdded.length > 0 ? "hit" : "empty",
          detail:
            applied.fieldsAdded.length > 0
              ? applied.fieldsAdded.join(", ")
              : "artes já preenchidas",
          addedScreenshots: applied.addedScreenshots,
          fieldsAdded: applied.fieldsAdded,
        });
      } else {
        sourceLogs.push({
          source: "libretro",
          status: "empty",
          detail: "sem imagens no repositório Libretro",
          addedScreenshots: 0,
          fieldsAdded: [],
        });
      }
    } else {
      checkedSources.add("libretro");
      sourceLogs.push({
        source: "libretro",
        status: "skipped",
        detail: "artes básicas já completas",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    }

    if (cachedCheckedSources.has("wikipedia")) {
      sourceLogs.push({
        source: "wikipedia",
        status: "skipped",
        detail: "já consultado no cache local",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (shouldWiki) {
      if (wiki) {
        const applied = applyPartial(
          {
            wikipediaTitle: wiki.wikipediaTitle,
            synopsis: wiki.synopsis,
            year: wiki.year,
            genre: wiki.genre,
            developer: wiki.developer,
            publisher: wiki.publisher,
          },
          "wikipedia",
        );
        sourceLogs.push({
          source: "wikipedia",
          status: applied.fieldsAdded.length > 0 ? "hit" : "empty",
          detail:
            applied.fieldsAdded.length > 0
              ? `${applied.fieldsAdded.join(", ")} OK`
              : "sem dados novos",
          addedScreenshots: 0,
          fieldsAdded: applied.fieldsAdded,
        });
      } else {
        sourceLogs.push({
          source: "wikipedia",
          status: "empty",
          detail: "não encontrado",
          addedScreenshots: 0,
          fieldsAdded: [],
        });
      }
    } else {
      checkedSources.add("wikipedia");
      sourceLogs.push({
        source: "wikipedia",
        status: "skipped",
        detail: "ficha já preenchida",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    }

    // STEP 2: IGDB / Twitch — runs whenever any core gap remains OR gameplay screenshots < 9!
    gaps = analyzeGameMetadataGaps(working);
    if (cachedCheckedSources.has("igdb")) {
      sourceLogs.push({
        source: "igdb",
        status: "skipped",
        detail: "já consultado no cache local",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (gaps.hasCoreGaps) {
      if (!sourcesStatus.igdb.configured) {
        sourceLogs.push({
          source: "igdb",
          status: "not-configured",
          detail: "chaves IGDB não configuradas no servidor",
          addedScreenshots: 0,
          fieldsAdded: [],
        });
      } else {
        ctx.onStageProgress?.({ source: "igdb", label: "IGDB" });
        const igdbMinInterval = ctx.igdbMinIntervalMs ?? (ctx.igdbLookup ? 0 : 340);
        await waitIgdbRateLimitSlot(igdbMinInterval);
        const igdbFn = ctx.igdbLookup ?? searchIgdbMedia;
        const igdb = await igdbFn({ title: cleanTitle, systemId: game.systemId }, fetchImpl);
        if (igdb?.ok) {
          checkedSources.add("igdb");
          const igdbShots = igdb.screenshots?.length
            ? cleanScreenshots(["", ...igdb.screenshots.slice(0, 9)])
            : undefined;
          const applied = applyPartial(
            {
              igdbId: igdb.sourceId,
              coverUrl: igdb.coverUrl,
              screenshots: igdbShots,
              synopsis: igdb.synopsis,
              year: igdb.year,
              genre: igdb.genre,
              developer: igdb.developer,
              publisher: igdb.publisher,
            },
            "igdb",
          );
          sourceLogs.push({
            source: "igdb",
            status: applied.fieldsAdded.length > 0 ? "hit" : "empty",
            detail:
              applied.fieldsAdded.length > 0 ? applied.fieldsAdded.join(", ") : "sem dados novos",
            addedScreenshots: applied.addedScreenshots,
            fieldsAdded: applied.fieldsAdded,
          });
        } else {
          const isTransientError = igdb?.reason === "server" || igdb?.reason === "rate-limit";
          if (!isTransientError) checkedSources.add("igdb");
          sourceLogs.push({
            source: "igdb",
            status: isTransientError ? "error" : "empty",
            detail: igdb?.message || "não encontrado",
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        }
      }
    } else {
      checkedSources.add("igdb");
      sourceLogs.push({
        source: "igdb",
        status: "skipped",
        detail: "lacunas principais já completas",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    }
  }

  let screenScraperPaused = Boolean(getScreenScraperPauseState());
  let screenScraperWarning: string | undefined;

  if (runQuota) {
    // STEP 3: TheGamesDB — skipped during bulk .dat free-mass scan to protect monthly quota
    gaps = analyzeGameMetadataGaps(working);
    if (quotaPolicy === "free-mass") {
      sourceLogs.push({
        source: "thegamesdb",
        status: "skipped",
        detail: "poupado na varredura em massa do .dat (proteção de cota)",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (cachedCheckedSources.has("thegamesdb")) {
      sourceLogs.push({
        source: "thegamesdb",
        status: "skipped",
        detail: "já consultado no cache local",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (gaps.hasCoreGaps || gaps.needsPlayers) {
      if (!sourcesStatus.thegamesdb.configured) {
        sourceLogs.push({
          source: "thegamesdb",
          status: "not-configured",
          detail: "THEGAMESDB_API_KEY não configurada no servidor",
          addedScreenshots: 0,
          fieldsAdded: [],
        });
      } else {
        ctx.onStageProgress?.({ source: "thegamesdb", label: "TheGamesDB" });
        const tgdbFn = ctx.tgdbLookup ?? searchTheGamesDbMedia;
        const tgdb = await tgdbFn({ title: cleanTitle, systemId: game.systemId }, fetchImpl);
        if (tgdb.ok) {
          checkedSources.add("thegamesdb");
          const tgdbShots = tgdb.screenshots?.length
            ? cleanScreenshots(["", ...tgdb.screenshots.slice(0, 9)])
            : undefined;
          const applied = applyPartial(
            {
              tgdbId: tgdb.sourceId,
              coverUrl: tgdb.coverUrl,
              screenshots: tgdbShots,
              synopsis: tgdb.synopsis,
              year: tgdb.year,
              genre: tgdb.genre,
              developer: tgdb.developer,
              publisher: tgdb.publisher,
              players: tgdb.players,
            },
            "thegamesdb",
          );
          sourceLogs.push({
            source: "thegamesdb",
            status: applied.fieldsAdded.length > 0 ? "hit" : "empty",
            detail:
              applied.fieldsAdded.length > 0 ? applied.fieldsAdded.join(", ") : "sem dados novos",
            addedScreenshots: applied.addedScreenshots,
            fieldsAdded: applied.fieldsAdded,
          });
        } else {
          const isTransientError = tgdb.reason === "server" || tgdb.reason === "rate-limit";
          if (!isTransientError) checkedSources.add("thegamesdb");
          sourceLogs.push({
            source: "thegamesdb",
            status: isTransientError ? "error" : "empty",
            detail: tgdb.message || "não encontrado",
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        }
      }
    } else {
      checkedSources.add("thegamesdb");
      sourceLogs.push({
        source: "thegamesdb",
        status: "skipped",
        detail: "lacunas já completas",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    }

    // STEP 4: ScreenScraper (LAST RESORT — only if gaps remain & connected & dev configured & not paused)
    gaps = analyzeGameMetadataGaps(working);
    screenScraperPaused = Boolean(getScreenScraperPauseState());

    const needScreenScraper =
      gaps.hasCoreGaps ||
      (ctx.allowScreenScraperPhysicalMedia !== false && gaps.needsMedia) ||
      gaps.needsCrcVerification;

    if (quotaPolicy === "free-mass") {
      sourceLogs.push({
        source: "screenscraper",
        status: "skipped",
        detail: "poupado na varredura em massa do .dat (proteção de cota)",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (!needScreenScraper) {
      checkedSources.add("screenscraper");
      sourceLogs.push({
        source: "screenscraper",
        status: "skipped",
        detail: "todas as lacunas preenchidas pelas fontes gratuitas",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (!sourcesStatus.screenscraper.configured) {
      sourceLogs.push({
        source: "screenscraper",
        status: "not-configured",
        detail: "chaves de desenvolvedor não configuradas no servidor",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (!hasSsCreds) {
      sourceLogs.push({
        source: "screenscraper",
        status: "not-configured",
        detail: "conta ScreenScraper do usuário não conectada",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (screenScraperPaused) {
      sourceLogs.push({
        source: "screenscraper",
        status: "skipped",
        detail: "pausado por cota diária até amanhã",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (shouldPauseScreenScraperForQuota(ssAccount?.quota)) {
      const paused = pauseScreenScraperForToday({
        reason: "quota-90pct",
        message:
          "Cota diária do ScreenScraper atingiu 90%+. ScreenScraper pausado até amanhã; fontes gratuitas seguem ativas.",
      });
      screenScraperPaused = true;
      screenScraperWarning = paused.message;
      sourceLogs.push({
        source: "screenscraper",
        status: "skipped",
        detail: "cota >= 90%, pausado até amanhã",
        addedScreenshots: 0,
        fieldsAdded: [],
      });
    } else if (
      getScreenScraperSystemId(game.systemId) !== undefined ||
      SCREENSCRAPER_SYSTEM_IDS[game.systemId] !== undefined
    ) {
      ctx.onStageProgress?.({ source: "screenscraper", label: "ScreenScraper" });
      try {
        const ssFn = ctx.screenScraperLookup ?? lookupScreenScraperWithCacheAndQueue;
        const romCandidate = game.romFileName || game.officialName || cleanTitle || lookupName;
        const ssRes = await ssFn({
          systemId: game.systemId,
          username: ssAccount!.username.trim(),
          password: ssAccount!.password,
          crc32: game.crc32,
          sha1: game.sha1,
          romName: romCandidate,
          maxThreads: ssAccount!.quota?.maxThreads ?? 1,
        });

        if (ssRes.ok) {
          checkedSources.add("screenscraper");
          const applied = applyPartial(
            {
              jeuid: ssRes.jeuid,
              coverUrl: ssRes.coverUrl,
              mediaUrl: ssRes.mediaUrl,
              screenshots: ssRes.screenshots,
              synopsis: ssRes.synopsis,
              year: ssRes.year,
              genre: ssRes.genre,
              developer: ssRes.developer,
              publisher: ssRes.publisher,
              players: ssRes.players,
            },
            "screenscraper",
          );
          sourceLogs.push({
            source: "screenscraper",
            status: applied.fieldsAdded.length > 0 ? "hit" : "empty",
            detail:
              applied.fieldsAdded.length > 0 ? applied.fieldsAdded.join(", ") : "sem dados novos",
            addedScreenshots: applied.addedScreenshots,
            fieldsAdded: applied.fieldsAdded,
          });
          if (ctx.onQuotaRefresh) {
            const quotaCheck = await ctx.onQuotaRefresh().catch(() => null);
            if (shouldPauseScreenScraperForQuota(quotaCheck?.quota)) {
              pauseScreenScraperForToday({
                reason: "quota-90pct",
                message:
                  "Cota diária do ScreenScraper atingiu 90%. Pausado automaticamente até amanhã.",
              });
              screenScraperPaused = true;
            }
          }
        } else if (
          ssRes.reason === "rate-limit" ||
          ssRes.reason === "threads-exceeded" ||
          ssRes.reason === "api-closed"
        ) {
          const paused = pauseScreenScraperForToday({
            reason: ssRes.reason,
            message:
              ssRes.message || "ScreenScraper atingiu o limite diário e foi pausado até amanhã.",
          });
          screenScraperPaused = true;
          screenScraperWarning = paused.message;
          sourceLogs.push({
            source: "screenscraper",
            status: "error",
            detail: paused.message,
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        } else {
          if (ssRes.reason === "not-found") {
            checkedSources.add("screenscraper");
          }
          sourceLogs.push({
            source: "screenscraper",
            status: ssRes.reason === "not-found" ? "empty" : "error",
            detail: ssRes.message || "não encontrado",
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        }
      } catch (err) {
        if (
          err instanceof ScreenScraperAbortError &&
          (err.reason === "rate-limit" ||
            err.reason === "threads-exceeded" ||
            err.reason === "api-closed")
        ) {
          const paused = pauseScreenScraperForToday({
            reason: err.reason,
            message: err.message,
          });
          screenScraperPaused = true;
          screenScraperWarning = paused.message;
          sourceLogs.push({
            source: "screenscraper",
            status: "error",
            detail: err.message,
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        } else {
          sourceLogs.push({
            source: "screenscraper",
            status: "error",
            detail: "falha na consulta",
            addedScreenshots: 0,
            fieldsAdded: [],
          });
        }
      }
    }
  }

  const finalGaps = analyzeGameMetadataGaps(working);
  const needsQuotaLane =
    !runQuota &&
    quotaPolicy === "full" &&
    ((sourcesStatus.thegamesdb.configured &&
      !checkedSources.has("thegamesdb") &&
      (finalGaps.hasCoreGaps || finalGaps.needsPlayers)) ||
      (sourcesStatus.screenscraper.configured &&
        hasSsCreds &&
        !screenScraperPaused &&
        !checkedSources.has("screenscraper") &&
        (finalGaps.hasCoreGaps ||
          (ctx.allowScreenScraperPhysicalMedia !== false && finalGaps.needsMedia) ||
          finalGaps.needsCrcVerification)));

  const nowIso = new Date().toISOString();
  const mergedSources = [...new Set([...(game.enrichedSources ?? []), ...Array.from(usedSources)])];
  const mergedAttempted = [
    ...new Set([
      ...(ctx.bypassCache ? [] : (game.attemptedSources ?? [])),
      ...Array.from(checkedSources),
    ]),
  ];

  const patch: EnrichedMetadataPatch = {};
  if (working.coverUrl && working.coverUrl !== game.coverUrl) patch.coverUrl = working.coverUrl;
  if (working.mediaUrl && working.mediaUrl !== game.mediaUrl) patch.mediaUrl = working.mediaUrl;
  if (
    working.screenshots &&
    JSON.stringify(working.screenshots) !== JSON.stringify(game.screenshots)
  ) {
    patch.screenshots = working.screenshots;
  }
  if (working.synopsis && working.synopsis !== game.synopsis) patch.synopsis = working.synopsis;
  if (working.year && working.year !== game.year) patch.year = working.year;
  if (working.genre && working.genre !== game.genre) patch.genre = working.genre;
  if (working.developer && working.developer !== game.developer) {
    patch.developer = working.developer;
  }
  if (working.publisher && working.publisher !== game.publisher) {
    patch.publisher = working.publisher;
  }
  if (working.players && working.players !== game.players) patch.players = working.players;
  if (working.jeuid && working.jeuid !== game.jeuid) patch.jeuid = working.jeuid;
  if (working.igdbId && working.igdbId !== game.igdbId) patch.igdbId = working.igdbId;
  if (working.tgdbId && working.tgdbId !== game.tgdbId) patch.tgdbId = working.tgdbId;
  if (working.wikipediaTitle && working.wikipediaTitle !== game.wikipediaTitle) {
    patch.wikipediaTitle = working.wikipediaTitle;
  }
  const hasAttemptedChange =
    mergedAttempted.length > 0 &&
    JSON.stringify(mergedAttempted) !== JSON.stringify(game.attemptedSources ?? []);
  if (Object.keys(patch).length > 0 || hasAttemptedChange) {
    if (mergedSources.length > 0) {
      patch.enrichedSources = mergedSources;
    }
    if (mergedAttempted.length > 0) {
      patch.attemptedSources = mergedAttempted;
    }
    patch.enrichedAt = nowIso;
  }

  const hasAnyCollected = Boolean(
    working.coverUrl || working.synopsis || working.screenshots?.some(Boolean),
  );
  const allAttemptedDone = !hasRemainingSourcesToAttempt({
    game: working,
    attemptedSources: mergedAttempted,
    sourcesStatus,
    policy: quotaPolicy,
    hasScreenScraperAccount: hasSsCreds,
    screenScraperPaused,
    allowScreenScraperPhysicalMedia: ctx.allowScreenScraperPhysicalMedia,
  });

  await setEnricherCacheEntry({
    cacheKey,
    systemId: game.systemId,
    title: game.title,
    status: !hasAnyCollected
      ? "not-found"
      : finalGaps.hasCoreGaps && !allAttemptedDone
        ? "partial"
        : "complete",
    checkedSources: mergedAttempted,
    attemptedSources: mergedAttempted,
    expiresAt: Date.now() + (hasAnyCollected ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
    updatedAt: nowIso,
    payload: {
      coverUrl: working.coverUrl,
      mediaUrl: working.mediaUrl,
      screenshots: working.screenshots,
      synopsis: working.synopsis,
      year: working.year,
      genre: working.genre,
      developer: working.developer,
      publisher: working.publisher,
      players: working.players,
      jeuid: working.jeuid,
      igdbId: working.igdbId,
      tgdbId: working.tgdbId,
      wikipediaTitle: working.wikipediaTitle,
      enrichedSources: mergedSources,
      attemptedSources: mergedAttempted,
      enrichedAt: nowIso,
    },
  });

  return {
    patch,
    usedSources: Array.from(usedSources),
    sourceLogs,
    fromCache: false,
    screenScraperPaused,
    screenScraperWarning,
    gapsRemaining: finalGaps,
    needsQuotaLane,
  };
}

export function countSystemMissingMediaStats(params: {
  systemId: string;
  libraryGames: readonly Game[];
  datEntries: readonly DatGameEntry[];
  cacheOverlayByKey?: Record<string, EnrichedMetadataPatch> | undefined;
  sourcesStatus?: MediaSourcesStatus | undefined;
  hasScreenScraperAccount?: boolean | undefined;
}): { ownedMissing: number; catalogMissing: number } {
  const overlays = params.cacheOverlayByKey ?? {};
  const effectiveStatus: MediaSourcesStatus = params.sourcesStatus ?? {
    libretro: true,
    wikipedia: true,
    igdb: { configured: false },
    thegamesdb: { configured: false },
    screenscraper: { configured: false },
  };
  const ssPaused = Boolean(getScreenScraperPauseState());
  const ownedGames = params.libraryGames.filter(
    (g) => g.systemId === params.systemId && g.availability !== "missing",
  );

  const isOwnedMissing = (g: Game): boolean => {
    const cacheKey = buildEnricherCacheKey({
      systemId: g.systemId,
      crc32: g.crc32,
      sha1: g.sha1,
      datGroupKey: g.datGroupKey,
      officialName: g.officialName,
      title: g.title,
    });
    const ov = overlays[cacheKey];
    const merged: Game = ov
      ? {
          ...g,
          coverUrl: g.coverUrl || ov.coverUrl,
          mediaUrl: g.mediaUrl || ov.mediaUrl,
          screenshots: ov.screenshots?.some(Boolean) ? ov.screenshots : g.screenshots,
          synopsis: g.synopsis || ov.synopsis,
          year: g.year ?? ov.year,
          genre: g.genre || ov.genre,
          developer: g.developer || ov.developer,
          publisher: g.publisher || ov.publisher,
          players: g.players || ov.players,
          jeuid: g.jeuid || ov.jeuid,
          attemptedSources:
            ov.attemptedSources || g.attemptedSources
              ? [...new Set([...(g.attemptedSources ?? []), ...(ov.attemptedSources ?? [])])]
              : undefined,
        }
      : g;
    return hasRemainingSourcesToAttempt({
      game: merged,
      sourcesStatus: effectiveStatus,
      policy: "full",
      hasScreenScraperAccount: params.hasScreenScraperAccount,
      screenScraperPaused: ssPaused,
      allowScreenScraperPhysicalMedia: true,
      treatLibretroGuessAsFilled: false,
    });
  };

  let ownedMissing = 0;
  for (const g of ownedGames) {
    if (isOwnedMissing(g)) {
      ownedMissing += 1;
    }
  }

  if (params.datEntries.length === 0) {
    return { ownedMissing, catalogMissing: ownedMissing };
  }

  const ownedByGroup = new Map<string, Game>();
  const ownedByCrc = new Map<string, Game>();
  const ownedByOfficial = new Map<string, Game>();
  for (const g of ownedGames) {
    if (g.datGroupKey) ownedByGroup.set(g.datGroupKey, g);
    if (g.crc32) ownedByCrc.set(g.crc32.toLowerCase(), g);
    if (g.officialName) ownedByOfficial.set(g.officialName.toLowerCase(), g);
  }

  const seen = new Set<string>();
  let catalogMissing = 0;
  for (const entry of params.datEntries) {
    const rep = entry.variants?.[0] ?? entry;
    const groupKey = getDatEntryGroupKey(entry);
    const dedupe = groupKey || rep.name.toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const owned =
      ownedByGroup.get(groupKey) ??
      (rep.crc32 ? ownedByCrc.get(rep.crc32.toLowerCase()) : undefined) ??
      ownedByOfficial.get(rep.name.toLowerCase());

    if (owned) {
      if (isOwnedMissing(owned)) {
        catalogMissing += 1;
      }
      continue;
    }

    const cleanTitle = cleanGameDisplayTitle(entry.baseTitle || entry.description || rep.name);
    const key = buildEnricherCacheKey({
      systemId: params.systemId,
      crc32: rep.crc32,
      sha1: rep.sha1,
      datGroupKey: groupKey,
      officialName: rep.name,
      title: cleanTitle || rep.name,
    });
    const groupFallbackKey = buildEnricherCacheKey({
      systemId: params.systemId,
      datGroupKey: groupKey,
      officialName: rep.name,
      title: cleanTitle || rep.name,
    });
    const ov = overlays[key] ?? overlays[groupFallbackKey];
    if (!ov) {
      catalogMissing += 1;
      continue;
    }
    const pendingMissing = hasRemainingSourcesToAttempt({
      game: {
        systemId: params.systemId,
        availability: "missing",
        ...ov,
      },
      sourcesStatus: effectiveStatus,
      policy: "free-mass",
      treatLibretroGuessAsFilled: false,
    });
    if (pendingMissing) catalogMissing += 1;
  }

  return { ownedMissing, catalogMissing };
}
