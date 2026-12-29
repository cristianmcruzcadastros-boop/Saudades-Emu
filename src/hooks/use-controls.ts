import { useEffect, useRef, useSyncExternalStore } from "react";

import {
  AxisHysteresisTracker,
  captureGamepadBaseline,
  computeAxisDeflection,
  getCachedGenericGamepadCalibrations,
  listActiveGamepads,
  readPadActiveInputs,
  readPadPovInputs,
  type GamepadBaselineSnapshot,
  type GenericGamepadCalibration,
  type UniversalGamepadBrand,
  type UniversalGamepadInputCode,
} from "@/lib/gamepad-universal";

export type ControlAction =
  "left" | "right" | "up" | "down" | "confirm" | "back" | "x" | "y" | "lb" | "rb" | "lt" | "rt";

export type InputMode = "gamepad" | "keyboard";

export interface ConnectedGamepadInfo {
  index: number;
  id: string;
  mapping: string;
  buttonsCount: number;
  axesCount: number;
  displayName?: string;
  brand?: UniversalGamepadBrand;
  isStandard?: boolean;
}

export interface InputDeviceSnapshot {
  inputMode: InputMode;
  gamepads: ConnectedGamepadInfo[];
  pressedButtons: number[];
  pressedKeys: string[];
  axes: [number, number];
  allAxes?: [number, number, number, number];
  activeTokens?: UniversalGamepadInputCode[];
  activeTokensByPad?: Record<number, UniversalGamepadInputCode[]>;
}

type Handlers = Partial<Record<ControlAction, () => void>>;

const KEYMAP: Record<string, ControlAction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  Enter: "confirm",
  " ": "confirm",
  Escape: "back",
  Backspace: "back",
  f: "x",
  F: "x",
  y: "y",
  Y: "y",
  n: "y",
  N: "y",
  q: "lb",
  Q: "lb",
  e: "rb",
  E: "rb",
  "[": "lt",
  "]": "rt",
};

// Standard gamepad layout: 0=A 1=B 2=X 3=Y 4=LB 5=RB 6=LT 7=RT 12-15=D-pad
const PAD_BUTTONS: [number, ControlAction][] = [
  [0, "confirm"],
  [1, "back"],
  [2, "x"],
  [3, "y"],
  [4, "lb"],
  [5, "rb"],
  [6, "lt"],
  [7, "rt"],
  [12, "up"],
  [13, "down"],
  [14, "left"],
  [15, "right"],
];

const REPEATABLE = new Set<ControlAction>(["left", "right", "up", "down"]);

function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function modalOpen() {
  return !!document.querySelector('[role="dialog"], [role="alertdialog"]');
}

