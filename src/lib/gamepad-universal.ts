export type UniversalGamepadBrand = "xbox" | "playstation" | "nintendo" | "generic";
export type GamepadAxisDirection = "-" | "+";
export type PovHatDirection = "up" | "down" | "left" | "right";

/**
 * Universal Gamepad input token supporting any button (`btn:N`),
 * any axis (`axis:N±`), and DirectInput POV Hat switches (`hat:N:up|down|left|right`).
 */
export type UniversalGamepadInputCode =
  `btn:${number}` | `axis:${number}${GamepadAxisDirection}` | `hat:${number}:${PovHatDirection}`;

export type GenericCalibrationStepId =
  "up" | "down" | "left" | "right" | "a" | "b" | "start" | "select";

export interface GenericCalibrationStepSpec {
  id: GenericCalibrationStepId;
  prompt: string;
  shortLabel: string;
  canonicalToken: UniversalGamepadInputCode;
}

export const GENERIC_CALIBRATION_STEPS: readonly GenericCalibrationStepSpec[] = [
  { id: "up", prompt: "Aperte Cima", shortLabel: "Cima", canonicalToken: "btn:12" },
  { id: "down", prompt: "Aperte Baixo", shortLabel: "Baixo", canonicalToken: "btn:13" },
  { id: "left", prompt: "Aperte Esquerda", shortLabel: "Esquerda", canonicalToken: "btn:14" },
  { id: "right", prompt: "Aperte Direita", shortLabel: "Direita", canonicalToken: "btn:15" },
  { id: "a", prompt: "Aperte Confirmar (A)", shortLabel: "Confirmar (A)", canonicalToken: "btn:0" },
  { id: "b", prompt: "Aperte Voltar (B)", shortLabel: "Voltar (B)", canonicalToken: "btn:1" },
  { id: "start", prompt: "Aperte Start", shortLabel: "Start", canonicalToken: "btn:9" },
  { id: "select", prompt: "Aperte Select", shortLabel: "Select", canonicalToken: "btn:8" },
];

export interface GenericGamepadCalibration {
  gamepadId: string;
  displayName: string;
  brand: UniversalGamepadBrand;
  bindings: Partial<Record<GenericCalibrationStepId, UniversalGamepadInputCode>>;
  updatedAt: string;
}

export interface ActiveGamepadSummary {
  index: number;
  id: string;
  displayName: string;
  brand: UniversalGamepadBrand;
  mapping: string;
  isStandard: boolean;
  buttonsCount: number;
  axesCount: number;
}

export interface GamepadBaselineSnapshot {
  padIndex: number;
  padId: string;
  axes: number[];
  povAxes: number[];
}

export const GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY = "saudades-generic-gamepads-v1";
export const GAMEPAD_INPUT_TOKEN_REGEX = /^(btn:\d+|axis:\d+[+-]|hat:\d+:(up|down|left|right))$/;

export const AXIS_DEADZONE = 0.24;
export const AXIS_PRESS_THRESHOLD = 0.56;
export const AXIS_RELEASE_THRESHOLD = 0.34;

export function detectUniversalGamepadBrand(gamepadId?: string | null): UniversalGamepadBrand {
  if (!gamepadId) return "generic";
  const lower = gamepadId.toLowerCase();
  if (
    lower.includes("playstation") ||
    lower.includes("dualshock") ||
    lower.includes("dualsense") ||
    lower.includes("sony") ||
    lower.includes("054c")
  ) {
    return "playstation";
  }
  if (
    lower.includes("nintendo") ||
    lower.includes("switch") ||
    lower.includes("pro controller") ||
    lower.includes("joy-con") ||
    lower.includes("057e")
  ) {
    return "nintendo";
  }
  if (
    lower.includes("xbox") ||
    lower.includes("xinput") ||
    lower.includes("microsoft") ||
    lower.includes("045e")
  ) {
    return "xbox";
  }
  return "generic";
}

