import {
  resolveSystemControllerSlots,
  type ConsoleControlId,
  type ControllerProfilesState,
} from "@/lib/controller-mapping";
import {
  AXIS_DEADZONE,
  AXIS_PRESS_THRESHOLD,
  AxisHysteresisTracker,
  captureGamepadBaseline,
  computeAxisDeflection,
  getClaimedCalibrationSources,
  readPadActiveInputs,
  translateActiveInputsWithCalibration,
  type GamepadBaselineSnapshot,
  type GenericGamepadCalibration,
  type UniversalGamepadInputCode,
} from "@/lib/gamepad-universal";

export const VIRTUAL_STANDARD_GAMEPAD_ID = "SAUDADES Virtual Standard Controller";

export interface VirtualGamepadSlotMapping {
  id: ConsoleControlId;
  targetToken: UniversalGamepadInputCode;
  boundToken: UniversalGamepadInputCode;
}

export interface VirtualGamepadSpec {
  systemId: string;
  pauseTokens: UniversalGamepadInputCode[];
  slots: VirtualGamepadSlotMapping[];
  calibrations: Record<string, GenericGamepadCalibration>;
  mapLeftStickToDpad?: boolean;
}

export interface VirtualGamepadButtonState {
  pressed: boolean;
  touched: boolean;
  value: number;
}

export interface VirtualStandardGamepadSnapshot {
  id: string;
  index: number;
  connected: boolean;
  mapping: "standard";
  timestamp: number;
  buttons: VirtualGamepadButtonState[];
  axes: [number, number, number, number];
  hapticActuators: readonly unknown[];
  vibrationActuator: null;
}

export interface VirtualGamepadRuntimeState {
  baselines: Map<number, GamepadBaselineSnapshot>;
  hysteresis: AxisHysteresisTracker;
  lastPadState: Map<number, { signature: string; timestamp: number }>;
}

export function createVirtualGamepadRuntimeState(): VirtualGamepadRuntimeState {
  return {
    baselines: new Map(),
    hysteresis: new AxisHysteresisTracker(),
    lastPadState: new Map(),
  };
}

const SYSTEM_SHORTCUT_IDS = new Set<ConsoleControlId>([
  "sys_pause",
  "sys_save_state",
  "sys_load_state",
  "sys_fast_forward",
  "sys_exit",
]);

const LEFT_STICK_CONTROL_IDS = new Set<ConsoleControlId>([
  "ls_up",
  "ls_down",
  "ls_left",
  "ls_right",
]);

function isStandardVirtualToken(token: UniversalGamepadInputCode): boolean {
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    return Number.isInteger(idx) && idx >= 0 && idx <= 15;
  }
  const axisMatch = /^axis:([0-3])([+-])$/.exec(token);
  return Boolean(axisMatch);
}

export function buildVirtualGamepadSpec(
  systemId: string,
  state: ControllerProfilesState | undefined | null,
): VirtualGamepadSpec {
  const resolved = resolveSystemControllerSlots(
    systemId,
    state ?? {
      version: 1,
      labelStyle: "auto",
      perSystem: {},
    },
  );

  const pauseTokens = new Set<UniversalGamepadInputCode>();
  const slots: VirtualGamepadSlotMapping[] = [];
  let hasLeftStick = false;

  for (const slot of resolved) {
    if (LEFT_STICK_CONTROL_IDS.has(slot.id)) {
      hasLeftStick = true;
    }
    if (SYSTEM_SHORTCUT_IDS.has(slot.id)) {
      if (slot.gamepad && slot.id !== "sys_fast_forward") {
        pauseTokens.add(slot.gamepad);
      }
      continue;
    }
    if (!slot.defaultGamepad || !slot.gamepad) continue;
    slots.push({
      id: slot.id,
      targetToken: slot.defaultGamepad,
      boundToken: slot.gamepad,
    });
  }

  return {
    systemId,
    pauseTokens: [...pauseTokens],
    slots,
    calibrations: state?.genericCalibrations ? { ...state.genericCalibrations } : {},
    mapLeftStickToDpad: !hasLeftStick,
  };
}

