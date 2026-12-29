import { getDatSource, type DatStandard, type VerifiedSource } from "@/data/dat-sources";
import {
  apply1G1R,
  buildDatIndexes,
  cleanGameDisplayTitle,
  parseDatContent,
  type DatGameEntry,
  type DatIndexes,
} from "@/lib/dat-parser";

export const DAT_DB_NAME = "nexo-dat-catalogs-v2";
export const DAT_DB_VERSION = 2;
const LEGACY_DB_NAMES = ["nexo-dat-catalogs-v1"];
const STORE_NAME = "catalogs";

export interface StoredDatCatalog {
  systemId: string;
  standard: DatStandard;
  verifiedSource: VerifiedSource;
  catalogName: string;
  fileName: string;
  sourceUrl?: string | undefined;
  version?: string | undefined;
  updatedAt: string;
  entryCount: number;
  isManualImport: boolean;
  entries: DatGameEntry[];
}

export type DatCatalogSummary = Omit<StoredDatCatalog, "entries">;

const memoryFallback = new Map<string, StoredDatCatalog>();
const indexCache = new Map<string, { updatedAt: string; indexes: DatIndexes }>();
let legacyPurged = false;

function normalizeLoadedCatalog(catalog: StoredDatCatalog): StoredDatCatalog {
  let changed = false;
  const entries = catalog.entries.map((entry) => {
    const cleanBase = cleanGameDisplayTitle(entry.baseTitle || entry.description || entry.name);
    if (entry.baseTitle !== cleanBase) {
      changed = true;
      return { ...entry, baseTitle: cleanBase };
    }
    return entry;
  });
  return changed ? { ...catalog, entries } : catalog;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

export function purgeLegacyDatDatabases(): void {
  if (legacyPurged || !hasIndexedDb()) return;
  legacyPurged = true;
  for (const legacyName of LEGACY_DB_NAMES) {
    try {
      indexedDB.deleteDatabase(legacyName);
    } catch {
      // Ignore deletion errors in restricted environments.
    }
  }
}

function openDatDb(): Promise<IDBDatabase> {
  purgeLegacyDatDatabases();
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DAT_DB_NAME, DAT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(STORE_NAME)) {
        db.deleteObjectStore(STORE_NAME);
      }
      db.createObjectStore(STORE_NAME, { keyPath: "systemId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Erro ao abrir IndexedDB de catálogos .dat."));
  });
}

export function getOrBuildDatIndexes(catalog: StoredDatCatalog): DatIndexes {
  const cached = indexCache.get(catalog.systemId);
  if (cached && cached.updatedAt === catalog.updatedAt) {
    return cached.indexes;
  }
  const indexes = buildDatIndexes(catalog.entries);
  indexCache.set(catalog.systemId, { updatedAt: catalog.updatedAt, indexes });
  return indexes;
}

export function toCatalogSummary(catalog: StoredDatCatalog): DatCatalogSummary {
  return {
    systemId: catalog.systemId,
    standard: catalog.standard,
    verifiedSource: catalog.verifiedSource,
    catalogName: catalog.catalogName,
    fileName: catalog.fileName,
    sourceUrl: catalog.sourceUrl,
    version: catalog.version,
    updatedAt: catalog.updatedAt,
    entryCount: catalog.entryCount,
    isManualImport: catalog.isManualImport,
  };
}

export async function getCachedDatCatalog(systemId: string): Promise<StoredDatCatalog | null> {
  if (memoryFallback.has(systemId)) {
    const mem = memoryFallback.get(systemId);
    return mem ? normalizeLoadedCatalog(mem) : null;
  }
  if (!hasIndexedDb()) return null;

  try {
    const db = await openDatDb();
    return await new Promise<StoredDatCatalog | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(systemId);
      req.onsuccess = () => {
        const raw = req.result as StoredDatCatalog | undefined;
        const res = raw ? normalizeLoadedCatalog(raw) : null;
        if (res) memoryFallback.set(systemId, res);
        resolve(res);
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler catálogo .dat."));
      tx.oncomplete = () => db.close();
    });
  } catch {
    const mem = memoryFallback.get(systemId);
    return mem ? normalizeLoadedCatalog(mem) : null;
  }
}

export async function saveDatCatalog(catalog: StoredDatCatalog): Promise<void> {
  memoryFallback.set(catalog.systemId, catalog);
  indexCache.delete(catalog.systemId);
  if (!hasIndexedDb()) return;

  const db = await openDatDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(catalog);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Falha ao salvar catálogo .dat."));
    tx.oncomplete = () => db.close();
  });
}