export function formatCleanGamepadName(gamepadId?: string | null): string {
  if (!gamepadId) return "Controle USB";
  const cleaned = gamepadId
    .replace(/\(standard gamepad[^)]*\)/gi, "")
    .replace(/\(vendor:\s*[0-9a-f]+\s*product:\s*[0-9a-f]+\)/gi, "")
    .replace(/\b(vendor|product):\s*[0-9a-f]+/gi, "")
    .replace(/\bhid-compliant game controller\b/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–·]+|[\s\-–·]+$/g, "")
    .trim();

  if (!cleaned) {
    const brand = detectUniversalGamepadBrand(gamepadId);
    if (brand === "xbox") return "Controle Xbox";
    if (brand === "playstation") return "Controle PlayStation";
    if (brand === "nintendo") return "Controle Nintendo";
    return "Controle Genérico USB";
  }

  return cleaned;
}

export function listActiveGamepads(
  gamepads: readonly (Gamepad | null | undefined)[],
): ActiveGamepadSummary[] {
  const result: ActiveGamepadSummary[] = [];
  for (const pad of gamepads) {
    if (!pad || !pad.connected) continue;
    const mapping = pad.mapping ?? "";
    result.push({
      index: pad.index,
      id: pad.id,
      displayName: formatCleanGamepadName(pad.id),
      brand: detectUniversalGamepadBrand(pad.id),
      mapping,
      isStandard: mapping === "standard",
      buttonsCount: pad.buttons.length,
      axesCount: pad.axes.length,
    });
  }
  return result;
}

export function isLikelyPovHatNeutralValue(value: number): boolean {
  return !Number.isFinite(value) || Math.abs(value) > 1.05;
}

/**
 * Decodes Chrome/Windows DirectInput POV Hat Switch values (-1..+1, neutral ~3.2857).
 * Guards against unused axes resting at 0.0 so they never trigger false diagonals.
 */
export function decodePovHatAxis(
  value: number,
  baselineValue?: number,
): Record<PovHatDirection, boolean> {
  const neutral: Record<PovHatDirection, boolean> = {
    up: false,
    down: false,
    left: false,
    right: false,
  };

  if (isLikelyPovHatNeutralValue(value)) {
    return neutral;
  }

  if (
    baselineValue !== undefined &&
    Math.abs(baselineValue) < 0.08 &&
    Math.abs(value - baselineValue) < 0.08
  ) {
    return neutral;
  }

  if (Math.abs(value) < 0.05) {
    return neutral;
  }

  if (value <= -0.85) {
    return { ...neutral, up: true };
  }
  if (value <= -0.57) {
    return { ...neutral, up: true, right: true };
  }
  if (value <= -0.28) {
    return { ...neutral, right: true };
  }
  if (value < -0.05) {
    return { ...neutral, down: true, right: true };
  }
  if (value < 0.28) {
    return { ...neutral, down: true };
  }
  if (value < 0.57) {
    return { ...neutral, down: true, left: true };
  }
  if (value < 0.85) {
    return { ...neutral, left: true };
  }
  return { ...neutral, up: true, left: true };
}

export function captureGamepadBaseline(pad: Gamepad): GamepadBaselineSnapshot {
  const axes = Array.from(pad.axes ?? [], (v) => (Number.isFinite(v) ? v : 0));
  const povAxes: number[] = [];
  for (let i = 0; i < axes.length; i++) {
    const val = axes[i] ?? 0;
    if (isLikelyPovHatNeutralValue(val) || (i === 9 && (pad.mapping ?? "") !== "standard")) {
      povAxes.push(i);
    }
  }
  return {
    padIndex: pad.index,
    padId: pad.id,
    axes,
    povAxes,
  };
}

export function captureAllGamepadBaselines(
  gamepads: readonly (Gamepad | null | undefined)[],
): Map<number, GamepadBaselineSnapshot> {
  const map = new Map<number, GamepadBaselineSnapshot>();
  for (const pad of gamepads) {
    if (!pad || !pad.connected) continue;
    map.set(pad.index, captureGamepadBaseline(pad));
  }
  return map;
}

/**
 * Computes signed deflection relative to the axis resting baseline.
 * Prevents triggers/axes resting at -1.0 or +1.0 from misfiring.
 */
