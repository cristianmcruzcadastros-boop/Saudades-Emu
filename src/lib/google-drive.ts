import { getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";

import {
  sanitizeActiveDatSystems,
  sanitizePreferencesForCloudSync,
  type CloudPreferencesPayload,
} from "@/lib/cloud-preferences";
import {
  normalizeControllerProfilesState,
  type ControllerProfilesState,
} from "@/lib/controller-mapping";
import {
  sanitizeGameForCloudSync,
  sanitizePreferredVariantsForCloudSync,
  sanitizeSeededSystemsForCloudSync,
  type DriveRomEntry,
  type Game,
} from "@/lib/library-core";

import { IS_DEMO_MODE } from "@/lib/demo-mode";

interface FirebaseWebConfig {
  apiKey?: string | undefined;
  authDomain?: string | undefined;
  projectId?: string | undefined;
  appId?: string | undefined;
  storageBucket?: string | undefined;
  messagingSenderId?: string | undefined;
  measurementId?: string | undefined;
}

const optionalFirebaseConfigModules = import.meta.glob<{ default: FirebaseWebConfig }>(
  "../../firebase-applet-config.json",
  { eager: true },
);

function resolveFirebaseConfig(): FirebaseOptions | null {
  const envApiKey = String(import.meta.env?.["VITE_FIREBASE_API_KEY"] ?? "").trim();
  const envAuthDomain = String(import.meta.env?.["VITE_FIREBASE_AUTH_DOMAIN"] ?? "").trim();
  const envProjectId = String(import.meta.env?.["VITE_FIREBASE_PROJECT_ID"] ?? "").trim();
  const envAppId = String(import.meta.env?.["VITE_FIREBASE_APP_ID"] ?? "").trim();

  if (envApiKey && envAuthDomain && envProjectId) {
    const options: FirebaseOptions = {
      apiKey: envApiKey,
      authDomain: envAuthDomain,
      projectId: envProjectId,
    };
    if (envAppId) options.appId = envAppId;
    return options;
  }

  const fileModule = Object.values(optionalFirebaseConfigModules)[0];
  const fileCfg = fileModule?.default;
  if (fileCfg?.apiKey && fileCfg?.authDomain && fileCfg?.projectId) {
    const options: FirebaseOptions = {
      apiKey: fileCfg.apiKey,
      authDomain: fileCfg.authDomain,
      projectId: fileCfg.projectId,
    };
    if (fileCfg.appId) options.appId = fileCfg.appId;
    if (fileCfg.storageBucket) options.storageBucket = fileCfg.storageBucket;
    if (fileCfg.messagingSenderId) options.messagingSenderId = fileCfg.messagingSenderId;
    if (fileCfg.measurementId) options.measurementId = fileCfg.measurementId;
    return options;
  }

  return null;
}

export const GOOGLE_DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"] as const;
export const LARGE_ROM_WARNING_BYTES = 100 * 1024 * 1024;

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const DEMO_STORAGE_KEY = "nexo-drive-demo-v1";

export type DriveConnectionMode = "disconnected" | "google" | "demo";

export interface DriveProfile {
  mode: DriveConnectionMode;
  email: string | null;
  displayName: string | null;
  hasToken: boolean;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  sizeBytes: number;
  modifiedTime: string;
  md5Checksum?: string | undefined;
  mimeType?: string | undefined;
}

export interface DriveLibraryPayload {
  version: 1;
  updatedAt: string;
  games: Game[];
  controllerProfiles?: ControllerProfilesState | undefined;
  preferences?: CloudPreferencesPayload | undefined;
  seededSystems?: string[] | undefined;
  preferredVariants?: Record<string, string> | undefined;
  activeDatSystems?: string[] | undefined;
}

export interface NexoDriveTree {
  rootId: string;
  romsId: string;
  biosId: string;
  savesId: string;
  coversId: string;
  configId: string;
  libraryFileId: string | null;
  libraryLocation?: "config" | "root" | null | undefined;
}

// Strict in-memory token cache (never persisted to localStorage or sessionStorage).
let memoryAccessToken: string | null = null;
let isSigningIn = false;
let currentMode: DriveConnectionMode = "disconnected";
let currentProfile: DriveProfile = {
  mode: "disconnected",
  email: null,
  displayName: null,
  hasToken: false,
};

const profileListeners = new Set<(profile: DriveProfile) => void>();

function notifyProfileListeners() {
  for (const cb of profileListeners) cb(currentProfile);
}

export function subscribeDriveProfile(cb: (profile: DriveProfile) => void): () => void {
  profileListeners.add(cb);
  cb(currentProfile);
  return () => profileListeners.delete(cb);
}

export function getDriveProfile(): DriveProfile {
  return currentProfile;
}

export function getGoogleDriveAccessToken(): string | null {
  return currentMode === "google" ? memoryAccessToken : null;
}

export function hasViteGoogleClientId(): boolean {
  const envId = import.meta.env?.["VITE_GOOGLE_CLIENT_ID"];
  return typeof envId === "string" && envId.trim().length > 0;
}

export function hasFirebaseOAuthConfig(): boolean {
  if (IS_DEMO_MODE) return false;
  return resolveFirebaseConfig() !== null;
}

function getFirebaseApp(): FirebaseApp {
  const existing = getApps()[0];
  if (existing) return existing;
  const cfg = resolveFirebaseConfig();
  if (!cfg) {
    throw new Error("Configuração Firebase OAuth não disponível neste ambiente.");
  }
  return initializeApp(cfg);
}

function createGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: "consent",
    include_granted_scopes: "true",
  });
  return provider;
}

