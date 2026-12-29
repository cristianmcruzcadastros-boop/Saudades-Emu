import type { EmulatorId } from "@/data/emulators";
import {
  clampVolume,
  DEFAULT_EMULATOR_RUNTIME_CONFIG,
  type EmulatorAspectRatio,
  type EmulatorExitShortcut,
  type EmulatorGraphicsApi,
  type EmulatorOverrideConfig,
  type EmulatorResolutionScale,
  type EmulatorRuntimeConfig,
  type EmulatorSettingsState,
  type EmulatorShaderFilter,
} from "@/lib/emulator-config";
import type { SaveConflictPolicy } from "@/lib/library-core";
import { sanitizeSpeedrunSettingsConfig, type SpeedrunSettingsConfig } from "@/lib/speedrun";

export interface CloudPreferencesPayload {
  updatedAt: string;
  favoriteSystemIds: string[];
  recentSystemIds: string[];
  animations: boolean;
  confirmExit: boolean;
  unifiedBackground: boolean;
  catalog1G1R: boolean;
  autoEnrichMetadata: boolean;
  saveConflictPolicy: SaveConflictPolicy;
  cacheLimitGb: number | null;
  autoSyncDrive: boolean;
  driveFolderPath: string | null;
  emulatorConfig: EmulatorSettingsState;
  speedrunConfig?: SpeedrunSettingsConfig | undefined;
}

export interface PortablePreferencesInput {
  updatedAt?: string | null | undefined;
  favoriteSystemIds?: readonly string[] | null | undefined;
  recentSystemIds?: readonly string[] | null | undefined;
  settings?: Record<string, unknown> | null | undefined;
}

const VALID_EMULATOR_IDS = new Set<EmulatorId>([
  "retroarch",
  "mame",
  "duckstation",
  "pcsx2",
  "rpcs3",
  "shadps4",
  "xemu",
  "xenia-canary",
  "dolphin",
  "cemu",
  "ppsspp",
  "azahar",
  "melonds",
  "vita3k",
  "ryujinx",
  "eka2l1",
]);

const VALID_RESOLUTION_SCALES = new Set<EmulatorResolutionScale>(["1x", "2x", "3x", "4x", "6x"]);
const VALID_GRAPHICS_APIS = new Set<EmulatorGraphicsApi>(["auto", "vulkan", "opengl", "d3d12"]);
const VALID_ASPECT_RATIOS = new Set<EmulatorAspectRatio>(["4:3", "16:9", "stretch"]);
const VALID_SHADER_FILTERS = new Set<EmulatorShaderFilter>(["sharp", "bilinear", "crt"]);
const VALID_EXIT_SHORTCUTS = new Set<EmulatorExitShortcut>([
  "start-select",
  "esc",
  "l3-r3",
  "hold-start",
]);
const VALID_SAVE_CONFLICT_POLICIES = new Set<SaveConflictPolicy>([
  "ask",
  "auto-newest",
  "keep-current",
]);

function normalizeSystemIdList(list: readonly string[] | null | undefined, max?: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized = trimmed === "neogeo" ? "neogeo-aes" : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (max !== undefined && out.length >= max) break;
  }
  return out;
}

function sanitizePartialRuntimeConfig(raw: unknown): Partial<EmulatorRuntimeConfig> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<EmulatorRuntimeConfig> = {};

  if (
    typeof obj["resolutionScale"] === "string" &&
    VALID_RESOLUTION_SCALES.has(obj["resolutionScale"] as EmulatorResolutionScale)
  ) {
    out.resolutionScale = obj["resolutionScale"] as EmulatorResolutionScale;
  }
  if (
    typeof obj["graphicsApi"] === "string" &&
    VALID_GRAPHICS_APIS.has(obj["graphicsApi"] as EmulatorGraphicsApi)
  ) {
    out.graphicsApi = obj["graphicsApi"] as EmulatorGraphicsApi;
  }
  if (
    typeof obj["aspectRatio"] === "string" &&
    VALID_ASPECT_RATIOS.has(obj["aspectRatio"] as EmulatorAspectRatio)
  ) {
    out.aspectRatio = obj["aspectRatio"] as EmulatorAspectRatio;
  }
  if (typeof obj["vsync"] === "boolean") {
    out.vsync = obj["vsync"];
  }
  if (
    typeof obj["shaderFilter"] === "string" &&
    VALID_SHADER_FILTERS.has(obj["shaderFilter"] as EmulatorShaderFilter)
  ) {
    out.shaderFilter = obj["shaderFilter"] as EmulatorShaderFilter;
  }
  if (typeof obj["volume"] === "number" && Number.isFinite(obj["volume"])) {
    out.volume = clampVolume(obj["volume"]);
  }
  if (typeof obj["muted"] === "boolean") {
    out.muted = obj["muted"];
  }
  if (
    typeof obj["exitShortcut"] === "string" &&
    VALID_EXIT_SHORTCUTS.has(obj["exitShortcut"] as EmulatorExitShortcut)
  ) {
    out.exitShortcut = obj["exitShortcut"] as EmulatorExitShortcut;
  }

  return out;
}