export function computeAxisDeflection(rawValue: number, baselineValue = 0): number {
  if (!Number.isFinite(rawValue)) return 0;
  const base = Number.isFinite(baselineValue) ? baselineValue : 0;

  if (base <= -0.82) {
    const delta = rawValue - base;
    return delta > 0 ? delta : 0;
  }
  if (base >= 0.82) {
    const delta = rawValue - base;
    return delta < 0 ? delta : 0;
  }

  return rawValue - base;
}

export function detectAxisDelta(
  rawValue: number,
  baselineValue = 0,
  pressThreshold = AXIS_PRESS_THRESHOLD,
): GamepadAxisDirection | null {
  const delta = computeAxisDeflection(rawValue, baselineValue);
  if (Math.abs(delta) < AXIS_DEADZONE) return null;
  if (delta <= -pressThreshold) return "-";
  if (delta >= pressThreshold) return "+";
  return null;
}

export function readPadPovInputs(
  pad: Gamepad,
  baseline?: GamepadBaselineSnapshot,
): UniversalGamepadInputCode[] {
  const out: UniversalGamepadInputCode[] = [];
  const axes = pad.axes ?? [];
  const candidateIndices = new Set<number>(baseline?.povAxes ?? []);
  if (axes.length > 9) candidateIndices.add(9);
  for (let i = 4; i < axes.length; i++) {
    const v = axes[i];
    if (v !== undefined && isLikelyPovHatNeutralValue(v)) {
      candidateIndices.add(i);
    }
  }

  for (const axIdx of candidateIndices) {
    const val = axes[axIdx];
    if (val === undefined) continue;
    const baseVal = baseline?.axes[axIdx];
    const decoded = decodePovHatAxis(val, baseVal);
    if (decoded.up) out.push(`hat:${axIdx}:up`);
    if (decoded.down) out.push(`hat:${axIdx}:down`);
    if (decoded.left) out.push(`hat:${axIdx}:left`);
    if (decoded.right) out.push(`hat:${axIdx}:right`);
  }
  return out;
}

export function readPadActiveInputs(
  pad: Gamepad,
  baseline?: GamepadBaselineSnapshot,
  axisThreshold = AXIS_PRESS_THRESHOLD,
): UniversalGamepadInputCode[] {
  const active: UniversalGamepadInputCode[] = [];

  for (let i = 0; i < pad.buttons.length; i++) {
    const btn = pad.buttons[i];
    if (btn && (btn.pressed || btn.value > 0.6)) {
      active.push(`btn:${i}`);
    }
  }

  const povTokens = readPadPovInputs(pad, baseline);
  const povAxisSet = new Set<number>(baseline?.povAxes ?? []);
  if ((pad.axes?.length ?? 0) > 9 && ((pad.mapping ?? "") !== "standard" || povTokens.length > 0)) {
    povAxisSet.add(9);
  }
  for (const t of povTokens) active.push(t);

  for (let ax = 0; ax < pad.axes.length; ax++) {
    if (povAxisSet.has(ax)) continue;
    const raw = pad.axes[ax] ?? 0;
    if (isLikelyPovHatNeutralValue(raw)) continue;
    const base = baseline?.axes[ax] ?? 0;
    const dir = detectAxisDelta(raw, base, axisThreshold);
    if (dir) {
      active.push(`axis:${ax}${dir}`);
    }
  }

  return active;
}

/**
 * Hysteresis tracker for analog sticks / axes to stop stick-drift bounce.
 */
export class AxisHysteresisTracker {
  private readonly activeKeys = new Set<string>();