function createNeutralVirtualGamepad(
  index: number,
  timestamp: number,
): VirtualStandardGamepadSnapshot {
  return {
    id: VIRTUAL_STANDARD_GAMEPAD_ID,
    index,
    connected: true,
    mapping: "standard",
    timestamp,
    buttons: Array.from({ length: 17 }, () => ({
      pressed: false,
      touched: false,
      value: 0,
    })),
    axes: [0, 0, 0, 0],
    hapticActuators: [],
    vibrationActuator: null,
  };
}

function applyTokenToVirtualGamepad(
  pad: VirtualStandardGamepadSnapshot,
  token: UniversalGamepadInputCode,
  strength = 1,
): void {
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    if (idx >= 0 && idx < pad.buttons.length) {
      pad.buttons[idx] = {
        pressed: true,
        touched: true,
        value: Math.max(pad.buttons[idx]?.value ?? 0, Math.min(1, Math.max(0.5, strength))),
      };
    }
    return;
  }

  const axisMatch = /^axis:([0-3])([+-])$/.exec(token);
  if (axisMatch) {
    const axIdx = Number(axisMatch[1]) as 0 | 1 | 2 | 3;
    const sign = axisMatch[2] === "-" ? -1 : 1;
    const mag = Math.min(1, Math.max(0.6, Math.abs(strength)));
    pad.axes[axIdx] = sign * mag;
  }
}

function computeVirtualPadSignature(vPad: VirtualStandardGamepadSnapshot): string {
  const btns = vPad.buttons.map((b) => (b.pressed ? `1:${b.value.toFixed(2)}` : "0")).join(",");
  const axes = vPad.axes.map((a) => a.toFixed(3)).join(",");
  return `${btns}|${axes}`;
}

export interface EmulatorJsGamepadLike {
  id?: string;
  index?: number;
  connected?: boolean;
}

export interface EmulatorJsControlSlot {
  value?: string | number | undefined;
  value2?: string | number | undefined;
}

export interface EmulatorJsInstanceLike {
  gamepadSelection?: string[];
  gamepad?: {
    gamepads?: (EmulatorJsGamepadLike | null | undefined)[];
    updateGamepadState?: () => void;
  };
  controls?: Record<number, Record<string, EmulatorJsControlSlot>>;
  defaultControllers?: Record<number, Record<string, EmulatorJsControlSlot>>;
  elements?: {
    parent?: HTMLElement | null;
  };
  setupKeys?: () => void;
  updateGamepadLabels?: () => void;
}

const SYNCED_KEYBOARD_BINDINGS = new WeakMap<
  EmulatorJsInstanceLike,
  Record<number, Record<string, string | number | undefined>>
>();

