import type { EmulatorId, EmulatorSpec } from "@/data/emulators";
import {
  resolveSystemControllerSlotsWithCalibration,
  type ConsoleControlId,
  type ControllerProfilesState,
  type GamepadInputCode,
  type ResolvedConsoleControlSlot,
} from "@/lib/controller-mapping";

export type EmulatorResolutionScale = "1x" | "2x" | "3x" | "4x" | "6x";
export type EmulatorGraphicsApi = "auto" | "vulkan" | "opengl" | "d3d12";
export type EmulatorAspectRatio = "4:3" | "16:9" | "stretch";
export type EmulatorShaderFilter = "sharp" | "bilinear" | "crt";
export type EmulatorExitShortcut = "start-select" | "esc" | "l3-r3" | "hold-start";

export interface EmulatorRuntimeConfig {
  resolutionScale: EmulatorResolutionScale;
  graphicsApi: EmulatorGraphicsApi;
  aspectRatio: EmulatorAspectRatio;
  vsync: boolean;
  shaderFilter: EmulatorShaderFilter;
  volume: number;
  muted: boolean;
  exitShortcut: EmulatorExitShortcut;
}

export interface EmulatorOverrideConfig extends Partial<EmulatorRuntimeConfig> {
  useGlobal: boolean;
}

export interface EmulatorSettingsState {
  global: EmulatorRuntimeConfig;
  perEmulator: Partial<Record<EmulatorId, EmulatorOverrideConfig>>;
}

export const DEFAULT_EMULATOR_RUNTIME_CONFIG: EmulatorRuntimeConfig = {
  resolutionScale: "2x",
  graphicsApi: "auto",
  aspectRatio: "4:3",
  vsync: true,
  shaderFilter: "sharp",
  volume: 100,
  muted: false,
  exitShortcut: "start-select",
};

export const DEFAULT_EMULATOR_SETTINGS_STATE: EmulatorSettingsState = {
  global: DEFAULT_EMULATOR_RUNTIME_CONFIG,
  perEmulator: {},
};

export const TURBO_COMPATIBLE_EMULATORS: readonly EmulatorId[] = [
  "retroarch",
  "duckstation",
  "pcsx2",
  "dolphin",
  "ppsspp",
];

export function isEmulatorTurboSupported(emulatorId: EmulatorId): boolean {
  return TURBO_COMPATIBLE_EMULATORS.includes(emulatorId);
}

export const RESOLUTION_SCALE_OPTIONS: {
  value: EmulatorResolutionScale;
  label: string;
  hint: string;
}[] = [
  { value: "1x", label: "1x Nativa", hint: "Resolução original" },
  { value: "2x", label: "2x (720p)", hint: "HD equilibrado" },
  { value: "3x", label: "3x (1080p)", hint: "Full HD" },
  { value: "4x", label: "4x (1440p)", hint: "Quad HD" },
  { value: "6x", label: "6x (4K)", hint: "Ultra HD" },
];

export const GRAPHICS_API_OPTIONS: { value: EmulatorGraphicsApi; label: string }[] = [
  { value: "auto", label: "Automático" },
  { value: "vulkan", label: "Vulkan" },
  { value: "opengl", label: "OpenGL" },
  { value: "d3d12", label: "DirectX 12" },
];

export const ASPECT_RATIO_OPTIONS: { value: EmulatorAspectRatio; label: string }[] = [
  { value: "4:3", label: "Original 4:3" },
  { value: "16:9", label: "Widescreen 16:9" },
  { value: "stretch", label: "Esticar" },
];

export const SHADER_FILTER_OPTIONS: { value: EmulatorShaderFilter; label: string }[] = [
  { value: "sharp", label: "Nítido / Pixels" },
  { value: "bilinear", label: "Suave / Bilinear" },
  { value: "crt", label: "CRT" },
];

export const EXIT_SHORTCUT_OPTIONS: {
  value: EmulatorExitShortcut;
  label: string;
  hint: string;
}[] = [
  { value: "start-select", label: "Start + Select", hint: "No controle (ou Esc)" },
  { value: "esc", label: "Tecla Esc", hint: "Saída imediata" },
  { value: "l3-r3", label: "L3 + R3", hint: "Pressionar analógicos" },
  { value: "hold-start", label: "Segurar Start", hint: "Saída rápida" },
];

export function clampVolume(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function normalizeEmulatorSettingsState(
  raw: Partial<EmulatorSettingsState> | undefined | null,
): EmulatorSettingsState {
  const global: EmulatorRuntimeConfig = {
    ...DEFAULT_EMULATOR_RUNTIME_CONFIG,
    ...(raw?.global ?? {}),
    volume: clampVolume(raw?.global?.volume ?? DEFAULT_EMULATOR_RUNTIME_CONFIG.volume),
  };
  const perEmulator: Partial<Record<EmulatorId, EmulatorOverrideConfig>> = {};
  if (raw?.perEmulator && typeof raw.perEmulator === "object") {
    for (const [id, override] of Object.entries(raw.perEmulator)) {
      if (!override || typeof override !== "object") continue;
      const clean: EmulatorOverrideConfig = {
        ...override,
        useGlobal: override.useGlobal ?? true,
      };
      if (typeof override.volume === "number") {
        clean.volume = clampVolume(override.volume);
      }
      perEmulator[id as EmulatorId] = clean;
    }
  }
  return { global, perEmulator };
}

export function resolveEmulatorConfig(
  state: EmulatorSettingsState | undefined | null,
  emulatorId: EmulatorId,
): EmulatorRuntimeConfig {
  const normalized = normalizeEmulatorSettingsState(state);
  const override = normalized.perEmulator[emulatorId];
  if (!override || override.useGlobal) {
    return normalized.global;
  }
  return {
    resolutionScale: override.resolutionScale ?? normalized.global.resolutionScale,
    graphicsApi: override.graphicsApi ?? normalized.global.graphicsApi,
    aspectRatio: override.aspectRatio ?? normalized.global.aspectRatio,
    vsync: override.vsync ?? normalized.global.vsync,
    shaderFilter: override.shaderFilter ?? normalized.global.shaderFilter,
    volume: clampVolume(override.volume ?? normalized.global.volume),
    muted: override.muted ?? normalized.global.muted,
    exitShortcut: override.exitShortcut ?? normalized.global.exitShortcut,
  };
}

export function scaleToNumber(scale: EmulatorResolutionScale): number {
  switch (scale) {
    case "1x":
      return 1;
    case "2x":
      return 2;
    case "3x":
      return 3;
    case "4x":
      return 4;
    case "6x":
      return 6;
  }
}

export interface BuildLaunchArgsInput {
  spec: EmulatorSpec;
  systemId: string;
  romPath: string;
  biosDir?: string | undefined;
}

/**
 * Generates silent / fullscreen CLI arguments so each emulator boots straight
 * into the selected game without showing its own UI or secondary windows.
 */
export function buildInvisibleLaunchArgs({
  spec,
  systemId,
  romPath,
  biosDir = "",
}: BuildLaunchArgsInput): string[] {
  const core = spec.coreBySystem?.[systemId] ?? "";

  switch (spec.id) {
    case "retroarch":
      return ["--fullscreen", "-L", core, romPath];
    case "pcsx2":
      return ["-fullscreen", "-nogui", "-batch", "--", romPath];
    case "duckstation":
      return ["-fullscreen", "-batch", "--", romPath];
    case "dolphin":
      return ["-b", "-e", romPath];
    case "ppsspp":
      return ["--fullscreen", romPath];
    case "cemu":
      return ["-f", "-g", romPath];
    case "rpcs3":
      return ["--no-gui", "--fullscreen", romPath];
    case "ryujinx":
      return ["--fullscreen", romPath];
    case "xemu":
      return ["-full-screen", "-dvd_path", romPath];
    case "xenia-canary":
      return ["--fullscreen=true", romPath];
    case "shadps4":
      return ["-g", romPath];
    case "mame":
      return ["-skip_gameinfo", "-nowindow", "-rompath", biosDir, romPath];
    case "melonds":
      return ["-f", romPath];
    case "azahar":
      return ["-f", romPath];
    case "vita3k":
      return ["-F", "-r", romPath];
    case "eka2l1":
      return ["--fullscreen", "--app", romPath];
    default:
      return spec.launchArgTemplate.map((arg) =>
        arg.replace("{rom}", romPath).replace("{core}", core).replace("{biosDir}", biosDir),
      );
  }
}

/**
 * CLI arguments used ONLY when the user explicitly clicks
 * "Abrir configurações avançadas do emulador".
 */
export function buildAdvancedConfigArgs(emulatorId: EmulatorId): string[] {
  if (emulatorId === "retroarch") return ["--menu"];
  return [];
}

// --- Declarative Config File Patches & Pure Line-by-Line Mergers ---

export type EmulatorConfigFilePatch =
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "ini";
      sections: Record<string, Record<string, string>>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "cfg";
      entries: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "space-ini";
      entries: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "json";
      patch: Record<string, unknown>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "xml";
      rootTag?: string | undefined;
      paths: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "yaml";
      sections: Record<string, Record<string, string | number | boolean>>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[] | undefined;
      format: "toml";
      tables: Record<string, Record<string, string | number | boolean>>;
    };