  updateAxis(
    padKey: string,
    axisIndex: number,
    rawValue: number,
    baselineValue = 0,
    pressThreshold = AXIS_PRESS_THRESHOLD,
    releaseThreshold = AXIS_RELEASE_THRESHOLD,
  ): GamepadAxisDirection | null {
    const negKey = `${padKey}:axis:${axisIndex}-`;
    const posKey = `${padKey}:axis:${axisIndex}+`;
    const delta = computeAxisDeflection(rawValue, baselineValue);

    const wasNeg = this.activeKeys.has(negKey);
    const wasPos = this.activeKeys.has(posKey);

    if (wasNeg) {
      if (delta <= -releaseThreshold) {
        return "-";
      }
      this.activeKeys.delete(negKey);
    }

    if (wasPos) {
      if (delta >= releaseThreshold) {
        return "+";
      }
      this.activeKeys.delete(posKey);
    }

    if (Math.abs(delta) < AXIS_DEADZONE) return null;
    if (delta <= -pressThreshold) {
      this.activeKeys.add(negKey);
      return "-";
    }
    if (delta >= pressThreshold) {
      this.activeKeys.add(posKey);
      return "+";
    }
    return null;
  }

  clearPad(padKey: string) {
    for (const key of [...this.activeKeys]) {
      if (key.startsWith(`${padKey}:`)) this.activeKeys.delete(key);
    }
  }

  clearAll() {
    this.activeKeys.clear();
  }
}

export function pollFirstUniversalGamepadInput(
  gamepads: readonly (Gamepad | null | undefined)[],
  options?: {
    targetPadIndex?: number | null | undefined;
    baselines?: Map<number, GamepadBaselineSnapshot> | undefined;
    axisThreshold?: number | undefined;
  },
): { padIndex: number; padId: string; input: UniversalGamepadInputCode } | null {
  const targetIndex = options?.targetPadIndex ?? null;
  const threshold = options?.axisThreshold ?? AXIS_PRESS_THRESHOLD;

  for (const pad of gamepads) {
    if (!pad || !pad.connected) continue;
    if (targetIndex !== null && pad.index !== targetIndex) continue;

    const baseline = options?.baselines?.get(pad.index);
    const inputs = readPadActiveInputs(pad, baseline, threshold);
    if (inputs.length > 0) {
      return {
        padIndex: pad.index,
        padId: pad.id,
        input: inputs[0]!,
      };
    }
  }
  return null;
}

export function formatUniversalGamepadToken(token: UniversalGamepadInputCode): string {
  if (token.startsWith("hat:")) {
    const match = /^hat:(\d+):(up|down|left|right)$/.exec(token);
    if (match) {
      const dir = match[2];
      const arrow = dir === "up" ? "↑" : dir === "down" ? "↓" : dir === "left" ? "←" : "→";
      return `Hat ${arrow}`;
    }
  }
  if (token.startsWith("axis:")) {
    const match = /^axis:(\d+)([+-])$/.exec(token);
    if (match) {
      const idx = Number(match[1]);
      const dir = match[2];
      if (idx === 0) return dir === "-" ? "LS ←" : "LS →";
      if (idx === 1) return dir === "-" ? "LS ↑" : "LS ↓";
      if (idx === 2) return dir === "-" ? "RS ←" : "RS →";
      if (idx === 3) return dir === "-" ? "RS ↑" : "RS ↓";
      return `Eixo ${idx} ${dir}`;
    }
  }
  if (token.startsWith("btn:")) {
    return `Btn ${token.slice(4)}`;
  }
  return token;
}

export function getClaimedCalibrationSources(
  calibration?: GenericGamepadCalibration | null,
): Set<UniversalGamepadInputCode> {
  const claimed = new Set<UniversalGamepadInputCode>();
  if (!calibration) return claimed;
  for (const step of GENERIC_CALIBRATION_STEPS) {
    const mapped = calibration.bindings[step.id];
    if (mapped) claimed.add(mapped);
  }
  return claimed;
}

export function translateActiveInputsWithCalibration(
  activeInputs: readonly UniversalGamepadInputCode[],
  calibration?: GenericGamepadCalibration | null,
): UniversalGamepadInputCode[] {
  if (!calibration || activeInputs.length === 0) return [...activeInputs];

  const physicalToCanonicals = new Map<UniversalGamepadInputCode, UniversalGamepadInputCode[]>();
  const claimedSources = new Set<UniversalGamepadInputCode>();

  for (const step of GENERIC_CALIBRATION_STEPS) {
    const mapped = calibration.bindings[step.id];
    if (!mapped) continue;
    claimedSources.add(mapped);
    const list = physicalToCanonicals.get(mapped);
    if (list) {
      if (!list.includes(step.canonicalToken)) list.push(step.canonicalToken);
    } else {
      physicalToCanonicals.set(mapped, [step.canonicalToken]);
    }
  }

  if (claimedSources.size === 0) return [...activeInputs];

  const result = new Set<UniversalGamepadInputCode>();
  for (const token of activeInputs) {
    if (claimedSources.has(token)) {
      const canonicals = physicalToCanonicals.get(token);
      if (canonicals) {
        for (const c of canonicals) result.add(c);
      }
    } else {
      result.add(token);
    }
  }
  return [...result];
}

