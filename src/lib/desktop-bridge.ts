import type { DesktopPlatform, EmulatorId } from "@/data/emulators";
import type { EmulatorConfigFilePatch, EmulatorExitShortcut } from "@/lib/emulator-config";
import {
  extractZipCentralDirectoryCrc32sFromTail,
  FAST_CRC32_MAX_BYTES,
  getFileExtension,
  isContainerOrCompressedRom,
  isDiscDescriptorFile,
  parseDiscDescriptorReferences,
  type RomQuickCrcResult,
  type ScannedRawFile,
} from "@/lib/rom-folder-scan";
import { Crc32Hasher, hashRomBytes, hasInesHeader, type RomHashOutput } from "@/lib/rom-hasher";
import {
  byteSourceFromBlob,
  extractSingleZipEntryFromByteSource,
  readBlobAsUint8Array,
} from "@/lib/strict-dat-connector";

export interface InstalledEmulatorRecord {
  id: EmulatorId;
  version: string;
  installDir: string;
  executablePath: string;
  installedAt: string;
  sizeBytes: number;
  downloadUrl: string;
}

export interface CachedRomRecord {
  gameId: string;
  systemId: string;
  title: string;
  localPath: string;
  sizeBytes: number;
  lastAccessedAt: string;
}

export interface EmulatorsManifest {
  version: 1;
  emulators: Partial<Record<EmulatorId, InstalledEmulatorRecord>>;
  roms: Record<string, CachedRomRecord>;
}

export interface DesktopPaths {
  userData: string;
  emulatorsDir: string;
  romsDir: string;
  biosDir: string;
  savesDir: string;
  manifestPath: string;
}

export interface CacheStats {
  emulatorsBytes: number;
  romsBytes: number;
  biosBytes: number;
  totalBytes: number;
  emulatorCount: number;
  romCount: number;
}

export interface InstallEmulatorRequest {
  emulatorId: EmulatorId;
  version: string;
  downloadUrl: string;
  preserveSubdirs: string[];
  executableHints: string[];
}

export interface EnsureGameRequest {
  gameId: string;
  systemId: string;
  title: string;
  romPath?: string | undefined;
  romUrl?: string | undefined;
  cacheLimitBytes?: number | null | undefined;
}

export interface LaunchEmulatorRequest {
  emulatorId: EmulatorId;
  systemId: string;
  romPath: string;
  args: string[];
  biosDir?: string | undefined;
  saveFolderId?: string | undefined;
  coreOptions?: Record<string, string> | undefined;
  configPatches?: EmulatorConfigFilePatch[] | undefined;
  exitShortcut?: EmulatorExitShortcut | undefined;
}

export interface LaunchResult {
  exitCode: number | null;
  durationMs: number;
  simulated?: boolean | undefined;
}

export interface PickedFile {
  path: string;
  name: string;
  sizeBytes: number;
}

export interface ScannedFolderResult {
  folderPath: string;
  files: ScannedRawFile[];
}

export interface PickedBiosResult {
  path: string;
  name: string;
  isDirectory: boolean;
}

export interface LocalBiosCheckResult {
  present: boolean;
  files: { name: string; path: string; sizeBytes: number }[];
}

export interface LocalSaveMeta {
  fileName: string;
  path: string;
  modifiedTime: string;
  sizeBytes: number;
}

export interface DownloadProgressEvent {
  targetId: string;
  kind: "emulator" | "rom";
  phase: "downloading" | "extracting" | "verifying" | "done" | "error";
  progress: number;
  receivedBytes: number;
  totalBytes: number;
  message?: string | undefined;
}

export interface LaunchStatusEvent {
  gameId: string;
  status: "starting" | "running" | "exited" | "error";
  message?: string | undefined;
}