export async function listCachedDatSummaries(): Promise<DatCatalogSummary[]> {
  if (!hasIndexedDb()) {
    return [...memoryFallback.values()].map(toCatalogSummary);
  }

  try {
    const db = await openDatDb();
    return await new Promise<DatCatalogSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const summaries: DatCatalogSummary[] = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(summaries);
          return;
        }
        const val = cursor.value as StoredDatCatalog;
        summaries.push(toCatalogSummary(val));
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao listar catálogos .dat."));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [...memoryFallback.values()].map(toCatalogSummary);
  }
}

export async function clearDatCatalogCache(systemId?: string): Promise<void> {
  if (systemId) {
    memoryFallback.delete(systemId);
    indexCache.delete(systemId);
  } else {
    memoryFallback.clear();
    indexCache.clear();
  }

  if (!hasIndexedDb()) return;
  const db = await openDatDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = systemId ? store.delete(systemId) : store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Falha ao limpar cache .dat."));
    tx.oncomplete = () => db.close();
  });
}

export async function fetchOfficialDatPreview(systemId: string): Promise<StoredDatCatalog> {
  const spec = getDatSource(systemId);
  if (!spec) {
    throw new Error(`Console "${systemId}" não possui mapeamento de .dat configurado.`);
  }

  const candidateUrls = [spec.primaryUrl, ...spec.fallbackUrls].filter((u): u is string =>
    Boolean(u),
  );
  if (candidateUrls.length === 0) {
    throw new Error(spec.notes ?? "Este console exige importação manual do arquivo .dat oficial.");
  }

  let lastStatus = 0;
  let lastError: unknown = null;

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        lastStatus = res.status;
        continue;
      }
      const raw = await res.text();
      const parsed = parseDatContent(raw);
      if (parsed.entries.length === 0) {
        continue;
      }

      return {
        systemId,
        standard: spec.standard,
        verifiedSource: spec.verifiedSource,
        catalogName: parsed.header.name || spec.catalogName,
        fileName: decodeURIComponent(url.split("/").pop() || `${spec.catalogName}.dat`),
        sourceUrl: url,
        version: parsed.header.version || parsed.header.date,
        updatedAt: new Date().toISOString(),
        entryCount: parsed.entries.length,
        isManualImport: false,
        entries: parsed.entries,
      };
    } catch (err) {
      lastError = err;
    }
  }

  const hint =
    spec.notes ?? "Importe manualmente o arquivo .dat XML baixado do Dat-o-Matic ou Redump.";
  throw new Error(
    `Não foi possível baixar o .dat oficial (${lastStatus || String(lastError ?? "sem resposta")}). ${hint}`,
  );
}

export async function parseManualDatPreview(
  systemId: string,
  file: { name: string; text: () => Promise<string> },
): Promise<StoredDatCatalog> {
  const raw = await file.text();
  const parsed = parseDatContent(raw);
  if (parsed.entries.length === 0) {
    throw new Error("Nenhum jogo válido encontrado neste arquivo .dat / XML.");
  }

  const spec = getDatSource(systemId);
  return {
    systemId,
    standard: spec?.standard ?? "no-intro",
    verifiedSource: spec?.verifiedSource ?? "custom-dat",
    catalogName: parsed.header.name || spec?.catalogName || file.name.replace(/\.[^.]+$/, ""),
    fileName: file.name,
    version: parsed.header.version || parsed.header.date,
    updatedAt: new Date().toISOString(),
    entryCount: parsed.entries.length,
    isManualImport: true,
    entries: parsed.entries,
  };
}

export async function commitPreparedDatCatalog(
  prepared: StoredDatCatalog,
  selectedEntries?: DatGameEntry[],
): Promise<StoredDatCatalog> {
  const rawEntries = selectedEntries ?? prepared.entries;
  const entries = apply1G1R(rawEntries);
  const catalog: StoredDatCatalog = {
    ...prepared,
    updatedAt: new Date().toISOString(),
    entryCount: entries.length,
    entries,
  };
  await saveDatCatalog(catalog);
  return catalog;
}

export async function fetchOfficialDatCatalog(systemId: string): Promise<StoredDatCatalog> {
  const preview = await fetchOfficialDatPreview(systemId);
  return commitPreparedDatCatalog(preview);
}

export async function importManualDatFile(
  systemId: string,
  file: { name: string; text: () => Promise<string> },
): Promise<StoredDatCatalog> {
  const preview = await parseManualDatPreview(systemId, file);
  return commitPreparedDatCatalog(preview);
}