export function syncEmulatorJsGamepadSelection(
  ejs: EmulatorJsInstanceLike | null | undefined,
  fallbackPads?: readonly VirtualStandardGamepadSnapshot[] | null,
  defaultControls?: Record<number, Record<string, EmulatorJsControlSlot>> | null,
): boolean {
  if (!ejs || typeof ejs !== "object") return false;

  const readEjsPads = (): EmulatorJsGamepadLike[] => {
    const raw = ejs.gamepad?.gamepads;
    if (!Array.isArray(raw)) return [];
    return raw.filter((gp): gp is EmulatorJsGamepadLike =>
      Boolean(gp && typeof gp.id === "string" && gp.id.length > 0 && typeof gp.index === "number"),
    );
  };

  let activePads = readEjsPads();
  const fallbackList = Array.isArray(fallbackPads)
    ? fallbackPads.filter((gp) => gp && gp.connected && gp.id)
    : [];

  if (activePads.length === 0 && fallbackList.length > 0) {
    try {
      ejs.gamepad?.updateGamepadState?.();
    } catch {
      // Ignore polling error if EmulatorJS gamepad handler is not ready yet.
    }
    activePads = readEjsPads();
    if (activePads.length === 0) {
      activePads = fallbackList;
    }
  }

  if (defaultControls && typeof defaultControls === "object") {
    try {
      ejs.defaultControllers = defaultControls;
    } catch {
      // Ignore read-only defaultControllers assignment.
    }
    if (ejs.controls && typeof ejs.controls === "object") {
      const prevKbByPlayer = SYNCED_KEYBOARD_BINDINGS.get(ejs) ?? {};
      const nextKbByPlayer: Record<number, Record<string, string | number | undefined>> = {};
      let controlsUpdated = false;
      let needsSetupKeys = false;

      for (const playerKey of Object.keys(defaultControls)) {
        const pIdx = Number(playerKey);
        const playerMap = defaultControls[pIdx];
        if (!playerMap) continue;
        if (!ejs.controls[pIdx]) ejs.controls[pIdx] = {};
        if (!nextKbByPlayer[pIdx]) nextKbByPlayer[pIdx] = {};

        for (const ctrlIdx of Object.keys(playerMap)) {
          const nextEntry = playerMap[ctrlIdx];
          if (!nextEntry) continue;
          const nextKbRaw = nextEntry.value;
          nextKbByPlayer[pIdx]![ctrlIdx] = nextKbRaw;

          const existing = ejs.controls[pIdx]![ctrlIdx];
          const prevKb = prevKbByPlayer[pIdx]?.[ctrlIdx];

          if (existing && typeof existing.value === "number") {
            // Keyboard binding already converted to numeric keyCode by EmulatorJS setupKeys().
            // Only rewrite keyboard string + re-run setupKeys() if the keyboard binding actually changed.
            if (prevKb !== undefined && prevKb !== nextKbRaw) {
              ejs.controls[pIdx]![ctrlIdx] = { ...nextEntry };
              controlsUpdated = true;
              needsSetupKeys = true;
            } else if (existing.value2 !== nextEntry.value2) {
              if (nextEntry.value2 === undefined) {
                delete existing.value2;
              } else {
                existing.value2 = nextEntry.value2;
              }
              controlsUpdated = true;
            }
          } else if (
            !existing ||
            existing.value !== nextEntry.value ||
            existing.value2 !== nextEntry.value2
          ) {
            ejs.controls[pIdx]![ctrlIdx] = { ...nextEntry };
            controlsUpdated = true;
            if (typeof nextEntry.value === "string") {
              needsSetupKeys = true;
            }
          } else if (typeof existing.value === "string" && prevKb !== nextKbRaw) {
            needsSetupKeys = true;
          }
        }
      }

      SYNCED_KEYBOARD_BINDINGS.set(ejs, nextKbByPlayer);

      if ((needsSetupKeys || controlsUpdated) && typeof ejs.setupKeys === "function") {
        try {
          ejs.setupKeys();
        } catch {
          // Ignore setupKeys errors if core is still initializing.
        }
      }
    }
  }

  if (!Array.isArray(ejs.gamepadSelection)) {
    ejs.gamepadSelection = ["", "", "", ""];
  } else {
    while (ejs.gamepadSelection.length < 4) {
      ejs.gamepadSelection.push("");
    }
  }

  const activeKeys: string[] = [];
  for (const gp of activePads) {
    if (typeof gp.id === "string" && typeof gp.index === "number") {
      activeKeys.push(`${gp.id}_${gp.index}`);
    }
  }
  const activeKeySet = new Set(activeKeys);

  let changed = false;
  const maxSlots = Math.max(4, ejs.gamepadSelection.length);
  for (let idx = 0; idx < maxSlots; idx += 1) {
    const current = typeof ejs.gamepadSelection[idx] === "string" ? ejs.gamepadSelection[idx]! : "";
    if (!current || !activeKeySet.has(current)) {
      const next = activeKeys[idx] ?? "";
      if (current !== next) {
        ejs.gamepadSelection[idx] = next;
        changed = true;
      }
    }
  }

  if (changed) {
    try {
      ejs.updateGamepadLabels?.();
    } catch {
      // Ignore UI label refresh failures.
    }
  }

  return changed;
}