export interface DesktopBridge {
  readonly isElectron: boolean;
  readonly platform: DesktopPlatform | "web";
  getPaths: () => Promise<DesktopPaths>;
  getManifest: () => Promise<EmulatorsManifest>;
  getCacheStats: () => Promise<CacheStats>;
  installOrUpdateEmulator: (req: InstallEmulatorRequest) => Promise<InstalledEmulatorRecord>;
  removeEmulator: (emulatorId: EmulatorId) => Promise<void>;
  ensureGameCached: (req: EnsureGameRequest) => Promise<{ localPath: string; bytes: number }>;
  clearGameCache: (keepSaves?: boolean) => Promise<{ freedBytes: number }>;
  pruneCacheToLimit: (limitBytes: number | null) => Promise<{ freedBytes: number }>;
  pickRomFile: (systemId: string, extensions?: string[]) => Promise<PickedFile | null>;
  listRomParentFolder: (req: {
    filePath: string;
    extensions: string[];
  }) => Promise<ScannedFolderResult>;
  pickRomFolder: (req: {
    systemId?: string | undefined;
    extensions: string[];
  }) => Promise<ScannedFolderResult | null>;
  readRomQuickCrc32: (req: {
    filePath: string;
    systemId: string;
    maxHashBytes?: number | undefined;
  }) => Promise<RomQuickCrcResult>;
  pickBiosFolderOrFile: (systemId?: string) => Promise<PickedBiosResult | null>;
  hasLocalFile: (filePath: string) => Promise<boolean>;
  readLocalFileBytes: (filePath: string) => Promise<Uint8Array>;
  hashRomFile: (req: { filePath: string; systemId: string }) => Promise<RomHashOutput | null>;
  writeCachedRomBytes: (req: {
    gameId: string;
    systemId: string;
    title: string;
    fileName: string;
    bytes: Uint8Array;
    cacheLimitBytes?: number | null | undefined;
  }) => Promise<{ localPath: string; bytes: number }>;
  writeCachedRomBytesStrict?: (req: {
    gameId: string;
    systemId: string;
    title: string;
    fileName: string;
    bytes: Uint8Array;
    localPathOverride?: string | undefined;
    cacheLimitBytes?: number | null | undefined;
  }) => Promise<{ localPath: string; bytes: number }>;
  writeWebRomHandle?: (req: {
    gameId: string;
    systemId: string;
    localPath: string;
    handle: FileSystemFileHandle;
    zipEntryName?: string | undefined;
    fileName: string;
    sizeBytes: number;
  }) => Promise<{ localPath: string; bytes: number }>;
  readCachedRomBytes?: (req: {
    gameId: string;
    localPath?: string | undefined;
  }) => Promise<Uint8Array | null>;
  removeCachedRom?: (req: {
    gameId: string;
    localPath?: string | undefined;
  }) => Promise<{ freedBytes: number }>;
  checkLocalBios: (req: {
    systemId: string;
    biosPathOverride?: string | null | undefined;
  }) => Promise<LocalBiosCheckResult>;
  writeBiosFile: (req: {
    systemId: string;
    fileName: string;
    bytes: Uint8Array;
  }) => Promise<{ path: string; sizeBytes: number }>;
  getLocalSaveMeta: (req: { systemId: string; fileName: string }) => Promise<LocalSaveMeta | null>;
  readLocalSaveBytes: (req: { systemId: string; fileName: string }) => Promise<Uint8Array>;
  writeLocalSaveBytes: (req: {
    systemId: string;
    fileName: string;
    bytes: Uint8Array;
    createBak?: boolean | undefined;
  }) => Promise<LocalSaveMeta & { backupPath?: string | null | undefined }>;
  backupLocalSave: (req: {
    systemId: string;
    fileName: string;
  }) => Promise<{ backupPath: string | null }>;
  launchEmulator: (req: LaunchEmulatorRequest) => Promise<LaunchResult>;
  syncEmulatorConfig?:
    | ((req: {
        emulatorId: EmulatorId;
        configPatches: EmulatorConfigFilePatch[];
      }) => Promise<{ syncedFiles: string[] }>)
    | undefined;
  openEmulatorAdvancedConfig?:
    | ((req: {
        emulatorId: EmulatorId;
        args: string[];
        configPatches?: EmulatorConfigFilePatch[] | undefined;
      }) => Promise<{ opened: boolean; reason?: "not-installed" | "web-preview" | undefined }>)
    | undefined;
  stopSimulatedLaunch?: (() => void) | undefined;
  openScreenScraperPortal?:
    ((url?: string) => Promise<{ opened: boolean; url: string }>) | undefined;
  openExternalUrl?: ((url: string) => Promise<{ opened: boolean }>) | undefined;
  getScreenScraperStatus?: (() => Promise<{ configured: boolean }>) | undefined;
  testScreenScraperLogin?:
    | ((req: { username: string; password: string }) => Promise<{
        statusCode: number;
        configured?: boolean | undefined;
        reason?: string | undefined;
        json?: unknown;
        rawText?: string | undefined;
        error?: string | undefined;
      }>)
    | undefined;
  searchScreenScraperMedia?:
    | ((req: {
        username: string;
        password: string;
        crc32?: string | undefined;
        sha1?: string | undefined;
        md5?: string | undefined;
        romName?: string | undefined;
        systemIdNumber?: number | undefined;
      }) => Promise<{
        ok: boolean;
        configured: boolean;
        reason?:
          | "validation"
          | "dev-not-configured"
          | "invalid-credentials"
          | "not-found"
          | "rate-limit"
          | "threads-exceeded"
          | "api-closed"
          | "server"
          | undefined;
        errorCode?: number | undefined;
        message?: string | undefined;
        jeuid?: string | undefined;
        systemIdNumber?: number | undefined;
        title?: string | undefined;
        synopsis?: string | undefined;
        year?: number | undefined;
        genre?: string | undefined;
        developer?: string | undefined;
        publisher?: string | undefined;
        players?: string | undefined;
        coverUrl?: string | undefined;
        mediaUrl?: string | undefined;
        screenshots?: string[] | undefined;
      }>)
    | undefined;
  onDownloadProgress: (cb: (ev: DownloadProgressEvent) => void) => () => void;
  onLaunchStatus: (cb: (ev: LaunchStatusEvent) => void) => () => void;
}

declare global {
  interface Window {
    nexoDesktop?: DesktopBridge;
  }
}

// --- Web Simulation Adapter (keeps AI Studio / browser preview fully testable) ---

const WEB_SIM_STORAGE_KEY = "nexo-desktop-sim-v1";
const WEB_SIM_FILES_KEY = "nexo-desktop-sim-files-v1";

interface WebSimFilesState {
  bios: Record<string, { name: string; path: string; sizeBytes: number }[]>;
  saves: Record<
    string,
    { fileName: string; path: string; modifiedTime: string; sizeBytes: number; content: string }
  >;
  backups: string[];
}

const EMPTY_MANIFEST: EmulatorsManifest = {
  version: 1,
  emulators: {},
  roms: {},
};

const EMPTY_SIM_FILES: WebSimFilesState = {
  bios: {},
  saves: {},
  backups: [],
};

function loadWebManifest(): EmulatorsManifest {
  if (typeof window === "undefined") return EMPTY_MANIFEST;
  try {
    const raw = window.localStorage.getItem(WEB_SIM_STORAGE_KEY);
    if (!raw) return EMPTY_MANIFEST;
    const parsed = JSON.parse(raw) as Partial<EmulatorsManifest>;
    return {
      version: 1,
      emulators: parsed.emulators ?? {},
      roms: parsed.roms ?? {},
    };
  } catch {
    return EMPTY_MANIFEST;
  }
}

function saveWebManifest(manifest: EmulatorsManifest) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEB_SIM_STORAGE_KEY, JSON.stringify(manifest));
  } catch {
    // Ignore storage quota issues.
  }
}

