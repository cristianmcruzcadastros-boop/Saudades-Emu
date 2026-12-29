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

import type { EmulatorId } from "@/data/emulators";
import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  copySystemControllerProfile,
  loadControllerProfilesState,
  mergeControllerProfilesStates,
  normalizeControllerProfilesState,
  removeGenericGamepadCalibrationFromState,
  resetGlobalShortcuts,
  resetGlobalTurboBinding,
  resetSystemControllerProfile,
  saveControllerProfilesState,
  setGamepadLabelStyle,
  updateGlobalShortcutBinding,
  updateGlobalTurboBinding,
  updateSystemControlBinding,
  upsertGenericGamepadCalibrationInState,
  type ConsoleControlId,
  type ControlBindingPair,
  type ControllerProfilesState,
  type GamepadLabelStyle,
  type SystemShortcutControlId,
} from "@/lib/controller-mapping";
import { getDemoInitialFavoriteSystemIds, getDemoInitialRecentSystemIds } from "@/lib/demo-mode";
import {
  saveGenericGamepadCalibrations,
  type GenericGamepadCalibration,
} from "@/lib/gamepad-universal";
import {
  DEFAULT_EMULATOR_SETTINGS_STATE,
  normalizeEmulatorSettingsState,
  type EmulatorOverrideConfig,
  type EmulatorRuntimeConfig,
  type EmulatorSettingsState,
} from "@/lib/emulator-config";
import { normalizeExecutionMode, type ExecutionPreferenceMode } from "@/lib/launch-router";
import type { SaveConflictPolicy } from "@/lib/library-core";
import {
  mergeCloudPreferencesPayload,
  type CloudPreferencesPayload,
} from "@/lib/cloud-preferences";
import { DEFAULT_SCREENSCRAPER_ACCOUNT, type ScreenScraperAccountState } from "@/lib/screenscraper";
import {
  DEFAULT_SPEEDRUN_SETTINGS_CONFIG,
  sanitizeSpeedrunSettingsConfig,
  type SpeedrunSettingsConfig,
} from "@/lib/speedrun";

const STORAGE_KEY = "nexo-preferences-v1";
const PORTABLE_SETTINGS_KEYS = new Set<keyof NexoSettings>([
  "animations",
  "confirmExit",
  "unifiedBackground",
  "catalog1G1R",
  "autoEnrichMetadata",
  "saveConflictPolicy",
  "cacheLimitGb",
  "autoSyncDrive",
  "driveFolderPath",
  "emulatorConfig",
  "speedrunConfig",
]);

export interface PcLocalFolderEntry {
  systemId: string;
  folderPath: string;
  fileCount: number;
  scannedAt: string;
}

export interface NexoSettings {
  animations: boolean;
  confirmExit: boolean;
  unifiedBackground: boolean;
  cacheLimitGb: number | null;
  biosDirectory: string | null;
  biosLinks: Record<string, string>;
  autoSyncDrive: boolean;
  driveFolderPath: string | null;
  saveConflictPolicy: SaveConflictPolicy;
  driveDemoEnabled: boolean;
  catalog1G1R: boolean;
  autoEnrichMetadata: boolean;
  executionMode: ExecutionPreferenceMode;
  preferPcAgentForWebGames: boolean;
  gameExecutionOverrides: Record<string, "browser" | "pc">;
  pcLocalFolders: PcLocalFolderEntry[];
  screenScraper: ScreenScraperAccountState;
  emulatorConfig: EmulatorSettingsState;
  controllerProfiles: ControllerProfilesState;
  speedrunConfig: SpeedrunSettingsConfig;
}

export const DEFAULT_SETTINGS: NexoSettings = {
  animations: true,
  confirmExit: true,
  unifiedBackground: true,
  cacheLimitGb: 50,
  biosDirectory: null,
  biosLinks: {},
  autoSyncDrive: true,
  driveFolderPath: null,
  saveConflictPolicy: "ask",
  driveDemoEnabled: false,
  catalog1G1R: true,
  autoEnrichMetadata: true,
  executionMode: "auto",
  preferPcAgentForWebGames: false,
  gameExecutionOverrides: {},
  pcLocalFolders: [],
  screenScraper: DEFAULT_SCREENSCRAPER_ACCOUNT,
  emulatorConfig: DEFAULT_EMULATOR_SETTINGS_STATE,
  controllerProfiles: DEFAULT_CONTROLLER_PROFILES_STATE,
  speedrunConfig: DEFAULT_SPEEDRUN_SETTINGS_CONFIG,
};

