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

import { LEGACY_SEEDED_SYSTEMS, makeSeedGames } from "@/data/seed-games";
import { siblingSystemsForSharedRom } from "@/data/systems";
import { IS_DEMO_MODE, applyDemoShowcaseToGames, writeRuntimeDemoFlag } from "@/lib/demo-mode";
import {
  addMissingSeeds,
  addPlayTimeToGames,
  addSeedArt,
  appendAchievementsToGames,
  applyScannedRomBatchToLibrary,
  cleanDraft,
  clearAchievementsInGames,
  dedupeGamesById,
  detachLocalCachedRom,
  incrementSpeedrunAttemptInGames,
  migrateLegacySystems,
  preferredVariantStorageKey,
  recordPlay,
  recordSpeedrunRunInGames,
  removeAchievementFromGames,
  replaceAchievementsInGames,
  resetSpeedrunAttemptsInGames,
  sanitizePreferredVariantsForCloudSync,
  sanitizeSeededSystemsForCloudSync,
  setGameSpeedrunInGames,
  syncSharedRomWithSiblings,
  toggleAchievementInGames,
  toggleFavorite,
  type Game,
  type GameAchievement,
  type GameAchievementSource,
  type GameDraft,
  type ScannedRomBatchMutation,
} from "@/lib/library-core";
import type { GameSpeedrunData, SpeedrunRunRecord } from "@/lib/speedrun";

const STORAGE_KEY = "nexo-library-v1";
const LIBRARY_STORAGE_VERSION = 8;
const RETIRED_ART_HOST = "https://thumbnails.libretro.com/";

export type LibraryMode = "empty" | "demo" | "user";

export interface LibraryUserBackup {
  games: Game[];
  seededSystems: string[];
  preferredVariants: Record<string, string>;
  favoriteSystemIds?: string[] | undefined;
  recentSystemIds?: string[] | undefined;
}

interface LibraryValue {
  games: Game[];
  libraryMode: LibraryMode;
  isDemoActive: boolean;
  hasUserBackup: boolean;
  seededSystems: string[];
  preferredVariants: Record<string, string>;
  ready: boolean;
  lastSystemId: string | null;
  setLastSystemId: (id: string) => void;
  setPreferredVariant: (
    systemId: string,
    groupKey: string,
    variantName: string,
    gameId?: string,
  ) => void;
  addGame: (systemId: string, draft: GameDraft) => Game;
  applyRomScanBatch: (
    systemId: string,
    mutations: readonly ScannedRomBatchMutation[],
  ) => { updatedCount: number; addedCount: number; primaryGame?: Game | undefined };
  updateGame: (id: string, draft: GameDraft) => void;
  setGameFields: (id: string, patch: Partial<Game>) => void;
  detachLocalCache: (id: string) => void;
  removeGame: (id: string) => void;
  favorite: (id: string) => void;
  play: (id: string) => void;
  addPlayTime: (id: string, deltaSeconds: number) => void;
  toggleAchievement: (gameId: string, achievementId: string) => void;
  appendAchievements: (
    gameId: string,
    incoming: readonly GameAchievement[],
    sources?: readonly GameAchievementSource[],
  ) => void;
  replaceAchievements: (
    gameId: string,
    incoming: readonly GameAchievement[],
    sources?: readonly GameAchievementSource[],
  ) => void;
  removeAchievement: (gameId: string, achievementId: string) => void;
  clearAchievements: (gameId: string) => void;
  setGameSpeedrun: (gameId: string, speedrun: GameSpeedrunData | undefined) => void;
  startSpeedrunAttempt: (gameId: string, categoryId: string) => void;
  resetSpeedrunAttempts: (gameId: string, categoryId: string) => void;
  recordSpeedrunRun: (gameId: string, run: SpeedrunRunRecord) => void;
  replaceAll: (games: Game[]) => void;
  replaceCloudSyncedState?: (next: {
    games: Game[];
    seededSystems?: readonly string[] | undefined;
    preferredVariants?: Record<string, string> | undefined;
  }) => void;
  enterDemoMode: (prefsBackup?: {
    favoriteSystemIds?: readonly string[] | undefined;
    recentSystemIds?: readonly string[] | undefined;
  }) => Promise<void>;
  exitDemoMode: () => LibraryUserBackup | null;
  startEmpty: () => void;
  resetToSamples: () => void;
}