function loadWebSimFiles(): WebSimFilesState {
  if (typeof window === "undefined") return EMPTY_SIM_FILES;
  try {
    const raw = window.localStorage.getItem(WEB_SIM_FILES_KEY);
    if (!raw) return EMPTY_SIM_FILES;
    const parsed = JSON.parse(raw) as Partial<WebSimFilesState>;
    return {
      bios: parsed.bios ?? {},
      saves: parsed.saves ?? {},
      backups: parsed.backups ?? [],
    };
  } catch {
    return EMPTY_SIM_FILES;
  }
}

function saveWebSimFiles(state: WebSimFilesState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEB_SIM_FILES_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues.
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const slice = bytes.subarray(0, 65536);
  for (let i = 0; i < slice.length; i += 1) {
    bin += String.fromCharCode(slice[i]!);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return new TextEncoder().encode(b64);
  }
}

// --- Browser IndexedDB Binary ROM Cache (with in-memory fallback when IndexedDB is absent) ---

const WEB_ROM_DB_NAME = "saudades-rom-cache-v1";
const WEB_ROM_DB_VERSION = 1;
const WEB_ROM_STORE_NAME = "roms";

const WEB_ROM_HANDLES_DB_NAME = "saudades-rom-handles-v1";
const WEB_ROM_HANDLES_DB_VERSION = 1;
const WEB_ROM_HANDLES_STORE_NAME = "handles";

export class RomCacheQuotaError extends Error {
  constructor(
    message = "Limite de armazenamento local do navegador atingido. Libere espaço em Cache ou conecte a pasta diretamente sem copiar arquivos.",
  ) {
    super(message);
    this.name = "RomCacheQuotaError";
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if (err instanceof RomCacheQuotaError) return true;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  if (
    e.name === "RomCacheQuotaError" ||
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED"
  ) {
    return true;
  }
  if (e.code === 22 || e.code === 1014) return true;
  if (typeof e.message === "string" && /quota/i.test(e.message)) return true;
  return false;
}

interface StoredWebRomEntry {
  key: string;
  gameId: string;
  systemId: string;
  localPath: string;
  bytes: Uint8Array;
  sizeBytes: number;
  updatedAt: string;
}

export interface StoredWebRomHandle {
  key: string;
  gameId: string;
  systemId: string;
  localPath: string;
  handle: FileSystemFileHandle;
  zipEntryName?: string | undefined;
  fileName: string;
  sizeBytes: number;
  updatedAt: string;
}

const memoryWebRomCache = new Map<string, StoredWebRomEntry>();
const memoryWebRomHandles = new Map<string, StoredWebRomHandle>();

function openWebRomDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(WEB_ROM_DB_NAME, WEB_ROM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WEB_ROM_STORE_NAME)) {
        db.createObjectStore(WEB_ROM_STORE_NAME, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Erro ao abrir cache local de ROMs."));
  });
}

function openWebRomHandlesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(WEB_ROM_HANDLES_DB_NAME, WEB_ROM_HANDLES_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WEB_ROM_HANDLES_STORE_NAME)) {
        db.createObjectStore(WEB_ROM_HANDLES_STORE_NAME, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Erro ao abrir registro de pastas ROM."));
  });
}

async function idbPutWebRom(entry: StoredWebRomEntry): Promise<void> {
  memoryWebRomCache.set(entry.key, entry);
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_STORE_NAME, "readwrite");
      tx.objectStore(WEB_ROM_STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao gravar ROM no IndexedDB."));
    });
    db.close();
  } catch {
    // Fallback remains in memoryWebRomCache when IndexedDB quota/private mode blocks writes.
  }
}

async function idbPutWebRomStrict(entry: StoredWebRomEntry): Promise<void> {
  if (typeof indexedDB === "undefined") {
    memoryWebRomCache.set(entry.key, entry);
    return;
  }
  const db = await openWebRomDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_STORE_NAME, "readwrite");
      tx.objectStore(WEB_ROM_STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao gravar ROM no IndexedDB."));
      tx.onabort = () => reject(tx.error ?? new Error("Gravação no IndexedDB abortada."));
    });
    memoryWebRomCache.set(entry.key, entry);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new RomCacheQuotaError();
    }
    throw err;
  } finally {
    db.close();
  }
}

async function idbGetWebRom(key: string): Promise<StoredWebRomEntry | null> {
  const mem = memoryWebRomCache.get(key);
  if (mem) return mem;
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openWebRomDb();
    const res = await new Promise<StoredWebRomEntry | null>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_STORE_NAME, "readonly");
      const req = tx.objectStore(WEB_ROM_STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredWebRomEntry | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Erro ao ler ROM do IndexedDB."));
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

async function idbHasWebRom(key: string): Promise<boolean> {
  if (memoryWebRomCache.has(key)) return true;
  const entry = await idbGetWebRom(key);
  return entry !== null;
}

async function idbDeleteWebRom(keys: string[]): Promise<void> {
  for (const k of keys) {
    memoryWebRomCache.delete(k);
  }
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_STORE_NAME, "readwrite");
      const store = tx.objectStore(WEB_ROM_STORE_NAME);
      for (const k of keys) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao remover ROM do IndexedDB."));
    });
    db.close();
  } catch {
    // Ignore cleanup errors.
  }
}

async function idbClearWebRoms(): Promise<void> {
  memoryWebRomCache.clear();
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_STORE_NAME, "readwrite");
      tx.objectStore(WEB_ROM_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao limpar ROMs do IndexedDB."));
    });
    db.close();
  } catch {
    // Ignore cleanup errors.
  }
}