export function extractNavigationActionsFromGamepad(
  pad: Gamepad,
  baseline: GamepadBaselineSnapshot | undefined,
  calibration: GenericGamepadCalibration | undefined,
  hysteresis: AxisHysteresisTracker,
): Set<ControlAction> {
  const pressed = new Set<ControlAction>();
  const padKey = `${pad.index}:${pad.id}`;
  const povSet = new Set<number>(baseline?.povAxes ?? []);
  if ((pad.axes?.length ?? 0) > 9 && (pad.mapping ?? "") !== "standard") {
    povSet.add(9);
  }

  const activeTokens = new Set<UniversalGamepadInputCode>();
  for (let i = 0; i < pad.buttons.length; i++) {
    const btn = pad.buttons[i];
    if (btn && (btn.pressed || btn.value > 0.6)) {
      activeTokens.add(`btn:${i}`);
    }
  }

  const povInputs = readPadPovInputs(pad, baseline);
  for (const token of povInputs) {
    activeTokens.add(token);
  }

  const maxAxisScan = Math.min(pad.axes.length, 8);
  for (let ax = 0; ax < maxAxisScan; ax++) {
    if (povSet.has(ax)) continue;
    const raw = pad.axes[ax] ?? 0;
    const base = baseline?.axes[ax] ?? 0;
    const dir = hysteresis.updateAxis(padKey, ax, raw, base);
    if (dir) {
      activeTokens.add(`axis:${ax}${dir}`);
    }
  }

  if (calibration) {
    const stepSpecs: {
      stepId: "up" | "down" | "left" | "right" | "a" | "b";
      action: ControlAction;
      canonical: UniversalGamepadInputCode;
    }[] = [
      { stepId: "up", action: "up", canonical: "btn:12" },
      { stepId: "down", action: "down", canonical: "btn:13" },
      { stepId: "left", action: "left", canonical: "btn:14" },
      { stepId: "right", action: "right", canonical: "btn:15" },
      { stepId: "a", action: "confirm", canonical: "btn:0" },
      { stepId: "b", action: "back", canonical: "btn:1" },
    ];
    const claimedTokens = new Set<UniversalGamepadInputCode>();
    for (const spec of stepSpecs) {
      const bound = calibration.bindings[spec.stepId];
      if (bound) claimedTokens.add(bound);
    }

    for (const spec of stepSpecs) {
      const bound = calibration.bindings[spec.stepId];
      if (bound) {
        if (activeTokens.has(bound)) pressed.add(spec.action);
      } else if (!claimedTokens.has(spec.canonical) && activeTokens.has(spec.canonical)) {
        pressed.add(spec.action);
      }
    }

    // Fallback left stick & POV hat for menu navigation if not explicitly claimed
    if (!claimedTokens.has("axis:0-") && activeTokens.has("axis:0-")) pressed.add("left");
    if (!claimedTokens.has("axis:0+") && activeTokens.has("axis:0+")) pressed.add("right");
    if (!claimedTokens.has("axis:1-") && activeTokens.has("axis:1-")) pressed.add("up");
    if (!claimedTokens.has("axis:1+") && activeTokens.has("axis:1+")) pressed.add("down");
    for (const token of povInputs) {
      if (claimedTokens.has(token)) continue;
      if (token.endsWith(":up")) pressed.add("up");
      else if (token.endsWith(":down")) pressed.add("down");
      else if (token.endsWith(":left")) pressed.add("left");
      else if (token.endsWith(":right")) pressed.add("right");
    }

    // Shoulder / auxiliary buttons that don't conflict with calibrated bindings
    for (const [btnIdx, action] of PAD_BUTTONS) {
      if (
        action === "confirm" ||
        action === "back" ||
        action === "up" ||
        action === "down" ||
        action === "left" ||
        action === "right"
      ) {
        continue;
      }
      const btnToken: UniversalGamepadInputCode = `btn:${btnIdx}`;
      if (!claimedTokens.has(btnToken) && activeTokens.has(btnToken)) {
        pressed.add(action);
      }
    }

    return pressed;
  }

  for (const [i, action] of PAD_BUTTONS) {
    if (activeTokens.has(`btn:${i}`)) pressed.add(action);
  }
  for (const token of povInputs) {
    if (token.endsWith(":up")) pressed.add("up");
    else if (token.endsWith(":down")) pressed.add("down");
    else if (token.endsWith(":left")) pressed.add("left");
    else if (token.endsWith(":right")) pressed.add("right");
  }
  if (activeTokens.has("axis:0-")) pressed.add("left");
  if (activeTokens.has("axis:0+")) pressed.add("right");
  if (activeTokens.has("axis:1-")) pressed.add("up");
  if (activeTokens.has("axis:1+")) pressed.add("down");

  return pressed;
}

// --- Shared reactive input-device store (Gamepad vs Keyboard) ---

let snapshot: InputDeviceSnapshot = {
  inputMode: "keyboard",
  gamepads: [],
  pressedButtons: [],
  pressedKeys: [],
  axes: [0, 0],
  allAxes: [0, 0, 0, 0],
  activeTokens: [],
  activeTokensByPad: {},
};

const listeners = new Set<() => void>();
let monitorRefs = 0;
let liveTrackRefs = 0;
let stopMonitor: (() => void) | null = null;
let wakeMonitorPolling: (() => void) | null = null;

function emit() {
  for (const l of listeners) l();
}

function hasAnyConnectedGamepad(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return false;
  const pads = navigator.getGamepads() ?? [];
  for (let i = 0; i < pads.length; i++) {
    if (pads[i]?.connected) return true;
  }
  return false;
}

function readGamepads(): ConnectedGamepadInfo[] {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
  const pads = navigator.getGamepads() ?? [];
  return listActiveGamepads(pads);
}

function sameGamepadList(a: ConnectedGamepadInfo[], b: ConnectedGamepadInfo[]) {
  if (a.length !== b.length) return false;
  return a.every(
    (p, i) => p.index === b[i]?.index && p.id === b[i]?.id && p.mapping === b[i]?.mapping,
  );
}