function detectLineEnding(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * Safely merges key=value entries inside INI [Sections] line-by-line,
 * preserving all comments, blank lines, and untouched sections/keys.
 */
export function mergeIniContent(
  existing: string,
  sections: Record<string, Record<string, string>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingBySection = new Map<string, Map<string, string>>();
  for (const [sec, kv] of Object.entries(sections)) {
    const map = new Map<string, string>();
    for (const [k, v] of Object.entries(kv)) {
      map.set(k, v);
    }
    remainingBySection.set(sec, map);
  }

  const findSectionKey = (rawHeader: string): string | undefined => {
    for (const key of remainingBySection.keys()) {
      if (key.toLowerCase() === rawHeader.toLowerCase()) return key;
    }
    return undefined;
  };

  const out: string[] = [];
  let currentSection: string | undefined;

  const flushSectionMissing = (sec: string | undefined) => {
    if (!sec) return;
    const rem = remainingBySection.get(sec);
    if (!rem || rem.size === 0) return;

    // Insert missing keys right before any trailing blank lines in the current section
    let trailingBlanks = 0;
    while (trailingBlanks < out.length && out[out.length - 1 - trailingBlanks]?.trim() === "") {
      trailingBlanks += 1;
    }
    const insertIdx = out.length - trailingBlanks;
    const additions: string[] = [];
    for (const [k, v] of rem.entries()) {
      additions.push(`${k} = ${v}`);
    }
    rem.clear();
    out.splice(insertIdx, 0, ...additions);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const secMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (secMatch) {
      flushSectionMissing(currentSection);
      currentSection = findSectionKey(secMatch[1]!.trim());
      out.push(line);
      continue;
    }

    if (currentSection && trimmed && !trimmed.startsWith(";") && !trimmed.startsWith("#")) {
      const eqIdx = line.indexOf("=");
      if (eqIdx > 0) {
        const rawKey = line.slice(0, eqIdx).trim();
        const rem = remainingBySection.get(currentSection);
        if (rem) {
          let matchedKey: string | undefined;
          for (const candidate of rem.keys()) {
            if (candidate.toLowerCase() === rawKey.toLowerCase()) {
              matchedKey = candidate;
              break;
            }
          }
          if (matchedKey !== undefined) {
            const nextVal = rem.get(matchedKey)!;
            rem.delete(matchedKey);
            out.push(`${rawKey} = ${nextVal}`);
            continue;
          }
        }
      }
    }

    out.push(line);
  }

  flushSectionMissing(currentSection);

  // Append sections that didn't exist in the original file
  for (const [sec, rem] of remainingBySection.entries()) {
    if (rem.size === 0) continue;
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    out.push(`[${sec}]`);
    for (const [k, v] of rem.entries()) {
      out.push(`${k} = ${v}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

/**
 * Safely merges RetroArch-style `key = "value"` lines without overwriting untouched keys.
 */
export function mergeCfgContent(existing: string, entries: Record<string, string>): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remaining = new Map<string, string>(Object.entries(entries));
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      out.push(line);
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      if (remaining.has(key)) {
        const val = remaining.get(key)!.replace(/["\r\n]/g, "");
        remaining.delete(key);
        out.push(`${key} = "${val}"`);
        continue;
      }
    }
    out.push(line);
  }

  for (const [key, rawVal] of remaining.entries()) {
    const val = rawVal.replace(/["\r\n]/g, "");
    out.push(`${key} = "${val}"`);
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

/**
 * Safely merges space-separated MAME-style INI (`key   value`) lines.
 */
export function mergeSpaceIniContent(existing: string, entries: Record<string, string>): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remaining = new Map<string, string>(Object.entries(entries));
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      out.push(line);
      continue;
    }
    const match = /^([a-zA-Z0-9_.-]+)(\s+)(.*)$/.exec(trimmed);
    if (match) {
      const key = match[1]!;
      if (remaining.has(key)) {
        const val = remaining.get(key)!;
        remaining.delete(key);
        const pad = " ".repeat(Math.max(2, 26 - key.length));
        out.push(`${key}${pad}${val}`);
        continue;
      }
    }
    out.push(line);
  }

  for (const [key, val] of remaining.entries()) {
    const pad = " ".repeat(Math.max(2, 26 - key.length));
    out.push(`${key}${pad}${val}`);
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function deepMergeObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof out[key] === "object" &&
      out[key] !== null &&
      !Array.isArray(out[key])
    ) {
      out[key] = deepMergeObjects(
        out[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Safely merges JSON config files (e.g. Ryujinx Config.json) while keeping
 * every existing property not explicitly patched.
 */
export function mergeJsonContent(existing: string, patch: Record<string, unknown>): string {
  let base: Record<string, unknown> = {};
  if (existing.trim()) {
    try {
      const parsed = JSON.parse(existing) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        base = parsed as Record<string, unknown>;
      }
    } catch {
      base = {};
    }
  }
  return `${JSON.stringify(deepMergeObjects(base, patch), null, 2)}\n`;
}

function escapeXmlValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function upsertXmlInsideBlock(
  block: string,
  segments: string[],
  value: string,
  indent: string,
): string {
  const tag = segments[0]!;
  const safeVal = escapeXmlValue(value);
  const leafRe = new RegExp(`(<${tag}>)([\\s\\S]*?)(</${tag}>)`);
  const selfClosingRe = new RegExp(`<${tag}\\s*/>`);

  if (segments.length === 1) {
    if (leafRe.test(block)) {
      return block.replace(leafRe, `$1${safeVal}$3`);
    }
    if (selfClosingRe.test(block)) {
      return block.replace(selfClosingRe, `<${tag}>${safeVal}</${tag}>`);
    }
    return `${block.replace(/\s*$/, "")}\n${indent}<${tag}>${safeVal}</${tag}>\n`;
  }

  const rest = segments.slice(1);
  if (leafRe.test(block)) {
    return block.replace(leafRe, (_full, open: string, inner: string, close: string) => {
      const updatedInner = upsertXmlInsideBlock(inner, rest, value, `${indent}    `);
      return `${open}${updatedInner}${updatedInner.endsWith("\n") ? indent : ""}${close}`;
    });
  }

  const nestedInner = upsertXmlInsideBlock("", rest, value, `${indent}    `);
  return `${block.replace(/\s*$/, "")}\n${indent}<${tag}>${nestedInner}${indent}</${tag}>\n`;
}

/**
 * Safely merges XML tag values (e.g. Cemu settings.xml) without touching other nodes.
 */
export function mergeXmlContent(
  existing: string,
  paths: Record<string, string>,
  rootTag = "content",
): string {
  let doc = existing.trim();
  if (!doc) {
    doc = `<?xml version="1.0" encoding="UTF-8"?>\n<${rootTag}>\n</${rootTag}>\n`;
  }

  const rootOpenRe = new RegExp(`(<${rootTag}\\b[^>]*>)([\\s\\S]*?)(</${rootTag}>)`);
  for (const [pathKey, value] of Object.entries(paths)) {
    const segments = pathKey.split("/").filter(Boolean);
    if (segments.length === 0) continue;

    if (rootOpenRe.test(doc)) {
      doc = doc.replace(rootOpenRe, (_m, open: string, inner: string, close: string) => {
        const updatedInner = upsertXmlInsideBlock(inner, segments, value, "    ");
        return `${open}${updatedInner}${close}`;
      });
    } else {
      doc = upsertXmlInsideBlock(doc, segments, value, "    ");
    }
  }

  return doc.endsWith("\n") ? doc : `${doc}\n`;
}

function formatYamlScalar(value: string | number | boolean): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (/^[a-zA-Z0-9_.:-]+$/.test(value) && value !== "true" && value !== "false") {
    return value;
  }
  return `"${value.replace(/"/g, '\\"')}"`;
}

/**
 * Safely merges 2-level YAML sections (e.g. RPCS3 config.yml) line-by-line,
 * preserving comments and untouched keys.
 */
export function mergeYamlContent(
  existing: string,
  sections: Record<string, Record<string, string | number | boolean>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingBySection = new Map<string, Map<string, string | number | boolean>>();
  for (const [sec, kv] of Object.entries(sections)) {
    remainingBySection.set(sec, new Map(Object.entries(kv)));
  }

  const out: string[] = [];
  let activeSection: string | undefined;
  let sectionIndent = "  ";

  const flushYamlSection = (sec: string | undefined) => {
    if (!sec) return;
    const rem = remainingBySection.get(sec);
    if (!rem || rem.size === 0) return;
    for (const [k, v] of rem.entries()) {
      out.push(`${sectionIndent}${k}: ${formatYamlScalar(v)}`);
    }
    rem.clear();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      out.push(line);
      continue;
    }

    const indentLen = line.length - line.trimStart().length;
    if (indentLen === 0) {
      const topMatch = /^([^:#]+):\s*(.*)$/.exec(trimmed);
      if (topMatch) {
        flushYamlSection(activeSection);
        const secName = topMatch[1]!.trim();
        activeSection = remainingBySection.has(secName) ? secName : undefined;
        sectionIndent = "  ";
        if (activeSection && topMatch[2] === "{}") {
          out.push(`${secName}:`);
          continue;
        }
      }
      out.push(line);
      continue;
    }

    if (activeSection) {
      const keyMatch = /^(\s+)([^:#]+):(.*)$/.exec(line);
      if (keyMatch && keyMatch[1]!.length <= 4) {
        sectionIndent = keyMatch[1]!;
        const key = keyMatch[2]!.trim();
        const rem = remainingBySection.get(activeSection);
        if (rem && rem.has(key)) {
          const val = rem.get(key)!;
          rem.delete(key);
          out.push(`${sectionIndent}${key}: ${formatYamlScalar(val)}`);
          continue;
        }
      }
    }

    out.push(line);
  }

  flushYamlSection(activeSection);

  for (const [sec, rem] of remainingBySection.entries()) {
    if (rem.size === 0) continue;
    out.push(`${sec}:`);
    for (const [k, v] of rem.entries()) {
      out.push(`  ${k}: ${formatYamlScalar(v)}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function formatTomlScalar(value: string | number | boolean): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return `'${value.replace(/'/g, "\\'")}'`;
}

/**
 * Safely merges TOML table entries (e.g. xemu.toml, xenia-canary.config.toml)
 * line-by-line, preserving comments and untouched tables/keys.
 */
export function mergeTomlContent(
  existing: string,
  tables: Record<string, Record<string, string | number | boolean>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingByTable = new Map<string, Map<string, string | number | boolean>>();
  for (const [tbl, kv] of Object.entries(tables)) {
    remainingByTable.set(tbl, new Map(Object.entries(kv)));
  }

  const out: string[] = [];
  let currentTable: string | undefined;

  const flushTable = (tbl: string | undefined) => {
    if (!tbl) return;
    const rem = remainingByTable.get(tbl);
    if (!rem || rem.size === 0) return;
    let trailingBlanks = 0;
    while (trailingBlanks < out.length && out[out.length - 1 - trailingBlanks]?.trim() === "") {
      trailingBlanks += 1;
    }
    const insertIdx = out.length - trailingBlanks;
    const additions: string[] = [];
    for (const [k, v] of rem.entries()) {
      additions.push(`${k} = ${formatTomlScalar(v)}`);
    }
    rem.clear();
    out.splice(insertIdx, 0, ...additions);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const tblMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (tblMatch) {
      flushTable(currentTable);
      const tblName = tblMatch[1]!.trim();
      currentTable = remainingByTable.has(tblName) ? tblName : undefined;
      out.push(line);
      continue;
    }

    if (currentTable && trimmed && !trimmed.startsWith("#")) {
      const eqIdx = line.indexOf("=");
      if (eqIdx > 0) {
        const key = line.slice(0, eqIdx).trim();
        const rem = remainingByTable.get(currentTable);
        if (rem && rem.has(key)) {
          const val = rem.get(key)!;
          rem.delete(key);
          out.push(`${key} = ${formatTomlScalar(val)}`);
          continue;
        }
      }
    }

    out.push(line);
  }

  flushTable(currentTable);

  for (const [tbl, rem] of remainingByTable.entries()) {
    if (rem.size === 0) continue;
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    out.push(`[${tbl}]`);
    for (const [k, v] of rem.entries()) {
      out.push(`${k} = ${formatTomlScalar(v)}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

export function applyConfigFilePatch(existing: string, patch: EmulatorConfigFilePatch): string {
  switch (patch.format) {
    case "ini":
      return mergeIniContent(existing, patch.sections);
    case "cfg":
      return mergeCfgContent(existing, patch.entries);
    case "space-ini":
      return mergeSpaceIniContent(existing, patch.entries);
    case "json":
      return mergeJsonContent(existing, patch.patch);
    case "xml":
      return mergeXmlContent(existing, patch.paths, patch.rootTag);
    case "yaml":
      return mergeYamlContent(existing, patch.sections);
    case "toml":
      return mergeTomlContent(existing, patch.tables);
  }
}

function volumeToDecibels(volume: number): string {
  const clamped = clampVolume(volume);
  if (clamped <= 0) return "-80.000000";
  const db = 20 * Math.log10(clamped / 100);
  return db.toFixed(6);
}

export interface BuildEmulatorControllerOptions {
  systemId?: string | undefined;
  profilesState?: ControllerProfilesState | null | undefined;
  connectedGamepadId?: string | null | undefined;
}

function slotMapFromOptions(
  controllerOptions: BuildEmulatorControllerOptions | undefined,
): Map<ConsoleControlId, ResolvedConsoleControlSlot> | null {
  if (!controllerOptions?.systemId) return null;
  const slots = resolveSystemControllerSlotsWithCalibration(
    controllerOptions.systemId,
    controllerOptions.profilesState,
    controllerOptions.connectedGamepadId,
  );
  return new Map(slots.map((s) => [s.id, s]));
}

function pickFirstSlot(
  byId: Map<ConsoleControlId, ResolvedConsoleControlSlot>,
  ...ids: ConsoleControlId[]
): ResolvedConsoleControlSlot | undefined {
  for (const id of ids) {
    const found = byId.get(id);
    if (found) return found;
  }
  return undefined;
}

function toRetroArchKey(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toLowerCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return `num${code.slice(5)}`;
  }
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    return code.toLowerCase();
  }
  switch (code) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "Enter":
      return "enter";
    case "Space":
      return "space";
    case "Escape":
      return "escape";
    case "Backspace":
      return "backspace";
    case "Tab":
      return "tab";
    case "ShiftLeft":
      return "shift";
    case "ShiftRight":
      return "rshift";
    case "ControlLeft":
      return "ctrl";
    case "ControlRight":
      return "rctrl";
    case "AltLeft":
      return "alt";
    case "AltRight":
      return "ralt";
    default:
      return code.toLowerCase();
  }
}

function toRetroArchPadInput(
  token: GamepadInputCode | null | undefined,
): { btn?: string; axis?: string } | null {
  if (!token) return null;
  if (token.startsWith("btn:")) {
    return { btn: token.slice(4) };
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(token);
  if (hatMatch) {
    return { btn: `h0${hatMatch[2]}` };
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(token);
  if (axisMatch) {
    return { axis: `${axisMatch[2]}${axisMatch[1]}` };
  }
  return null;
}

function toSdlKeyboard(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code.startsWith("Key") && code.length === 4) {
    return `Keyboard/${code.slice(3).toUpperCase()}`;
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return `Keyboard/${code.slice(5)}`;
  }
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    return `Keyboard/${code}`;
  }
  switch (code) {
    case "ArrowUp":
      return "Keyboard/Up";
    case "ArrowDown":
      return "Keyboard/Down";
    case "ArrowLeft":
      return "Keyboard/Left";
    case "ArrowRight":
      return "Keyboard/Right";
    case "Enter":
      return "Keyboard/Return";
    case "Space":
      return "Keyboard/Space";
    case "Escape":
      return "Keyboard/Escape";
    case "Backspace":
      return "Keyboard/Backspace";
    case "Tab":
      return "Keyboard/Tab";
    case "ShiftLeft":
    case "ShiftRight":
      return "Keyboard/Shift";
    case "ControlLeft":
    case "ControlRight":
      return "Keyboard/Control";
    case "AltLeft":
    case "AltRight":
      return "Keyboard/Alt";
    default:
      return `Keyboard/${code}`;
  }
}

function toSdlGamepad(token: GamepadInputCode | null | undefined): string | null {
  if (!token) return null;
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    const btnMap: Record<number, string> = {
      0: "A",
      1: "B",
      2: "X",
      3: "Y",
      4: "LeftShoulder",
      5: "RightShoulder",
      6: "+LeftTrigger",
      7: "+RightTrigger",
      8: "Back",
      9: "Start",
      10: "LeftStick",
      11: "RightStick",
      12: "DPadUp",
      13: "DPadDown",
      14: "DPadLeft",
      15: "DPadRight",
      16: "Guide",
    };
    return `SDL-0/${btnMap[idx] ?? `Button${idx}`}`;
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(token);
  if (hatMatch) {
    const dir = hatMatch[2]!;
    const cap = dir.charAt(0).toUpperCase() + dir.slice(1);
    return `SDL-0/Hat${hatMatch[1]}${cap}`;
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(token);
  if (axisMatch) {
    const idx = Number(axisMatch[1]);
    const sign = axisMatch[2]!;
    const axisNames: Record<number, string> = {
      0: "LeftX",
      1: "LeftY",
      2: "RightX",
      3: "RightY",
    };
    return `SDL-0/${sign}${axisNames[idx] ?? `Axis${idx}`}`;
  }
  return null;
}

function resolveSdlPrimaryInput(
  slotItem: ResolvedConsoleControlSlot | undefined,
  connectedGamepadId?: string | null,
): string | null {
  if (!slotItem) return null;
  const pad = toSdlGamepad(slotItem.gamepad);
  const kb = toSdlKeyboard(slotItem.keyboard);
  if (connectedGamepadId && pad) return pad;
  if (
    slotItem.isCustomized &&
    slotItem.keyboard !== slotItem.defaultKeyboard &&
    !slotItem.gamepad
  ) {
    return kb;
  }
  if (
    !connectedGamepadId &&
    slotItem.isCustomized &&
    slotItem.keyboard !== slotItem.defaultKeyboard &&
    kb
  ) {
    return kb;
  }
  return pad ?? kb;
}

function toDolphinKeyboard(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code.startsWith("Key") && code.length === 4) {
    return `\`${code.slice(3).toUpperCase()}\``;
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return `\`${code.slice(5)}\``;
  }
  switch (code) {
    case "ArrowUp":
      return "`UP`";
    case "ArrowDown":
      return "`DOWN`";
    case "ArrowLeft":
      return "`LEFT`";
    case "ArrowRight":
      return "`RIGHT`";
    case "Enter":
      return "`RETURN`";
    case "Space":
      return "`SPACE`";
    case "Escape":
      return "`ESCAPE`";
    case "ShiftLeft":
      return "`LSHIFT`";
    case "ShiftRight":
      return "`RSHIFT`";
    case "ControlLeft":
      return "`LCONTROL`";
    case "ControlRight":
      return "`RCONTROL`";
    default:
      return `\`${code.toUpperCase()}\``;
  }
}

function toDolphinGamepad(token: GamepadInputCode | null | undefined): string | null {
  if (!token) return null;
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    const map: Record<number, string> = {
      0: "`Button A`",
      1: "`Button B`",
      2: "`Button X`",
      3: "`Button Y`",
      4: "`Shoulder L`",
      5: "`Shoulder R`",
      6: "`Trigger L`",
      7: "`Trigger R`",
      8: "`Back`",
      9: "`Start`",
      10: "`Thumb L`",
      11: "`Thumb R`",
      12: "`Pad N`",
      13: "`Pad S`",
      14: "`Pad W`",
      15: "`Pad E`",
      16: "`Guide`",
    };
    return map[idx] ?? `\`Button ${idx}\``;
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(token);
  if (hatMatch) {
    const dirMap = { up: "N", down: "S", left: "W", right: "E" } as const;
    return `\`Hat ${hatMatch[1]} ${dirMap[hatMatch[2] as keyof typeof dirMap]}\``;
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(token);
  if (axisMatch) {
    const idx = Number(axisMatch[1]);
    const sign = axisMatch[2]!;
    if (idx === 0) return `\`Left X${sign}\``;
    if (idx === 1) return `\`Left Y${sign}\``;
    if (idx === 2) return `\`Right X${sign}\``;
    if (idx === 3) return `\`Right Y${sign}\``;
    return `\`Axis ${idx}${sign}\``;
  }
  return null;
}

function combineDolphinInput(slotItem: ResolvedConsoleControlSlot | undefined): string {
  if (!slotItem) return "";
  const pad = toDolphinGamepad(slotItem.gamepad);
  const kb = toDolphinKeyboard(slotItem.keyboard);
  return [pad, kb].filter((x): x is string => Boolean(x)).join(" | ");
}

function toPpssppKeyToken(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code.startsWith("Key") && code.length === 4) {
    const charCode = code.charCodeAt(3);
    if (charCode >= 65 && charCode <= 90) {
      return `1-${29 + (charCode - 65)}`;
    }
  }
  if (code.startsWith("Digit") && code.length === 6) {
    const d = Number(code.slice(5));
    return `1-${7 + d}`;
  }
  const fMatch = /^F([1-9]|1[0-2])$/.exec(code);
  if (fMatch) {
    return `1-${130 + Number(fMatch[1])}`;
  }
  switch (code) {
    case "ArrowUp":
      return "1-19";
    case "ArrowDown":
      return "1-20";
    case "ArrowLeft":
      return "1-21";
    case "ArrowRight":
      return "1-22";
    case "ShiftLeft":
      return "1-59";
    case "ShiftRight":
      return "1-60";
    case "Tab":
      return "1-61";
    case "Space":
      return "1-62";
    case "Enter":
      return "1-66";
    case "Backspace":
      return "1-67";
    case "Escape":
      return "1-111";
    default:
      return null;
  }
}

function toPpssppPadToken(token: GamepadInputCode | null | undefined): string | null {
  if (!token) return null;
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    const map: Record<number, string> = {
      0: "10-189",
      1: "10-190",
      2: "10-188",
      3: "10-191",
      4: "10-193",
      5: "10-192",
      6: "10-194",
      7: "10-195",
      8: "10-196",
      9: "10-197",
      12: "10-19",
      13: "10-20",
      14: "10-21",
      15: "10-22",
    };
    return map[idx] ?? `10-${188 + idx}`;
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(token);
  if (hatMatch) {
    const dirMap = { up: "19", down: "20", left: "21", right: "22" } as const;
    return `10-${dirMap[hatMatch[2] as keyof typeof dirMap]}`;
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(token);
  if (axisMatch) {
    const idx = Number(axisMatch[1]);
    const dirCode = axisMatch[2] === "+" ? "0" : "1";
    return `10-${4000 + idx * 2 + Number(dirCode)}`;
  }
  return null;
}

function combinePpssppInput(slotItem: ResolvedConsoleControlSlot | undefined): string | null {
  if (!slotItem) return null;
  const parts = [toPpssppKeyToken(slotItem.keyboard), toPpssppPadToken(slotItem.gamepad)].filter(
    (x): x is string => Boolean(x),
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

function buildRetroArchControllerPatches(
  byId: Map<ConsoleControlId, ResolvedConsoleControlSlot>,
  systemId: string,
  entries: Record<string, string>,
): EmulatorConfigFilePatch | null {
  const retroMappings: { raKey: string; candidates: ConsoleControlId[]; rmpKey?: string }[] = [
    { raKey: "input_player1_up", candidates: ["up"], rmpKey: "input_player1_btn_up" },
    { raKey: "input_player1_down", candidates: ["down"], rmpKey: "input_player1_btn_down" },
    { raKey: "input_player1_left", candidates: ["left"], rmpKey: "input_player1_btn_left" },
    { raKey: "input_player1_right", candidates: ["right"], rmpKey: "input_player1_btn_right" },
    { raKey: "input_player1_b", candidates: ["b"], rmpKey: "input_player1_btn_b" },
    { raKey: "input_player1_a", candidates: ["a"], rmpKey: "input_player1_btn_a" },
    { raKey: "input_player1_y", candidates: ["y"], rmpKey: "input_player1_btn_y" },
    { raKey: "input_player1_x", candidates: ["x"], rmpKey: "input_player1_btn_x" },
    { raKey: "input_player1_l", candidates: ["l", "c"], rmpKey: "input_player1_btn_l" },
    { raKey: "input_player1_r", candidates: ["r", "z"], rmpKey: "input_player1_btn_r" },
    { raKey: "input_player1_l2", candidates: ["l2"], rmpKey: "input_player1_btn_l2" },
    { raKey: "input_player1_r2", candidates: ["r2"], rmpKey: "input_player1_btn_r2" },
    { raKey: "input_player1_l3", candidates: ["l3"], rmpKey: "input_player1_btn_l3" },
    { raKey: "input_player1_r3", candidates: ["r3"], rmpKey: "input_player1_btn_r3" },
    { raKey: "input_player1_start", candidates: ["start"], rmpKey: "input_player1_btn_start" },
    { raKey: "input_player1_select", candidates: ["select"], rmpKey: "input_player1_btn_select" },
    { raKey: "input_player1_l_y_minus", candidates: ["ls_up"], rmpKey: "input_player1_stk_l_y-" },
    { raKey: "input_player1_l_y_plus", candidates: ["ls_down"], rmpKey: "input_player1_stk_l_y+" },
    { raKey: "input_player1_l_x_minus", candidates: ["ls_left"], rmpKey: "input_player1_stk_l_x-" },
    { raKey: "input_player1_l_x_plus", candidates: ["ls_right"], rmpKey: "input_player1_stk_l_x+" },
    {
      raKey: "input_player1_r_y_minus",
      candidates: ["rs_up", "c_up"],
      rmpKey: "input_player1_stk_r_y-",
    },
    {
      raKey: "input_player1_r_y_plus",
      candidates: ["rs_down", "c_down"],
      rmpKey: "input_player1_stk_r_y+",
    },
    {
      raKey: "input_player1_r_x_minus",
      candidates: ["rs_left", "c_left"],
      rmpKey: "input_player1_stk_r_x-",
    },
    {
      raKey: "input_player1_r_x_plus",
      candidates: ["rs_right", "c_right"],
      rmpKey: "input_player1_stk_r_x+",
    },
  ];

  const isAnalogSystem = ["ps1", "n64", "saturn", "dreamcast", "psp", "3ds", "nds"].includes(
    systemId,
  );
  const deviceType = isAnalogSystem ? "5" : "1";
  entries["input_libretro_device_p1"] = deviceType;

  const rmpEntries: Record<string, string> = {
    input_libretro_device_p1: deviceType,
  };

  for (const mapItem of retroMappings) {
    const s = pickFirstSlot(byId, ...mapItem.candidates);
    if (!s) continue;
    const kb = toRetroArchKey(s.keyboard);
    if (kb) {
      entries[mapItem.raKey] = kb;
    }
    const pad = toRetroArchPadInput(s.gamepad);
    if (pad?.btn) {
      entries[`${mapItem.raKey}_btn`] = pad.btn;
      if (mapItem.rmpKey) rmpEntries[mapItem.rmpKey] = pad.btn;
    } else if (pad?.axis) {
      entries[`${mapItem.raKey}_axis`] = pad.axis;
      if (mapItem.rmpKey) rmpEntries[mapItem.rmpKey] = pad.axis;
    }
  }

  const pauseSlot = byId.get("sys_pause");
  if (pauseSlot) {
    const kb = toRetroArchKey(pauseSlot.keyboard);
    if (kb) entries["input_pause_toggle"] = kb;
    const pad = toRetroArchPadInput(pauseSlot.gamepad);
    if (pad?.btn) entries["input_pause_toggle_btn"] = pad.btn;
  }
  const saveSlot = byId.get("sys_save_state");
  if (saveSlot) {
    const kb = toRetroArchKey(saveSlot.keyboard);
    if (kb) entries["input_save_state"] = kb;
    const pad = toRetroArchPadInput(saveSlot.gamepad);
    if (pad?.btn) entries["input_save_state_btn"] = pad.btn;
  }
  const loadSlot = byId.get("sys_load_state");
  if (loadSlot) {
    const kb = toRetroArchKey(loadSlot.keyboard);
    if (kb) entries["input_load_state"] = kb;
    const pad = toRetroArchPadInput(loadSlot.gamepad);
    if (pad?.btn) entries["input_load_state_btn"] = pad.btn;
  }
  const ffSlot = byId.get("sys_fast_forward");
  if (ffSlot) {
    const kb = toRetroArchKey(ffSlot.keyboard);
    entries["input_hold_fast_forward"] = kb ?? "nul";
    entries["input_toggle_fast_forward"] = "nul";
    const pad = toRetroArchPadInput(ffSlot.gamepad);
    entries["input_hold_fast_forward_btn"] = pad?.btn ?? "nul";
    entries["input_hold_fast_forward_axis"] = pad?.axis ?? "nul";
    entries["input_toggle_fast_forward_btn"] = "nul";
    entries["input_toggle_fast_forward_axis"] = "nul";
  }
  const exitSlot = byId.get("sys_exit");
  if (exitSlot) {
    const kb = toRetroArchKey(exitSlot.keyboard);
    if (kb) entries["input_exit_emulator"] = kb;
  }

  const safeSys = systemId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return {
    relativePath: `config/remaps/${safeSys}.rmp`,
    format: "cfg",
    entries: rmpEntries,
  };
}

function buildSdlPadSection(
  padType: string,
  byId: Map<ConsoleControlId, ResolvedConsoleControlSlot>,
  connectedGamepadId?: string | null,
): Record<string, string> {
  const padSection: Record<string, string> = {
    Type: padType,
  };
  const pairs: [string, ConsoleControlId][] = [
    ["Up", "up"],
    ["Down", "down"],
    ["Left", "left"],
    ["Right", "right"],
    ["Cross", "a"],
    ["Circle", "b"],
    ["Square", "x"],
    ["Triangle", "y"],
    ["L1", "l"],
    ["R1", "r"],
    ["L2", "l2"],
    ["R2", "r2"],
    ["L3", "l3"],
    ["R3", "r3"],
    ["Start", "start"],
    ["Select", "select"],
    ["LUp", "ls_up"],
    ["LDown", "ls_down"],
    ["LLeft", "ls_left"],
    ["LRight", "ls_right"],
    ["RUp", "rs_up"],
    ["RDown", "rs_down"],
    ["RLeft", "rs_left"],
    ["RRight", "rs_right"],
  ];

  for (const [iniKey, ctrlId] of pairs) {
    const val = resolveSdlPrimaryInput(byId.get(ctrlId), connectedGamepadId);
    if (val) padSection[iniKey] = val;
  }
  return padSection;
}

/**
 * Produces the list of real config file patches to merge inside the emulator's
 * install directory before launching any game in Invisible Console Mode.
 */
export function buildEmulatorConfigPatches(
  emulatorId: EmulatorId,
  config: EmulatorRuntimeConfig,
  controllerOptions?: BuildEmulatorControllerOptions,
): EmulatorConfigFilePatch[] {
  const scale = scaleToNumber(config.resolutionScale);
  const volume = clampVolume(config.volume);
  const effectiveVolume = config.muted ? 0 : volume;
  const byId = slotMapFromOptions(controllerOptions);
  const systemId = controllerOptions?.systemId;

  switch (emulatorId) {
    case "retroarch": {
      const driver =
        config.graphicsApi === "vulkan"
          ? "vulkan"
          : config.graphicsApi === "d3d12"
            ? "d3d12"
            : "gl";
      const aspectIdx =
        config.aspectRatio === "4:3" ? "0" : config.aspectRatio === "16:9" ? "1" : "24";
      const entries: Record<string, string> = {
        video_fullscreen: "true",
        video_driver: driver,
        video_scale: `${scale}.000000`,
        aspect_ratio_index: aspectIdx,
        video_aspect_ratio_auto: "false",
        video_vsync: config.vsync ? "true" : "false",
        video_smooth: config.shaderFilter === "bilinear" ? "true" : "false",
        video_shader_enable: config.shaderFilter === "crt" ? "true" : "false",
        audio_volume: volumeToDecibels(volume),
        audio_mute_enable: config.muted ? "true" : "false",
        quit_press_twice: "false",
        menu_show_load_content_animation: "false",
        notification_show_autoconfig: "false",
        input_exit_emulator: "escape",
      };
      if (config.exitShortcut === "start-select") {
        entries["input_enable_hotkey_btn"] = "8";
        entries["input_exit_emulator_btn"] = "9";
      } else if (config.exitShortcut === "l3-r3") {
        entries["input_enable_hotkey_btn"] = "10";
        entries["input_exit_emulator_btn"] = "11";
      } else if (config.exitShortcut === "esc") {
        entries["input_enable_hotkey"] = "nul";
        entries["input_enable_hotkey_btn"] = "nul";
        entries["input_exit_emulator_btn"] = "nul";
      } else {
        entries["input_enable_hotkey_btn"] = "9";
        entries["input_exit_emulator_btn"] = "9";
      }
      const rmpPatch =
        byId && systemId ? buildRetroArchControllerPatches(byId, systemId, entries) : null;
      return [
        { relativePath: "retroarch.cfg", format: "cfg", entries },
        ...(rmpPatch ? [rmpPatch] : []),
      ];
    }

    case "duckstation": {
      const renderer =
        config.graphicsApi === "vulkan"
          ? "Vulkan"
          : config.graphicsApi === "opengl"
            ? "OpenGL"
            : config.graphicsApi === "d3d12"
              ? "D3D12"
              : "Automatic";
      const aspect =
        config.aspectRatio === "4:3" ? "4:3" : config.aspectRatio === "16:9" ? "16:9" : "Fill";
      const hotkey =
        config.exitShortcut === "start-select"
          ? "SDL-0/Back & SDL-0/Start"
          : config.exitShortcut === "l3-r3"
            ? "SDL-0/LeftStick & SDL-0/RightStick"
            : "Keyboard/Escape";

      const hotkeysSection: Record<string, string> = {
        PowerOff: hotkey,
      };
      const sections: Record<string, Record<string, string>> = {
        Main: {
          ConfirmPowerOff: "false",
          StartFullscreen: "true",
          PauseOnFocusLoss: "false",
        },
        Display: {
          Fullscreen: "true",
          AspectRatio: aspect,
          VSync: config.vsync ? "true" : "false",
          LinearFiltering: config.shaderFilter === "bilinear" ? "true" : "false",
          PostProcessing: config.shaderFilter === "crt" ? "true" : "false",
        },
        GPU: {
          Renderer: renderer,
          ResolutionScale: String(scale),
          TextureFilter: config.shaderFilter === "bilinear" ? "Bilinear" : "Nearest",
        },
        Audio: {
          OutputVolume: String(volume),
          OutputMuted: config.muted ? "true" : "false",
        },
        Hotkeys: hotkeysSection,
      };

      if (byId) {
        sections["Pad1"] = buildSdlPadSection(
          "AnalogController",
          byId,
          controllerOptions?.connectedGamepadId,
        );
        const pauseBind = resolveSdlPrimaryInput(
          byId.get("sys_pause"),
          controllerOptions?.connectedGamepadId,
        );
        const saveBind = resolveSdlPrimaryInput(
          byId.get("sys_save_state"),
          controllerOptions?.connectedGamepadId,
        );
        const loadBind = resolveSdlPrimaryInput(
          byId.get("sys_load_state"),
          controllerOptions?.connectedGamepadId,
        );
        const ffBind = resolveSdlPrimaryInput(
          byId.get("sys_fast_forward"),
          controllerOptions?.connectedGamepadId,
        );
        if (pauseBind) hotkeysSection["TogglePause"] = pauseBind;
        if (saveBind) hotkeysSection["SaveSelectedSaveState"] = saveBind;
        if (loadBind) hotkeysSection["LoadSelectedSaveState"] = loadBind;
        if (ffBind) hotkeysSection["FastForward"] = ffBind;
      }

      return [
        {
          relativePath: "settings.ini",
          format: "ini",
          sections,
        },
      ];
    }

    case "pcsx2": {
      const renderer =
        config.graphicsApi === "vulkan"
          ? "14"
          : config.graphicsApi === "opengl"
            ? "12"
            : config.graphicsApi === "d3d12"
              ? "15"
              : "-1";
      const aspect =
        config.aspectRatio === "4:3" ? "4:3" : config.aspectRatio === "16:9" ? "16:9" : "Stretch";
      const hotkey =
        config.exitShortcut === "start-select"
          ? "SDL-0/Back & SDL-0/Start"
          : config.exitShortcut === "l3-r3"
            ? "SDL-0/LeftStick & SDL-0/RightStick"
            : "Keyboard/Escape";

      const hotkeysSection: Record<string, string> = {
        ShutdownVM: hotkey,
      };
      const sections: Record<string, Record<string, string>> = {
        UI: {
          ConfirmShutdown: "false",
          StartFullscreen: "true",
          HideMouseCursor: "true",
        },
        "EmuCore/GS": {
          Renderer: renderer,
          upscale_multiplier: String(scale),
          AspectRatio: aspect,
          VsyncEnable: config.vsync ? "1" : "0",
          linear_present_mode: config.shaderFilter === "bilinear" ? "1" : "0",
          shaderfx: config.shaderFilter === "crt" ? "true" : "false",
        },
        "SPU2/Output": {
          FinalVolume: String(volume),
          OutputMuted: config.muted ? "true" : "false",
        },
        Hotkeys: hotkeysSection,
      };

      if (byId) {
        sections["Pad1"] = buildSdlPadSection(
          "DualShock2",
          byId,
          controllerOptions?.connectedGamepadId,
        );
        const pauseBind = resolveSdlPrimaryInput(
          byId.get("sys_pause"),
          controllerOptions?.connectedGamepadId,
        );
        const saveBind = resolveSdlPrimaryInput(
          byId.get("sys_save_state"),
          controllerOptions?.connectedGamepadId,
        );
        const loadBind = resolveSdlPrimaryInput(
          byId.get("sys_load_state"),
          controllerOptions?.connectedGamepadId,
        );
        const ffBind = resolveSdlPrimaryInput(
          byId.get("sys_fast_forward"),
          controllerOptions?.connectedGamepadId,
        );
        if (pauseBind) hotkeysSection["TogglePause"] = pauseBind;
        if (saveBind) hotkeysSection["SaveStateToSlot1"] = saveBind;
        if (loadBind) hotkeysSection["LoadStateFromSlot1"] = loadBind;
        if (ffBind) hotkeysSection["HoldTurbo"] = ffBind;
      }

      return [
        {
          relativePath: "inis/PCSX2.ini",
          format: "ini",
          sections,
        },
      ];
    }

    case "dolphin": {
      const backend =
        config.graphicsApi === "vulkan"
          ? "Vulkan"
          : config.graphicsApi === "opengl"
            ? "OGL"
            : config.graphicsApi === "d3d12"
              ? "D3D12"
              : "";
      const aspect = config.aspectRatio === "4:3" ? "2" : config.aspectRatio === "16:9" ? "1" : "3";
      const exitHotkey =
        config.exitShortcut === "start-select"
          ? "Back & Start"
          : config.exitShortcut === "l3-r3"
            ? "`Thumb L` & `Thumb R`"
            : "Escape";

      const hotkeyEntries: Record<string, string> = {
        "General/Exit": exitHotkey,
      };
      const controllerPatches: EmulatorConfigFilePatch[] = [];

      if (byId) {
        const pauseDolphin = combineDolphinInput(byId.get("sys_pause"));
        const saveDolphin = combineDolphinInput(byId.get("sys_save_state"));
        const loadDolphin = combineDolphinInput(byId.get("sys_load_state"));
        const ffDolphin = combineDolphinInput(byId.get("sys_fast_forward"));
        if (pauseDolphin) hotkeyEntries["General/Toggle Pause"] = pauseDolphin;
        if (saveDolphin) hotkeyEntries["Save State/Save State Slot 1"] = saveDolphin;
        if (loadDolphin) hotkeyEntries["Load State/Load State Slot 1"] = loadDolphin;
        if (ffDolphin) {
          hotkeyEntries["Emulation Speed/Disable Emulation Speed Limit"] = ffDolphin;
        }

        if (systemId === "wii") {
          controllerPatches.push({
            relativePath: "User/Config/WiimoteNew.ini",
            format: "ini",
            sections: {
              Wiimote1: {
                Source: "1",
                "Buttons/A": combineDolphinInput(byId.get("a")),
                "Buttons/B": combineDolphinInput(byId.get("b")),
                "Buttons/1": combineDolphinInput(byId.get("x")),
                "Buttons/2": combineDolphinInput(byId.get("y")),
                "Buttons/+": combineDolphinInput(byId.get("start")),
                "Buttons/-": combineDolphinInput(byId.get("select")),
                "D-Pad/Up": combineDolphinInput(byId.get("up")),
                "D-Pad/Down": combineDolphinInput(byId.get("down")),
                "D-Pad/Left": combineDolphinInput(byId.get("left")),
                "D-Pad/Right": combineDolphinInput(byId.get("right")),
                "Nunchuk/Buttons/C": combineDolphinInput(byId.get("l")),
                "Nunchuk/Buttons/Z": combineDolphinInput(byId.get("l2")),
                "Nunchuk/Stick/Up": combineDolphinInput(byId.get("ls_up")),
                "Nunchuk/Stick/Down": combineDolphinInput(byId.get("ls_down")),
                "Nunchuk/Stick/Left": combineDolphinInput(byId.get("ls_left")),
                "Nunchuk/Stick/Right": combineDolphinInput(byId.get("ls_right")),
              },
            },
          });
        } else {
          controllerPatches.push({
            relativePath: "User/Config/GCPadNew.ini",
            format: "ini",
            sections: {
              GCPad1: {
                "Buttons/A": combineDolphinInput(byId.get("a")),
                "Buttons/B": combineDolphinInput(byId.get("b")),
                "Buttons/X": combineDolphinInput(byId.get("x")),
                "Buttons/Y": combineDolphinInput(byId.get("y")),
                "Buttons/Z": combineDolphinInput(byId.get("z")),
                "Buttons/Start": combineDolphinInput(byId.get("start")),
                "D-Pad/Up": combineDolphinInput(byId.get("up")),
                "D-Pad/Down": combineDolphinInput(byId.get("down")),
                "D-Pad/Left": combineDolphinInput(byId.get("left")),
                "D-Pad/Right": combineDolphinInput(byId.get("right")),
                "Main Stick/Up": combineDolphinInput(byId.get("ls_up")),
                "Main Stick/Down": combineDolphinInput(byId.get("ls_down")),
                "Main Stick/Left": combineDolphinInput(byId.get("ls_left")),
                "Main Stick/Right": combineDolphinInput(byId.get("ls_right")),
                "C-Stick/Up": combineDolphinInput(byId.get("rs_up")),
                "C-Stick/Down": combineDolphinInput(byId.get("rs_down")),
                "C-Stick/Left": combineDolphinInput(byId.get("rs_left")),
                "C-Stick/Right": combineDolphinInput(byId.get("rs_right")),
                "Triggers/L": combineDolphinInput(byId.get("l")),
                "Triggers/R": combineDolphinInput(byId.get("r")),
              },
            },
          });
        }
      }

      return [
        {
          relativePath: "User/Config/Dolphin.ini",
          format: "ini",
          sections: {
            Display: {
              Fullscreen: "True",
              RenderToMain: "True",
            },
            Interface: {
              ConfirmStop: "False",
              HideCursor: "True",
            },
            Core: {
              GFXBackend: backend,
            },
            DSP: {
              Volume: String(volume),
              Mute: config.muted ? "True" : "False",
            },
          },
        },
        {
          relativePath: "User/Config/GFX.ini",
          format: "ini",
          sections: {
            Settings: {
              EFBScale: String(scale),
              AspectRatio: aspect,
              VSync: config.vsync ? "True" : "False",
              ForceFiltering: config.shaderFilter === "bilinear" ? "True" : "False",
              PostProcessingShader: config.shaderFilter === "crt" ? "crt" : "",
            },
          },
        },
        {
          relativePath: "User/Config/Hotkeys.ini",
          format: "ini",
          sections: {
            Hotkeys: hotkeyEntries,
          },
        },
        ...controllerPatches,
      ];
    }

    case "ppsspp": {
      const backend =
        config.graphicsApi === "opengl"
          ? "0 (OPENGL)"
          : config.graphicsApi === "d3d12"
            ? "2 (DIRECT3D11)"
            : "3 (VULKAN)";
      const ppssppVol = String(Math.round(volume / 10));
      const ppssppPatches: EmulatorConfigFilePatch[] = [
        {
          relativePath: "memstick/PSP/SYSTEM/ppsspp.ini",
          format: "ini",
          sections: {
            General: {
              PauseWhenMinimized: "False",
            },
            Graphics: {
              FullScreen: "True",
              GraphicsBackend: backend,
              InternalResolution: String(scale),
              VSyncInterval: config.vsync ? "True" : "False",
              DisplayStretch: config.aspectRatio === "stretch" ? "True" : "False",
              DisplayAspectRatio: config.aspectRatio === "4:3" ? "0.750000" : "1.000000",
              TexFiltering: config.shaderFilter === "bilinear" ? "3" : "2",
              PostShaderNames: config.shaderFilter === "crt" ? "CRT" : "",
            },
            Sound: {
              Enable: config.muted ? "False" : "True",
              GlobalVolume: ppssppVol,
            },
          },
        },
      ];

      if (byId) {
        const controlMapping: Record<string, string> = {};
        const pairs: [string, ConsoleControlId][] = [
          ["Up", "up"],
          ["Down", "down"],
          ["Left", "left"],
          ["Right", "right"],
          ["Cross", "a"],
          ["Circle", "b"],
          ["Square", "x"],
          ["Triangle", "y"],
          ["L", "l"],
          ["R", "r"],
          ["Start", "start"],
          ["Select", "select"],
          ["An.Up", "ls_up"],
          ["An.Down", "ls_down"],
          ["An.Left", "ls_left"],
          ["An.Right", "ls_right"],
          ["Pause", "sys_pause"],
          ["Save State", "sys_save_state"],
          ["Load State", "sys_load_state"],
          ["Unthrottle", "sys_fast_forward"],
        ];
        for (const [pspKey, ctrlId] of pairs) {
          const val = combinePpssppInput(byId.get(ctrlId));
          if (val) controlMapping[pspKey] = val;
        }
        ppssppPatches.push({
          relativePath: "memstick/PSP/SYSTEM/controls.ini",
          format: "ini",
          sections: {
            ControlMapping: controlMapping,
          },
        });
      }

      return ppssppPatches;
    }

    case "cemu": {
      const api = config.graphicsApi === "opengl" ? "0" : "1";
      const filter = config.shaderFilter === "bilinear" ? "1" : "0";
      return [
        {
          relativePath: "settings.xml",
          format: "xml",
          rootTag: "content",
          paths: {
            fullscreen: "true",
            CheckUpdate: "false",
            "Graphic/api": api,
            "Graphic/VSync": config.vsync ? "1" : "0",
            "Graphic/UpscaleFilter": filter,
            "Graphic/DownscaleFilter": filter,
            "Graphic/FullscreenScaling": config.aspectRatio === "stretch" ? "1" : "0",
            "Audio/TVVolume": String(effectiveVolume),
          },
        },
      ];
    }

    case "rpcs3": {
      const renderer = config.graphicsApi === "opengl" ? "OpenGL" : "Vulkan";
      const rpcs3ScaleMap: Record<EmulatorResolutionScale, number> = {
        "1x": 100,
        "2x": 150,
        "3x": 200,
        "4x": 250,
        "6x": 300,
      };
      const aspect = config.aspectRatio === "4:3" ? "4:3" : "16:9";
      return [
        {
          relativePath: "config/config.yml",
          alternatePaths: ["GuiConfigs/CurrentSettings.ini"],
          format: "yaml",
          sections: {
            Video: {
              Renderer: renderer,
              "Resolution Scale": rpcs3ScaleMap[config.resolutionScale],
              "Aspect ratio": aspect,
              VSync: config.vsync,
              "Output Scaling Mode": config.shaderFilter === "bilinear" ? "Bilinear" : "Nearest",
            },
            Audio: {
              "Master Volume": effectiveVolume,
            },
            Miscellaneous: {
              "Start games in fullscreen mode": true,
              "Automatically start games after boot": true,
              "Exit RPCS3 when process finishes": true,
            },
          },
        },
      ];
    }

    case "ryujinx": {
      const backend = config.graphicsApi === "opengl" ? "OpenGl" : "Vulkan";
      const aspect =
        config.aspectRatio === "4:3"
          ? "Fixed4x3"
          : config.aspectRatio === "16:9"
            ? "Fixed16x9"
            : "Stretched";
      return [
        {
          relativePath: "Config.json",
          alternatePaths: ["portable/Config.json"],
          format: "json",
          patch: {
            graphics_backend: backend,
            res_scale: scale,
            aspect_ratio: aspect,
            enable_vsync: config.vsync,
            scaling_filter: config.shaderFilter === "bilinear" ? "Bilinear" : "Nearest",
            audio_volume: Number((effectiveVolume / 100).toFixed(2)),
            start_fullscreen: true,
            show_confirm_exit: false,
            hide_cursor: 2,
          },
        },
      ];
    }

    case "xemu": {
      return [
        {
          relativePath: "xemu.toml",
          format: "toml",
          tables: {
            general: {
              show_welcome: false,
            },
            "display.window": {
              fullscreen_on_startup: true,
              vsync: config.vsync,
            },
            "display.quality": {
              surface_scale: scale,
            },
            "display.ui": {
              fit: config.aspectRatio === "stretch" ? "stretch" : "scale",
            },
            audio: {
              volume_limit: Number((effectiveVolume / 100).toFixed(2)),
            },
          },
        },
      ];
    }

    case "xenia-canary": {
      const gpu =
        config.graphicsApi === "vulkan"
          ? "vulkan"
          : config.graphicsApi === "d3d12"
            ? "d3d12"
            : "any";
      return [
        {
          relativePath: "xenia-canary.config.toml",
          format: "toml",
          tables: {
            Display: {
              fullscreen: true,
              present_letterbox: config.aspectRatio !== "stretch",
            },
            GPU: {
              gpu,
              vsync: config.vsync,
              draw_resolution_scale_x: scale,
              draw_resolution_scale_y: scale,
            },
            APU: {
              mute: config.muted,
            },
          },
        },
      ];
    }

    case "shadps4": {
      return [
        {
          relativePath: "config.toml",
          alternatePaths: ["user/config.toml"],
          format: "toml",
          tables: {
            General: {
              Fullscreen: true,
              volumeSlider: effectiveVolume,
            },
            GPU: {
              vblankDivider: config.vsync ? 1 : 0,
            },
          },
        },
      ];
    }

    case "mame": {
      const video =
        config.graphicsApi === "opengl"
          ? "opengl"
          : config.graphicsApi === "d3d12"
            ? "d3d"
            : "auto";
      const attenuation = config.muted ? "-32" : String(Math.round(((volume - 100) / 100) * 32));
      return [
        {
          relativePath: "mame.ini",
          format: "space-ini",
          entries: {
            video,
            window: "0",
            waitvsync: config.vsync ? "1" : "0",
            keepaspect: config.aspectRatio === "stretch" ? "0" : "1",
            unevenstretch: config.aspectRatio === "stretch" ? "1" : "0",
            filter: config.shaderFilter === "bilinear" ? "1" : "0",
            effect: config.shaderFilter === "crt" ? "crt_geom" : "none",
            volume: attenuation,
            skip_gameinfo: "1",
          },
        },
      ];
    }

    case "melonds": {
      return [
        {
          relativePath: "melonDS.toml",
          format: "toml",
          tables: {
            Audio: {
              Volume: Math.round((effectiveVolume / 100) * 256),
            },
            Screen: {
              VSync: config.vsync,
              Filter: config.shaderFilter === "bilinear",
            },
            "3D": {
              ScaleFactor: scale,
              Renderer: config.graphicsApi === "opengl" ? 1 : 0,
            },
          },
        },
      ];
    }

    case "azahar": {
      return [
        {
          relativePath: "user/config/qt-config.ini",
          format: "ini",
          sections: {
            Renderer: {
              graphics_api:
                config.graphicsApi === "vulkan" ? "2" : config.graphicsApi === "opengl" ? "1" : "0",
              resolution_factor: String(scale),
              use_vsync_new: config.vsync ? "true" : "false",
              filter_mode: config.shaderFilter === "bilinear" ? "true" : "false",
            },
            Audio: {
              volume: String(Number((effectiveVolume / 100).toFixed(2))),
            },
            UI: {
              fullscreen: "true",
              confirmClose: "false",
            },
          },
        },
      ];
    }

    case "vita3k": {
      return [
        {
          relativePath: "config.yml",
          format: "yaml",
          sections: {
            backend: {
              "backend-renderer": config.graphicsApi === "opengl" ? "OpenGL" : "Vulkan",
              "resolution-multiplier": scale,
              "v-sync": config.vsync,
            },
            audio: {
              "audio-volume": effectiveVolume,
            },
          },
        },
      ];
    }

    case "eka2l1": {
      return [
        {
          relativePath: "config.yml",
          format: "yaml",
          sections: {
            video: {
              "nearest-neighbor-filtering": config.shaderFilter !== "bilinear",
            },
            audio: {
              "master-volume": effectiveVolume,
            },
          },
        },
      ];
    }
  }
}