async function idbPutWebRomHandle(entry: StoredWebRomHandle): Promise<void> {
  memoryWebRomHandles.set(entry.key, entry);
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_HANDLES_STORE_NAME, "readwrite");
      tx.objectStore(WEB_ROM_HANDLES_STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao salvar handle de ROM."));
    });
    db.close();
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new RomCacheQuotaError();
    }
  }
}

async function idbGetWebRomHandle(key: string): Promise<StoredWebRomHandle | null> {
  const mem = memoryWebRomHandles.get(key);
  if (mem) return mem;
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openWebRomHandlesDb();
    const res = await new Promise<StoredWebRomHandle | null>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_HANDLES_STORE_NAME, "readonly");
      const req = tx.objectStore(WEB_ROM_HANDLES_STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredWebRomHandle | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Erro ao ler handle de ROM."));
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

async function idbHasWebRomHandle(key: string): Promise<boolean> {
  if (memoryWebRomHandles.has(key)) return true;
  const entry = await idbGetWebRomHandle(key);
  return entry !== null;
}

async function idbDeleteWebRomHandles(keys: string[]): Promise<void> {
  for (const k of keys) {
    memoryWebRomHandles.delete(k);
  }
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_HANDLES_STORE_NAME, "readwrite");
      const store = tx.objectStore(WEB_ROM_HANDLES_STORE_NAME);
      for (const k of keys) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao remover handles de ROM."));
    });
    db.close();
  } catch {
    // Ignore cleanup errors.
  }
}

async function idbClearWebRomHandles(): Promise<void> {
  memoryWebRomHandles.clear();
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openWebRomHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_ROM_HANDLES_STORE_NAME, "readwrite");
      tx.objectStore(WEB_ROM_HANDLES_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Erro ao limpar handles de ROM."));
    });
    db.close();
  } catch {
    // Ignore cleanup errors.
  }
}

async function readBytesFromStoredHandle(rec: StoredWebRomHandle): Promise<Uint8Array | null> {
  try {
    const fsHandle = rec.handle as FileSystemFileHandle & {
      queryPermission?: (desc: {
        mode: "read" | "readwrite";
      }) => Promise<"granted" | "denied" | "prompt">;
      requestPermission?: (desc: {
        mode: "read" | "readwrite";
      }) => Promise<"granted" | "denied" | "prompt">;
    };
    if (typeof fsHandle.queryPermission === "function") {
      let perm = await fsHandle.queryPermission({ mode: "read" });
      if (perm === "prompt" && typeof fsHandle.requestPermission === "function") {
        perm = await fsHandle.requestPermission({ mode: "read" });
      }
      if (perm !== "granted") {
        return null;
      }
    }
    const file = await rec.handle.getFile();
    if (rec.zipEntryName) {
      return await extractSingleZipEntryFromByteSource(
        byteSourceFromBlob(file, file.name),
        rec.zipEntryName,
      );
    }
    return await readBlobAsUint8Array(file);
  } catch {
    return null;
  }
}

export async function clearAllWebRomHandlesForTest(): Promise<void> {
  await idbClearWebRomHandles();
}