export function initGoogleDriveAuth(onUpdate?: (profile: DriveProfile) => void): () => void {
  if (!hasFirebaseOAuthConfig()) {
    return () => {};
  }
  const app = getFirebaseApp();
  const auth = getAuth(app);
  return onAuthStateChanged(auth, (user: User | null) => {
    if (currentMode === "demo") {
      onUpdate?.(currentProfile);
      return;
    }
    if (user && memoryAccessToken) {
      currentMode = "google";
      currentProfile = {
        mode: "google",
        email: user.email,
        displayName: user.displayName,
        hasToken: true,
      };
    } else if (!isSigningIn && !user) {
      memoryAccessToken = null;
      currentMode = "disconnected";
      currentProfile = {
        mode: "disconnected",
        email: null,
        displayName: null,
        hasToken: false,
      };
    } else if (user && !memoryAccessToken && !isSigningIn) {
      // User session resumed without in-memory OAuth access token: require quick popup re-auth to call Drive API.
      currentMode = "disconnected";
      currentProfile = {
        mode: "disconnected",
        email: user.email,
        displayName: user.displayName,
        hasToken: false,
      };
    }
    notifyProfileListeners();
    onUpdate?.(currentProfile);
  });
}

interface GisTokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (res: { access_token?: string; error?: string }) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