function sameNumberArray(a: number[], b: number[]) {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function sameStringArray(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function sameTokenRecord(
  a: Record<number, UniversalGamepadInputCode[]> | undefined,
  b: Record<number, UniversalGamepadInputCode[]> | undefined,
) {
  const keysA = Object.keys(a ?? {});
  const keysB = Object.keys(b ?? {});
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    const idx = Number(k);
    if (!sameStringArray(a?.[idx] ?? [], b?.[idx] ?? [])) return false;
  }
  return true;
}

function updateSnapshot(patch: Partial<InputDeviceSnapshot>) {
  const next: InputDeviceSnapshot = {
    inputMode: patch.inputMode ?? snapshot.inputMode,
    gamepads: patch.gamepads ?? snapshot.gamepads,
    pressedButtons: patch.pressedButtons ?? snapshot.pressedButtons,
    pressedKeys: patch.pressedKeys ?? snapshot.pressedKeys,
    axes: patch.axes ?? snapshot.axes,
    allAxes: patch.allAxes ?? snapshot.allAxes ?? [0, 0, 0, 0],
    activeTokens: patch.activeTokens ?? snapshot.activeTokens ?? [],
    activeTokensByPad: patch.activeTokensByPad ?? snapshot.activeTokensByPad ?? {},
  };
  const nextAll = next.allAxes ?? [0, 0, 0, 0];
  const prevAll = snapshot.allAxes ?? [0, 0, 0, 0];
  if (
    next.inputMode === snapshot.inputMode &&
    sameGamepadList(next.gamepads, snapshot.gamepads) &&
    sameNumberArray(next.pressedButtons, snapshot.pressedButtons) &&
    sameStringArray(next.pressedKeys, snapshot.pressedKeys) &&
    sameStringArray(next.activeTokens ?? [], snapshot.activeTokens ?? []) &&
    sameTokenRecord(next.activeTokensByPad, snapshot.activeTokensByPad) &&
    next.axes[0] === snapshot.axes[0] &&
    next.axes[1] === snapshot.axes[1] &&
    nextAll[0] === prevAll[0] &&
    nextAll[1] === prevAll[1] &&
    nextAll[2] === prevAll[2] &&
    nextAll[3] === prevAll[3]
  ) {
    return;
  }
  snapshot = next;
  emit();
}

function normalizeKeyLabel(key: string | undefined): string {
  if (typeof key !== "string" || key.length === 0) return "";
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function startInputMonitor() {
  if (typeof window === "undefined" || stopMonitor) return;

  const heldKeys = new Set<string>();
  const monitorBaselines = new Map<number, GamepadBaselineSnapshot>();
  let raf = 0;

  const stopPadPolling = () => {
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  const pollPads = () => {
    raf = 0;
    const rawPads = navigator.getGamepads?.() ?? [];
    const connected = listActiveGamepads(rawPads);

    if (connected.length === 0) {
      monitorBaselines.clear();
      if (
        snapshot.gamepads.length > 0 ||
        snapshot.inputMode !== "keyboard" ||
        snapshot.pressedButtons.length > 0 ||
        (snapshot.activeTokens?.length ?? 0) > 0 ||
        Object.keys(snapshot.activeTokensByPad ?? {}).length > 0 ||
        snapshot.axes[0] !== 0 ||
        snapshot.axes[1] !== 0 ||
        (snapshot.allAxes?.[0] ?? 0) !== 0 ||
        (snapshot.allAxes?.[1] ?? 0) !== 0 ||
        (snapshot.allAxes?.[2] ?? 0) !== 0 ||
        (snapshot.allAxes?.[3] ?? 0) !== 0
      ) {
        updateSnapshot({
          gamepads: [],
          inputMode: "keyboard",
          pressedButtons: [],
          axes: [0, 0],
          allAxes: [0, 0, 0, 0],
          activeTokens: [],
          activeTokensByPad: {},
        });
      }
      // Suspend rAF until a gamepad connects.
      return;
    }

    const connectedIndexSet = new Set(connected.map((p) => p.index));
    for (const idx of [...monitorBaselines.keys()]) {
      if (!connectedIndexSet.has(idx)) monitorBaselines.delete(idx);
    }

    let anyActive = false;
    const pressedBtns: number[] = [];
    const allTokensSet = new Set<UniversalGamepadInputCode>();
    const tokensByPad: Record<number, UniversalGamepadInputCode[]> = {};
    let ax0 = 0;
    let ax1 = 0;
    let ax2 = 0;
    let ax3 = 0;

    for (const pad of rawPads) {
      if (!pad || !pad.connected) continue;
      let baseline = monitorBaselines.get(pad.index);
      if (!baseline || baseline.padId !== pad.id) {
        baseline = captureGamepadBaseline(pad);
        monitorBaselines.set(pad.index, baseline);
      }

      if (liveTrackRefs > 0) {
        const padTokens = readPadActiveInputs(pad, baseline, 0.45);
        if (padTokens.length > 0) anyActive = true;
        tokensByPad[pad.index] = padTokens;
        for (const t of padTokens) allTokensSet.add(t);

        for (let i = 0; i < pad.buttons.length; i++) {
          if (pad.buttons[i]?.pressed) {
            pressedBtns.push(i);
          }
        }

        const dx0 = computeAxisDeflection(pad.axes[0] ?? 0, baseline.axes[0] ?? 0);
        const dx1 = computeAxisDeflection(pad.axes[1] ?? 0, baseline.axes[1] ?? 0);
        const dx2 = computeAxisDeflection(pad.axes[2] ?? 0, baseline.axes[2] ?? 0);
        const dx3 = computeAxisDeflection(pad.axes[3] ?? 0, baseline.axes[3] ?? 0);
        if (Math.abs(dx0) > Math.abs(ax0)) ax0 = Number(dx0.toFixed(2));
        if (Math.abs(dx1) > Math.abs(ax1)) ax1 = Number(dx1.toFixed(2));
        if (Math.abs(dx2) > Math.abs(ax2)) ax2 = Number(dx2.toFixed(2));
        if (Math.abs(dx3) > Math.abs(ax3)) ax3 = Number(dx3.toFixed(2));
      } else if (snapshot.inputMode !== "gamepad") {
        // Lightweight activity check only when switching from keyboard to gamepad mode.
        const padTokens = readPadActiveInputs(pad, baseline, 0.45);
        if (padTokens.length > 0) anyActive = true;
      }
    }

    let hasChanges = false;
    const patch: Partial<InputDeviceSnapshot> = {};

    if (!sameGamepadList(connected, snapshot.gamepads)) {
      patch.gamepads = connected;
      hasChanges = true;
      if (snapshot.gamepads.length === 0) {
        patch.inputMode = "gamepad";
      }
    }
    if (anyActive && snapshot.inputMode !== "gamepad") {
      patch.inputMode = "gamepad";
      hasChanges = true;
    }

    if (liveTrackRefs > 0) {
      const prevAll = snapshot.allAxes ?? [0, 0, 0, 0];
      if (!sameNumberArray(pressedBtns, snapshot.pressedButtons)) {
        patch.pressedButtons = pressedBtns;
        hasChanges = true;
      }
      if (ax0 !== snapshot.axes[0] || ax1 !== snapshot.axes[1]) {
        patch.axes = [ax0, ax1];
        hasChanges = true;
      }
      if (ax0 !== prevAll[0] || ax1 !== prevAll[1] || ax2 !== prevAll[2] || ax3 !== prevAll[3]) {
        patch.allAxes = [ax0, ax1, ax2, ax3];
        hasChanges = true;
      }
      const nextTokens = [...allTokensSet];
      if (!sameStringArray(nextTokens, snapshot.activeTokens ?? [])) {
        patch.activeTokens = nextTokens;
        hasChanges = true;
      }
      if (!sameTokenRecord(tokensByPad, snapshot.activeTokensByPad)) {
        patch.activeTokensByPad = tokensByPad;
        hasChanges = true;
      }
    } else if (
      snapshot.pressedButtons.length > 0 ||
      (snapshot.activeTokens?.length ?? 0) > 0 ||
      Object.keys(snapshot.activeTokensByPad ?? {}).length > 0 ||
      snapshot.axes[0] !== 0 ||
      snapshot.axes[1] !== 0
    ) {
      patch.pressedButtons = [];
      patch.axes = [0, 0];
      patch.allAxes = [0, 0, 0, 0];
      patch.activeTokens = [];
      patch.activeTokensByPad = {};
      hasChanges = true;
    }

    if (hasChanges) updateSnapshot(patch);
    raf = requestAnimationFrame(pollPads);
  };

  const ensurePadPolling = () => {
    if (raf === 0 && hasAnyConnectedGamepad()) {
      raf = requestAnimationFrame(pollPads);
    }
  };

  const syncConnectedPads = (preferGamepad: boolean) => {
    const pads = readGamepads();
    const nextMode: InputMode =
      pads.length === 0 ? "keyboard" : preferGamepad ? "gamepad" : snapshot.inputMode;
    updateSnapshot({
      gamepads: pads,
      inputMode: nextMode,
      ...(pads.length === 0
        ? {
            pressedButtons: [],
            axes: [0, 0],
            allAxes: [0, 0, 0, 0],
            activeTokens: [],
            activeTokensByPad: {},
          }
        : {}),
    });
    if (pads.length > 0) {
      ensurePadPolling();
    } else {
      monitorBaselines.clear();
      stopPadPolling();
    }
  };

  syncConnectedPads(true);
  wakeMonitorPolling = ensurePadPolling;

  const onGamepadConnected = () => syncConnectedPads(true);
  const onGamepadDisconnected = () => syncConnectedPads(false);

  const onKeyDown = (e: KeyboardEvent) => {
    if (typeof e.key !== "string" || !e.key) return;
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const label = normalizeKeyLabel(e.key);
    if (!label) return;
    const wasHeld = heldKeys.has(label);
    heldKeys.add(label);
    if (!wasHeld || snapshot.inputMode !== "keyboard") {
      updateSnapshot({
        inputMode: "keyboard",
        ...(liveTrackRefs > 0 && !wasHeld ? { pressedKeys: [...heldKeys] } : {}),
      });
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (typeof e.key !== "string" || !e.key) return;
    const label = normalizeKeyLabel(e.key);
    if (label && heldKeys.delete(label) && liveTrackRefs > 0) {
      updateSnapshot({ pressedKeys: [...heldKeys] });
    }
  };

  const onBlur = () => {
    if (heldKeys.size > 0) {
      heldKeys.clear();
      if (liveTrackRefs > 0) updateSnapshot({ pressedKeys: [] });
    }
  };

  window.addEventListener("gamepadconnected", onGamepadConnected);
  window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", onBlur);

  stopMonitor = () => {
    window.removeEventListener("gamepadconnected", onGamepadConnected);
    window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", onBlur);
    stopPadPolling();
    wakeMonitorPolling = null;
    stopMonitor = null;
  };
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  monitorRefs++;
  if (monitorRefs === 1) startInputMonitor();
  return () => {
    listeners.delete(cb);
    monitorRefs = Math.max(0, monitorRefs - 1);
    if (monitorRefs === 0 && stopMonitor) stopMonitor();
  };
}

const SERVER_SNAPSHOT: InputDeviceSnapshot = {
  inputMode: "keyboard",
  gamepads: [],
  pressedButtons: [],
  pressedKeys: [],
  axes: [0, 0],
  allAxes: [0, 0, 0, 0],
  activeTokens: [],
  activeTokensByPad: {},
};

/** Reactive status of connected gamepads and active input method (gamepad vs keyboard). */
export function useInputDevice(trackLive = false): InputDeviceSnapshot {
  useEffect(() => {
    if (!trackLive) return;
    liveTrackRefs++;
    wakeMonitorPolling?.();
    return () => {
      liveTrackRefs = Math.max(0, liveTrackRefs - 1);
    };
  }, [trackLive]);

  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => SERVER_SNAPSHOT,
  );
}

const TRANSITION_LOCK_MS = 200;

const sharedGamepadBaselines = new Map<number, GamepadBaselineSnapshot>();
const sharedHysteresis = new AxisHysteresisTracker();
const globalHeldPadActions = new Set<ControlAction>();
const globalHeldKeyActions = new Map<string, ControlAction>();
const lastTransitionActionAt: Partial<Record<ControlAction, number>> = {};

let globalKeyTrackerAttached = false;

function ensureGlobalKeyTracker() {
  if (globalKeyTrackerAttached || typeof window === "undefined") return;
  globalKeyTrackerAttached = true;

  window.addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (typeof e.key !== "string" || !e.key) return;
      const action = KEYMAP[e.key];
      if (!action) return;
      globalHeldKeyActions.set(e.key, action);
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (e: KeyboardEvent) => {
      if (typeof e.key !== "string" || !e.key) return;
      globalHeldKeyActions.delete(e.key);
    },
    true,
  );

  window.addEventListener("blur", () => {
    globalHeldKeyActions.clear();
    globalHeldPadActions.clear();
  });
}

function scanAllConnectedGamepadsForActions(): Set<ControlAction> {
  const pressed = new Set<ControlAction>();
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return pressed;
  }
  const pads = navigator.getGamepads() ?? [];
  const calibrations = getCachedGenericGamepadCalibrations();
  const activeIndices = new Set<number>();

  for (const pad of pads) {
    if (!pad || !pad.connected) continue;
    activeIndices.add(pad.index);

    let baseline = sharedGamepadBaselines.get(pad.index);
    if (
      !baseline ||
      baseline.padId !== pad.id ||
      baseline.axes.length !== (pad.axes?.length ?? 0)
    ) {
      if (baseline) sharedHysteresis.clearPad(`${pad.index}:${baseline.padId}`);
      baseline = captureGamepadBaseline(pad);
      sharedGamepadBaselines.set(pad.index, baseline);
    }

    const padPressed = extractNavigationActionsFromGamepad(
      pad,
      baseline,
      calibrations[pad.id],
      sharedHysteresis,
    );
    for (const action of padPressed) {
      pressed.add(action);
    }
  }

  for (const [idx, base] of [...sharedGamepadBaselines.entries()]) {
    if (!activeIndices.has(idx)) {
      sharedHysteresis.clearPad(`${idx}:${base.padId}`);
      sharedGamepadBaselines.delete(idx);
    }
  }

  return pressed;
}

/** Resets shared navigation transition locks and baselines (primarily for automated tests). */
export function resetUseControlsNavigationState() {
  sharedGamepadBaselines.clear();
  sharedHysteresis.clearAll();
  globalHeldPadActions.clear();
  globalHeldKeyActions.clear();
  delete lastTransitionActionAt.confirm;
  delete lastTransitionActionAt.back;
}

export interface UseControlsOptions {
  allowWhenModalOpen?: boolean;
}

/** Keyboard + universal gamepad navigation (POV Hat, baselines, hysteresis, generic calibrations). Disabled while a dialog is open unless `allowWhenModalOpen` is set. */
export function useControls(handlers: Handlers, enabled = true, options?: UseControlsOptions) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const allowWhenModalOpen = Boolean(options?.allowWhenModalOpen);

  useEffect(() => {
    if (!enabled) return;
    ensureGlobalKeyTracker();

    const activatedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    let modalResumeLockUntil = 0;
    let wasBlockedByModal = !allowWhenModalOpen && modalOpen();

    // Seed any actions already held on mount/activation so held buttons must be released first
    const held = new Map<ControlAction, number>();
    const requireReleaseActions = new Set<ControlAction>();

    const initialPadPressed = scanAllConnectedGamepadsForActions();
    for (const action of globalHeldPadActions) {
      if (!REPEATABLE.has(action)) requireReleaseActions.add(action);
    }
    for (const action of globalHeldKeyActions.values()) {
      if (!REPEATABLE.has(action)) requireReleaseActions.add(action);
    }
    for (const action of initialPadPressed) {
      if (!REPEATABLE.has(action)) {
        requireReleaseActions.add(action);
        held.set(action, Number.POSITIVE_INFINITY);
        globalHeldPadActions.add(action);
      } else {
        held.set(action, activatedAt + 380);
      }
    }

    const fire = (action: ControlAction) => {
      if (!allowWhenModalOpen && modalOpen()) return false;
      const fn = ref.current[action];
      if (!fn) return false;
      if (action === "confirm" || action === "back") {
        lastTransitionActionAt[action] =
          typeof performance !== "undefined" ? performance.now() : Date.now();
      }
      fn();
      return true;
    };

    const onKey = (e: KeyboardEvent) => {
      if (typeof e.key !== "string" || !e.key) return;
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const action = KEYMAP[e.key];
      if (!action) return;
      if (e.repeat && !REPEATABLE.has(action)) return;

      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (!REPEATABLE.has(action) && requireReleaseActions.has(action)) {
        return;
      }
      if (action === "confirm" || action === "back") {
        const lastCrossFire = lastTransitionActionAt[action];
        if (
          lastCrossFire !== undefined &&
          now - lastCrossFire < TRANSITION_LOCK_MS &&
          now - activatedAt < TRANSITION_LOCK_MS
        ) {
          return;
        }
        if (now < modalResumeLockUntil) {
          return;
        }
      }

      if (fire(action)) e.preventDefault();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (typeof e.key !== "string" || !e.key) return;
      const action = KEYMAP[e.key];
      if (!action) return;
      // Clear key release lock if no other held key maps to this action
      let stillHeldByKey = false;
      for (const [k, act] of globalHeldKeyActions.entries()) {
        if (k !== e.key && act === action) {
          stillHeldByKey = true;
          break;
        }
      }
      if (!stillHeldByKey && !globalHeldPadActions.has(action)) {
        requireReleaseActions.delete(action);
      }
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);

    let raf = 0;

    const clearPadHeldState = () => {
      for (const action of [...globalHeldPadActions]) {
        globalHeldPadActions.delete(action);
      }
      for (const action of [...held.keys()]) {
        held.delete(action);
        requireReleaseActions.delete(action);
      }
    };

    const stopPolling = () => {
      if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const poll = (rafNow: number) => {
      raf = 0;
      if (!hasAnyConnectedGamepad()) {
        clearPadHeldState();
        // Suspend rAF until a gamepad connects.
        return;
      }

      const now =
        typeof rafNow === "number" && Number.isFinite(rafNow)
          ? rafNow
          : typeof performance !== "undefined"
            ? performance.now()
            : Date.now();
      const pressed = scanAllConnectedGamepadsForActions();

      // Update global held-action registry
      for (const action of pressed) {
        globalHeldPadActions.add(action);
      }
      for (const action of [...globalHeldPadActions]) {
        if (!pressed.has(action)) {
          globalHeldPadActions.delete(action);
        }
      }

      const blockedByModal = !allowWhenModalOpen && modalOpen();
      if (blockedByModal) {
        wasBlockedByModal = true;
        for (const action of pressed) {
          if (!REPEATABLE.has(action)) {
            requireReleaseActions.add(action);
            held.set(action, Number.POSITIVE_INFINITY);
          }
        }
        for (const action of [...held.keys()]) {
          if (!pressed.has(action)) {
            held.delete(action);
            requireReleaseActions.delete(action);
          }
        }
        raf = requestAnimationFrame(poll);
        return;
      }

      if (wasBlockedByModal) {
        wasBlockedByModal = false;
        modalResumeLockUntil = now + TRANSITION_LOCK_MS;
        for (const action of pressed) {
          if (!REPEATABLE.has(action)) {
            requireReleaseActions.add(action);
            held.set(action, Number.POSITIVE_INFINITY);
          }
        }
      }

      for (const action of pressed) {
        if (!REPEATABLE.has(action) && requireReleaseActions.has(action)) {
          held.set(action, Number.POSITIVE_INFINITY);
          continue;
        }

        if (
          (action === "confirm" || action === "back") &&
          (now - activatedAt < TRANSITION_LOCK_MS || now < modalResumeLockUntil)
        ) {
          // Wait until transition lock expires; if held continuously across transition, demand release
          if (!held.has(action)) {
            requireReleaseActions.add(action);
            held.set(action, Number.POSITIVE_INFINITY);
          }
          continue;
        }

        const next = held.get(action);
        if (next === undefined) {
          fire(action);
          held.set(action, REPEATABLE.has(action) ? now + 380 : Number.POSITIVE_INFINITY);
        } else if (REPEATABLE.has(action) && now >= next) {
          fire(action);
          held.set(action, now + 110);
        }
      }

      for (const action of [...held.keys()]) {
        if (!pressed.has(action)) {
          held.delete(action);
          requireReleaseActions.delete(action);
        }
      }
      raf = requestAnimationFrame(poll);
    };

    const ensurePolling = () => {
      if (raf === 0 && hasAnyConnectedGamepad()) {
        raf = requestAnimationFrame(poll);
      }
    };

    const onGamepadConnected = () => ensurePolling();
    const onGamepadDisconnected = () => {
      if (!hasAnyConnectedGamepad()) {
        stopPolling();
        clearPadHeldState();
      }
    };

    window.addEventListener("gamepadconnected", onGamepadConnected);
    window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
    ensurePolling();

    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("gamepadconnected", onGamepadConnected);
      window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
      stopPolling();
    };
  }, [allowWhenModalOpen, enabled]);
}