function allSeededSystems(): string[] {
  return [...new Set(makeSeedGames().map((g) => g.systemId))];
}

function makeShowcaseDemoGames(): Game[] {
  return applyDemoShowcaseToGames(makeSeedGames(), { demoMode: true });
}

const LibraryContext = createContext<LibraryValue | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [libraryMode, setLibraryMode] = useState<LibraryMode>(() =>
    IS_DEMO_MODE ? "demo" : "empty",
  );
  const [userBackup, setUserBackup] = useState<LibraryUserBackup | null>(null);
  const [games, setGames] = useState<Game[]>(() => (IS_DEMO_MODE ? makeShowcaseDemoGames() : []));
  const gamesRef = useRef<Game[]>(games);
  gamesRef.current = games;
  const libraryModeRef = useRef<LibraryMode>(libraryMode);
  libraryModeRef.current = libraryMode;
  const userBackupRef = useRef<LibraryUserBackup | null>(userBackup);
  userBackupRef.current = userBackup;
  const [seededSystems, setSeededSystems] = useState<string[]>(() => allSeededSystems());
  const seededSystemsRef = useRef<string[]>(seededSystems);
  seededSystemsRef.current = seededSystems;
  const [preferredVariants, setPreferredVariants] = useState<Record<string, string>>({});
  const preferredVariantsRef = useRef<Record<string, string>>(preferredVariants);
  preferredVariantsRef.current = preferredVariants;
  const [ready, setReady] = useState(false);
  const [lastSystemId, setLastSystemId] = useState<string | null>(null);
  const shouldUpgradeStaticDemoRef = useRef(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          version?: number;
          libraryMode?: LibraryMode;
          userBackup?: LibraryUserBackup | null;
          games?: Game[];
          seededSystems?: string[];
          preferredVariants?: Record<string, string>;
        };
        const savedMode: LibraryMode | undefined =
          parsed.libraryMode === "empty" ||
          parsed.libraryMode === "demo" ||
          parsed.libraryMode === "user"
            ? parsed.libraryMode
            : undefined;

        if (parsed.userBackup && Array.isArray(parsed.userBackup.games)) {
          setUserBackup(parsed.userBackup);
        }

        if (Array.isArray(parsed.games)) {
          if (savedMode === "empty") {
            setLibraryMode("empty");
            setGames([]);
            setSeededSystems(allSeededSystems());
            writeRuntimeDemoFlag(false);
          } else if (savedMode === "demo") {
            setLibraryMode("demo");
            setGames(dedupeGamesById(parsed.games));
            setSeededSystems(allSeededSystems());
            writeRuntimeDemoFlag(true);
          } else if (savedMode === "user") {
            setLibraryMode("user");
            setGames(dedupeGamesById(parsed.games));
            setSeededSystems(
              Array.isArray(parsed.seededSystems) ? parsed.seededSystems : allSeededSystems(),
            );
            writeRuntimeDemoFlag(false);
          } else {
            // Legacy storage (before libraryMode existed): preserve existing migration.
            const seeds = makeSeedGames();
            const initialSeeded = Array.isArray(parsed.seededSystems)
              ? parsed.seededSystems
              : LEGACY_SEEDED_SYSTEMS;
            const migrated = migrateLegacySystems(parsed.games, initialSeeded);
            const saved =
              (parsed.version ?? 1) < 4
                ? addSeedArt(migrated.games, seeds, RETIRED_ART_HOST)
                : migrated.games;
            const merged = addMissingSeeds(saved, seeds, migrated.seededSystems);
            setLibraryMode(merged.games.length > 0 ? "user" : "empty");
            setGames(merged.games);
            setSeededSystems(merged.seededSystems);
            writeRuntimeDemoFlag(false);
          }
        }
        if (
          parsed.preferredVariants &&
          typeof parsed.preferredVariants === "object" &&
          !Array.isArray(parsed.preferredVariants)
        ) {
          const cleanMap: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed.preferredVariants)) {
            if (typeof v === "string" && v.trim()) cleanMap[k] = v;
          }
          setPreferredVariants(cleanMap);
        }
      } else if (IS_DEMO_MODE) {
        shouldUpgradeStaticDemoRef.current = true;
        setLibraryMode("demo");
        setGames(makeShowcaseDemoGames());
        setSeededSystems(allSeededSystems());
        writeRuntimeDemoFlag(true);
      } else {
        setLibraryMode("empty");
        setGames([]);
        setSeededSystems(allSeededSystems());
        writeRuntimeDemoFlag(false);
      }
    } catch {
      // Corrupt storage: start cleanly (or showcase when VITE_DEMO_MODE=true).
      if (IS_DEMO_MODE) {
        shouldUpgradeStaticDemoRef.current = true;
        setLibraryMode("demo");
        setGames(makeShowcaseDemoGames());
      } else {
        setLibraryMode("empty");
        setGames([]);
      }
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || !IS_DEMO_MODE || !shouldUpgradeStaticDemoRef.current) return;
    shouldUpgradeStaticDemoRef.current = false;
    let cancelled = false;
    void (async () => {
      try {
        const { buildExpandedDemoGames } = await import("@/data/demo-catalog-expanded");
        if (cancelled || libraryModeRef.current !== "demo") return;
        const expanded = applyDemoShowcaseToGames(buildExpandedDemoGames(makeSeedGames()), {
          demoMode: true,
        });
        setGames(expanded);
        setSeededSystems(allSeededSystems());
      } catch {
        // Keep base makeShowcaseDemoGames() fallback if chunk fails to load.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready]);

  const persistTimerRef = useRef<number | null>(null);
  const persistDirtyRef = useRef(false);
  const latestPersistRef = useRef<{
    version: number;
    libraryMode: LibraryMode;
    userBackup: LibraryUserBackup | null;
    games: Game[];
    seededSystems: string[];
    preferredVariants: Record<string, string>;
  } | null>(null);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (!persistDirtyRef.current || !latestPersistRef.current) return;
    persistDirtyRef.current = false;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistRef.current));
    } catch {
      // Ignore storage quota issues.
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    latestPersistRef.current = {
      version: LIBRARY_STORAGE_VERSION,
      libraryMode,
      userBackup,
      games,
      seededSystems,
      preferredVariants,
    };
    persistDirtyRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(flushPersist, 400);
  }, [games, libraryMode, userBackup, seededSystems, preferredVariants, ready, flushPersist]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushPersist();
    };
    window.addEventListener("pagehide", flushPersist);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flushPersist);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flushPersist();
    };
  }, [flushPersist]);

  const setPreferredVariant = useCallback(
    (systemId: string, groupKey: string, variantName: string, gameId?: string) => {
      const storageKey = preferredVariantStorageKey(systemId, groupKey);
      setPreferredVariants((prev) => ({
        ...prev,
        [storageKey]: variantName,
      }));
      if (gameId && !gameId.startsWith("dat-missing-")) {
        setGames((prev) =>
          prev.map((g) =>
            g.id === gameId
              ? {
                  ...g,
                  datGroupKey: groupKey,
                  preferredVariantName: variantName,
                }
              : g,
          ),
        );
      }
    },
    [],
  );

  const addGame = useCallback((systemId: string, draft: GameDraft) => {
    const game: Game = {
      ...cleanDraft(draft),
      id: crypto.randomUUID(),
      systemId,
      favorite: false,
      plays: 0,
      addedAt: new Date().toISOString(),
    };
    const siblings = siblingSystemsForSharedRom(systemId).map((s) => s.id);
    if (libraryModeRef.current === "empty") {
      setLibraryMode("user");
    }
    setGames((prev) => syncSharedRomWithSiblings([...prev, game], game, siblings));
    return game;
  }, []);

  const setGameFields = useCallback((id: string, patch: Partial<Game>) => {
    setGames((prev) => {
      let updatedGame: Game | null = null;
      const mapped = prev.map((g) => {
        if (g.id !== id) return g;
        updatedGame = { ...g, ...patch };
        return updatedGame;
      });
      if (!updatedGame) return mapped;
      const g = updatedGame as Game;
      const siblings = siblingSystemsForSharedRom(g.systemId).map((s) => s.id);
      return syncSharedRomWithSiblings(mapped, g, siblings);
    });
  }, []);

  const detachLocalCache = useCallback((id: string) => {
    setGames((prev) => detachLocalCachedRom(prev, id));
  }, []);

  const applyRomScanBatch = useCallback(
    (systemId: string, mutations: readonly ScannedRomBatchMutation[]) => {
      const siblings = siblingSystemsForSharedRom(systemId).map((s) => s.id);
      const outcome = applyScannedRomBatchToLibrary(
        gamesRef.current,
        systemId,
        mutations,
        new Date().toISOString(),
        () => crypto.randomUUID(),
        siblings,
      );
      if (libraryModeRef.current === "empty" && outcome.addedCount > 0) {
        setLibraryMode("user");
      }
      setGames(outcome.games);
      return {
        updatedCount: outcome.updatedCount,
        addedCount: outcome.addedCount,
        primaryGame: outcome.primaryGame,
      };
    },
    [],
  );

  const replaceCloudSyncedState = useCallback(
    (next: {
      games: Game[];
      seededSystems?: readonly string[] | undefined;
      preferredVariants?: Record<string, string> | undefined;
    }) => {
      const deduped = dedupeGamesById(next.games);
      setGames(deduped);
      setLibraryMode(deduped.length > 0 ? "user" : "empty");
      writeRuntimeDemoFlag(false);
      if (next.seededSystems) {
        setSeededSystems(sanitizeSeededSystemsForCloudSync(next.seededSystems));
      }
      if (next.preferredVariants) {
        setPreferredVariants(sanitizePreferredVariantsForCloudSync(next.preferredVariants));
      }
    },
    [],
  );

  const enterDemoMode = useCallback(
    async (prefsBackup?: {
      favoriteSystemIds?: readonly string[] | undefined;
      recentSystemIds?: readonly string[] | undefined;
    }): Promise<void> => {
      const curMode = libraryModeRef.current;
      const curGames = gamesRef.current;
      if (curMode === "user" && curGames.length > 0) {
        setUserBackup({
          games: curGames,
          seededSystems: seededSystemsRef.current,
          preferredVariants: preferredVariantsRef.current,
          favoriteSystemIds: prefsBackup?.favoriteSystemIds
            ? [...prefsBackup.favoriteSystemIds]
            : undefined,
          recentSystemIds: prefsBackup?.recentSystemIds
            ? [...prefsBackup.recentSystemIds]
            : undefined,
        });
      }
      let nextGames: Game[];
      try {
        const { buildExpandedDemoGames } = await import("@/data/demo-catalog-expanded");
        nextGames = applyDemoShowcaseToGames(buildExpandedDemoGames(makeSeedGames()), {
          demoMode: true,
        });
      } catch {
        nextGames = makeShowcaseDemoGames();
      }
      writeRuntimeDemoFlag(true);
      setLibraryMode("demo");
      setGames(nextGames);
      setSeededSystems(allSeededSystems());
    },
    [],
  );

  const exitDemoMode = useCallback((): LibraryUserBackup | null => {
    const backup = userBackupRef.current;
    writeRuntimeDemoFlag(false);
    if (backup && Array.isArray(backup.games)) {
      setGames(dedupeGamesById(backup.games));
      setSeededSystems(backup.seededSystems.length > 0 ? backup.seededSystems : allSeededSystems());
      setPreferredVariants(backup.preferredVariants ?? {});
      setLibraryMode(backup.games.length > 0 ? "user" : "empty");
      setUserBackup(null);
      return backup;
    }
    setGames([]);
    setSeededSystems(allSeededSystems());
    setPreferredVariants({});
    setLibraryMode("empty");
    setUserBackup(null);
    return null;
  }, []);

  const startEmpty = useCallback(() => {
    writeRuntimeDemoFlag(false);
    setUserBackup(null);
    setLibraryMode("empty");
    setGames([]);
    setSeededSystems(allSeededSystems());
    setPreferredVariants({});
  }, []);

  const isDemoActive = libraryMode === "demo" || IS_DEMO_MODE;

  const value = useMemo<LibraryValue>(
    () => ({
      games,
      libraryMode,
      isDemoActive,
      hasUserBackup: userBackup !== null,
      seededSystems,
      preferredVariants,
      ready,
      lastSystemId,
      setLastSystemId,
      setPreferredVariant,
      addGame,
      applyRomScanBatch,
      updateGame: (id, draft) => {
        const clean = cleanDraft(draft);
        setGames((prev) => {
          let updatedGame: Game | null = null;
          const mapped = prev.map((g) => {
            if (g.id !== id) return g;
            updatedGame = { ...g, ...clean };
            return updatedGame;
          });
          if (!updatedGame) return mapped;
          const g = updatedGame as Game;
          const siblings = siblingSystemsForSharedRom(g.systemId).map((s) => s.id);
          return syncSharedRomWithSiblings(mapped, g, siblings);
        });
      },
      setGameFields,
      detachLocalCache,
      removeGame: (id) => setGames((prev) => prev.filter((g) => g.id !== id)),
      favorite: (id) => setGames((prev) => toggleFavorite(prev, id)),
      play: (id) => setGames((prev) => recordPlay(prev, id, new Date().toISOString())),
      addPlayTime: (id, deltaSeconds) =>
        setGames((prev) => addPlayTimeToGames(prev, id, deltaSeconds)),
      toggleAchievement: (gameId, achievementId) =>
        setGames((prev) => toggleAchievementInGames(prev, gameId, achievementId)),
      appendAchievements: (gameId, incoming, sources) =>
        setGames((prev) => appendAchievementsToGames(prev, gameId, incoming, sources)),
      replaceAchievements: (gameId, incoming, sources) =>
        setGames((prev) => replaceAchievementsInGames(prev, gameId, incoming, sources)),
      removeAchievement: (gameId, achievementId) =>
        setGames((prev) => removeAchievementFromGames(prev, gameId, achievementId)),
      clearAchievements: (gameId) => setGames((prev) => clearAchievementsInGames(prev, gameId)),
      setGameSpeedrun: (gameId, speedrun) =>
        setGames((prev) => setGameSpeedrunInGames(prev, gameId, speedrun)),
      startSpeedrunAttempt: (gameId, categoryId) =>
        setGames((prev) => incrementSpeedrunAttemptInGames(prev, gameId, categoryId)),
      resetSpeedrunAttempts: (gameId, categoryId) =>
        setGames((prev) => resetSpeedrunAttemptsInGames(prev, gameId, categoryId)),
      recordSpeedrunRun: (gameId, run) =>
        setGames((prev) => recordSpeedrunRunInGames(prev, gameId, run)),
      replaceAll: (next) => {
        const deduped = dedupeGamesById(next);
        setGames(deduped);
        setLibraryMode(deduped.length > 0 ? "user" : "empty");
      },
      replaceCloudSyncedState,
      enterDemoMode,
      exitDemoMode,
      startEmpty,
      resetToSamples: () => {
        writeRuntimeDemoFlag(true);
        setLibraryMode("demo");
        setGames(makeShowcaseDemoGames());
        setSeededSystems(allSeededSystems());
        setPreferredVariants({});
      },
    }),
    [
      games,
      libraryMode,
      isDemoActive,
      userBackup,
      seededSystems,
      preferredVariants,
      ready,
      lastSystemId,
      setPreferredVariant,
      addGame,
      applyRomScanBatch,
      setGameFields,
      detachLocalCache,
      replaceCloudSyncedState,
      enterDemoMode,
      exitDemoMode,
      startEmpty,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useOptionalLibrary() {
  return useContext(LibraryContext);
}

export function useLibrary() {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used inside LibraryProvider");
  return ctx;
}