export function clearStaleEmulatorJsControlStorage(storage?: Storage | null): string[] {
  const target =
    storage ??
    (typeof window !== "undefined" && typeof window.localStorage !== "undefined"
      ? window.localStorage
      : null);
  if (!target) return [];

  const removed: string[] = [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < target.length; i += 1) {
      const k = target.key(i);
      if (k) keys.push(k);
    }

    for (const key of keys) {
      if (!/^ejs[-_]/i.test(key)) continue;
      let shouldRemove = /control|setting|keymap|gamepad|input/i.test(key);
      if (!shouldRemove) {
        try {
          const val = target.getItem(key) ?? "";
          if (/value2|BUTTON_|DPAD_|"controls"/i.test(val)) {
            shouldRemove = true;
          }
        } catch {
          // Ignore unreadable storage entries.
        }
      }
      if (shouldRemove) {
        try {
          target.removeItem(key);
          removed.push(key);
        } catch {
          // Ignore storage removal errors.
        }
      }
    }
  } catch {
    // Ignore storage enumeration errors.
  }
  return removed;
}

export function computeVirtualStandardGamepads(
  rawPads: readonly (Gamepad | null | undefined)[],
  spec: VirtualGamepadSpec,
  runtimeState: VirtualGamepadRuntimeState,
  options?: { paused?: boolean },
): VirtualStandardGamepadSnapshot[] {
  const paused = Boolean(options?.paused);
  const connectedPads: Gamepad[] = [];
  const activeIndices = new Set<number>();

  for (const pad of rawPads) {
    if (!pad || !pad.connected) continue;
    activeIndices.add(pad.index);
    connectedPads.push(pad);
  }

  for (const [idx, base] of [...runtimeState.baselines.entries()]) {
    if (!activeIndices.has(idx)) {
      runtimeState.hysteresis.clearPad(`${idx}:${base.padId}`);
      runtimeState.baselines.delete(idx);
    }
  }

  if (connectedPads.length === 0) {
    runtimeState.lastPadState.clear();
    return [];
  }

  const customizedSources = new Set<UniversalGamepadInputCode>();
  const customizedTargets = new Set<UniversalGamepadInputCode>();
  for (const slot of spec.slots) {
    if (slot.boundToken !== slot.targetToken) {
      customizedSources.add(slot.boundToken);
      customizedTargets.add(slot.targetToken);
    }
  }

  const mapLeftStickToDpad =
    spec.mapLeftStickToDpad ?? !spec.slots.some((slot) => LEFT_STICK_CONTROL_IDS.has(slot.id));

  const result: VirtualStandardGamepadSnapshot[] = [];

  for (let vIdx = 0; vIdx < connectedPads.length; vIdx++) {
    const pad = connectedPads[vIdx]!;
    let baseline = runtimeState.baselines.get(pad.index);
    if (
      !baseline ||
      baseline.padId !== pad.id ||
      baseline.axes.length !== (pad.axes?.length ?? 0)
    ) {
      if (baseline) runtimeState.hysteresis.clearPad(`${pad.index}:${baseline.padId}`);
      baseline = captureGamepadBaseline(pad);
      runtimeState.baselines.set(pad.index, baseline);
    }

    const vPad = createNeutralVirtualGamepad(vIdx, pad.timestamp || Date.now());
    if (!paused) {
      const rawActive = readPadActiveInputs(pad, baseline, AXIS_PRESS_THRESHOLD);
      const rawSet = new Set<UniversalGamepadInputCode>(rawActive);
      const calibration = spec.calibrations[pad.id];
      const claimedCalibrationSources = getClaimedCalibrationSources(calibration);
      const translated = translateActiveInputsWithCalibration(rawActive, calibration);
      const translatedSet = new Set<UniversalGamepadInputCode>(translated);

      // Keep Pause/Guide buttons out of gameplay triggers unless explicitly mapped to a gameplay button
      const pauseSet = new Set<UniversalGamepadInputCode>(spec.pauseTokens);

      // 1. Pass through smooth analog deflections on axes 0..3 when not POV axes or customized
      const povSet = new Set<number>(baseline.povAxes);
      for (let ax = 0; ax < 4 && ax < (pad.axes?.length ?? 0); ax++) {
        if (povSet.has(ax)) continue;
        const negToken = `axis:${ax}-` as UniversalGamepadInputCode;
        const posToken = `axis:${ax}+` as UniversalGamepadInputCode;
        if (
          customizedSources.has(negToken) ||
          customizedSources.has(posToken) ||
          customizedTargets.has(negToken) ||
          customizedTargets.has(posToken)
        ) {
          continue;
        }
        const delta = computeAxisDeflection(pad.axes[ax] ?? 0, baseline.axes[ax] ?? 0);
        if (Math.abs(delta) >= AXIS_DEADZONE) {
          vPad.axes[ax] = Number(Math.max(-1, Math.min(1, delta)).toFixed(4));
        }
      }

      // 1b. On 2D consoles without dedicated left stick slots, mirror Left Stick (axes 0..1 beyond deadzone) onto D-pad
      if (mapLeftStickToDpad) {
        if (
          !povSet.has(0) &&
          !claimedCalibrationSources.has("axis:0-") &&
          !claimedCalibrationSources.has("axis:0+") &&
          !customizedSources.has("axis:0-") &&
          !customizedSources.has("axis:0+")
        ) {
          if (vPad.axes[0] <= -AXIS_DEADZONE) {
            applyTokenToVirtualGamepad(vPad, "btn:14", Math.abs(vPad.axes[0]));
          } else if (vPad.axes[0] >= AXIS_DEADZONE) {
            applyTokenToVirtualGamepad(vPad, "btn:15", Math.abs(vPad.axes[0]));
          }
        }
        if (
          !povSet.has(1) &&
          !claimedCalibrationSources.has("axis:1-") &&
          !claimedCalibrationSources.has("axis:1+") &&
          !customizedSources.has("axis:1-") &&
          !customizedSources.has("axis:1+")
        ) {
          if (vPad.axes[1] <= -AXIS_DEADZONE) {
            applyTokenToVirtualGamepad(vPad, "btn:12", Math.abs(vPad.axes[1]));
          } else if (vPad.axes[1] >= AXIS_DEADZONE) {
            applyTokenToVirtualGamepad(vPad, "btn:13", Math.abs(vPad.axes[1]));
          }
        }
      }

      // 2. Pass through unclaimed standard buttons/axes (ignoring custom-rebound sources/targets & pause)
      for (const token of translatedSet) {
        if (!isStandardVirtualToken(token)) continue;
        if (pauseSet.has(token)) continue;
        if (customizedSources.has(token) || customizedTargets.has(token)) continue;
        applyTokenToVirtualGamepad(vPad, token, 1);
      }

      // 3. Apply console-specific & calibrated slot mappings
      for (const slot of spec.slots) {
        const isCustomizedSlot = slot.boundToken !== slot.targetToken;
        const isPressed =
          translatedSet.has(slot.boundToken) || (isCustomizedSlot && rawSet.has(slot.boundToken));
        if (!isPressed) continue;

        let strength = 1;
        const srcAxisMatch = /^axis:(\d+)([+-])$/.exec(slot.boundToken);
        if (srcAxisMatch) {
          const srcIdx = Number(srcAxisMatch[1]);
          const delta = Math.abs(
            computeAxisDeflection(pad.axes[srcIdx] ?? 0, baseline.axes[srcIdx] ?? 0),
          );
          if (delta > 0) strength = Math.min(1, delta);
        }

        applyTokenToVirtualGamepad(vPad, slot.targetToken, strength);
      }
    }

    const sig = computeVirtualPadSignature(vPad);
    const prev = runtimeState.lastPadState.get(vIdx);
    const nowBase =
      typeof performance !== "undefined" && typeof performance.now === "function"
        ? Math.round(performance.now())
        : Date.now();
    const candidateTs = Math.max(Number.isFinite(pad.timestamp) ? pad.timestamp : 0, nowBase);
    let nextTs = candidateTs || 1;
    if (prev) {
      if (prev.signature !== sig) {
        nextTs = Math.max(candidateTs, prev.timestamp + 1);
      } else {
        nextTs = Math.max(prev.timestamp, candidateTs);
      }
    }
    vPad.timestamp = nextTs;
    runtimeState.lastPadState.set(vIdx, { signature: sig, timestamp: nextTs });

    result.push(vPad);
  }

  for (const idx of [...runtimeState.lastPadState.keys()]) {
    if (idx >= connectedPads.length) {
      runtimeState.lastPadState.delete(idx);
    }
  }

  return result;
}
