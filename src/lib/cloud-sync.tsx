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
import { toast } from "sonner";

import { getEmulatorForSystem, systemNeedsBios } from "@/data/emulators";
import { buildLibretroArtUrls } from "@/data/seed-art";
import { IS_DEMO_MODE } from "@/lib/demo-mode";
import {
  getBiosFolderId,
  getRomFolderId,
  getSaveFolderId,
  systemsSharingRomFolder,
} from "@/data/systems";
import {
  getAgentSaveMeta,
  loadStoredAgentPairing,
  readAgentSaveBytes,
  removeAgentCachedRom,
  writeAgentSaveBytes,
} from "@/lib/agent-client";
import {
  mergeCloudPreferencesPayload,
  sanitizeActiveDatSystems,
  sanitizePreferencesForCloudSync,
  type CloudPreferencesPayload,
} from "@/lib/cloud-preferences";
import { mergeControllerProfilesStates } from "@/lib/controller-mapping";
import { canAutoFetchOfficialDat, useOptionalDatCatalog } from "@/lib/dat-catalog";
import type { DatGameEntry } from "@/lib/dat-parser";
import { getCachedDatCatalog, listCachedDatSummaries } from "@/lib/dat-storage";
import { getDesktopBridge, isQuotaExceededError, RomCacheQuotaError } from "@/lib/desktop-bridge";
import {
  clearDriveFolderCache,
  disconnectGoogleDrive,
  downloadDriveFileBytes,
  enableDemoDriveMode,
  ensureNexoDriveTree,
  getDriveProfile,
  hasFirebaseOAuthConfig,
  hasViteGoogleClientId,
  initGoogleDriveAuth,
  listDriveBiosFiles,
  listDriveSystemSaves,
  readCloudLibraryJson,
  scanAllDriveRoms,
  signInWithGoogleDrive,
  subscribeDriveProfile,
  uploadRomToDrive,
  uploadSaveToDrive,
  writeCloudLibraryJson,
  type DriveFileMeta,
  type DriveProfile,
} from "@/lib/google-drive";
import { useLibrary } from "@/lib/library";
import {
  compareSaveVersions,
  fileBaseName,
  hasLocalRomCopy,
  isPcFilesystemPath,
  mergeCloudLibraryMetadata,
  mergeDriveRomsIntoLibrary,
  mergePreferredVariants,
  mergeSeededSystems,
  sanitizeGameForCloudSync,
  sanitizePreferredVariantsForCloudSync,
  sanitizeSeededSystemsForCloudSync,
  saveFileNameForGame,
  saveStateFileNameForGame,
  type Game,
  type SaveComparisonResult,
  type SaveConflictPolicy,
  type SaveVersionInfo,
} from "@/lib/library-core";
import { seedEnricherCacheFromGames } from "@/lib/media-enricher";
import { usePreferences } from "@/lib/preferences";
import { isCompatibleRomFileName } from "@/lib/rom-folder-scan";
import { loadWebSaveState, saveWebSaveState } from "@/lib/web-state-storage";

const PENDING_SAVES_KEY = "nexo-pending-saves-v1";

interface PendingSaveEntry {
  gameId: string;
  systemId: string;
  saveFolderId?: string | undefined;
  fileName: string;
  queuedAt: string;
}

export interface SaveConflictRequest {
  game: Game;
  comparison: SaveComparisonResult;
  driveFileMeta: DriveFileMeta | null;
  kind?: "save" | "state" | undefined;
}

export interface WebStateRestoreResult {
  bytes: Uint8Array;
  source: "local" | "drive";
  updatedAt: string;
}

export type SaveConflictDecision = {
  action: "update-with-newest" | "keep-current";
  dontAskAgain: boolean;
};

export interface RomUploadQueueError {
  gameId: string;
  title: string;
  message: string;
}

export interface RomUploadQueueState {
  active: boolean;
  total: number;
  completed: number;
  skipped: number;
  failed: number;
  currentGameId: string | null;
  currentTitle: string | null;
  currentPct: number;
  currentSentBytes: number;
  currentTotalBytes: number;
  cancelled: boolean;
  errors: RomUploadQueueError[];
}

export const INITIAL_ROM_UPLOAD_QUEUE: RomUploadQueueState = {
  active: false,
  total: 0,
  completed: 0,
  skipped: 0,
  failed: 0,
  currentGameId: null,
  currentTitle: null,
  currentPct: 0,
  currentSentBytes: 0,
  currentTotalBytes: 0,
  cancelled: false,
  errors: [],
};

export interface UploadGameRomOptions {
  signal?: AbortSignal | undefined;
  force?: boolean | undefined;
  gameId?: string | undefined;
  expectedMd5?: string | undefined;
}

interface CloudSyncValue {
  profile: DriveProfile;
  isConnected: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingSavesCount: number;
  hasViteClientId: boolean;
  hasFirebaseOAuth: boolean;
  activeConflict: SaveConflictRequest | null;
  resolveActiveConflict: (decision: SaveConflictDecision) => void;
  connectGoogle: () => Promise<boolean>;
  connectDemo: () => Promise<void>;
  disconnect: () => Promise<void>;
  syncLibraryNow: (opts?: { silent?: boolean }) => Promise<{ addedFromDrive: number }>;
  flushPendingSaves: () => Promise<number>;
  uploadGameRomToCloud: (
    systemId: string,
    fileName: string,
    localPath: string,
    onProgress?: (pct: number, sent: number, total: number) => void,
    options?: UploadGameRomOptions,
  ) => Promise<{ driveFileId: string; sizeBytes: number; skippedDuplicate?: boolean | undefined }>;
  romUploadQueue?: RomUploadQueueState | undefined;
  startBatchRomUpload?: ((targetGames?: Game[]) => Promise<void>) | undefined;
  cancelBatchRomUpload?: (() => void) | undefined;
  clearDownloadedRomCache?: (() => Promise<{ freedBytes: number }>) | undefined;
  ensureBiosAvailable: (systemId: string) => Promise<{
    status: "not-needed" | "local" | "downloaded-from-drive" | "missing";
    filesCount: number;
  }>;
  downloadDriveRomToCache: (
    game: Game,
    onProgress?: (pct: number, received: number, total: number) => void,
    signal?: AbortSignal,
  ) => Promise<{ localPath: string; bytes: number }>;
  removeLocalCachedRom: (game: Game) => Promise<{ freedBytes: number }>;
  syncWebSaveStateToCloud?: (game: Game, stateBytes: Uint8Array) => Promise<void>;
  hasCloudWebSaveState?: (game: Game) => Promise<boolean>;
  restoreWebSaveStateFromCloud?: (
    game: Game,
    opts?: { onDownloadingFromDrive?: () => void },
  ) => Promise<WebStateRestoreResult | null>;
  prepareSaveBeforeLaunch: (game: Game) => Promise<void>;
  backupSaveAfterExit: (game: Game) => Promise<"synced" | "pending-upload" | "local-only">;
  prepareAgentSaveBeforeLaunch?: ((game: Game) => Promise<void>) | undefined;
  backupAgentSaveAfterExit?:
    ((game: Game) => Promise<"synced" | "pending-upload" | "local-only">) | undefined;
}