async function signInWithViteGisClientId(clientId: string): Promise<DriveProfile> {
  if (typeof window === "undefined") {
    throw new Error("Autenticação indisponível fora do navegador.");
  }
  if (!window.google?.accounts?.oauth2) {
    await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]',
      );
      if (existing) {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error("Falha ao carregar GIS")), {
          once: true,
        });
        return;
      }
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () =>
        reject(new Error("Não foi possível carregar o Google Identity Services."));
      document.head.appendChild(script);
    });
  }

  const token = await new Promise<string>((resolve, reject) => {
    const client = window.google?.accounts?.oauth2?.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPES.join(" "),
      callback: (res) => {
        if (res.error || !res.access_token) {
          reject(new Error(res.error || "Permissão negada no Google Drive."));
          return;
        }
        resolve(res.access_token);
      },
    });
    if (!client) {
      reject(new Error("Cliente OAuth do Google indisponível."));
      return;
    }
    client.requestAccessToken({ prompt: "consent" });
  });

  memoryAccessToken = token;
  let email: string | null = null;
  let displayName: string | null = null;
  try {
    const aboutRes = await fetch(`${DRIVE_API}/about?fields=user(displayName,emailAddress)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (aboutRes.ok) {
      const about = (await aboutRes.json()) as {
        user?: { displayName?: string; emailAddress?: string };
      };
      email = about.user?.emailAddress ?? null;
      displayName = about.user?.displayName ?? null;
    }
  } catch {
    // Profile metadata is optional.
  }

  currentMode = "google";
  currentProfile = { mode: "google", email, displayName, hasToken: true };
  notifyProfileListeners();
  return currentProfile;
}

export async function signInWithGoogleDrive(): Promise<DriveProfile> {
  if (IS_DEMO_MODE) {
    return enableDemoDriveMode();
  }
  isSigningIn = true;
  try {
    const rawViteClientId = import.meta.env?.["VITE_GOOGLE_CLIENT_ID"];
    const viteClientId = typeof rawViteClientId === "string" ? rawViteClientId.trim() : "";
    if (hasFirebaseOAuthConfig()) {
      const app = getFirebaseApp();
      const auth = getAuth(app);
      const provider = createGoogleProvider();
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error("Não foi possível obter o token de acesso do Google Drive.");
      }
      memoryAccessToken = credential.accessToken;
      currentMode = "google";
      currentProfile = {
        mode: "google",
        email: result.user.email,
        displayName: result.user.displayName,
        hasToken: true,
      };
      notifyProfileListeners();
      return currentProfile;
    }

    if (viteClientId) {
      return await signInWithViteGisClientId(viteClientId);
    }

    throw new Error(
      "VITE_GOOGLE_CLIENT_ID não configurado. Use o Modo Demonstração Local para testar toda a sincronização.",
    );
  } finally {
    isSigningIn = false;
  }
}

export function enableDemoDriveMode(userEmail = "demo@saudades.local"): DriveProfile {
  memoryAccessToken = null;
  currentMode = "demo";
  currentProfile = {
    mode: "demo",
    email: userEmail,
    displayName: "Modo Demonstração Local",
    hasToken: true,
  };
  ensureDemoSeedData();
  notifyProfileListeners();
  return currentProfile;
}

export async function disconnectGoogleDrive(): Promise<void> {
  memoryAccessToken = null;
  const wasGoogle = currentMode === "google";
  currentMode = "disconnected";
  currentProfile = {
    mode: "disconnected",
    email: null,
    displayName: null,
    hasToken: false,
  };
  notifyProfileListeners();
  if (wasGoogle && hasFirebaseOAuthConfig()) {
    try {
      await signOut(getAuth(getFirebaseApp()));
    } catch {
      // Ignore sign-out cleanup failure.
    }
  }
}

// --- Demo / Simulation Local Drive Storage (Zero secrets, tests full flow offline/preview) ---

interface DemoDriveFile {
  id: string;
  folderPath: string;
  name: string;
  sizeBytes: number;
  modifiedTime: string;
  md5Checksum?: string | undefined;
  contentBase64: string;
}

interface DemoDriveState {
  files: Record<string, DemoDriveFile>;
  libraryJson: DriveLibraryPayload | null;
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  const capped = bytes.subarray(0, 65536);
  for (let i = 0; i < capped.length; i += 1) {
    bin += String.fromCharCode(capped[i]!);
  }
  return btoa(bin);
}

function decodeBase64(b64: string): Uint8Array {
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

function loadDemoDrive(): DemoDriveState {
  if (typeof window === "undefined") return { files: {}, libraryJson: null };
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return { files: {}, libraryJson: null };
    const parsed = JSON.parse(raw) as Partial<DemoDriveState>;
    return {
      files: parsed.files ?? {},
      libraryJson: parsed.libraryJson ?? null,
    };
  } catch {
    return { files: {}, libraryJson: null };
  }
}

function saveDemoDrive(state: DemoDriveState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues.
  }
}

function ensureDemoSeedData(): DemoDriveState {
  const cur = loadDemoDrive();
  if (Object.keys(cur.files).length > 0) return cur;

  const now = new Date().toISOString();
  const sampleText = (label: string) => encodeBase64(new TextEncoder().encode(label));

  const seeded: DemoDriveState = {
    libraryJson: cur.libraryJson,
    files: {
      "demo-rom-gba-minish": {
        id: "demo-rom-gba-minish",
        folderPath: "/SAUDADES/roms/gba",
        name: "The Legend of Zelda - The Minish Cap (USA).gba",
        sizeBytes: 16 * 1024 * 1024,
        modifiedTime: now,
        contentBase64: sampleText("SAUDADES-DEMO-ROM-MINISH-CAP"),
      },
      "demo-rom-snes-ct": {
        id: "demo-rom-snes-ct",
        folderPath: "/SAUDADES/roms/snes",
        name: "Chrono Trigger (USA).sfc",
        sizeBytes: 4 * 1024 * 1024,
        modifiedTime: now,
        contentBase64: sampleText("SAUDADES-DEMO-ROM-CHRONO-TRIGGER"),
      },
      "demo-bios-ps1": {
        id: "demo-bios-ps1",
        folderPath: "/SAUDADES/bios",
        name: "scph5501.bin",
        sizeBytes: 512 * 1024,
        modifiedTime: now,
        contentBase64: sampleText("SAUDADES-DEMO-BIOS-PS1"),
      },
      "demo-bios-ps2": {
        id: "demo-bios-ps2",
        folderPath: "/SAUDADES/bios",
        name: "scph39001.bin",
        sizeBytes: 4 * 1024 * 1024,
        modifiedTime: now,
        contentBase64: sampleText("SAUDADES-DEMO-BIOS-PS2"),
      },
    },
  };
  saveDemoDrive(seeded);
  return seeded;
}

/**
 * Helper for testing/demo: seeds or updates a demo cloud save entry inside
 * /SAUDADES/saves/<systemId>/<fileName> with a chosen timestamp.
 */
export function seedDemoDriveSave(
  systemId: string,
  fileName: string,
  modifiedTime: string,
  sizeBytes = 32768,
) {
  const state = ensureDemoSeedData();
  const safeName = sanitizeDriveFileName(fileName);
  const id = `demo-save-${systemId}-${safeName}`;
  state.files[id] = {
    id,
    folderPath: `/SAUDADES/saves/${systemId}`,
    name: safeName,
    sizeBytes,
    modifiedTime,
    contentBase64: encodeBase64(new TextEncoder().encode(`SAUDADES-DEMO-SAVE-${modifiedTime}`)),
  };
  saveDemoDrive(state);
}

// --- Real Google Drive API v3 Helpers ---

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function sanitizeDriveFileName(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "file";
  return base.replace(/\.\./g, "_").trim() || "file";
}

function getRequiredToken(): string {
  if (!memoryAccessToken) {
    throw new Error("Sessão Google Drive expirada ou não conectada. Reconecte nas Configurações.");
  }
  return memoryAccessToken;
}

function formatDriveApiError(status: number, bodyText: string, actionLabel: string): string {
  const lower = bodyText.toLowerCase();
  if (status === 403 && (lower.includes("storagequotaexceeded") || lower.includes("quota"))) {
    return "Espaço insuficiente no Google Drive (cota atingida). Libere espaço e tente novamente.";
  }
  if (status === 403) {
    return `Permissão insuficiente no Google Drive ao ${actionLabel}. Reconecte sua conta.`;
  }
  if (status === 404) {
    return "Arquivo ou pasta não encontrado no Google Drive.";
  }
  if (status === 429) {
    return "Muitas requisições ao Google Drive. Aguarde alguns segundos e tente novamente.";
  }
  if (status >= 500) {
    return `Google Drive indisponível no momento (${status}). Tente novamente.`;
  }
  return `Falha no Google Drive (${status}) ao ${actionLabel}.`;
}

async function driveJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getRequiredToken();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    memoryAccessToken = null;
    currentProfile = { ...currentProfile, hasToken: false, mode: "disconnected" };
    notifyProfileListeners();
    throw new Error("Token do Google Drive expirou. Clique em Conectar Google Drive novamente.");
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(formatDriveApiError(res.status, errText, "acessar arquivos"));
  }
  return (await res.json()) as T;
}

async function findFolder(name: string, parentId?: string): Promise<string | null> {
  const parentClause = parentId
    ? `'${escapeDriveQuery(parentId)}' in parents`
    : `'root' in parents`;
  const q = `name = '${escapeDriveQuery(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${parentClause}`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const data = await driveJson<{ files?: { id: string; name: string }[] }>(url);
  return data.files?.[0]?.id ?? null;
}

async function createFolder(name: string, parentId?: string): Promise<string> {
  const body: { name: string; mimeType: string; parents?: string[] } = {
    name,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) body.parents = [parentId];
  const created = await driveJson<{ id: string }>(`${DRIVE_API}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return created.id;
}

async function ensureFolder(name: string, parentId?: string): Promise<string> {
  const existing = await findFolder(name, parentId);
  if (existing) return existing;
  return createFolder(name, parentId);
}

async function listFilesInFolder(folderId: string): Promise<DriveFileMeta[]> {
  const q = `'${escapeDriveQuery(folderId)}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`;
  const out: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,size,md5Checksum,modifiedTime,mimeType)&pageSize=1000${tokenParam}`;
    const data = await driveJson<{
      nextPageToken?: string;
      files?: {
        id: string;
        name: string;
        size?: string;
        md5Checksum?: string;
        modifiedTime?: string;
        mimeType?: string;
      }[];
    }>(url);
    for (const f of data.files ?? []) {
      out.push({
        id: f.id,
        name: f.name,
        sizeBytes: Number(f.size ?? "0") || 0,
        modifiedTime: f.modifiedTime ?? new Date().toISOString(),
        md5Checksum: f.md5Checksum,
        mimeType: f.mimeType,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return out;
}

async function listSubfolders(parentId: string): Promise<{ id: string; name: string }[]> {
  const q = `'${escapeDriveQuery(parentId)}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const out: { id: string; name: string }[] = [];
  let pageToken: string | undefined;

  do {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name)&pageSize=500${tokenParam}`;
    const data = await driveJson<{
      nextPageToken?: string;
      files?: { id: string; name: string }[];
    }>(url);
    out.push(...(data.files ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);

  return out;
}

let cachedTree: NexoDriveTree | null = null;
let cachedTreeKey = "";
let activeCustomRootPath: string | null = null;

export function clearDriveFolderCache() {
  cachedTree = null;
  cachedTreeKey = "";
}

function parseCustomDriveSegments(rawPath: string | null | undefined): string[] {
  if (!rawPath) return [];
  return rawPath
    .split(/[\\/]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function resolveFolderByPath(segments: string[]): Promise<string | null> {
  let parentId: string | undefined;
  for (const seg of segments) {
    const nextId = await findFolder(seg, parentId);
    if (!nextId) return null;
    parentId = nextId;
  }
  return parentId ?? null;
}

async function ensureFolderByPath(segments: string[]): Promise<string> {
  let parentId: string | undefined;
  for (const seg of segments) {
    parentId = await ensureFolder(seg, parentId);
  }
  return parentId!;
}

export async function ensureNexoDriveTree(customRootPath?: string | null): Promise<NexoDriveTree> {
  if (customRootPath !== undefined) {
    activeCustomRootPath = customRootPath?.trim() ? customRootPath.trim() : null;
  }
  if (currentMode === "demo") {
    ensureDemoSeedData();
    return {
      rootId: "demo-nexo",
      romsId: "demo-roms",
      biosId: "demo-bios",
      savesId: "demo-saves",
      coversId: "demo-covers",
      configId: "demo-config",
      libraryFileId: "demo-library-json",
      libraryLocation: "config",
    };
  }

  const effectivePath = customRootPath !== undefined ? activeCustomRootPath : activeCustomRootPath;
  const normalizedCustom = parseCustomDriveSegments(effectivePath).join("/");
  if (cachedTree && cachedTreeKey === normalizedCustom) return cachedTree;

  let rootId: string;
  if (normalizedCustom) {
    const segs = parseCustomDriveSegments(effectivePath);
    // Support either pointing to the root folder (e.g. "SAUDADES" or "Meus Jogos")
    // or directly to a "roms" folder (e.g. "Meus Jogos/roms").
    const lastSeg = segs[segs.length - 1]?.toLowerCase();
    if (lastSeg === "roms" && segs.length > 1) {
      const parentRoot =
        (await resolveFolderByPath(segs.slice(0, -1))) ??
        (await ensureFolderByPath(segs.slice(0, -1)));
      rootId = parentRoot;
    } else {
      rootId = (await resolveFolderByPath(segs)) ?? (await ensureFolderByPath(segs));
    }
  } else {
    // Preserve existing /NEXO/ folder on Google Drive if accessible under drive.file.
    const saudadesRoot = await findFolder("SAUDADES");
    const legacyNexoRoot = saudadesRoot ? null : await findFolder("NEXO");
    rootId = saudadesRoot ?? legacyNexoRoot ?? (await createFolder("SAUDADES"));
  }

  const [romsId, biosId, savesId, coversId, configId] = await Promise.all([
    ensureFolder("roms", rootId),
    ensureFolder("bios", rootId),
    ensureFolder("saves", rootId),
    ensureFolder("covers", rootId),
    ensureFolder("config", rootId),
  ]);

  // Prefer library.json inside /SAUDADES/config/, keeping read fallback for legacy root copy.
  const configFiles = await listFilesInFolder(configId);
  const configLibFile = configFiles.find((f) => f.name === "library.json");
  let libraryFileId: string | null = configLibFile?.id ?? null;
  let libraryLocation: "config" | "root" | null = configLibFile ? "config" : null;

  if (!libraryFileId) {
    const rootFiles = await listFilesInFolder(rootId);
    const rootLibFile = rootFiles.find((f) => f.name === "library.json");
    if (rootLibFile) {
      libraryFileId = rootLibFile.id;
      libraryLocation = "root";
    }
  }

  cachedTree = {
    rootId,
    romsId,
    biosId,
    savesId,
    coversId,
    configId,
    libraryFileId,
    libraryLocation,
  };
  cachedTreeKey = normalizedCustom;
  return cachedTree;
}

export async function readCloudLibraryJson(): Promise<DriveLibraryPayload | null> {
  if (currentMode === "demo") {
    return ensureDemoSeedData().libraryJson;
  }

  const tree = await ensureNexoDriveTree();
  if (!tree.libraryFileId) return null;

  const bytes = await downloadDriveFileBytes(tree.libraryFileId);
  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text) as Partial<DriveLibraryPayload>;
    if (!Array.isArray(parsed.games)) return null;
    return {
      version: 1,
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      games: parsed.games,
      ...(parsed.controllerProfiles
        ? { controllerProfiles: normalizeControllerProfilesState(parsed.controllerProfiles) }
        : {}),
      ...(parsed.preferences
        ? {
            preferences: sanitizePreferencesForCloudSync({
              updatedAt: parsed.preferences.updatedAt,
              favoriteSystemIds: parsed.preferences.favoriteSystemIds,
              recentSystemIds: parsed.preferences.recentSystemIds,
              settings: parsed.preferences as unknown as Record<string, unknown>,
            }),
          }
        : {}),
      ...(Array.isArray(parsed.seededSystems)
        ? { seededSystems: sanitizeSeededSystemsForCloudSync(parsed.seededSystems) }
        : {}),
      ...(parsed.preferredVariants
        ? { preferredVariants: sanitizePreferredVariantsForCloudSync(parsed.preferredVariants) }
        : {}),
      ...(Array.isArray(parsed.activeDatSystems)
        ? { activeDatSystems: sanitizeActiveDatSystems(parsed.activeDatSystems) }
        : {}),
    };
  } catch {
    return null;
  }
}

export interface WriteCloudLibraryExtras {
  preferences?: CloudPreferencesPayload | undefined;
  seededSystems?: string[] | undefined;
  preferredVariants?: Record<string, string> | undefined;
  activeDatSystems?: string[] | undefined;
}

export async function writeCloudLibraryJson(
  games: Game[],
  controllerProfiles?: ControllerProfilesState,
  extras?: WriteCloudLibraryExtras,
): Promise<void> {
  const sanitizedGames = games.map(sanitizeGameForCloudSync);
  const sanitizedPrefs = extras?.preferences
    ? sanitizePreferencesForCloudSync({
        updatedAt: extras.preferences.updatedAt || new Date().toISOString(),
        favoriteSystemIds: extras.preferences.favoriteSystemIds,
        recentSystemIds: extras.preferences.recentSystemIds,
        settings: extras.preferences as unknown as Record<string, unknown>,
      })
    : undefined;
  const sanitizedSeeded = extras?.seededSystems
    ? sanitizeSeededSystemsForCloudSync(extras.seededSystems)
    : undefined;
  const sanitizedVariants = extras?.preferredVariants
    ? sanitizePreferredVariantsForCloudSync(extras.preferredVariants)
    : undefined;
  const sanitizedActiveDat = extras?.activeDatSystems
    ? sanitizeActiveDatSystems(extras.activeDatSystems)
    : undefined;

  const payload: DriveLibraryPayload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    games: sanitizedGames,
    ...(controllerProfiles ? { controllerProfiles } : {}),
    ...(sanitizedPrefs ? { preferences: sanitizedPrefs } : {}),
    ...(sanitizedSeeded ? { seededSystems: sanitizedSeeded } : {}),
    ...(sanitizedVariants && Object.keys(sanitizedVariants).length > 0
      ? { preferredVariants: sanitizedVariants }
      : {}),
    ...(sanitizedActiveDat && sanitizedActiveDat.length > 0
      ? { activeDatSystems: sanitizedActiveDat }
      : {}),
  };

  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    state.libraryJson = payload;
    saveDemoDrive(state);
    return;
  }

  const tree = await ensureNexoDriveTree();
  const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
  const existingConfigLibId =
    tree.libraryLocation === "config" && tree.libraryFileId ? tree.libraryFileId : undefined;
  const uploaded = await uploadBytesToDriveFolder(
    tree.configId,
    "library.json",
    bytes,
    "application/json",
    existingConfigLibId,
  );
  tree.libraryFileId = uploaded.id;
  tree.libraryLocation = "config";
}

/**
 * Indexes ROM/ISO files on Google Drive by reading ONLY file metadata
 * (id, name, size, md5Checksum, modifiedTime). Strictly NEVER downloads ROM bytes.
 */
export async function scanAllDriveRoms(customRootPath?: string | null): Promise<DriveRomEntry[]> {
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    const out: DriveRomEntry[] = [];
    for (const file of Object.values(state.files)) {
      const m = /^\/(?:SAUDADES|NEXO)\/roms\/([^/]+)$/.exec(file.folderPath);
      if (!m?.[1]) continue;
      out.push({
        systemId: m[1],
        driveFileId: file.id,
        fileName: file.name,
        sizeBytes: file.sizeBytes,
        md5Checksum: file.md5Checksum,
        modifiedTime: file.modifiedTime,
      });
    }
    return out;
  }

  const tree = await ensureNexoDriveTree(customRootPath);
  const sysFolders = await listSubfolders(tree.romsId);
  const out: DriveRomEntry[] = [];
  for (const folder of sysFolders) {
    const files = await listFilesInFolder(folder.id);
    for (const f of files) {
      out.push({
        systemId: folder.name,
        driveFileId: f.id,
        fileName: f.name,
        sizeBytes: f.sizeBytes,
        md5Checksum: f.md5Checksum,
        modifiedTime: f.modifiedTime,
      });
    }
  }
  return out;
}

export async function listDriveBiosFiles(biosFolderId?: string): Promise<DriveFileMeta[]> {
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    const allFiles = Object.values(state.files);
    if (biosFolderId) {
      const subFiles = allFiles
        .filter(
          (f) =>
            f.folderPath === `/SAUDADES/bios/${biosFolderId}` ||
            f.folderPath === `/NEXO/bios/${biosFolderId}`,
        )
        .map((f) => ({
          id: f.id,
          name: f.name,
          sizeBytes: f.sizeBytes,
          modifiedTime: f.modifiedTime,
        }));
      if (subFiles.length > 0) return subFiles;
    }
    return allFiles
      .filter((f) => f.folderPath === "/SAUDADES/bios" || f.folderPath === "/NEXO/bios")
      .map((f) => ({
        id: f.id,
        name: f.name,
        sizeBytes: f.sizeBytes,
        modifiedTime: f.modifiedTime,
      }));
  }

  const tree = await ensureNexoDriveTree();
  if (biosFolderId) {
    const subFolderId = await findFolder(biosFolderId, tree.biosId);
    if (subFolderId) {
      const subFiles = await listFilesInFolder(subFolderId);
      if (subFiles.length > 0) return subFiles;
    }
  }
  return listFilesInFolder(tree.biosId);
}

export async function listDriveSystemSaves(systemId: string): Promise<DriveFileMeta[]> {
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    return Object.values(state.files)
      .filter(
        (f) =>
          f.folderPath === `/SAUDADES/saves/${systemId}` ||
          f.folderPath === `/NEXO/saves/${systemId}`,
      )
      .map((f) => ({
        id: f.id,
        name: f.name,
        sizeBytes: f.sizeBytes,
        modifiedTime: f.modifiedTime,
      }));
  }

  const tree = await ensureNexoDriveTree();
  const sysSaveFolder = await findFolder(systemId, tree.savesId);
  if (!sysSaveFolder) return [];
  return listFilesInFolder(sysSaveFolder);
}

export interface UploadRomOptions {
  signal?: AbortSignal | undefined;
  force?: boolean | undefined;
  expectedMd5?: string | undefined;
}

export async function uploadRomToDrive(
  systemId: string,
  fileName: string,
  bytes: Uint8Array,
  onProgress?: (pct: number, sentBytes: number, totalBytes: number) => void,
  options?: UploadRomOptions,
): Promise<DriveFileMeta & { skippedDuplicate?: boolean | undefined }> {
  const safeName = sanitizeDriveFileName(fileName);
  if (options?.signal?.aborted) {
    throw new DOMException("Envio cancelado pelo usuário.", "AbortError");
  }
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    const id = `demo-rom-${systemId}-${safeName}`;
    const existing = state.files[id];
    if (
      existing &&
      !options?.force &&
      (existing.sizeBytes === bytes.byteLength ||
        (options?.expectedMd5 &&
          existing.md5Checksum?.toLowerCase() === options.expectedMd5.toLowerCase()))
    ) {
      onProgress?.(100, existing.sizeBytes, existing.sizeBytes);
      return {
        id: existing.id,
        name: existing.name,
        sizeBytes: existing.sizeBytes,
        modifiedTime: existing.modifiedTime,
        md5Checksum: existing.md5Checksum,
        skippedDuplicate: true,
      };
    }
    const total = bytes.byteLength || 1024 * 1024;
    for (const pct of [25, 65, 95]) {
      if (options?.signal?.aborted) {
        throw new DOMException("Envio cancelado pelo usuário.", "AbortError");
      }
      await new Promise((r) => setTimeout(r, 90));
      onProgress?.(pct, Math.round((total * pct) / 100), total);
    }
    const modifiedTime = new Date().toISOString();
    state.files[id] = {
      id,
      folderPath: `/SAUDADES/roms/${systemId}`,
      name: safeName,
      sizeBytes: bytes.byteLength,
      modifiedTime,
      md5Checksum: options?.expectedMd5,
      contentBase64: encodeBase64(bytes),
    };
    saveDemoDrive(state);
    onProgress?.(100, total, total);
    return {
      id,
      name: safeName,
      sizeBytes: bytes.byteLength,
      modifiedTime,
      md5Checksum: options?.expectedMd5,
    };
  }

  const tree = await ensureNexoDriveTree();
  const sysFolder = await ensureFolder(systemId, tree.romsId);
  const existingFiles = await listFilesInFolder(sysFolder);
  const expectedMd5Lower = options?.expectedMd5?.toLowerCase();
  const duplicate = existingFiles.find(
    (f) =>
      (expectedMd5Lower && f.md5Checksum?.toLowerCase() === expectedMd5Lower) ||
      (f.name.toLowerCase() === safeName.toLowerCase() && f.sizeBytes === bytes.byteLength),
  );
  if (duplicate && !options?.force) {
    onProgress?.(100, duplicate.sizeBytes, duplicate.sizeBytes);
    return { ...duplicate, skippedDuplicate: true };
  }
  const existingByName = existingFiles.find((f) => f.name.toLowerCase() === safeName.toLowerCase());
  return uploadBytesToDriveFolder(
    sysFolder,
    safeName,
    bytes,
    "application/octet-stream",
    existingByName?.id,
    onProgress,
    options?.signal,
  );
}

export async function uploadSaveToDrive(
  systemId: string,
  fileName: string,
  bytes: Uint8Array,
  existingFileId?: string,
): Promise<DriveFileMeta> {
  const safeName = sanitizeDriveFileName(fileName);
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    const id = existingFileId || `demo-save-${systemId}-${safeName}`;
    const modifiedTime = new Date().toISOString();
    state.files[id] = {
      id,
      folderPath: `/SAUDADES/saves/${systemId}`,
      name: safeName,
      sizeBytes: bytes.byteLength,
      modifiedTime,
      contentBase64: encodeBase64(bytes),
    };
    saveDemoDrive(state);
    return { id, name: safeName, sizeBytes: bytes.byteLength, modifiedTime };
  }

  const tree = await ensureNexoDriveTree();
  const sysFolder = await ensureFolder(systemId, tree.savesId);
  let targetId = existingFileId;
  if (!targetId) {
    const existing = (await listFilesInFolder(sysFolder)).find((f) => f.name === safeName);
    targetId = existing?.id;
  }
  return uploadBytesToDriveFolder(sysFolder, safeName, bytes, "application/octet-stream", targetId);
}

export async function downloadDriveFileBytes(
  fileId: string,
  onProgress?: (pct: number, receivedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw new DOMException("Download cancelado pelo usuário.", "AbortError");
  }
  if (currentMode === "demo") {
    const state = ensureDemoSeedData();
    const rec = state.files[fileId];
    if (!rec) throw new Error("Arquivo de demonstração não encontrado no Drive.");
    const total = rec.sizeBytes || 1024;
    for (const pct of [30, 70]) {
      if (signal?.aborted) {
        throw new DOMException("Download cancelado pelo usuário.", "AbortError");
      }
      await new Promise((r) => setTimeout(r, 90));
      onProgress?.(pct, Math.round((total * pct) / 100), total);
    }
    onProgress?.(100, total, total);
    return decodeBase64(rec.contentBase64);
  }

  const token = getRequiredToken();
  const url = `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    ...(signal ? { signal } : {}),
  });
  if (res.status === 401) {
    memoryAccessToken = null;
    currentProfile = { ...currentProfile, hasToken: false, mode: "disconnected" };
    notifyProfileListeners();
    throw new Error("Token do Google Drive expirou. Reconecte sua conta e tente novamente.");
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(formatDriveApiError(res.status, errText, "baixar arquivo"));
  }

  const totalBytes = Number(res.headers.get("content-length") ?? "0") || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(100, buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      receivedBytes += value.byteLength;
      const pct =
        totalBytes > 0 ? Math.min(98, Math.round((receivedBytes / totalBytes) * 100)) : 50;
      onProgress?.(pct, receivedBytes, totalBytes || receivedBytes);
    }
  }

  const merged = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress?.(100, receivedBytes, totalBytes || receivedBytes);
  return merged;
}