function createWebFallbackBridge(): DesktopBridge {
  const downloadListeners = new Set<(ev: DownloadProgressEvent) => void>();
  const launchListeners = new Set<(ev: LaunchStatusEvent) => void>();
  const pickedWebFiles = new Map<string, File>();
  let cancelSimulatedRun: (() => void) | null = null;

  const emitDownload = (ev: DownloadProgressEvent) => {
    for (const cb of downloadListeners) cb(ev);
  };
  const emitLaunch = (ev: LaunchStatusEvent) => {
    for (const cb of launchListeners) cb(ev);
  };

  const computeStats = (m: EmulatorsManifest): CacheStats => {
    const emus = Object.values(m.emulators).filter((x): x is InstalledEmulatorRecord => Boolean(x));
    const roms = Object.values(m.roms);
    const simFiles = loadWebSimFiles();
    const emulatorsBytes = emus.reduce((sum, e) => sum + e.sizeBytes, 0);
    const romsBytes = roms.reduce((sum, r) => sum + r.sizeBytes, 0);
    const biosBytes = Object.values(simFiles.bios)
      .flat()
      .reduce((sum, b) => sum + b.sizeBytes, 0);
    return {
      emulatorsBytes,
      romsBytes,
      biosBytes,
      totalBytes: emulatorsBytes + romsBytes + biosBytes,
      emulatorCount: emus.length,
      romCount: roms.length,
    };
  };

  return {
    isElectron: false,
    platform: "web",
    async getPaths() {
      return {
        userData: "~/.nexo-desktop (simulação web)",
        emulatorsDir: "~/.nexo-desktop/cache/emulators",
        romsDir: "~/.nexo-desktop/cache/roms",
        biosDir: "~/.nexo-desktop/bios",
        savesDir: "~/.nexo-desktop/saves",
        manifestPath: "~/.nexo-desktop/emulators-manifest.json",
      };
    },
    async getManifest() {
      return loadWebManifest();
    },
    async getCacheStats() {
      return computeStats(loadWebManifest());
    },
    async installOrUpdateEmulator(req) {
      const totalBytes = 48 * 1024 * 1024;
      const steps = [12, 28, 46, 68, 84, 96];
      for (const pct of steps) {
        await new Promise((r) => setTimeout(r, 140));
        emitDownload({
          targetId: req.emulatorId,
          kind: "emulator",
          phase: pct < 80 ? "downloading" : "extracting",
          progress: pct,
          receivedBytes: Math.round((totalBytes * pct) / 100),
          totalBytes,
          message:
            pct < 80
              ? `Baixando pacote oficial (${req.version})...`
              : "Extraindo preservando saves e BIOS...",
        });
      }
      await new Promise((r) => setTimeout(r, 140));

      const record: InstalledEmulatorRecord = {
        id: req.emulatorId,
        version: req.version,
        installDir: `~/.nexo-desktop/cache/emulators/${req.emulatorId}`,
        executablePath: req.executableHints[0] ?? `${req.emulatorId}.exe`,
        installedAt: new Date().toISOString(),
        sizeBytes: totalBytes,
        downloadUrl: req.downloadUrl,
      };
      const manifest = loadWebManifest();
      manifest.emulators[req.emulatorId] = record;
      saveWebManifest(manifest);

      emitDownload({
        targetId: req.emulatorId,
        kind: "emulator",
        phase: "done",
        progress: 100,
        receivedBytes: totalBytes,
        totalBytes,
      });
      return record;
    },
    async removeEmulator(emulatorId) {
      const manifest = loadWebManifest();
      delete manifest.emulators[emulatorId];
      saveWebManifest(manifest);
    },
    async ensureGameCached(req) {
      const manifest = loadWebManifest();
      const existing = manifest.roms[req.gameId];
      const targetPath =
        req.romPath || req.romUrl || `cache/roms/${req.systemId}/${req.gameId}.rom`;
      const sizeBytes = existing?.sizeBytes ?? 32 * 1024 * 1024;

      if (!existing && req.romUrl) {
        for (const pct of [25, 60, 90]) {
          await new Promise((r) => setTimeout(r, 140));
          emitDownload({
            targetId: req.gameId,
            kind: "rom",
            phase: "downloading",
            progress: pct,
            receivedBytes: Math.round((sizeBytes * pct) / 100),
            totalBytes: sizeBytes,
            message: `Preparando ${req.title} no cache...`,
          });
        }
      }

      manifest.roms[req.gameId] = {
        gameId: req.gameId,
        systemId: req.systemId,
        title: req.title,
        localPath: targetPath,
        sizeBytes,
        lastAccessedAt: new Date().toISOString(),
      };
      saveWebManifest(manifest);

      emitDownload({
        targetId: req.gameId,
        kind: "rom",
        phase: "done",
        progress: 100,
        receivedBytes: sizeBytes,
        totalBytes: sizeBytes,
      });

      return { localPath: targetPath, bytes: sizeBytes };
    },
    async clearGameCache() {
      const manifest = loadWebManifest();
      const freedBytes = Object.values(manifest.roms).reduce((sum, r) => sum + r.sizeBytes, 0);
      manifest.roms = {};
      saveWebManifest(manifest);
      await idbClearWebRoms();
      await idbClearWebRomHandles();
      return { freedBytes };
    },
    async pruneCacheToLimit(limitBytes) {
      if (limitBytes === null) return { freedBytes: 0 };
      const manifest = loadWebManifest();
      const stats = computeStats(manifest);
      if (stats.totalBytes <= limitBytes) return { freedBytes: 0 };

      let current = stats.totalBytes;
      let freedBytes = 0;
      const keysToDelete: string[] = [];
      const sorted = Object.values(manifest.roms).sort((a, b) =>
        a.lastAccessedAt.localeCompare(b.lastAccessedAt),
      );
      for (const rom of sorted) {
        if (current <= limitBytes) break;
        delete manifest.roms[rom.gameId];
        keysToDelete.push(rom.gameId, rom.localPath);
        current -= rom.sizeBytes;
        freedBytes += rom.sizeBytes;
      }
      saveWebManifest(manifest);
      if (keysToDelete.length > 0) {
        await idbDeleteWebRom(keysToDelete);
        await idbDeleteWebRomHandles(keysToDelete);
      }
      return { freedBytes };
    },
    async pickRomFile(systemId, extensions) {
      if (typeof document === "undefined") return null;
      return new Promise<PickedFile | null>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        const acceptList =
          extensions && extensions.length > 0
            ? extensions.map((e) => (e.startsWith(".") ? e : `.${e}`)).join(",")
            : ".zip,.7z,.iso,.chd,.bin,.cue,.nes,.sfc,.smc,.gba,.gbc,.gb,.z64,.n64,.nds,.3ds,.cso,.rvz,.nsp,.xci,.rom";
        input.accept = acceptList;
        let settled = false;
        const finish = (val: PickedFile | null) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        input.onchange = () => {
          const f = input.files?.[0];
          if (!f) return finish(null);
          const simPath = `cache/roms/${systemId}/${f.name}`;
          pickedWebFiles.set(simPath, f);
          finish({
            path: simPath,
            name: f.name,
            sizeBytes: f.size || 16 * 1024 * 1024,
          });
        };
        window.addEventListener("focus", () => setTimeout(() => finish(null), 350), { once: true });
        input.click();
      });
    },
    async listRomParentFolder() {
      // Web browsers do not expose sibling files from a single <input type="file"> pick.
      return { folderPath: "", files: [] };
    },
    async pickRomFolder(req) {
      if (typeof window === "undefined" || typeof document === "undefined") return null;
      const sysKey = req.systemId || "roms";
      const allowedSet = new Set(
        req.extensions.map((e) => e.replace(/^\./, "").trim().toLowerCase()).filter(Boolean),
      );

      const registerWebFiles = async (
        folderName: string,
        rawFiles: File[],
      ): Promise<ScannedFolderResult> => {
        const files: ScannedRawFile[] = [];
        for (const f of rawFiles) {
          const ext = getFileExtension(f.name);
          if (allowedSet.size > 0 && !allowedSet.has(ext)) continue;
          const simPath = `cache/roms/${sysKey}/${f.name}`;
          pickedWebFiles.set(simPath, f);

          let referencedTrackFiles: string[] | undefined;
          if (isDiscDescriptorFile(f.name) && f.size <= 262144) {
            try {
              const text = await f.text();
              const refs = parseDiscDescriptorReferences(f.name, text);
              if (refs.length > 0) referencedTrackFiles = refs;
            } catch {
              // Ignore unreadable descriptor
            }
          }

          files.push({
            path: simPath,
            name: f.name,
            sizeBytes: f.size,
            referencedTrackFiles,
          });
        }
        return { folderPath: folderName, files };
      };

      // 1. Prefer modern File System Access API (non-recursive flat scan) when supported
      const pickerFn = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite" }) => Promise<{
            name: string;
            values: () => AsyncIterable<{
              kind: "file" | "directory";
              name: string;
              getFile?: () => Promise<File>;
            }>;
          }>;
        }
      ).showDirectoryPicker;

      if (typeof pickerFn === "function") {
        try {
          const dirHandle = await pickerFn({ mode: "read" });
          const rawFiles: File[] = [];
          for await (const entry of dirHandle.values()) {
            if (entry.kind !== "file" || typeof entry.getFile !== "function") continue;
            rawFiles.push(await entry.getFile());
          }
          return await registerWebFiles(dirHandle.name || sysKey, rawFiles);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return null;
          }
          // Fall through to <input webkitdirectory> (e.g. SecurityError inside cross-origin iframe)
        }
      }

      // 2. Fallback to <input type="file" webkitdirectory> keeping only top-level directory files
      return new Promise<ScannedFolderResult | null>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.setAttribute("webkitdirectory", "");
        input.setAttribute("directory", "");
        let settled = false;
        let onchangeStarted = false;
        const finish = (val: ScannedFolderResult | null) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        input.onchange = async () => {
          onchangeStarted = true;
          const fileList = Array.from(input.files ?? []);
          if (fileList.length === 0) return finish(null);
          const firstRel = (fileList[0] as File & { webkitRelativePath?: string })
            .webkitRelativePath;
          const folderName = firstRel?.split("/")[0] || sysKey;
          const topLevelFiles = fileList.filter((f) => {
            const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
            if (!rel) return true;
            const depth = rel.split("/").filter(Boolean).length;
            return depth <= 2;
          });
          finish(await registerWebFiles(folderName, topLevelFiles));
        };
        window.addEventListener(
          "focus",
          () =>
            setTimeout(() => {
              if (!onchangeStarted) finish(null);
            }, 400),
          { once: true },
        );
        input.click();
      });
    },
    async readRomQuickCrc32(req) {
      const realFile = pickedWebFiles.get(req.filePath);
      if (!realFile) return { crc32s: [] };

      const ext = getFileExtension(realFile.name);
      const maxHashBytes = req.maxHashBytes ?? FAST_CRC32_MAX_BYTES;

      if (ext === "zip") {
        try {
          const tailStart = Math.max(0, realFile.size - 65557);
          const tailBuf = new Uint8Array(await realFile.slice(tailStart).arrayBuffer());
          const cdEntries = await extractZipCentralDirectoryCrc32sFromTail(
            tailBuf,
            tailStart,
            async (start, end) => new Uint8Array(await realFile.slice(start, end).arrayBuffer()),
          );
          const crc32s = cdEntries.map((e) => e.crc32);

          if (req.systemId === "nes" && realFile.size <= 8 * 1024 * 1024) {
            const fullBuf = new Uint8Array(await realFile.arrayBuffer());
            const hashed = await hashRomBytes(fullBuf, realFile.name, req.systemId);
            return {
              crc32s: crc32s.length > 0 ? crc32s : [hashed.primary.crc32],
              headerlessCrc32: hashed.primary.headerlessCrc32,
            };
          }
          return { crc32s };
        } catch {
          return { crc32s: [] };
        }
      }

      if (isContainerOrCompressedRom(realFile.name)) {
        return { crc32s: [], skippedReason: "container" };
      }

      if (realFile.size > maxHashBytes) {
        return { crc32s: [], skippedReason: "large-file" };
      }

      const CHUNK_SIZE = 4 * 1024 * 1024;
      const hasher = new Crc32Hasher();
      const headerlessHasher = new Crc32Hasher();
      let headBuf: Uint8Array | null = req.systemId === "nes" ? new Uint8Array(0) : null;
      let isNesHeadered: boolean | null = req.systemId === "nes" ? null : false;

      for (let offset = 0; offset < realFile.size; offset += CHUNK_SIZE) {
        const chunk = new Uint8Array(
          await realFile.slice(offset, Math.min(realFile.size, offset + CHUNK_SIZE)).arrayBuffer(),
        );
        hasher.update(chunk);

        if (isNesHeadered === null && headBuf !== null) {
          const merged = new Uint8Array(headBuf.length + chunk.length);
          merged.set(headBuf);
          merged.set(chunk, headBuf.length);
          headBuf = merged;
          if (headBuf.length >= 16) {
            isNesHeadered = hasInesHeader(headBuf);
            if (isNesHeadered && headBuf.length > 16) {
              headerlessHasher.update(headBuf.subarray(16));
            }
            headBuf = null;
          }
        } else if (isNesHeadered) {
          headerlessHasher.update(chunk);
        }
      }

      return {
        crc32s: [hasher.digestHex()],
        headerlessCrc32:
          isNesHeadered && realFile.size > 16 ? headerlessHasher.digestHex() : undefined,
      };
    },
    async pickBiosFolderOrFile(systemId) {
      if (typeof document === "undefined") return null;
      return new Promise<PickedBiosResult | null>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".bin,.rom,.pup,.keys,.zip,.qcow2";
        let settled = false;
        const finish = (val: PickedBiosResult | null) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        input.onchange = () => {
          const f = input.files?.[0];
          if (!f) return finish(null);
          const targetPath = systemId ? `bios/${systemId}/${f.name}` : `bios/${f.name}`;
          if (systemId) {
            const sim = loadWebSimFiles();
            const list = sim.bios[systemId] ?? [];
            sim.bios[systemId] = [
              ...list.filter((b) => b.name !== f.name),
              { name: f.name, path: targetPath, sizeBytes: f.size || 512 * 1024 },
            ];
            saveWebSimFiles(sim);
          }
          finish({
            path: targetPath,
            name: f.name,
            isDirectory: false,
          });
        };
        window.addEventListener("focus", () => setTimeout(() => finish(null), 350), { once: true });
        input.click();
      });
    },
    async hasLocalFile(filePath) {
      if (pickedWebFiles.has(filePath)) return true;
      if (await idbHasWebRom(filePath)) return true;
      if (await idbHasWebRomHandle(filePath)) return true;
      const manifest = loadWebManifest();
      return Object.values(manifest.roms).some((r) => r.localPath === filePath);
    },
    async readLocalFileBytes(filePath) {
      const realFile = pickedWebFiles.get(filePath);
      if (realFile) {
        const buf = await realFile.arrayBuffer();
        return new Uint8Array(buf);
      }
      const handleRec = await idbGetWebRomHandle(filePath);
      if (handleRec) {
        const loaded = await readBytesFromStoredHandle(handleRec);
        if (loaded) return loaded;
      }
      const cached = await idbGetWebRom(filePath);
      if (cached) {
        return cached.bytes;
      }
      return new TextEncoder().encode(`NEXO-WEB-ROM:${filePath}`);
    },
    async hashRomFile(req) {
      const realFile = pickedWebFiles.get(req.filePath);
      if (!realFile) return null;
      const buf = await realFile.arrayBuffer();
      return hashRomBytes(new Uint8Array(buf), realFile.name, req.systemId);
    },
    async writeCachedRomBytes(req) {
      const manifest = loadWebManifest();
      const targetPath = `cache/roms/${req.systemId}/${req.fileName}`;
      const sizeBytes = req.bytes.byteLength || 0;
      const nowIso = new Date().toISOString();

      await idbPutWebRom({
        key: targetPath,
        gameId: req.gameId,
        systemId: req.systemId,
        localPath: targetPath,
        bytes: req.bytes,
        sizeBytes,
        updatedAt: nowIso,
      });
      await idbPutWebRom({
        key: req.gameId,
        gameId: req.gameId,
        systemId: req.systemId,
        localPath: targetPath,
        bytes: req.bytes,
        sizeBytes,
        updatedAt: nowIso,
      });

      manifest.roms[req.gameId] = {
        gameId: req.gameId,
        systemId: req.systemId,
        title: req.title,
        localPath: targetPath,
        sizeBytes: sizeBytes || 16 * 1024 * 1024,
        lastAccessedAt: nowIso,
      };
      saveWebManifest(manifest);

      if (req.cacheLimitBytes !== undefined && req.cacheLimitBytes !== null) {
        await this.pruneCacheToLimit(req.cacheLimitBytes);
      }

      return { localPath: targetPath, bytes: sizeBytes };
    },
    async writeCachedRomBytesStrict(req) {
      const manifest = loadWebManifest();
      const targetPath = req.localPathOverride ?? `cache/roms/${req.systemId}/${req.fileName}`;
      const sizeBytes = req.bytes.byteLength || 0;
      const nowIso = new Date().toISOString();

      await idbPutWebRomStrict({
        key: targetPath,
        gameId: req.gameId,
        systemId: req.systemId,
        localPath: targetPath,
        bytes: req.bytes,
        sizeBytes,
        updatedAt: nowIso,
      });

      manifest.roms[req.gameId || targetPath] = {
        gameId: req.gameId || targetPath,
        systemId: req.systemId,
        title: req.title,
        localPath: targetPath,
        sizeBytes,
        lastAccessedAt: nowIso,
      };
      saveWebManifest(manifest);

      if (req.cacheLimitBytes !== undefined && req.cacheLimitBytes !== null) {
        await this.pruneCacheToLimit(req.cacheLimitBytes);
      }

      return { localPath: targetPath, bytes: sizeBytes };
    },
    async writeWebRomHandle(req) {
      const nowIso = new Date().toISOString();
      await idbPutWebRomHandle({
        key: req.localPath,
        gameId: req.gameId,
        systemId: req.systemId,
        localPath: req.localPath,
        handle: req.handle,
        zipEntryName: req.zipEntryName,
        fileName: req.fileName,
        sizeBytes: req.sizeBytes,
        updatedAt: nowIso,
      });
      if (req.gameId && req.gameId !== req.localPath) {
        await idbPutWebRomHandle({
          key: req.gameId,
          gameId: req.gameId,
          systemId: req.systemId,
          localPath: req.localPath,
          handle: req.handle,
          zipEntryName: req.zipEntryName,
          fileName: req.fileName,
          sizeBytes: req.sizeBytes,
          updatedAt: nowIso,
        });
      }
      return { localPath: req.localPath, bytes: req.sizeBytes };
    },
    async readCachedRomBytes(req) {
      if (req.localPath) {
        const picked = pickedWebFiles.get(req.localPath);
        if (picked) {
          return new Uint8Array(await picked.arrayBuffer());
        }
        const handleByPath = await idbGetWebRomHandle(req.localPath);
        if (handleByPath) {
          const loaded = await readBytesFromStoredHandle(handleByPath);
          if (loaded) return loaded;
        }
        const byPath = await idbGetWebRom(req.localPath);
        if (byPath) return byPath.bytes;
      }
      const handleById = await idbGetWebRomHandle(req.gameId);
      if (handleById) {
        const loaded = await readBytesFromStoredHandle(handleById);
        if (loaded) return loaded;
      }
      const byGameId = await idbGetWebRom(req.gameId);
      if (byGameId) return byGameId.bytes;

      const manifest = loadWebManifest();
      const mappedPath = manifest.roms[req.gameId]?.localPath;
      if (mappedPath) {
        const mappedHandle = await idbGetWebRomHandle(mappedPath);
        if (mappedHandle) {
          const loaded = await readBytesFromStoredHandle(mappedHandle);
          if (loaded) return loaded;
        }
        const mappedBytes = await idbGetWebRom(mappedPath);
        if (mappedBytes) return mappedBytes.bytes;
      }
      return null;
    },
    async removeCachedRom(req) {
      const manifest = loadWebManifest();
      const existing = manifest.roms[req.gameId];
      const freedBytes = existing?.sizeBytes ?? 0;
      const keys = [req.gameId];
      if (req.localPath) {
        keys.push(req.localPath);
        pickedWebFiles.delete(req.localPath);
      }
      if (existing?.localPath) {
        keys.push(existing.localPath);
        pickedWebFiles.delete(existing.localPath);
      }
      delete manifest.roms[req.gameId];
      saveWebManifest(manifest);
      await idbDeleteWebRom(keys);
      await idbDeleteWebRomHandles(keys);
      return { freedBytes };
    },
    async checkLocalBios(req) {
      const sim = loadWebSimFiles();
      const files = sim.bios[req.systemId] ?? [];
      if (req.biosPathOverride && files.length === 0) {
        return {
          present: true,
          files: [
            { name: req.biosPathOverride, path: req.biosPathOverride, sizeBytes: 512 * 1024 },
          ],
        };
      }
      return { present: files.length > 0, files };
    },
    async writeBiosFile(req) {
      const sim = loadWebSimFiles();
      const path = `bios/${req.systemId}/${req.fileName}`;
      const list = sim.bios[req.systemId] ?? [];
      sim.bios[req.systemId] = [
        ...list.filter((b) => b.name !== req.fileName),
        { name: req.fileName, path, sizeBytes: req.bytes.byteLength },
      ];
      saveWebSimFiles(sim);
      return { path, sizeBytes: req.bytes.byteLength };
    },
    async getLocalSaveMeta(req) {
      const sim = loadWebSimFiles();
      const rec = sim.saves[`${req.systemId}/${req.fileName}`];
      if (!rec) return null;
      return {
        fileName: rec.fileName,
        path: rec.path,
        modifiedTime: rec.modifiedTime,
        sizeBytes: rec.sizeBytes,
      };
    },
    async readLocalSaveBytes(req) {
      const sim = loadWebSimFiles();
      const rec = sim.saves[`${req.systemId}/${req.fileName}`];
      if (!rec) return new TextEncoder().encode(`NEXO-SAVE:${req.systemId}/${req.fileName}`);
      return base64ToBytes(rec.content);
    },
    async writeLocalSaveBytes(req) {
      const sim = loadWebSimFiles();
      const key = `${req.systemId}/${req.fileName}`;
      const existing = sim.saves[key];
      let backupPath: string | null = null;
      if (req.createBak && existing) {
        backupPath = `saves/${req.systemId}/${req.fileName}.${Date.now()}.bak`;
        sim.backups = [backupPath, ...sim.backups].slice(0, 20);
      }
      const now = new Date().toISOString();
      const meta = {
        fileName: req.fileName,
        path: `saves/${key}`,
        modifiedTime: now,
        sizeBytes: req.bytes.byteLength,
      };
      sim.saves[key] = { ...meta, content: bytesToBase64(req.bytes) };
      saveWebSimFiles(sim);
      return { ...meta, backupPath };
    },
    async backupLocalSave(req) {
      const sim = loadWebSimFiles();
      const key = `${req.systemId}/${req.fileName}`;
      if (!sim.saves[key]) return { backupPath: null };
      const backupPath = `saves/${req.systemId}/${req.fileName}.${Date.now()}.bak`;
      sim.backups = [backupPath, ...sim.backups].slice(0, 20);
      saveWebSimFiles(sim);
      return { backupPath };
    },
    async launchEmulator(req) {
      const started = Date.now();
      emitLaunch({
        gameId: req.romPath,
        status: "running",
        message: "Executando em modo preview web...",
      });
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          cancelSimulatedRun = null;
          resolve();
        }, 2400);
        cancelSimulatedRun = () => {
          window.clearTimeout(timer);
          cancelSimulatedRun = null;
          resolve();
        };
      });
      emitLaunch({ gameId: req.romPath, status: "exited" });
      return {
        exitCode: 0,
        durationMs: Date.now() - started,
        simulated: true,
      };
    },
    async syncEmulatorConfig(req) {
      return { syncedFiles: req.configPatches.map((p) => p.relativePath) };
    },
    async openEmulatorAdvancedConfig() {
      return { opened: false, reason: "web-preview" };
    },
    stopSimulatedLaunch() {
      cancelSimulatedRun?.();
    },
    async openScreenScraperPortal(url = "https://www.screenscraper.fr/membreinscription.php") {
      return { opened: false, url };
    },
    async openExternalUrl() {
      return { opened: false };
    },
    async getScreenScraperStatus() {
      try {
        const res = await fetch("/api/screenscraper/status");
        if (!res.ok) return { configured: false };
        const data = (await res.json()) as { configured?: unknown } | null;
        return { configured: data?.configured === true };
      } catch {
        return { configured: false };
      }
    },
    onDownloadProgress(cb) {
      downloadListeners.add(cb);
      return () => downloadListeners.delete(cb);
    },
    onLaunchStatus(cb) {
      launchListeners.add(cb);
      return () => launchListeners.delete(cb);
    },
  };
}

let cachedWebBridge: DesktopBridge | null = null;

export function getDesktopBridge(): DesktopBridge {
  if (typeof window !== "undefined" && window.nexoDesktop) {
    return window.nexoDesktop;
  }
  if (!cachedWebBridge) {
    cachedWebBridge = createWebFallbackBridge();
  }
  return cachedWebBridge;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}
