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
import { applyDemoShowcaseToGames } from "@/lib/demo-mode";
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
const LIBRARY_STORAGE_VERSION = 7;
const RETIRED_ART_HOST = "https://thumbnails.libretro.com/";

interface LibraryValue {
  games: Game[];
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
  resetToSamples: () => void;
}

function allSeededSystems(): string[] {
  return [...new Set(makeSeedGames().map((g) => g.systemId))];
}

const LibraryContext = createContext<LibraryValue | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [games, setGames] = useState<Game[]>(() => makeSeedGames());
  const gamesRef = useRef<Game[]>(games);
  gamesRef.current = games;
  const [seededSystems, setSeededSystems] = useState<string[]>(() => allSeededSystems());
  const [preferredVariants, setPreferredVariants] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [lastSystemId, setLastSystemId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          version?: number;
          games?: Game[];
          seededSystems?: string[];
          preferredVariants?: Record<string, string>;
        };
        if (Array.isArray(parsed.games)) {
          const seeds = makeSeedGames();
          const initialSeeded = Array.isArray(parsed.seededSystems)
            ? parsed.seededSystems
            : LEGACY_SEEDED_SYSTEMS;
          const migrated = migrateLegacySystems(parsed.games, initialSeeded);
          // Before v3 there were no game images; v3 used an image host that stopped answering.
          const saved =
            (parsed.version ?? 1) < 4
              ? addSeedArt(migrated.games, seeds, RETIRED_ART_HOST)
              : migrated.games;
          const merged = addMissingSeeds(saved, seeds, migrated.seededSystems);
          setGames(merged.games);
          setSeededSystems(merged.seededSystems);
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
      } else {
        const showcaseGames = applyDemoShowcaseToGames(makeSeedGames());
        if (showcaseGames.some((g) => g.plays > 0)) {
          setGames(showcaseGames);
        }
      }
    } catch {
      // Corrupt storage: keep the sample library.
    }
    setReady(true);
  }, []);

  const persistTimerRef = useRef<number | null>(null);
  const persistDirtyRef = useRef(false);
  const latestPersistRef = useRef<{
    version: number;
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
      games,
      seededSystems,
      preferredVariants,
    };
    persistDirtyRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(flushPersist, 400);
  }, [games, seededSystems, preferredVariants, ready, flushPersist]);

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
      const touchedRom =
        "localRomPath" in patch ||
        "romPath" in patch ||
        "driveFileId" in patch ||
        "romFileName" in patch ||
        "romUrl" in patch;
      if (!touchedRom) return mapped;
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
      const nowIso = new Date().toISOString();
      const res = applyScannedRomBatchToLibrary(
        gamesRef.current,
        systemId,
        mutations,
        nowIso,
        () => crypto.randomUUID(),
        siblings,
      );
      gamesRef.current = res.games;
      setGames(res.games);
      return {
        updatedCount: res.updatedCount,
        addedCount: res.addedCount,
        primaryGame: res.primaryGame,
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
      setGames(dedupeGamesById(next.games));
      if (next.seededSystems) {
        setSeededSystems(sanitizeSeededSystemsForCloudSync(next.seededSystems));
      }
      if (next.preferredVariants) {
        setPreferredVariants(sanitizePreferredVariantsForCloudSync(next.preferredVariants));
      }
    },
    [],
  );

  const value = useMemo<LibraryValue>(
    () => ({
      games,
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
      replaceAll: (next) => setGames(dedupeGamesById(next)),
      replaceCloudSyncedState,
      resetToSamples: () => {
        setGames(makeSeedGames());
        setSeededSystems(allSeededSystems());
        setPreferredVariants({});
      },
    }),
    [
      games,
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