async function uploadBytesToDriveFolder(
  folderId: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType: string,
  existingFileId?: string,
  onProgress?: (pct: number, sentBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<DriveFileMeta> {
  const token = getRequiredToken();
  const metadata = existingFileId ? { name: fileName } : { name: fileName, parents: [folderId] };
  const boundary = `nexo_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const delimiter = `--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const metaPart = `${delimiter}Content-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`;
  const mediaHeader = `${delimiter}Content-Type: ${mimeType}\r\n\r\n`;

  const enc = new TextEncoder();
  const headBytes = enc.encode(metaPart + mediaHeader);
  const tailBytes = enc.encode(closeDelimiter);
  const bodyBuffer = new ArrayBuffer(
    headBytes.byteLength + bytes.byteLength + tailBytes.byteLength,
  );
  const bodyBytes = new Uint8Array(bodyBuffer);
  bodyBytes.set(headBytes, 0);
  bodyBytes.set(bytes, headBytes.byteLength);
  bodyBytes.set(tailBytes, headBytes.byteLength + bytes.byteLength);

  const method = existingFileId ? "PATCH" : "POST";
  const uploadUrl = existingFileId
    ? `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,size,md5Checksum,modifiedTime`
    : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,size,md5Checksum,modifiedTime`;

  const res = await new Promise<{
    id: string;
    name: string;
    size?: string;
    md5Checksum?: string;
    modifiedTime?: string;
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("Envio cancelado pelo usuário.", "AbortError"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const cleanup = () => signal?.removeEventListener("abort", onAbort);

    xhr.open(method, uploadUrl);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", `multipart/related; boundary=${boundary}`);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress?.(pct, ev.loaded, ev.total);
      }
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(
            JSON.parse(xhr.responseText) as {
              id: string;
              name: string;
              size?: string;
              md5Checksum?: string;
              modifiedTime?: string;
            },
          );
        } catch (err) {
          reject(err);
        }
      } else {
        reject(
          new Error(formatDriveApiError(xhr.status, xhr.responseText ?? "", "enviar arquivo")),
        );
      }
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Envio cancelado pelo usuário.", "AbortError"));
    };
    xhr.onerror = () => {
      cleanup();
      reject(
        new Error("Erro de rede ao enviar arquivo para o Google Drive. Verifique sua conexão."),
      );
    };
    xhr.send(new Blob([bodyBuffer]));
  });

  onProgress?.(100, bytes.byteLength, bytes.byteLength);
  return {
    id: res.id,
    name: res.name,
    sizeBytes: Number(res.size ?? bytes.byteLength) || bytes.byteLength,
    modifiedTime: res.modifiedTime ?? new Date().toISOString(),
    md5Checksum: res.md5Checksum,
  };
}