interface StoredPreferences {
  updatedAt?: string | null | undefined;
  favoriteSystemIds: string[];
  recentSystemIds: string[];
  settings: Partial<Omit<NexoSettings, "controllerProfiles">> & {
    controllerProfiles?: ControllerProfilesState | undefined;
  };
}

interface PreferencesValue {
  ready: boolean;
  preferencesUpdatedAt: string | null;
  favoriteSystemIds: string[];
  recentSystemIds: string[];
  settings: NexoSettings;
  isFavoriteSystem: (systemId: string) => boolean;
  toggleFavoriteSystem: (systemId: string) => boolean;
  removeFavoriteSystem: (systemId: string) => void;
  recordVisitedSystem: (systemId: string) => void;
  updateSettings: (patch: Partial<NexoSettings>) => void;
  setGameExecutionOverride: (gameId: string, target: "browser" | "pc" | null) => void;
  setBiosLink: (systemId: string, biosPath: string | null) => void;
  upsertPcLocalFolder: (entry: PcLocalFolderEntry) => void;
  removePcLocalFolder: (systemId: string, folderPath: string) => void;
  setScreenScraperAccount: (account: ScreenScraperAccountState) => void;
  disconnectScreenScraper: () => void;
  updateGlobalEmulatorConfig: (patch: Partial<EmulatorRuntimeConfig>) => void;
  updateEmulatorOverride: (emulatorId: EmulatorId, patch: Partial<EmulatorOverrideConfig>) => void;
  resetEmulatorConfig: (emulatorId?: EmulatorId) => void;
  updateControllerBinding: (
    systemId: string,
    controlId: ConsoleControlId,
    patch: Partial<ControlBindingPair>,
  ) => void;
  updateGlobalTurboBinding?: ((patch: Partial<ControlBindingPair>) => void) | undefined;
  resetGlobalTurboBinding?: (() => void) | undefined;
  updateGlobalShortcutBinding?:
    ((controlId: SystemShortcutControlId, patch: Partial<ControlBindingPair>) => void) | undefined;
  resetGlobalShortcuts?: (() => void) | undefined;
  resetControllerProfile: (systemId: string) => void;
  copyControllerProfile: (fromSystemId: string, toSystemId: string) => void;
  setControllerLabelStyle: (style: GamepadLabelStyle) => void;
  upsertGenericGamepadCalibration: (calibration: GenericGamepadCalibration) => void;
  removeGenericGamepadCalibration: (gamepadId: string) => void;
  mergeCloudControllerProfiles: (cloudProfiles: ControllerProfilesState) => void;
  mergeCloudPreferences: (cloudPrefs: CloudPreferencesPayload) => void;
  updateSpeedrunConfig: (patch: Partial<SpeedrunSettingsConfig>) => void;
  setSystemLists: (
    favoriteSystemIds: readonly string[],
    recentSystemIds: readonly string[],
  ) => void;
  resetPreferences: () => void;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferencesUpdatedAt, setPreferencesUpdatedAt] = useState<string | null>(null);
  const [favoriteSystemIds, setFavoriteSystemIds] = useState<string[]>([]);
  const [recentSystemIds, setRecentSystemIds] = useState<string[]>([]);
  const [settings, setSettings] = useState<NexoSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
        if (typeof parsed.updatedAt === "string" && parsed.updatedAt.trim()) {
          setPreferencesUpdatedAt(parsed.updatedAt);
        }
        const normalizeId = (id: string) => (id === "neogeo" ? "neogeo-aes" : id);
        if (Array.isArray(parsed.favoriteSystemIds)) {
          setFavoriteSystemIds([
            ...new Set(
              parsed.favoriteSystemIds
                .filter((x): x is string => typeof x === "string")
                .map(normalizeId),
            ),
          ]);
        }
        if (Array.isArray(parsed.recentSystemIds)) {
          setRecentSystemIds([
            ...new Set(
              parsed.recentSystemIds
                .filter((x): x is string => typeof x === "string")
                .map(normalizeId),
            ),
          ]);
        }
        if (parsed.settings && typeof parsed.settings === "object") {
          const biosLinks = { ...(parsed.settings.biosLinks ?? {}) };
          if (biosLinks["neogeo"] && !biosLinks["neogeo-aes"]) {
            biosLinks["neogeo-aes"] = biosLinks["neogeo"];
          }
          delete biosLinks["neogeo"];
          const resolvedMode = normalizeExecutionMode(
            parsed.settings.executionMode,
            parsed.settings.preferPcAgentForWebGames,
          );
          const rawOverrides = parsed.settings.gameExecutionOverrides;
          const sanitizedOverrides: Record<string, "browser" | "pc"> = {};
          if (rawOverrides && typeof rawOverrides === "object") {
            for (const [k, v] of Object.entries(rawOverrides)) {
              if (v === "browser" || v === "pc") {
                sanitizedOverrides[k] = v;
              }
            }
          }
          setSettings({
            ...DEFAULT_SETTINGS,
            ...parsed.settings,
            executionMode: resolvedMode,
            preferPcAgentForWebGames: resolvedMode === "prefer-pc",
            gameExecutionOverrides: sanitizedOverrides,
            biosLinks,
            pcLocalFolders: Array.isArray(parsed.settings.pcLocalFolders)
              ? parsed.settings.pcLocalFolders
              : [],
            screenScraper: {
              ...DEFAULT_SCREENSCRAPER_ACCOUNT,
              ...(parsed.settings.screenScraper ?? {}),
              // Never hydrate passwords from localStorage; keep passwords in session memory only.
              password: "",
            },
            emulatorConfig: normalizeEmulatorSettingsState(parsed.settings.emulatorConfig),
            controllerProfiles: parsed.settings.controllerProfiles
              ? normalizeControllerProfilesState(parsed.settings.controllerProfiles)
              : loadControllerProfilesState(),
            speedrunConfig: sanitizeSpeedrunSettingsConfig(parsed.settings.speedrunConfig),
          });
        } else {
          const standaloneProfiles = loadControllerProfilesState();
          if (
            Object.keys(standaloneProfiles.perSystem).length > 0 ||
            standaloneProfiles.labelStyle !== "auto" ||
            Boolean(standaloneProfiles.globalTurbo) ||
            Boolean(
              standaloneProfiles.globalShortcuts &&
              Object.keys(standaloneProfiles.globalShortcuts).length > 0,
            ) ||
            Boolean(
              standaloneProfiles.genericCalibrations &&
              Object.keys(standaloneProfiles.genericCalibrations).length > 0,
            )
          ) {
            setSettings((prev) => ({ ...prev, controllerProfiles: standaloneProfiles }));
          }
        }
      } else {
        const demoFavorites = getDemoInitialFavoriteSystemIds();
        if (demoFavorites.length > 0) setFavoriteSystemIds(demoFavorites);
        const demoRecents = getDemoInitialRecentSystemIds();
        if (demoRecents.length > 0) setRecentSystemIds(demoRecents);
        const standaloneProfiles = loadControllerProfilesState();
        if (
          Object.keys(standaloneProfiles.perSystem).length > 0 ||
          standaloneProfiles.labelStyle !== "auto" ||
          Boolean(standaloneProfiles.globalTurbo) ||
          Boolean(
            standaloneProfiles.globalShortcuts &&
            Object.keys(standaloneProfiles.globalShortcuts).length > 0,
          ) ||
          Boolean(
            standaloneProfiles.genericCalibrations &&
            Object.keys(standaloneProfiles.genericCalibrations).length > 0,
          )
        ) {
          setSettings((prev) => ({ ...prev, controllerProfiles: standaloneProfiles }));
        }
      }
    } catch {
      // Corrupt storage: fall back to defaults.
    }
    setReady(true);
  }, []);

  const persistTimerRef = useRef<number | null>(null);
  const persistDirtyRef = useRef(false);
  const lastSavedProfilesRef = useRef<ControllerProfilesState | null>(null);
  const latestPersistRef = useRef<{
    payload: StoredPreferences;
    controllerProfiles: ControllerProfilesState;
  } | null>(null);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (!persistDirtyRef.current || !latestPersistRef.current) return;
    persistDirtyRef.current = false;
    const { payload, controllerProfiles } = latestPersistRef.current;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues.
    }
    if (lastSavedProfilesRef.current !== controllerProfiles) {
      lastSavedProfilesRef.current = controllerProfiles;
      saveControllerProfilesState(controllerProfiles);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    // Strip controllerProfiles (stored once under CONTROLLER_PROFILES_STORAGE_KEY)
    // and ScreenScraper password (kept in session memory only).
    const { controllerProfiles, screenScraper, ...restSettings } = settings;
    const payload: StoredPreferences = {
      updatedAt: preferencesUpdatedAt,
      favoriteSystemIds,
      recentSystemIds,
      settings: {
        ...restSettings,
        screenScraper: {
          ...screenScraper,
          password: "",
        },
      },
    };
    latestPersistRef.current = { payload, controllerProfiles };
    persistDirtyRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(flushPersist, 350);
  }, [preferencesUpdatedAt, favoriteSystemIds, recentSystemIds, settings, ready, flushPersist]);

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

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("reduce-motion", !settings.animations);
  }, [settings.animations]);

  const isFavoriteSystem = useCallback(
    (systemId: string) => favoriteSystemIds.includes(systemId),
    [favoriteSystemIds],
  );

  const toggleFavoriteSystem = useCallback(
    (systemId: string) => {
      const exists = favoriteSystemIds.includes(systemId);
      setFavoriteSystemIds((prev) =>
        prev.includes(systemId) ? prev.filter((id) => id !== systemId) : [...prev, systemId],
      );
      setPreferencesUpdatedAt(new Date().toISOString());
      return !exists;
    },
    [favoriteSystemIds],
  );

  const removeFavoriteSystem = useCallback((systemId: string) => {
    setFavoriteSystemIds((prev) => prev.filter((id) => id !== systemId));
    setPreferencesUpdatedAt(new Date().toISOString());
  }, []);

  const recordVisitedSystem = useCallback((systemId: string) => {
    setRecentSystemIds((prev) => [systemId, ...prev.filter((id) => id !== systemId)].slice(0, 12));
    setPreferencesUpdatedAt(new Date().toISOString());
  }, []);

  const updateSettings = useCallback((patch: Partial<NexoSettings>) => {
    const touchesPortable = (Object.keys(patch) as (keyof NexoSettings)[]).some((k) =>
      PORTABLE_SETTINGS_KEYS.has(k),
    );
    if (touchesPortable) {
      setPreferencesUpdatedAt(new Date().toISOString());
    }
    setSettings((prev) => {
      const next: NexoSettings = { ...prev, ...patch };
      if (patch.executionMode !== undefined) {
        next.preferPcAgentForWebGames = patch.executionMode === "prefer-pc";
      } else if (patch.preferPcAgentForWebGames !== undefined) {
        next.executionMode = patch.preferPcAgentForWebGames ? "prefer-pc" : "auto";
      }
      return next;
    });
  }, []);

  const setGameExecutionOverride = useCallback(
    (gameId: string, target: "browser" | "pc" | null) => {
      setSettings((prev) => {
        const nextOverrides = { ...prev.gameExecutionOverrides };
        if (target === "browser" || target === "pc") {
          nextOverrides[gameId] = target;
        } else {
          delete nextOverrides[gameId];
        }
        return { ...prev, gameExecutionOverrides: nextOverrides };
      });
    },
    [],
  );

  const setBiosLink = useCallback((systemId: string, biosPath: string | null) => {
    setSettings((prev) => {
      const next = { ...prev.biosLinks };
      if (biosPath) next[systemId] = biosPath;
      else delete next[systemId];
      return { ...prev, biosLinks: next };
    });
  }, []);

  const upsertPcLocalFolder = useCallback((entry: PcLocalFolderEntry) => {
    setSettings((prev) => {
      const normalized = entry.folderPath.trim();
      const filtered = prev.pcLocalFolders.filter(
        (f) => !(f.systemId === entry.systemId && f.folderPath === normalized),
      );
      return {
        ...prev,
        pcLocalFolders: [{ ...entry, folderPath: normalized }, ...filtered].slice(0, 60),
      };
    });
  }, []);

  const removePcLocalFolder = useCallback((systemId: string, folderPath: string) => {
    setSettings((prev) => ({
      ...prev,
      pcLocalFolders: prev.pcLocalFolders.filter(
        (f) => !(f.systemId === systemId && f.folderPath === folderPath),
      ),
    }));
  }, []);

  const setScreenScraperAccount = useCallback((account: ScreenScraperAccountState) => {
    setSettings((prev) => ({ ...prev, screenScraper: account }));
  }, []);

  const disconnectScreenScraper = useCallback(() => {
    setSettings((prev) => ({ ...prev, screenScraper: DEFAULT_SCREENSCRAPER_ACCOUNT }));
  }, []);

  const updateGlobalEmulatorConfig = useCallback((patch: Partial<EmulatorRuntimeConfig>) => {
    setPreferencesUpdatedAt(new Date().toISOString());
    setSettings((prev) => ({
      ...prev,
      emulatorConfig: normalizeEmulatorSettingsState({
        ...prev.emulatorConfig,
        global: { ...prev.emulatorConfig.global, ...patch },
      }),
    }));
  }, []);

  const updateEmulatorOverride = useCallback(
    (emulatorId: EmulatorId, patch: Partial<EmulatorOverrideConfig>) => {
      setPreferencesUpdatedAt(new Date().toISOString());
      setSettings((prev) => {
        const cur = prev.emulatorConfig.perEmulator[emulatorId] ?? { useGlobal: true };
        return {
          ...prev,
          emulatorConfig: normalizeEmulatorSettingsState({
            ...prev.emulatorConfig,
            perEmulator: {
              ...prev.emulatorConfig.perEmulator,
              [emulatorId]: { ...cur, ...patch },
            },
          }),
        };
      });
    },
    [],
  );

  const resetEmulatorConfig = useCallback((emulatorId?: EmulatorId) => {
    setPreferencesUpdatedAt(new Date().toISOString());
    setSettings((prev) => {
      if (!emulatorId) {
        return { ...prev, emulatorConfig: DEFAULT_EMULATOR_SETTINGS_STATE };
      }
      const nextPer = { ...prev.emulatorConfig.perEmulator };
      delete nextPer[emulatorId];
      return {
        ...prev,
        emulatorConfig: normalizeEmulatorSettingsState({
          ...prev.emulatorConfig,
          perEmulator: nextPer,
        }),
      };
    });
  }, []);

  const updateControllerBinding = useCallback(
    (systemId: string, controlId: ConsoleControlId, patch: Partial<ControlBindingPair>) => {
      setSettings((prev) => ({
        ...prev,
        controllerProfiles: updateSystemControlBinding(
          prev.controllerProfiles,
          systemId,
          controlId,
          patch,
        ),
      }));
    },
    [],
  );

  const updateGlobalTurboBindingCallback = useCallback((patch: Partial<ControlBindingPair>) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: updateGlobalTurboBinding(prev.controllerProfiles, patch),
    }));
  }, []);

  const resetGlobalTurboBindingCallback = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: resetGlobalTurboBinding(prev.controllerProfiles),
    }));
  }, []);

  const updateGlobalShortcutBindingCallback = useCallback(
    (controlId: SystemShortcutControlId, patch: Partial<ControlBindingPair>) => {
      setSettings((prev) => ({
        ...prev,
        controllerProfiles: updateGlobalShortcutBinding(prev.controllerProfiles, controlId, patch),
      }));
    },
    [],
  );

  const resetGlobalShortcutsCallback = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: resetGlobalShortcuts(prev.controllerProfiles),
    }));
  }, []);

  const resetControllerProfile = useCallback((systemId: string) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: resetSystemControllerProfile(prev.controllerProfiles, systemId),
    }));
  }, []);

  const copyControllerProfile = useCallback((fromSystemId: string, toSystemId: string) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: copySystemControllerProfile(
        prev.controllerProfiles,
        fromSystemId,
        toSystemId,
      ),
    }));
  }, []);

  const setControllerLabelStyle = useCallback((labelStyle: GamepadLabelStyle) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: setGamepadLabelStyle(prev.controllerProfiles, labelStyle),
    }));
  }, []);

  const upsertGenericGamepadCalibration = useCallback((calibration: GenericGamepadCalibration) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: upsertGenericGamepadCalibrationInState(
        prev.controllerProfiles,
        calibration,
      ),
    }));
  }, []);

  const removeGenericGamepadCalibration = useCallback((gamepadId: string) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: removeGenericGamepadCalibrationFromState(
        prev.controllerProfiles,
        gamepadId,
      ),
    }));
  }, []);

  const mergeCloudControllerProfiles = useCallback((cloudProfiles: ControllerProfilesState) => {
    setSettings((prev) => ({
      ...prev,
      controllerProfiles: mergeControllerProfilesStates(prev.controllerProfiles, cloudProfiles),
    }));
  }, []);

  const mergeCloudPreferences = useCallback(
    (cloudPrefs: CloudPreferencesPayload) => {
      const merged = mergeCloudPreferencesPayload(
        {
          updatedAt: preferencesUpdatedAt,
          favoriteSystemIds,
          recentSystemIds,
          settings: settings as unknown as Record<string, unknown>,
        },
        cloudPrefs,
      );
      if (!merged.changed) return;
      setPreferencesUpdatedAt(merged.updatedAt);
      setFavoriteSystemIds(merged.favoriteSystemIds);
      setRecentSystemIds(merged.recentSystemIds);
      setSettings((prev) => ({
        ...prev,
        ...(merged.settings as Partial<NexoSettings>),
        controllerProfiles: prev.controllerProfiles,
      }));
    },
    [favoriteSystemIds, preferencesUpdatedAt, recentSystemIds, settings],
  );

  const updateSpeedrunConfig = useCallback((patch: Partial<SpeedrunSettingsConfig>) => {
    setPreferencesUpdatedAt(new Date().toISOString());
    setSettings((prev) => ({
      ...prev,
      speedrunConfig: sanitizeSpeedrunSettingsConfig({
        ...prev.speedrunConfig,
        ...patch,
        hotkeys: patch.hotkeys
          ? { ...prev.speedrunConfig.hotkeys, ...patch.hotkeys }
          : prev.speedrunConfig.hotkeys,
      }),
    }));
  }, []);

  const setSystemLists = useCallback(
    (nextFavorites: readonly string[], nextRecents: readonly string[]) => {
      setFavoriteSystemIds([...new Set(nextFavorites)]);
      setRecentSystemIds([...new Set(nextRecents)].slice(0, 12));
    },
    [],
  );

  const resetPreferences = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    persistDirtyRef.current = false;
    lastSavedProfilesRef.current = DEFAULT_CONTROLLER_PROFILES_STATE;
    latestPersistRef.current = null;
    setPreferencesUpdatedAt(null);
    setFavoriteSystemIds([]);
    setRecentSystemIds([]);
    setSettings(DEFAULT_SETTINGS);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      saveControllerProfilesState(DEFAULT_CONTROLLER_PROFILES_STATE);
      saveGenericGamepadCalibrations({});
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const value = useMemo<PreferencesValue>(
    () => ({
      ready,
      preferencesUpdatedAt,
      favoriteSystemIds,
      recentSystemIds,
      settings,
      isFavoriteSystem,
      toggleFavoriteSystem,
      removeFavoriteSystem,
      recordVisitedSystem,
      updateSettings,
      setGameExecutionOverride,
      setBiosLink,
      upsertPcLocalFolder,
      removePcLocalFolder,
      setScreenScraperAccount,
      disconnectScreenScraper,
      updateGlobalEmulatorConfig,
      updateEmulatorOverride,
      resetEmulatorConfig,
      updateControllerBinding,
      updateGlobalTurboBinding: updateGlobalTurboBindingCallback,
      resetGlobalTurboBinding: resetGlobalTurboBindingCallback,
      updateGlobalShortcutBinding: updateGlobalShortcutBindingCallback,
      resetGlobalShortcuts: resetGlobalShortcutsCallback,
      resetControllerProfile,
      copyControllerProfile,
      setControllerLabelStyle,
      upsertGenericGamepadCalibration,
      removeGenericGamepadCalibration,
      mergeCloudControllerProfiles,
      mergeCloudPreferences,
      updateSpeedrunConfig,
      setSystemLists,
      resetPreferences,
    }),
    [
      ready,
      preferencesUpdatedAt,
      favoriteSystemIds,
      recentSystemIds,
      settings,
      isFavoriteSystem,
      toggleFavoriteSystem,
      removeFavoriteSystem,
      recordVisitedSystem,
      updateSettings,
      setGameExecutionOverride,
      setBiosLink,
      upsertPcLocalFolder,
      removePcLocalFolder,
      setScreenScraperAccount,
      disconnectScreenScraper,
      updateGlobalEmulatorConfig,
      updateEmulatorOverride,
      resetEmulatorConfig,
      updateControllerBinding,
      updateGlobalTurboBindingCallback,
      resetGlobalTurboBindingCallback,
      updateGlobalShortcutBindingCallback,
      resetGlobalShortcutsCallback,
      resetControllerProfile,
      copyControllerProfile,
      setControllerLabelStyle,
      upsertGenericGamepadCalibration,
      removeGenericGamepadCalibration,
      mergeCloudControllerProfiles,
      mergeCloudPreferences,
      updateSpeedrunConfig,
      setSystemLists,
      resetPreferences,
    ],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error("usePreferences must be used inside PreferencesProvider");
  return ctx;
}
