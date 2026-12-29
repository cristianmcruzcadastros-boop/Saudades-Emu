import {
  getScreenScraperSystemId,
  isFatalScreenScraperReason,
  searchScreenScraperMedia,
  type ScreenScraperClientMediaResult,
  type ScreenScraperErrorReason,
} from "@/lib/screenscraper";

export const SCREENSCRAPER_CACHE_DB_NAME = "saudades-screenscraper-cache-v1";
const SCREENSCRAPER_CACHE_STORE = "lookups";
const POSITIVE_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const NEGATIVE_CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours for 404 / not-found

export interface ScreenScraperCacheRecord {
  cacheKey: string;
  systemId: string;
  kind: "hit" | "not-found";
  expiresAt: number;
  updatedAt: string;
  result: ScreenScraperClientMediaResult;
}

const memoryLookupCache = new Map<string, ScreenScraperCacheRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SCREENSCRAPER_CACHE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SCREENSCRAPER_CACHE_STORE)) {
        db.createObjectStore(SCREENSCRAPER_CACHE_STORE, { keyPath: "cacheKey" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Erro ao abrir cache local do ScreenScraper."));
  });
}

export function buildScreenScraperCacheKey(params: {
  systemId: string;
  crc32?: string | undefined;
  md5?: string | undefined;
  sha1?: string | undefined;
  romName?: string | undefined;
}): string {
  const sys = params.systemId.trim().toLowerCase() || "unknown";
  const crc = params.crc32?.trim().toLowerCase();
  if (crc) return `${sys}:crc:${crc}`;
  const md5 = params.md5?.trim().toLowerCase();
  if (md5) return `${sys}:md5:${md5}`;
  const sha1 = params.sha1?.trim().toLowerCase();
  if (sha1) return `${sys}:sha1:${sha1}`;
  const rom = params.romName?.trim().toLowerCase() || "unnamed";
  return `${sys}:rom:${rom}`;
}

export async function getScreenScraperCacheEntry(
  cacheKey: string,
  now = Date.now(),
): Promise<ScreenScraperCacheRecord | null> {
  const mem = memoryLookupCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAt > now) return mem;
    memoryLookupCache.delete(cacheKey);
  }

  if (!hasIndexedDb()) return null;

  try {
    const db = await openCacheDb();
    return await new Promise<ScreenScraperCacheRecord | null>((resolve) => {
      const tx = db.transaction(SCREENSCRAPER_CACHE_STORE, "readonly");
      const store = tx.objectStore(SCREENSCRAPER_CACHE_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const rec = req.result as ScreenScraperCacheRecord | undefined;
        if (!rec || rec.expiresAt <= now) {
          resolve(null);
          return;
        }
        memoryLookupCache.set(cacheKey, rec);
        resolve(rec);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function setScreenScraperCacheEntry(record: ScreenScraperCacheRecord): Promise<void> {
  memoryLookupCache.set(record.cacheKey, record);
  if (!hasIndexedDb()) return;

  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SCREENSCRAPER_CACHE_STORE, "readwrite");
      const store = tx.objectStore(SCREENSCRAPER_CACHE_STORE);
      store.put(record);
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
    // Ignore cache persistence failures cleanly.
  }
}

export async function clearScreenScraperCache(): Promise<void> {
  memoryLookupCache.clear();
  if (!hasIndexedDb()) return;
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SCREENSCRAPER_CACHE_STORE, "readwrite");
      tx.objectStore(SCREENSCRAPER_CACHE_STORE).clear();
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
    // Ignore storage cleanup failure.
  }
}

export class ScreenScraperAbortError extends Error {
  readonly reason: ScreenScraperErrorReason;
  readonly errorCode?: number | undefined;

  constructor(message: string, reason: ScreenScraperErrorReason, errorCode?: number) {
    super(message);
    this.name = "ScreenScraperAbortError";
    this.reason = reason;
    this.errorCode = errorCode;
  }
}

interface QueueItem<T> {
  task: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

export class ScreenScraperQueue {
  private maxThreads: number;
  private readonly minIntervalMs: number;
  private active = 0;
  private lastDispatchAt = 0;
  private queue: QueueItem<unknown>[] = [];
  private abortedError: ScreenScraperAbortError | null = null;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts?: { maxThreads?: number | undefined; minIntervalMs?: number | undefined }) {
    this.maxThreads = Math.max(1, Math.min(8, Math.round(opts?.maxThreads ?? 1)));
    this.minIntervalMs = Math.max(0, opts?.minIntervalMs ?? 250);
  }

