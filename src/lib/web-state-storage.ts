const WEB_STATES_DB_NAME = "saudades-web-states-v1";
const WEB_STATES_DB_VERSION = 1;
const WEB_STATES_STORE = "states";

export interface StoredWebSaveState {
  gameId: string;
  systemId: string;
  bytes: Uint8Array;
  sizeBytes: number;
  updatedAt: string;
}

const memoryWebStates = new Map<string, StoredWebSaveState>();

function openStatesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(WEB_STATES_DB_NAME, WEB_STATES_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WEB_STATES_STORE)) {
        db.createObjectStore(WEB_STATES_STORE, { keyPath: "gameId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Erro ao abrir armazenamento de states."));
  });
}

export async function saveWebSaveState(
  gameId: string,
  systemId: string,
  bytes: Uint8Array,
  updatedAtOverride?: string,
): Promise<StoredWebSaveState> {
  const entry: StoredWebSaveState = {
    gameId,
    systemId,
    bytes,
    sizeBytes: bytes.byteLength,
    updatedAt: updatedAtOverride?.trim() || new Date().toISOString(),
  };
  memoryWebStates.set(gameId, entry);
  if (typeof indexedDB === "undefined") return entry;

  try {
    const db = await openStatesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_STATES_STORE, "readwrite");
      tx.objectStore(WEB_STATES_STORE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao gravar save state no IndexedDB."));
    });
    db.close();
  } catch {
    // Memory fallback remains populated.
  }
  return entry;
}

export async function loadWebSaveState(gameId: string): Promise<StoredWebSaveState | null> {
  const mem = memoryWebStates.get(gameId);
  if (mem) return mem;
  if (typeof indexedDB === "undefined") return null;

  try {
    const db = await openStatesDb();
    const res = await new Promise<StoredWebSaveState | null>((resolve, reject) => {
      const tx = db.transaction(WEB_STATES_STORE, "readonly");
      const req = tx.objectStore(WEB_STATES_STORE).get(gameId);
      req.onsuccess = () => resolve((req.result as StoredWebSaveState | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler save state do IndexedDB."));
    });
    db.close();
    if (res) memoryWebStates.set(gameId, res);
    return res;
  } catch {
    return null;
  }
}

export async function hasWebSaveState(gameId: string): Promise<boolean> {
  return (await loadWebSaveState(gameId)) !== null;
}

export async function clearWebSaveState(gameId: string): Promise<void> {
  memoryWebStates.delete(gameId);
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openStatesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_STATES_STORE, "readwrite");
      tx.objectStore(WEB_STATES_STORE).delete(gameId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao remover save state."));
    });
    db.close();
  } catch {
    // Ignore cleanup errors.
  }
}