/**
 * Strict allowlist sanitizer for emulator settings.
 * Copies ONLY portable visual, audio, and shortcut options, dropping any unknown
 * properties, disk paths, or executable references.
 */
export function sanitizeEmulatorConfigForCloudSync(raw: unknown): EmulatorSettingsState {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const partialGlobal = sanitizePartialRuntimeConfig(obj["global"]);
  const global: EmulatorRuntimeConfig = {
    resolutionScale:
      partialGlobal.resolutionScale ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.resolutionScale,
    graphicsApi: partialGlobal.graphicsApi ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.graphicsApi,
    aspectRatio: partialGlobal.aspectRatio ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.aspectRatio,
    vsync: partialGlobal.vsync ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.vsync,
    shaderFilter: partialGlobal.shaderFilter ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.shaderFilter,
    volume: partialGlobal.volume ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.volume,
    muted: partialGlobal.muted ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.muted,
    exitShortcut: partialGlobal.exitShortcut ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.exitShortcut,
  };

  const perEmulator: Partial<Record<EmulatorId, EmulatorOverrideConfig>> = {};
  const rawPer = obj["perEmulator"];
  if (rawPer && typeof rawPer === "object" && !Array.isArray(rawPer)) {
    for (const [id, entry] of Object.entries(rawPer as Record<string, unknown>)) {
      if (!VALID_EMULATOR_IDS.has(id as EmulatorId)) continue;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const entryObj = entry as Record<string, unknown>;
      const sanitizedRuntime = sanitizePartialRuntimeConfig(entryObj);
      const cleanOverride: EmulatorOverrideConfig = {
        useGlobal: typeof entryObj["useGlobal"] === "boolean" ? entryObj["useGlobal"] : true,
        ...sanitizedRuntime,
      };
      perEmulator[id as EmulatorId] = cleanOverride;
    }
  }

  return { global, perEmulator };
}

function sanitizeDriveFolderPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Never sync Windows drive-letter paths (e.g. C:\...) or UNC paths into cloud driveFolderPath.
  if (/^([A-Za-z]:[\\/]|\\\\)/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Strict allowlist sanitizer for cloud-synced user preferences.
 * NEVER copies credentials (screenScraper), local paths (pcLocalFolders, biosDirectory,
 * biosLinks), machine execution overrides, PC agent pairing, FPS history, or local caches.
 */
export function sanitizePreferencesForCloudSync(
  input: PortablePreferencesInput,
): CloudPreferencesPayload {
  const s =
    input.settings && typeof input.settings === "object" && !Array.isArray(input.settings)
      ? input.settings
      : {};

  const rawUpdatedAt = typeof input.updatedAt === "string" ? input.updatedAt.trim() : "";
  const updatedAt = rawUpdatedAt && Number.isFinite(Date.parse(rawUpdatedAt)) ? rawUpdatedAt : "";

  const rawPolicy = s["saveConflictPolicy"];
  const saveConflictPolicy: SaveConflictPolicy =
    typeof rawPolicy === "string" &&
    VALID_SAVE_CONFLICT_POLICIES.has(rawPolicy as SaveConflictPolicy)
      ? (rawPolicy as SaveConflictPolicy)
      : "ask";

  const rawCacheLimit = s["cacheLimitGb"];
  const cacheLimitGb =
    rawCacheLimit === null
      ? null
      : typeof rawCacheLimit === "number" && Number.isFinite(rawCacheLimit) && rawCacheLimit > 0
        ? Math.round(rawCacheLimit)
        : 50;

  return {
    updatedAt,
    favoriteSystemIds: normalizeSystemIdList(input.favoriteSystemIds),
    recentSystemIds: normalizeSystemIdList(input.recentSystemIds, 12),
    animations: typeof s["animations"] === "boolean" ? s["animations"] : true,
    confirmExit: typeof s["confirmExit"] === "boolean" ? s["confirmExit"] : true,
    unifiedBackground: typeof s["unifiedBackground"] === "boolean" ? s["unifiedBackground"] : true,
    catalog1G1R: typeof s["catalog1G1R"] === "boolean" ? s["catalog1G1R"] : true,
    autoEnrichMetadata:
      typeof s["autoEnrichMetadata"] === "boolean" ? s["autoEnrichMetadata"] : true,
    saveConflictPolicy,
    cacheLimitGb,
    autoSyncDrive: typeof s["autoSyncDrive"] === "boolean" ? s["autoSyncDrive"] : true,
    driveFolderPath: sanitizeDriveFolderPath(s["driveFolderPath"]),
    emulatorConfig: sanitizeEmulatorConfigForCloudSync(s["emulatorConfig"]),
    speedrunConfig: sanitizeSpeedrunSettingsConfig(s["speedrunConfig"]),
  };
}

export function mergeCloudPreferencesPayload<TSettings extends Record<string, unknown>>(
  local: {
    updatedAt: string | null;
    favoriteSystemIds: string[];
    recentSystemIds: string[];
    settings: TSettings;
  },
  cloud: CloudPreferencesPayload | null | undefined,
): {
  changed: boolean;
  updatedAt: string | null;
  favoriteSystemIds: string[];
  recentSystemIds: string[];
  settings: TSettings;
} {
  if (!cloud) {
    return {
      changed: false,
      updatedAt: local.updatedAt,
      favoriteSystemIds: local.favoriteSystemIds,
      recentSystemIds: local.recentSystemIds,
      settings: local.settings,
    };
  }

  const sanitizedCloud = sanitizePreferencesForCloudSync({
    updatedAt: cloud.updatedAt,
    favoriteSystemIds: cloud.favoriteSystemIds,
    recentSystemIds: cloud.recentSystemIds,
    settings: cloud as unknown as Record<string, unknown>,
  });

  const localTs = local.updatedAt ? Date.parse(local.updatedAt) || 0 : 0;
  const cloudTs = sanitizedCloud.updatedAt ? Date.parse(sanitizedCloud.updatedAt) || 0 : 0;

  if (cloudTs > localTs) {
    const mergedRecents = normalizeSystemIdList(
      [...sanitizedCloud.recentSystemIds, ...local.recentSystemIds],
      12,
    );
    return {
      changed: true,
      updatedAt: sanitizedCloud.updatedAt || local.updatedAt,
      favoriteSystemIds: sanitizedCloud.favoriteSystemIds,
      recentSystemIds: mergedRecents,
      settings: {
        ...local.settings,
        animations: sanitizedCloud.animations,
        confirmExit: sanitizedCloud.confirmExit,
        unifiedBackground: sanitizedCloud.unifiedBackground,
        catalog1G1R: sanitizedCloud.catalog1G1R,
        autoEnrichMetadata: sanitizedCloud.autoEnrichMetadata,
        saveConflictPolicy: sanitizedCloud.saveConflictPolicy,
        cacheLimitGb: sanitizedCloud.cacheLimitGb,
        autoSyncDrive: sanitizedCloud.autoSyncDrive,
        driveFolderPath: sanitizedCloud.driveFolderPath,
        emulatorConfig: sanitizedCloud.emulatorConfig,
        speedrunConfig: sanitizedCloud.speedrunConfig,
      },
    };
  }

  const mergedRecents = normalizeSystemIdList(
    [...local.recentSystemIds, ...sanitizedCloud.recentSystemIds],
    12,
  );
  const recentsChanged =
    mergedRecents.length !== local.recentSystemIds.length ||
    mergedRecents.some((id, idx) => id !== local.recentSystemIds[idx]);

  return {
    changed: recentsChanged,
    updatedAt: local.updatedAt,
    favoriteSystemIds: local.favoriteSystemIds,
    recentSystemIds: mergedRecents,
    settings: local.settings,
  };
}

export function sanitizeActiveDatSystems(
  systemIds: readonly string[] | null | undefined,
  canAutoFetch?: (systemId: string) => boolean,
): string[] {
  if (!Array.isArray(systemIds)) return [];
  const out = new Set<string>();
  for (const raw of systemIds) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id) continue;
    if (canAutoFetch && !canAutoFetch(id)) continue;
    out.add(id);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}