  setMaxThreads(maxThreads: number): void {
    this.maxThreads = Math.max(1, Math.min(8, Math.round(maxThreads || 1)));
    this.pump();
  }

  getMaxThreads(): number {
    return this.maxThreads;
  }

  resetAbort(): void {
    this.abortedError = null;
  }

  abortAll(error: ScreenScraperAbortError): void {
    this.abortedError = error;
    if (this.drainTimer !== null) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
    const pending = this.queue.splice(0, this.queue.length);
    for (const item of pending) {
      item.reject(error);
    }
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.abortedError) {
      return Promise.reject(this.abortedError);
    }
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        task: task as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  private pump(): void {
    if (this.abortedError) return;
    if (this.active >= this.maxThreads || this.queue.length === 0) return;

    const now = Date.now();
    const waitMs = Math.max(0, this.lastDispatchAt + this.minIntervalMs - now);
    if (waitMs > 0) {
      if (this.drainTimer === null) {
        this.drainTimer = setTimeout(() => {
          this.drainTimer = null;
          this.pump();
        }, waitMs);
      }
      return;
    }

    const next = this.queue.shift();
    if (!next) return;

    this.active += 1;
    this.lastDispatchAt = Date.now();

    void next
      .task()
      .then((res) => {
        next.resolve(res);
      })
      .catch((err) => {
        next.reject(err);
      })
      .finally(() => {
        this.active = Math.max(0, this.active - 1);
        this.pump();
      });

    if (this.active < this.maxThreads && this.queue.length > 0) {
      this.pump();
    }
  }
}

const sharedQueue = new ScreenScraperQueue({ maxThreads: 1, minIntervalMs: 250 });

export interface QueuedScreenScraperLookupParams {
  systemId: string;
  username: string;
  password: string;
  crc32?: string | undefined;
  sha1?: string | undefined;
  md5?: string | undefined;
  romName?: string | undefined;
  maxThreads?: number | undefined;
  bypassCache?: boolean | undefined;
  queue?: ScreenScraperQueue | undefined;
  searchFn?: typeof searchScreenScraperMedia | undefined;
}

export async function lookupScreenScraperWithCacheAndQueue(
  params: QueuedScreenScraperLookupParams,
): Promise<ScreenScraperClientMediaResult> {
  const cacheKey = buildScreenScraperCacheKey({
    systemId: params.systemId,
    crc32: params.crc32,
    md5: params.md5,
    sha1: params.sha1,
    romName: params.romName,
  });

  if (!params.bypassCache) {
    const cached = await getScreenScraperCacheEntry(cacheKey);
    if (cached) {
      return cached.result;
    }
  }

  const targetQueue = params.queue ?? sharedQueue;
  if (typeof params.maxThreads === "number" && params.maxThreads > 0) {
    targetQueue.setMaxThreads(params.maxThreads);
  }
  targetQueue.resetAbort();

  const searchImpl = params.searchFn ?? searchScreenScraperMedia;
  const systemIdNumber = getScreenScraperSystemId(params.systemId);

  return targetQueue.enqueue(async () => {
    const result = await searchImpl({
      username: params.username,
      password: params.password,
      crc32: params.crc32,
      sha1: params.sha1,
      md5: params.md5,
      romName: params.romName,
      systemIdNumber,
    });

    if (result.ok) {
      await setScreenScraperCacheEntry({
        cacheKey,
        systemId: params.systemId,
        kind: "hit",
        expiresAt: Date.now() + POSITIVE_CACHE_TTL_MS,
        updatedAt: new Date().toISOString(),
        result,
      });
      return result;
    }

    if (result.reason === "not-found") {
      await setScreenScraperCacheEntry({
        cacheKey,
        systemId: params.systemId,
        kind: "not-found",
        expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS,
        updatedAt: new Date().toISOString(),
        result,
      });
      return result;
    }

    if (isFatalScreenScraperReason(result.reason)) {
      const abortErr = new ScreenScraperAbortError(
        result.message || "Consulta interrompida pelo limite ou autenticação do ScreenScraper.",
        result.reason!,
        result.errorCode,
      );
      targetQueue.abortAll(abortErr);
    }

    return result;
  });
}