export function normalizeGenericGamepadCalibrations(
  raw: unknown,
): Record<string, GenericGamepadCalibration> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, GenericGamepadCalibration> = {};
  const validStepIds = new Set<string>(GENERIC_CALIBRATION_STEPS.map((s) => s.id));

  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Partial<GenericGamepadCalibration>;
    const gamepadId =
      typeof obj.gamepadId === "string" && obj.gamepadId.trim() ? obj.gamepadId : key;
    if (!gamepadId) continue;

    const cleanBindings: Partial<Record<GenericCalibrationStepId, UniversalGamepadInputCode>> = {};
    if (obj.bindings && typeof obj.bindings === "object") {
      for (const [stepId, token] of Object.entries(obj.bindings)) {
        if (!validStepIds.has(stepId)) continue;
        if (typeof token === "string" && GAMEPAD_INPUT_TOKEN_REGEX.test(token)) {
          cleanBindings[stepId as GenericCalibrationStepId] = token as UniversalGamepadInputCode;
        }
      }
    }

    if (Object.keys(cleanBindings).length === 0) continue;

    const brand =
      obj.brand === "xbox" ||
      obj.brand === "playstation" ||
      obj.brand === "nintendo" ||
      obj.brand === "generic"
        ? obj.brand
        : detectUniversalGamepadBrand(gamepadId);

    result[gamepadId] = {
      gamepadId,
      displayName:
        typeof obj.displayName === "string" && obj.displayName.trim()
          ? obj.displayName
          : formatCleanGamepadName(gamepadId),
      brand,
      bindings: cleanBindings,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
    };
  }
  return result;
}

export function mergeGenericGamepadCalibrations(
  local: Record<string, GenericGamepadCalibration> | undefined,
  cloud: Record<string, GenericGamepadCalibration> | undefined,
): Record<string, GenericGamepadCalibration> {
  const merged: Record<string, GenericGamepadCalibration> = { ...(local ?? {}) };
  if (!cloud) return merged;
  for (const [id, cloudCal] of Object.entries(cloud)) {
    const localCal = merged[id];
    if (!localCal) {
      merged[id] = cloudCal;
      continue;
    }
    const localTs = Date.parse(localCal.updatedAt) || 0;
    const cloudTs = Date.parse(cloudCal.updatedAt) || 0;
    if (cloudTs > localTs) {
      merged[id] = cloudCal;
    }
  }
  return merged;
}

let cachedGenericCalibrations: Record<string, GenericGamepadCalibration> | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY) {
      cachedGenericCalibrations = null;
    }
  });
}

export function loadGenericGamepadCalibrations(): Record<string, GenericGamepadCalibration> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = normalizeGenericGamepadCalibrations(JSON.parse(raw));
    cachedGenericCalibrations = parsed;
    return parsed;
  } catch {
    return {};
  }
}

export function getCachedGenericGamepadCalibrations(): Record<string, GenericGamepadCalibration> {
  if (cachedGenericCalibrations !== null) return cachedGenericCalibrations;
  cachedGenericCalibrations = loadGenericGamepadCalibrations();
  return cachedGenericCalibrations;
}

export function saveGenericGamepadCalibrations(
  calibrations: Record<string, GenericGamepadCalibration>,
): void {
  cachedGenericCalibrations = calibrations;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY,
      JSON.stringify(calibrations),
    );
  } catch {
    // Ignore storage quota issues.
  }
}

export function clearCachedGenericGamepadCalibrations(): void {
  cachedGenericCalibrations = null;
}