const CloudSyncContext = createContext<CloudSyncValue | null>(null);

function loadPendingQueue(): PendingSaveEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PENDING_SAVES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSaveEntry[]) : [];
  } catch {
    return [];
  }
}

function savePendingQueue(queue: PendingSaveEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PENDING_SAVES_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage issues.
  }
}

function computeMetaSignature(params: {
  games: readonly Game[];
  controllerProfiles: unknown;
  preferences: CloudPreferencesPayload;
  seededSystems: readonly string[];
  preferredVariants: Record<string, string>;
  activeDatSystems: readonly string[];
}): string {
  const gamesSig = params.games
    .map((g) =>
      [
        g.id,
        g.systemId,
        g.title,
        g.year ?? "",
        g.genre ?? "",
        g.synopsis?.length ?? 0,
        g.developer ?? "",
        g.publisher ?? "",
        g.players ?? "",
        g.jeuid ?? "",
        g.igdbId ?? "",
        g.tgdbId ?? "",
        g.wikipediaTitle ?? "",
        g.enrichedAt ?? "",
        g.coverUrl ?? "",
        g.mediaUrl ?? "",
        (g.screenshots ?? []).join(","),
        g.favorite ? "1" : "0",
        g.plays,
        g.playTimeSeconds ?? 0,
        g.datGroupKey ?? "",
        g.preferredVariantName ?? "",
        g.verifiedVariantName ?? "",
        g.variantRoms ? Object.keys(g.variantRoms).length : 0,
        (g.achievements ?? [])
          .map((a) => `${a.id}:${a.completed ? "1" : "0"}:${a.title}`)
          .join(","),
        (g.achievementSources ?? []).map((s) => s.url).join(","),
        g.speedrun
          ? `${g.speedrun.mode ?? ""}:${g.speedrun.activeCategoryId ?? ""}:${g.speedrun.categories
              .map(
                (c) =>
                  `${c.id}:${c.name}:${c.splits.length}:${c.pbTotalMs ?? ""}:${(c.bestSegmentsMs ?? []).join(",")}:${c.attempts}:${c.completedRuns}`,
              )
              .join(";")}:${g.speedrun.history?.length ?? 0}`
          : "",
      ].join("|"),
    )
    .join("\n");
  const ctrlSig = JSON.stringify(params.controllerProfiles ?? {});
  const { updatedAt: _omitUpdatedAt, ...portablePrefsWithoutTimestamp } = params.preferences;
  const prefsSig = JSON.stringify(portablePrefsWithoutTimestamp);
  const seededSig = JSON.stringify(params.seededSystems);
  const variantsSig = JSON.stringify(params.preferredVariants);
  const datSig = JSON.stringify(params.activeDatSystems);
  return `${gamesSig}\n__CTRL__:${ctrlSig}\n__PREFS__:${prefsSig}\n__SEEDED__:${seededSig}\n__VARIANTS__:${variantsSig}\n__DAT__:${datSig}`;
}

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const {
    games,
    isDemoActive,
    exitDemoMode,
    seededSystems,
    preferredVariants,
    ready: libReady,
    replaceAll,
    replaceCloudSyncedState,
    setGameFields,
    detachLocalCache,
  } = useLibrary();
  const {
    settings,
    preferencesUpdatedAt,
    favoriteSystemIds,
    recentSystemIds,
    ready: prefsReady,
    updateSettings,
    mergeCloudControllerProfiles,
    mergeCloudPreferences,
    setSystemLists,
  } = usePreferences();
  const datCatalog = useOptionalDatCatalog();

  const [profile, setProfile] = useState<DriveProfile>(() => getDriveProfile());
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingSaveEntry[]>(() => loadPendingQueue());
  const [activeConflict, setActiveConflict] = useState<SaveConflictRequest | null>(null);
  const [romUploadQueue, setRomUploadQueue] =
    useState<RomUploadQueueState>(INITIAL_ROM_UPLOAD_QUEUE);
  const batchUploadAbortRef = useRef<AbortController | null>(null);
  const conflictResolverRef = useRef<((d: SaveConflictDecision) => void) | null>(null);
  const libraryRef = useRef({ isDemoActive, exitDemoMode });
  libraryRef.current = { isDemoActive, exitDemoMode };
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const seededSystemsRef = useRef(seededSystems ?? []);
  seededSystemsRef.current = seededSystems ?? [];
  const preferredVariantsRef = useRef(preferredVariants ?? {});
  preferredVariantsRef.current = preferredVariants ?? {};

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const preferencesUpdatedAtRef = useRef(preferencesUpdatedAt ?? null);
  preferencesUpdatedAtRef.current = preferencesUpdatedAt ?? null;
  const favoriteSystemIdsRef = useRef(favoriteSystemIds ?? []);
  favoriteSystemIdsRef.current = favoriteSystemIds ?? [];
  const recentSystemIdsRef = useRef(recentSystemIds ?? []);
  recentSystemIdsRef.current = recentSystemIds ?? [];

  const cloudActiveDatRef = useRef<string[]>([]);
  const lastPushedMetaSignatureRef = useRef<string | null>(null);
  const autoPushTimerRef = useRef<number | null>(null);

  const isConnected = profile.mode !== "disconnected" && profile.hasToken;

  const portablePreferences = useMemo(
    () =>
      sanitizePreferencesForCloudSync({
        updatedAt: preferencesUpdatedAt,
        favoriteSystemIds,
        recentSystemIds,
        settings: settings as unknown as Record<string, unknown>,
      }),
    [favoriteSystemIds, preferencesUpdatedAt, recentSystemIds, settings],
  );

  const localPublicDatSystems = useMemo(() => {
    const ids = Object.values(datCatalog?.summaries ?? {})
      .filter((s) => !s.isManualImport && canAutoFetchOfficialDat(s.systemId))
      .map((s) => s.systemId);
    return sanitizeActiveDatSystems(
      [...ids, ...cloudActiveDatRef.current],
      canAutoFetchOfficialDat,
    );
  }, [datCatalog?.summaries]);

  const activeDatSystemsRef = useRef(localPublicDatSystems);
  activeDatSystemsRef.current = localPublicDatSystems;

  const metadataSignature = useMemo(
    () =>
      computeMetaSignature({
        games,
        controllerProfiles: settings.controllerProfiles,
        preferences: portablePreferences,
        seededSystems: sanitizeSeededSystemsForCloudSync(seededSystems),
        preferredVariants: sanitizePreferredVariantsForCloudSync(preferredVariants),
        activeDatSystems: localPublicDatSystems,
      }),
    [
      games,
      localPublicDatSystems,
      portablePreferences,
      preferredVariants,
      seededSystems,
      settings.controllerProfiles,
    ],
  );

  useEffect(() => {
    const unsubProfile = subscribeDriveProfile(setProfile);
    const unsubAuth = initGoogleDriveAuth();
    return () => {
      unsubProfile();
      unsubAuth();
    };
  }, []);

  // Restore demo mode automatically if previously active
  useEffect(() => {
    if (!prefsReady) return;
    if (settings.driveDemoEnabled && getDriveProfile().mode === "disconnected") {
      enableDemoDriveMode();
    }
  }, [prefsReady, settings.driveDemoEnabled]);

  useEffect(() => {
    savePendingQueue(pendingQueue);
  }, [pendingQueue]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const promptForSaveConflict = useCallback(
    (req: SaveConflictRequest): Promise<SaveConflictDecision> => {
      return new Promise((resolve) => {
        conflictResolverRef.current = resolve;
        setActiveConflict(req);
      });
    },
    [],
  );

  const resolveActiveConflict = useCallback(
    (decision: SaveConflictDecision) => {
      const resolver = conflictResolverRef.current;
      conflictResolverRef.current = null;
      setActiveConflict(null);
      if (decision.dontAskAgain) {
        const nextPolicy: SaveConflictPolicy =
          decision.action === "update-with-newest" ? "auto-newest" : "keep-current";
        updateSettings({ saveConflictPolicy: nextPolicy });
      }
      resolver?.(decision);
    },
    [updateSettings],
  );

  const applySaveResolution = useCallback(
    async (
      game: Game,
      comparison: SaveComparisonResult,
      driveMeta: DriveFileMeta | null,
      action: "update-with-newest" | "keep-current" | "upload-local" | "download-drive" | "none",
    ) => {
      const saveFileName = saveFileNameForGame(game);
      const saveFolderId = getSaveFolderId(game.systemId);
      if (action === "none" || action === "keep-current") {
        return;
      }

      if (
        action === "download-drive" ||
        (action === "update-with-newest" && comparison.newerLocation === "drive")
      ) {
        if (!driveMeta) return;
        const bytes = await downloadDriveFileBytes(driveMeta.id);
        await bridge.writeLocalSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
          bytes,
          createBak: comparison.local !== null,
        });
        setGameFields(game.id, { saveSyncStatus: "synced" });
        return;
      }

      if (
        action === "upload-local" ||
        (action === "update-with-newest" && comparison.newerLocation === "local")
      ) {
        // Backup local save (.bak) before pushing to cloud as safety checkpoint
        if (comparison.drive) {
          await bridge.backupLocalSave({ systemId: saveFolderId, fileName: saveFileName });
        }
        const bytes = await bridge.readLocalSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
        });
        await uploadSaveToDrive(saveFolderId, saveFileName, bytes, driveMeta?.id);
        setGameFields(game.id, { saveSyncStatus: "synced" });
      }
    },
    [bridge, setGameFields],
  );

  const flushPendingSaves = useCallback(async (): Promise<number> => {
    const prof = getDriveProfile();
    if (prof.mode === "disconnected" || !prof.hasToken) return 0;
    if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") return 0;

    const currentQueue = loadPendingQueue();
    if (currentQueue.length === 0) return 0;

    let uploaded = 0;
    const remaining: PendingSaveEntry[] = [];

    for (const item of currentQueue) {
      try {
        const saveFolderId = item.saveFolderId ?? getSaveFolderId(item.systemId);
        const bytes = await bridge.readLocalSaveBytes({
          systemId: saveFolderId,
          fileName: item.fileName,
        });
        await uploadSaveToDrive(saveFolderId, item.fileName, bytes);
        setGameFields(item.gameId, { saveSyncStatus: "synced" });
        uploaded += 1;
      } catch {
        remaining.push(item);
      }
    }

    setPendingQueue(remaining);
    if (uploaded > 0) {
      toast("Saves pendentes enviados para o Google Drive", {
        description: `${uploaded} ${uploaded === 1 ? "save sincronizado" : "saves sincronizados"} automaticamente.`,
      });
    }
    return uploaded;
  }, [bridge, setGameFields]);

  // Automatically flush pending saves when internet returns or Drive connects
  useEffect(() => {
    if (isConnected && isOnline && pendingQueue.length > 0) {
      void flushPendingSaves();
    }
  }, [isConnected, isOnline, pendingQueue.length, flushPendingSaves]);

  const syncLibraryNow = useCallback(
    async (opts?: { silent?: boolean }) => {
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        return { addedFromDrive: 0 };
      }

      setIsSyncing(true);
      setLastError(null);
      try {
        const tree = await ensureNexoDriveTree(settingsRef.current.driveFolderPath);
        let nextGames = [...gamesRef.current];

        // 1. Merge cloud library.json metadata, collection state, controller profiles & portable preferences
        const cloudLib = await readCloudLibraryJson();
        if (cloudLib) {
          nextGames = mergeCloudLibraryMetadata(nextGames, cloudLib.games, {
            cloudSeededSystems: cloudLib.seededSystems,
          });
        }
        const mergedSeededSystems = mergeSeededSystems(
          seededSystemsRef.current,
          cloudLib?.seededSystems,
        );
        const mergedPreferredVariants = mergePreferredVariants(
          preferredVariantsRef.current,
          cloudLib?.preferredVariants,
        );
        const mergedControllerProfiles = cloudLib?.controllerProfiles
          ? mergeControllerProfilesStates(
              settingsRef.current.controllerProfiles,
              cloudLib.controllerProfiles,
            )
          : settingsRef.current.controllerProfiles;
        if (cloudLib?.controllerProfiles) {
          mergeCloudControllerProfiles?.(cloudLib.controllerProfiles);
        }

        const mergedPrefsResult = mergeCloudPreferencesPayload(
          {
            updatedAt: preferencesUpdatedAtRef.current,
            favoriteSystemIds: favoriteSystemIdsRef.current,
            recentSystemIds: recentSystemIdsRef.current,
            settings: settingsRef.current as unknown as Record<string, unknown>,
          },
          cloudLib?.preferences,
        );
        if (cloudLib?.preferences) {
          mergeCloudPreferences?.(cloudLib.preferences);
        }
        const postMergeCloudPrefs = sanitizePreferencesForCloudSync({
          updatedAt: mergedPrefsResult.updatedAt || new Date().toISOString(),
          favoriteSystemIds: mergedPrefsResult.favoriteSystemIds,
          recentSystemIds: mergedPrefsResult.recentSystemIds,
          settings: mergedPrefsResult.settings,
        });

        // 2. Index /SAUDADES/roms/<romFolderId>/ using METADATA ONLY (zero auto-download of ROM bytes)
        const driveRoms = await scanAllDriveRoms(settingsRef.current.driveFolderPath);
        const datEntriesBySystem: Record<string, readonly DatGameEntry[]> = {};
        const targetSystemIds = new Set<string>();
        for (const entry of driveRoms) {
          const shared = systemsSharingRomFolder(entry.systemId).map((s) => s.id);
          for (const sysId of shared.length > 0 ? shared : [entry.systemId]) {
            targetSystemIds.add(sysId);
          }
        }
        await Promise.all(
          [...targetSystemIds].map(async (sysId) => {
            const cat = await getCachedDatCatalog(sysId).catch(() => null);
            if (cat && cat.entries.length > 0) {
              datEntriesBySystem[sysId] = cat.entries;
            }
          }),
        );

        const romMerge = mergeDriveRomsIntoLibrary(
          nextGames,
          driveRoms,
          new Date().toISOString(),
          undefined,
          (folderId) => {
            const shared = systemsSharingRomFolder(folderId).map((s) => s.id);
            return shared.length > 0 ? shared : [folderId];
          },
          {
            isCompatibleFile: isCompatibleRomFileName,
            datEntriesBySystem,
            resolveArt: (sysId, officialName) => buildLibretroArtUrls(sysId, officialName),
          },
        );
        nextGames = romMerge.games;

        if (replaceCloudSyncedState) {
          replaceCloudSyncedState({
            games: nextGames,
            seededSystems: mergedSeededSystems,
            preferredVariants: mergedPreferredVariants,
          });
        } else {
          replaceAll(nextGames);
        }
        void seedEnricherCacheFromGames(nextGames);

        // 3. Collect lightweight list of active public DAT systems (never upload .dat payloads)
        const cachedSummaries = await listCachedDatSummaries().catch(() => []);
        const summaryValues =
          cachedSummaries.length > 0 ? cachedSummaries : Object.values(datCatalog?.summaries ?? {});
        const localPublicDatIds = summaryValues
          .filter((s) => !s.isManualImport && canAutoFetchOfficialDat(s.systemId))
          .map((s) => s.systemId);
        const cloudActiveDatIds = sanitizeActiveDatSystems(
          cloudLib?.activeDatSystems,
          canAutoFetchOfficialDat,
        );
        cloudActiveDatRef.current = cloudActiveDatIds;
        const mergedActiveDatSystems = sanitizeActiveDatSystems(
          [...localPublicDatIds, ...cloudActiveDatIds],
          canAutoFetchOfficialDat,
        );
        activeDatSystemsRef.current = mergedActiveDatSystems;

        // 4. Persist merged library.json + portable preferences + collection state to /SAUDADES/config/library.json
        // Never overwrite an existing cloud library.json if it failed to parse/load.
        const cloudFileExistsButUnreadable = Boolean(tree.libraryFileId && !cloudLib);
        if (!cloudFileExistsButUnreadable) {
          const sanitizedForCloud = nextGames.map(sanitizeGameForCloudSync);
          await writeCloudLibraryJson(sanitizedForCloud, mergedControllerProfiles, {
            preferences: postMergeCloudPrefs,
            seededSystems: mergedSeededSystems,
            preferredVariants: mergedPreferredVariants,
            activeDatSystems: mergedActiveDatSystems,
          });
          lastPushedMetaSignatureRef.current = computeMetaSignature({
            games: nextGames,
            controllerProfiles: mergedControllerProfiles,
            preferences: postMergeCloudPrefs,
            seededSystems: mergedSeededSystems,
            preferredVariants: mergedPreferredVariants,
            activeDatSystems: mergedActiveDatSystems,
          });
        }

        // 5. Trigger non-blocking background .dat re-hydration for public systems missing locally
        const onlineForDat =
          prof.mode === "demo" || (typeof navigator !== "undefined" ? navigator.onLine : true);
        if (cloudActiveDatIds.length > 0 && onlineForDat && datCatalog?.hydrateMissingCatalogs) {
          void datCatalog
            .hydrateMissingCatalogs(cloudActiveDatIds)
            .then((res) => {
              if (res.hydrated.length > 0 && !opts?.silent) {
                toast("Catálogos .dat restaurados em segundo plano", {
                  description: `${res.hydrated.length} ${
                    res.hydrated.length === 1 ? "sistema atualizado" : "sistemas atualizados"
                  } automaticamente.`,
                });
              }
            })
            .catch(() => {
              // Non-blocking background hydration: ignore transient failures silently.
            });
        }

        // 6. Flush offline pending-upload saves
        await flushPendingSaves();

        // 7. Check saves on systems that have cloud saves for potential newer-save conflicts
        const uniqueSystems = [...new Set(nextGames.map((g) => g.systemId))];
        for (const sysId of uniqueSystems) {
          const saveFolderId = getSaveFolderId(sysId);
          const driveSaves = await listDriveSystemSaves(saveFolderId);
          if (driveSaves.length === 0) continue;

          const sysGames = nextGames.filter((g) => g.systemId === sysId);
          for (const g of sysGames) {
            const saveName = saveFileNameForGame(g);
            const driveMeta = driveSaves.find((s) => s.name === saveName);
            if (!driveMeta) continue;

            const localMeta = await bridge.getLocalSaveMeta({
              systemId: saveFolderId,
              fileName: saveName,
            });
            const localInfo: SaveVersionInfo | null = localMeta
              ? {
                  location: "local",
                  fileName: localMeta.fileName,
                  modifiedTime: localMeta.modifiedTime,
                  sizeBytes: localMeta.sizeBytes,
                }
              : null;
            const driveInfo: SaveVersionInfo = {
              location: "drive",
              fileName: driveMeta.name,
              modifiedTime: driveMeta.modifiedTime,
              sizeBytes: driveMeta.sizeBytes,
            };

            const cmp = compareSaveVersions(
              localInfo,
              driveInfo,
              settingsRef.current.saveConflictPolicy,
            );
            if (cmp.requiresPrompt) {
              const decision = await promptForSaveConflict({
                game: g,
                comparison: cmp,
                driveFileMeta: driveMeta,
              });
              await applySaveResolution(g, cmp, driveMeta, decision.action);
            } else if (cmp.recommendedAction !== "none") {
              await applySaveResolution(g, cmp, driveMeta, cmp.recommendedAction);
            }
          }
        }

        setLastSyncAt(new Date().toISOString());
        if (!opts?.silent) {
          toast("Biblioteca sincronizada com o Google Drive", {
            description:
              romMerge.addedCount > 0
                ? `${romMerge.addedCount} ${romMerge.addedCount === 1 ? "novo jogo encontrado" : "novos jogos encontrados"} na pasta /SAUDADES/roms/.`
                : "Metadados, preferências e saves atualizados sem duplicatas.",
          });
        }
        return { addedFromDrive: romMerge.addedCount };
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Falha na sincronização com o Google Drive.";
        setLastError(msg);
        if (!opts?.silent) {
          toast("Erro ao sincronizar Google Drive", { description: msg });
        }
        return { addedFromDrive: 0 };
      } finally {
        setIsSyncing(false);
      }
    },
    [
      applySaveResolution,
      bridge,
      datCatalog,
      flushPendingSaves,
      mergeCloudControllerProfiles,
      mergeCloudPreferences,
      promptForSaveConflict,
      replaceAll,
      replaceCloudSyncedState,
    ],
  );

  // Auto-sync once when app opens if connected & enabled
  const initialSyncedRef = useRef(false);
  useEffect(() => {
    if (!libReady || !prefsReady || initialSyncedRef.current) return;
    if (isConnected && settings.autoSyncDrive) {
      initialSyncedRef.current = true;
      void syncLibraryNow({ silent: true });
    }
  }, [isConnected, libReady, prefsReady, settings.autoSyncDrive, syncLibraryNow]);

  // Silent debounced sync of enriched public metadata, portable preferences & library changes to Google Drive library.json
  useEffect(() => {
    if (!libReady || !prefsReady || !isConnected || !settings.autoSyncDrive || isSyncing) {
      return;
    }
    if (lastPushedMetaSignatureRef.current === null) {
      lastPushedMetaSignatureRef.current = metadataSignature;
      return;
    }
    if (metadataSignature === lastPushedMetaSignatureRef.current) {
      return;
    }

    if (autoPushTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(autoPushTimerRef.current);
    }

    const targetSignature = metadataSignature;
    autoPushTimerRef.current = window.setTimeout(() => {
      autoPushTimerRef.current = null;
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) return;
      if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") return;

      const snapshotPrefs = sanitizePreferencesForCloudSync({
        updatedAt: preferencesUpdatedAtRef.current || new Date().toISOString(),
        favoriteSystemIds: favoriteSystemIdsRef.current,
        recentSystemIds: recentSystemIdsRef.current,
        settings: settingsRef.current as unknown as Record<string, unknown>,
      });

      void writeCloudLibraryJson(
        gamesRef.current.map(sanitizeGameForCloudSync),
        settingsRef.current.controllerProfiles,
        {
          preferences: snapshotPrefs,
          seededSystems: sanitizeSeededSystemsForCloudSync(seededSystemsRef.current),
          preferredVariants: sanitizePreferredVariantsForCloudSync(preferredVariantsRef.current),
          activeDatSystems: activeDatSystemsRef.current,
        },
      )
        .then(() => {
          lastPushedMetaSignatureRef.current = targetSignature;
          setLastSyncAt(new Date().toISOString());
        })
        .catch(() => {
          // Silent background sync: do not spam UI if network drops transiently.
        });
    }, 3500);

    return () => {
      if (autoPushTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
      }
    };
  }, [isConnected, isSyncing, libReady, metadataSignature, prefsReady, settings.autoSyncDrive]);

  const connectGoogle = useCallback(async () => {
    setLastError(null);
    if (IS_DEMO_MODE) {
      updateSettings({ driveDemoEnabled: true });
      enableDemoDriveMode();
      toast("Modo Demonstração Local ativado", {
        description: "Nuvem simulada localmente neste navegador — sem login OAuth necessário.",
      });
      return true;
    }
    try {
      updateSettings({ driveDemoEnabled: false });
      await signInWithGoogleDrive();
      clearDriveFolderCache();
      if (libraryRef.current.isDemoActive && !IS_DEMO_MODE) {
        const restored = libraryRef.current.exitDemoMode();
        if (restored?.favoriteSystemIds || restored?.recentSystemIds) {
          // Restore backed-up lists; subsequent syncLibraryNow will merge Drive preferences.
          setSystemLists(restored.favoriteSystemIds ?? [], restored.recentSystemIds ?? []);
        }
      }
      toast("Google Drive conectado", {
        description: "Estrutura /SAUDADES/ pronta para sincronizar jogos, BIOS e saves.",
      });
      initialSyncedRef.current = true;
      await syncLibraryNow({ silent: false });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Não foi possível conectar ao Google Drive.";
      setLastError(msg);
      toast("Conexão com Google Drive", { description: msg });
      return false;
    }
  }, [setSystemLists, syncLibraryNow, updateSettings]);

  const connectDemo = useCallback(async () => {
    setLastError(null);
    updateSettings({ driveDemoEnabled: true });
    enableDemoDriveMode();
    toast("Modo Demonstração Drive ativado", {
      description: "Simulando pasta /SAUDADES/ localmente com ROMs, BIOS e saves na nuvem.",
    });
    initialSyncedRef.current = true;
    await syncLibraryNow({ silent: false });
  }, [syncLibraryNow, updateSettings]);

  const disconnect = useCallback(async () => {
    updateSettings({ driveDemoEnabled: false });
    clearDriveFolderCache();
    await disconnectGoogleDrive();
    toast("Google Drive desconectado");
  }, [updateSettings]);

  const uploadGameRomToCloud = useCallback(
    async (
      systemId: string,
      fileName: string,
      localPath: string,
      onProgress?: (pct: number, sent: number, total: number) => void,
      options?: UploadGameRomOptions,
    ) => {
      const bytes = await bridge.readLocalFileBytes(localPath);
      const romFolderId = getRomFolderId(systemId);
      const uploaded = await uploadRomToDrive(romFolderId, fileName, bytes, onProgress, {
        signal: options?.signal,
        force: options?.force,
        expectedMd5: options?.expectedMd5,
      });
      const sizeBytes = uploaded.sizeBytes || bytes.byteLength;
      if (options?.gameId) {
        setGameFields(options.gameId, {
          driveFileId: uploaded.id,
          romFileName: uploaded.name || fileName,
          fileSize: sizeBytes,
          source: "both",
        });
      }
      return {
        driveFileId: uploaded.id,
        sizeBytes,
        skippedDuplicate: uploaded.skippedDuplicate,
      };
    },
    [bridge, setGameFields],
  );

  const cancelBatchRomUpload = useCallback(() => {
    batchUploadAbortRef.current?.abort();
  }, []);

  const startBatchRomUpload = useCallback(
    async (targetGames?: Game[]) => {
      if (batchUploadAbortRef.current) return;
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        toast("Conecte sua conta do Google Drive primeiro.");
        return;
      }

      const sourceList = targetGames ?? gamesRef.current;
      const eligible = sourceList.filter((g) => {
        if (g.availability === "missing") return false;
        if (g.driveFileId && !targetGames) return false;
        const path = g.localRomPath ?? g.romPath;
        return hasLocalRomCopy(g) && Boolean(path);
      });

      if (eligible.length === 0) {
        toast("Nenhuma ROM local pendente para enviar", {
          description: "Todas as ROMs conectadas já estão vinculadas ao Google Drive.",
        });
        return;
      }

      const controller = new AbortController();
      batchUploadAbortRef.current = controller;

      let completed = 0;
      let skipped = 0;
      let failed = 0;
      let cancelled = false;
      const errors: RomUploadQueueError[] = [];

      setRomUploadQueue({
        active: true,
        total: eligible.length,
        completed: 0,
        skipped: 0,
        failed: 0,
        currentGameId: eligible[0]?.id ?? null,
        currentTitle: eligible[0]?.title ?? null,
        currentPct: 0,
        currentSentBytes: 0,
        currentTotalBytes: eligible[0]?.fileSize ?? 0,
        cancelled: false,
        errors: [],
      });

      try {
        for (const game of eligible) {
          if (controller.signal.aborted) {
            cancelled = true;
            break;
          }
          const localPath = game.localRomPath ?? game.romPath ?? "";
          const fileName = game.romFileName || fileBaseName(localPath) || `${game.id}.rom`;

          setRomUploadQueue((prev) => ({
            ...prev,
            currentGameId: game.id,
            currentTitle: game.title,
            currentPct: 0,
            currentSentBytes: 0,
            currentTotalBytes: game.fileSize ?? 0,
          }));

          try {
            const res = await uploadGameRomToCloud(
              game.systemId,
              fileName,
              localPath,
              (pct, sent, total) => {
                if (controller.signal.aborted) return;
                setRomUploadQueue((prev) => ({
                  ...prev,
                  currentPct: pct,
                  currentSentBytes: sent,
                  currentTotalBytes: total,
                }));
              },
              { signal: controller.signal, gameId: game.id },
            );
            if (res.skippedDuplicate) {
              skipped += 1;
            } else {
              completed += 1;
            }
          } catch (err) {
            if (
              controller.signal.aborted ||
              (err instanceof DOMException && err.name === "AbortError")
            ) {
              cancelled = true;
              break;
            }
            failed += 1;
            const message =
              err instanceof Error ? err.message : "Falha ao enviar esta ROM para o Google Drive.";
            errors.push({ gameId: game.id, title: game.title, message });
          }

          setRomUploadQueue((prev) => ({
            ...prev,
            completed,
            skipped,
            failed,
            errors: [...errors],
          }));
        }
      } finally {
        batchUploadAbortRef.current = null;
        setRomUploadQueue((prev) => ({
          ...prev,
          active: false,
          currentGameId: null,
          currentTitle: null,
          currentPct: cancelled ? prev.currentPct : 100,
          cancelled,
          completed,
          skipped,
          failed,
          errors,
        }));
      }

      if (cancelled) {
        toast("Envio para o Google Drive cancelado", {
          description: `${completed} enviada(s), ${skipped} já existente(s).`,
        });
      } else if (failed > 0) {
        toast.warning("Envio concluído com alguns erros", {
          description: `${completed} enviada(s), ${skipped} já existente(s), ${failed} falha(s).`,
        });
      } else {
        toast("Biblioteca enviada para o Google Drive", {
          description:
            skipped > 0
              ? `${completed} enviada(s) e ${skipped} ignorada(s) por já existirem no Drive.`
              : `${completed} ROM(s) salva(s) em /SAUDADES/roms/.`,
        });
      }
    },
    [uploadGameRomToCloud],
  );

  const ensureBiosAvailable = useCallback(
    async (systemId: string) => {
      if (!systemNeedsBios(systemId)) {
        return { status: "not-needed" as const, filesCount: 0 };
      }

      const biosFolderId = getBiosFolderId(systemId);
      const biosOverride =
        settingsRef.current.biosLinks[systemId] ?? settingsRef.current.biosDirectory;
      const local = await bridge.checkLocalBios({
        systemId: biosFolderId,
        biosPathOverride: biosOverride,
      });

      if (local.present) {
        return { status: "local" as const, filesCount: local.files.length };
      }

      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        return { status: "missing" as const, filesCount: 0 };
      }

      const driveBios = await listDriveBiosFiles(biosFolderId);
      if (driveBios.length === 0) {
        return { status: "missing" as const, filesCount: 0 };
      }

      const spec = getEmulatorForSystem(systemId);
      const hints = new Set((spec?.biosFiles ?? []).map((x) => x.toLowerCase()));
      const matched =
        hints.size > 0
          ? driveBios.filter(
              (f) =>
                hints.has(f.name.toLowerCase()) ||
                f.name.toLowerCase().includes(biosFolderId.toLowerCase()) ||
                f.name.toLowerCase().includes(systemId.toLowerCase()),
            )
          : [];
      const toDownload = matched.length > 0 ? matched : driveBios.slice(0, 2);

      let downloaded = 0;
      for (const file of toDownload) {
        const bytes = await downloadDriveFileBytes(file.id);
        await bridge.writeBiosFile({ systemId: biosFolderId, fileName: file.name, bytes });
        downloaded += 1;
      }

      return downloaded > 0
        ? { status: "downloaded-from-drive" as const, filesCount: downloaded }
        : { status: "missing" as const, filesCount: 0 };
    },
    [bridge],
  );

  const downloadDriveRomToCache = useCallback(
    async (
      game: Game,
      onProgress?: (pct: number, received: number, total: number) => void,
      signal?: AbortSignal,
    ) => {
      if (!game.driveFileId) {
        throw new Error("Este jogo não possui arquivo vinculado no Google Drive.");
      }
      const bytes = await downloadDriveFileBytes(game.driveFileId, onProgress, signal);
      if (signal?.aborted) {
        throw new DOMException("Download cancelado pelo usuário.", "AbortError");
      }
      const fileName = game.romFileName || `${game.id}.rom`;
      const writeFn = bridge.writeCachedRomBytesStrict ?? bridge.writeCachedRomBytes;
      let cached: { localPath: string; bytes: number };
      try {
        cached = await writeFn({
          gameId: game.id,
          systemId: getRomFolderId(game.systemId),
          title: game.title,
          fileName,
          bytes,
          cacheLimitBytes:
            settingsRef.current.cacheLimitGb === null
              ? null
              : settingsRef.current.cacheLimitGb * 1024 ** 3,
        });
      } catch (err) {
        if (err instanceof RomCacheQuotaError || isQuotaExceededError(err)) {
          throw new RomCacheQuotaError(
            "Sem espaço no armazenamento local do navegador/celular para salvar esta ROM. Limpe o cache de ROMs em Configurações → Nuvem e Saves e tente novamente.",
          );
        }
        throw err;
      }

      setGameFields(game.id, {
        localRomPath: cached.localPath,
        romPath: cached.localPath,
        source: "both",
        fileSize: cached.bytes || game.fileSize,
      });
      return cached;
    },
    [bridge, setGameFields],
  );

  const removeLocalCachedRom = useCallback(
    async (game: Game): Promise<{ freedBytes: number }> => {
      const localPath = game.localRomPath ?? game.romPath;
      let res = { freedBytes: 0 };
      if (!bridge.isElectron && isPcFilesystemPath(localPath) && loadStoredAgentPairing()) {
        try {
          const agentRes = await removeAgentCachedRom({ gameId: game.id, localPath });
          res = { freedBytes: agentRes.freedBytes };
        } catch {
          // Detach metadata even if PC agent is offline.
        }
      } else if (bridge.removeCachedRom) {
        res = await bridge.removeCachedRom({ gameId: game.id, localPath });
      }
      detachLocalCache(game.id);
      return res;
    },
    [bridge, detachLocalCache],
  );

  const clearDownloadedRomCache = useCallback(async (): Promise<{ freedBytes: number }> => {
    const res = await bridge.clearGameCache(true);
    for (const g of gamesRef.current) {
      if (g.driveFileId && hasLocalRomCopy(g)) {
        const localPath = g.localRomPath ?? g.romPath ?? "";
        if (localPath.startsWith("cache/") || localPath.startsWith("web://")) {
          detachLocalCache(g.id);
        }
      }
    }
    return res;
  }, [bridge, detachLocalCache]);

  const syncWebSaveStateToCloud = useCallback(async (game: Game, stateBytes: Uint8Array) => {
    const prof = getDriveProfile();
    if (prof.mode === "disconnected" || !prof.hasToken) return;
    if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") return;
    const saveFolderId = getSaveFolderId(game.systemId);
    const stateFileName = saveStateFileNameForGame(game);
    const uploaded = await uploadSaveToDrive(saveFolderId, stateFileName, stateBytes);
    await saveWebSaveState(game.id, game.systemId, stateBytes, uploaded.modifiedTime).catch(
      () => undefined,
    );
  }, []);

  const hasCloudWebSaveState = useCallback(async (game: Game): Promise<boolean> => {
    const prof = getDriveProfile();
    if (prof.mode === "disconnected" || !prof.hasToken) return false;
    if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google")
      return false;
    const saveFolderId = getSaveFolderId(game.systemId);
    const stateFileName = saveStateFileNameForGame(game);
    try {
      const driveSaves = await listDriveSystemSaves(saveFolderId);
      return driveSaves.some((f) => f.name === stateFileName);
    } catch {
      return false;
    }
  }, []);

  const restoreWebSaveStateFromCloud = useCallback(
    async (
      game: Game,
      opts?: { onDownloadingFromDrive?: () => void },
    ): Promise<WebStateRestoreResult | null> => {
      const localState = await loadWebSaveState(game.id);
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        return localState
          ? { bytes: localState.bytes, source: "local", updatedAt: localState.updatedAt }
          : null;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") {
        return localState
          ? { bytes: localState.bytes, source: "local", updatedAt: localState.updatedAt }
          : null;
      }

      const saveFolderId = getSaveFolderId(game.systemId);
      const stateFileName = saveStateFileNameForGame(game);
      let driveMeta: DriveFileMeta | null = null;
      try {
        const driveSaves = await listDriveSystemSaves(saveFolderId);
        driveMeta = driveSaves.find((f) => f.name === stateFileName) ?? null;
      } catch {
        return localState
          ? { bytes: localState.bytes, source: "local", updatedAt: localState.updatedAt }
          : null;
      }

      if (!driveMeta) {
        return localState
          ? { bytes: localState.bytes, source: "local", updatedAt: localState.updatedAt }
          : null;
      }

      const localInfo: SaveVersionInfo | null = localState
        ? {
            location: "local",
            fileName: stateFileName,
            modifiedTime: localState.updatedAt,
            sizeBytes: localState.bytes.byteLength,
          }
        : null;
      const driveInfo: SaveVersionInfo = {
        location: "drive",
        fileName: driveMeta.name,
        modifiedTime: driveMeta.modifiedTime,
        sizeBytes: driveMeta.sizeBytes,
      };

      const cmp = compareSaveVersions(localInfo, driveInfo, settingsRef.current.saveConflictPolicy);

      let action:
        "update-with-newest" | "keep-current" | "upload-local" | "download-drive" | "none" =
        cmp.recommendedAction;

      if (cmp.requiresPrompt) {
        const decision = await promptForSaveConflict({
          game,
          comparison: cmp,
          driveFileMeta: driveMeta,
          kind: "state",
        });
        action = decision.action;
      }

      const shouldDownloadDrive =
        !localState ||
        action === "download-drive" ||
        (action === "update-with-newest" && cmp.newerLocation === "drive");

      if (shouldDownloadDrive) {
        opts?.onDownloadingFromDrive?.();
        const bytes = await downloadDriveFileBytes(driveMeta.id);
        await saveWebSaveState(game.id, game.systemId, bytes, driveMeta.modifiedTime);
        return { bytes, source: "drive", updatedAt: driveMeta.modifiedTime };
      }

      if (
        localState &&
        (action === "upload-local" ||
          (action === "update-with-newest" && cmp.newerLocation === "local"))
      ) {
        const uploaded = await uploadSaveToDrive(
          saveFolderId,
          stateFileName,
          localState.bytes,
          driveMeta.id,
        );
        await saveWebSaveState(
          game.id,
          game.systemId,
          localState.bytes,
          uploaded.modifiedTime,
        ).catch(() => undefined);
        return { bytes: localState.bytes, source: "local", updatedAt: uploaded.modifiedTime };
      }

      return localState
        ? { bytes: localState.bytes, source: "local", updatedAt: localState.updatedAt }
        : null;
    },
    [promptForSaveConflict],
  );

  const prepareSaveBeforeLaunch = useCallback(
    async (game: Game) => {
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) return;
      if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") return;

      const saveFileName = saveFileNameForGame(game);
      const saveFolderId = getSaveFolderId(game.systemId);
      const [localMeta, driveSaves] = await Promise.all([
        bridge.getLocalSaveMeta({ systemId: saveFolderId, fileName: saveFileName }),
        listDriveSystemSaves(saveFolderId),
      ]);
      const driveMeta = driveSaves.find((s) => s.name === saveFileName) ?? null;

      const localInfo: SaveVersionInfo | null = localMeta
        ? {
            location: "local",
            fileName: localMeta.fileName,
            modifiedTime: localMeta.modifiedTime,
            sizeBytes: localMeta.sizeBytes,
          }
        : null;
      const driveInfo: SaveVersionInfo | null = driveMeta
        ? {
            location: "drive",
            fileName: driveMeta.name,
            modifiedTime: driveMeta.modifiedTime,
            sizeBytes: driveMeta.sizeBytes,
          }
        : null;

      const cmp = compareSaveVersions(localInfo, driveInfo, settingsRef.current.saveConflictPolicy);
      if (cmp.requiresPrompt) {
        const decision = await promptForSaveConflict({
          game,
          comparison: cmp,
          driveFileMeta: driveMeta,
        });
        await applySaveResolution(game, cmp, driveMeta, decision.action);
      } else if (cmp.recommendedAction !== "none") {
        await applySaveResolution(game, cmp, driveMeta, cmp.recommendedAction);
      }
    },
    [applySaveResolution, bridge, promptForSaveConflict],
  );

  const backupSaveAfterExit = useCallback(
    async (game: Game): Promise<"synced" | "pending-upload" | "local-only"> => {
      const saveFileName = saveFileNameForGame(game);
      const saveFolderId = getSaveFolderId(game.systemId);

      // Ensure local save exists on PC (or record fresh session save in web preview)
      let localMeta = await bridge.getLocalSaveMeta({
        systemId: saveFolderId,
        fileName: saveFileName,
      });
      if (!localMeta || !bridge.isElectron) {
        const payload = new TextEncoder().encode(
          JSON.stringify({
            gameId: game.id,
            title: game.title,
            systemId: game.systemId,
            saveFolderId,
            savedAt: new Date().toISOString(),
          }),
        );
        localMeta = await bridge.writeLocalSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
          bytes: payload,
          createBak: false,
        });
      }

      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        setGameFields(game.id, { saveSyncStatus: "local-only" });
        return "local-only";
      }

      const online = typeof navigator !== "undefined" ? navigator.onLine : true;
      if (!online && prof.mode === "google") {
        setPendingQueue((prev) => {
          const filtered = prev.filter((p) => p.gameId !== game.id);
          return [
            ...filtered,
            {
              gameId: game.id,
              systemId: game.systemId,
              saveFolderId,
              fileName: saveFileName,
              queuedAt: new Date().toISOString(),
            },
          ];
        });
        setGameFields(game.id, { saveSyncStatus: "pending-upload" });
        toast("Sem internet — save salvo no PC", {
          description: "Será enviado para o Google Drive assim que a conexão voltar.",
        });
        return "pending-upload";
      }

      try {
        const bytes = await bridge.readLocalSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
        });
        await uploadSaveToDrive(saveFolderId, saveFileName, bytes);
        setPendingQueue((prev) => prev.filter((p) => p.gameId !== game.id));
        setGameFields(game.id, { saveSyncStatus: "synced" });
        return "synced";
      } catch {
        setPendingQueue((prev) => {
          const filtered = prev.filter((p) => p.gameId !== game.id);
          return [
            ...filtered,
            {
              gameId: game.id,
              systemId: game.systemId,
              saveFolderId,
              fileName: saveFileName,
              queuedAt: new Date().toISOString(),
            },
          ];
        });
        setGameFields(game.id, { saveSyncStatus: "pending-upload" });
        return "pending-upload";
      }
    },
    [bridge, setGameFields],
  );

  const prepareAgentSaveBeforeLaunch = useCallback(
    async (game: Game) => {
      if (!loadStoredAgentPairing()) return;
      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) return;
      if (typeof navigator !== "undefined" && !navigator.onLine && prof.mode === "google") return;

      const saveFileName = saveFileNameForGame(game);
      const saveFolderId = getSaveFolderId(game.systemId);
      const [localMeta, driveSaves] = await Promise.all([
        getAgentSaveMeta({ systemId: saveFolderId, fileName: saveFileName }).catch(() => null),
        listDriveSystemSaves(saveFolderId),
      ]);
      const driveMeta = driveSaves.find((s) => s.name === saveFileName) ?? null;

      const localInfo: SaveVersionInfo | null = localMeta
        ? {
            location: "local",
            fileName: localMeta.fileName,
            modifiedTime: localMeta.modifiedTime,
            sizeBytes: localMeta.sizeBytes,
          }
        : null;
      const driveInfo: SaveVersionInfo | null = driveMeta
        ? {
            location: "drive",
            fileName: driveMeta.name,
            modifiedTime: driveMeta.modifiedTime,
            sizeBytes: driveMeta.sizeBytes,
          }
        : null;

      const cmp = compareSaveVersions(localInfo, driveInfo, settingsRef.current.saveConflictPolicy);
      let action = cmp.recommendedAction;
      if (cmp.requiresPrompt) {
        const decision = await promptForSaveConflict({
          game,
          comparison: cmp,
          driveFileMeta: driveMeta,
        });
        action = decision.action;
      }

      if (action === "none" || action === "keep-current") return;

      if (
        action === "download-drive" ||
        (action === "update-with-newest" && cmp.newerLocation === "drive")
      ) {
        if (!driveMeta) return;
        const bytes = await downloadDriveFileBytes(driveMeta.id);
        await writeAgentSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
          bytes,
          createBak: cmp.local !== null,
        });
        setGameFields(game.id, { saveSyncStatus: "synced" });
        return;
      }

      if (
        action === "upload-local" ||
        (action === "update-with-newest" && cmp.newerLocation === "local")
      ) {
        const bytes = await readAgentSaveBytes({ systemId: saveFolderId, fileName: saveFileName });
        if (!bytes) return;
        if (cmp.drive) {
          await writeAgentSaveBytes({
            systemId: saveFolderId,
            fileName: saveFileName,
            bytes,
            createBak: true,
          });
        }
        await uploadSaveToDrive(saveFolderId, saveFileName, bytes, driveMeta?.id);
        setGameFields(game.id, { saveSyncStatus: "synced" });
      }
    },
    [promptForSaveConflict, setGameFields],
  );

  const backupAgentSaveAfterExit = useCallback(
    async (game: Game): Promise<"synced" | "pending-upload" | "local-only"> => {
      const saveFileName = saveFileNameForGame(game);
      const saveFolderId = getSaveFolderId(game.systemId);
      const localMeta = await getAgentSaveMeta({
        systemId: saveFolderId,
        fileName: saveFileName,
      }).catch(() => null);

      if (!localMeta) {
        return "local-only";
      }

      const prof = getDriveProfile();
      if (prof.mode === "disconnected" || !prof.hasToken) {
        setGameFields(game.id, { saveSyncStatus: "local-only" });
        return "local-only";
      }

      const online = typeof navigator !== "undefined" ? navigator.onLine : true;
      if (!online && prof.mode === "google") {
        setGameFields(game.id, { saveSyncStatus: "pending-upload" });
        return "pending-upload";
      }

      try {
        const bytes = await readAgentSaveBytes({
          systemId: saveFolderId,
          fileName: saveFileName,
        });
        if (!bytes) return "local-only";
        await uploadSaveToDrive(saveFolderId, saveFileName, bytes);
        setGameFields(game.id, { saveSyncStatus: "synced" });
        return "synced";
      } catch {
        setGameFields(game.id, { saveSyncStatus: "pending-upload" });
        return "pending-upload";
      }
    },
    [setGameFields],
  );

  const value = useMemo<CloudSyncValue>(
    () => ({
      profile,
      isConnected,
      isOnline,
      isSyncing,
      lastSyncAt,
      lastError,
      pendingSavesCount: pendingQueue.length,
      hasViteClientId: hasViteGoogleClientId(),
      hasFirebaseOAuth: hasFirebaseOAuthConfig(),
      activeConflict,
      resolveActiveConflict,
      connectGoogle,
      connectDemo,
      disconnect,
      syncLibraryNow,
      flushPendingSaves,
      uploadGameRomToCloud,
      romUploadQueue,
      startBatchRomUpload,
      cancelBatchRomUpload,
      clearDownloadedRomCache,
      ensureBiosAvailable,
      downloadDriveRomToCache,
      removeLocalCachedRom,
      syncWebSaveStateToCloud,
      hasCloudWebSaveState,
      restoreWebSaveStateFromCloud,
      prepareSaveBeforeLaunch,
      backupSaveAfterExit,
      prepareAgentSaveBeforeLaunch,
      backupAgentSaveAfterExit,
    }),
    [
      profile,
      isConnected,
      isOnline,
      isSyncing,
      lastSyncAt,
      lastError,
      pendingQueue.length,
      activeConflict,
      resolveActiveConflict,
      connectGoogle,
      connectDemo,
      disconnect,
      syncLibraryNow,
      flushPendingSaves,
      uploadGameRomToCloud,
      romUploadQueue,
      startBatchRomUpload,
      cancelBatchRomUpload,
      clearDownloadedRomCache,
      ensureBiosAvailable,
      downloadDriveRomToCache,
      removeLocalCachedRom,
      syncWebSaveStateToCloud,
      hasCloudWebSaveState,
      restoreWebSaveStateFromCloud,
      prepareSaveBeforeLaunch,
      backupSaveAfterExit,
      prepareAgentSaveBeforeLaunch,
      backupAgentSaveAfterExit,
    ],
  );

  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync() {
  const ctx = useContext(CloudSyncContext);
  if (!ctx) throw new Error("useCloudSync must be used inside CloudSyncProvider");
  return ctx;
}

export function useOptionalCloudSync() {
  return useContext(CloudSyncContext);
}
