import {
  Download,
  Gamepad2,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Power,
  RotateCcw,
  Save,
  ShieldAlert,
  Timer,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ControllerConfigModal } from "@/components/nexo/ControllerConfigModal";
import { SpeedrunHud, type SpeedrunRunPhase } from "@/components/nexo/SpeedrunHud";
import { SpeedrunSetupModal } from "@/components/nexo/SpeedrunSetupModal";
import { Button } from "@/components/ui/button";
import { getEmulatorForSystem } from "@/data/emulators";
import type { GameSystem } from "@/data/systems";
import type { WebCoreSpec } from "@/data/web-cores";
import {
  extractNavigationActionsFromGamepad,
  useInputDevice,
  type ControlAction,
} from "@/hooks/use-controls";
import { useOptionalCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  buildEmulatorJsDefaultControls,
  buildEmulatorJsVirtualPadControls,
  formatGamepadInputLabel,
  formatKeyboardCodeLabel,
  resolveSystemControllerSlotsWithCalibration,
  type ConsoleControlId,
  type EmulatorJsDefaultControlsMap,
} from "@/lib/controller-mapping";
import { normalizeEmulatorSettingsState, resolveEmulatorConfig } from "@/lib/emulator-config";
import {
  AxisHysteresisTracker,
  captureGamepadBaseline,
  listActiveGamepads,
  readPadActiveInputs,
  translateActiveInputsWithCalibration,
  type GamepadBaselineSnapshot,
  type UniversalGamepadInputCode,
} from "@/lib/gamepad-universal";
import { recordSystemFpsSample } from "@/lib/launch-router";
import { useOptionalLibrary } from "@/lib/library";
import type { Game } from "@/lib/library-core";
import { usePreferences } from "@/lib/preferences";
import {
  DEFAULT_SPEEDRUN_SETTINGS_CONFIG,
  appendSpeedrunRunToData,
  createDefaultSpeedrunCategory,
  getActiveSpeedrunCategory,
  incrementSpeedrunAttempt,
  matchesGamepadHotkey,
  sanitizeGameSpeedrunData,
  type GameSpeedrunData,
  type SpeedrunHotkeyAction,
  type SpeedrunMode,
  type SpeedrunRunRecord,
} from "@/lib/speedrun";
import { cn } from "@/lib/utils";
import {
  buildVirtualGamepadSpec,
  clearStaleEmulatorJsControlStorage,
  computeVirtualStandardGamepads,
  createVirtualGamepadRuntimeState,
  syncEmulatorJsGamepadSelection,
  type EmulatorJsInstanceLike,
  type VirtualGamepadSpec,
} from "@/lib/virtual-gamepad-shim";
import { hasWebSaveState, loadWebSaveState, saveWebSaveState } from "@/lib/web-state-storage";

export const EMULATORJS_CDN_BASE = "https://cdn.emulatorjs.org/stable/data/";
export const WEB_PLAYER_MESSAGE_CHANNEL = "saudades-web-player";
export const CORE_LOAD_TIMEOUT_MS = 25_000;
export const CORE_LOAD_MAX_ATTEMPTS = 3;
export const CORE_LOAD_RETRY_DELAY_MS = 900;

export interface WebPlayerRuntimeHandle {
  pause?: () => void;
  resume?: () => void;
  restart?: () => void;
  saveState?: () => Promise<Uint8Array | null> | Uint8Array | null;
  loadState?: (bytes: Uint8Array) => Promise<void> | void;
  setVolume?: (volume01: number) => void;
  setFastForward?: (enabled: boolean) => void;
  destroy?: () => void;
}

export type CoreLoaderFn = (opts: {
  url: string;
  timeoutMs: number;
  attempt: number;
  signal: AbortSignal;
}) => Promise<void>;

export interface EmbeddedWebPlayerProps {
  game: Game;
  system: GameSystem;
  webCore: WebCoreSpec;
  romBytes: Uint8Array;
  romFileName: string;
  biosFiles?: { name: string; bytes: Uint8Array }[] | undefined;
  onExit: (played: boolean) => void;
  onSyncCloudState?: ((bytes: Uint8Array) => Promise<void>) | undefined;
  onCheckCloudState?: (() => Promise<boolean>) | undefined;
  onRestoreCloudState?:
    | ((opts?: {
        onDownloadingFromDrive?: () => void;
      }) => Promise<{ bytes: Uint8Array; source: "local" | "drive" } | null>)
    | undefined;
  /** Optional runtime injector for headless tests without external CDN loads. */
  runtimeAdapter?:
    | ((opts: {
        container: HTMLElement;
        romUrl: string;
        core: string;
        ejsSystem: string;
        volume01: number;
        defaultControls: EmulatorJsDefaultControlsMap;
      }) => Promise<WebPlayerRuntimeHandle> | WebPlayerRuntimeHandle)
    | undefined;
  /** Optional core loader injector for deterministic retry tests. */
  coreLoader?: CoreLoaderFn | undefined;
  coreTimeoutMs?: number | undefined;
  coreMaxAttempts?: number | undefined;
  coreRetryDelayMs?: number | undefined;
  /** Optional FPS measurement hook & timing overrides for headless unit tests. */
  fpsWarmupMs?: number | undefined;
  fpsMeasureWindowMs?: number | undefined;
  onMeasuredFps?: ((avgFps: number) => void) | undefined;
  /** Optional play-time callback & interval override (defaults to 30s). */
  onAddPlayTime?: ((deltaSeconds: number) => void) | undefined;
  playTimeFlushIntervalMs?: number | undefined;
  /** Optional speedrun persistence callbacks for standalone renders/tests. */
  onSpeedrunRunComplete?: ((run: SpeedrunRunRecord) => void) | undefined;
  onUpdateSpeedrun?: ((next: GameSpeedrunData | undefined) => void) | undefined;
}

interface IframeBootConfig {
  channel: string;
  sessionId: string;
  parentOrigin: string;
  cdnBase: string;
  ejsSystem: string;
  coreName: string;
  gameTitle: string;
  romUrl: string;
  biosUrl: string | null;
  accentColor: string;
  volume01: number;
  defaultOptions: Record<string, string>;
  defaultControls: EmulatorJsDefaultControlsMap;
  virtualGamepadSpec: VirtualGamepadSpec;
  paused?: boolean;
  rigorousSpeedrun?: boolean;
  touchControlsEnabled?: boolean;
  speedrunHotkeyCodes?: string[];
  turboKeyCode?: string | null;
  systemShortcutCodes?: {
    pause?: string | null;
    saveState?: string | null;
    loadState?: string | null;
    exit?: string | null;
  };
  timeoutMs: number;
  maxAttempts: number;
  retryDelayMs: number;
}

type PauseMenuItemId =
  | "resume"
  | "save-state"
  | "load-state"
  | "restart"
  | "turbo"
  | "volume"
  | "aspect"
  | "filter"
  | "touch-controls"
  | "speedrun"
  | "controls"
  | "fullscreen"
  | "exit";

const TOUCH_CONTROLS_STORAGE_KEY = "saudades-touch-controls-v1";

function readStoredTouchControlsPreference(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TOUCH_CONTROLS_STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Ignore storage errors.
  }
  return null;
}

function writeStoredTouchControlsPreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TOUCH_CONTROLS_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
}

function getSafeTargetOrigin(): string {
  if (typeof window === "undefined") return "*";
  const origin = window.location?.origin;
  return origin && origin !== "null" ? origin : "*";
}

function createSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ejs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function escapeJsonForHtmlScript(rawJson: string): string {
  return rawJson
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function defaultCorePreflightLoader(opts: {
  url: string;
  timeoutMs: number;
  attempt: number;
  signal: AbortSignal;
}): Promise<void> {
  if (typeof fetch !== "function") return;
  const res = await fetch(opts.url, {
    method: "GET",
    mode: "no-cors",
    cache: "default",
    signal: opts.signal,
  });
  if (res.type !== "opaque" && !res.ok) {
    throw new Error(`HTTP ${res.status} ao baixar núcleo WebAssembly.`);
  }
}

export async function loadWebCoreWithRetry(options: {
  url: string;
  timeoutMs?: number | undefined;
  maxAttempts?: number | undefined;
  retryDelayMs?: number | undefined;
  loader?: CoreLoaderFn | undefined;
  onAttempt?: ((attempt: number, maxAttempts: number) => void) | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ attempts: number }> {
  const timeoutMs = Math.max(50, options.timeoutMs ?? CORE_LOAD_TIMEOUT_MS);
  const maxAttempts = Math.max(1, options.maxAttempts ?? CORE_LOAD_MAX_ATTEMPTS);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? CORE_LOAD_RETRY_DELAY_MS);
  const loader = options.loader ?? defaultCorePreflightLoader;

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    options.onAttempt?.(attempt, maxAttempts);

    const attemptController = new AbortController();
    let timedOut = false;
    const onParentAbort = () => attemptController.abort();
    options.signal?.addEventListener("abort", onParentAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, timeoutMs);

    try {
      await loader({
        url: options.url,
        timeoutMs,
        attempt,
        signal: attemptController.signal,
      });
      clearTimeout(timeoutTimer);
      options.signal?.removeEventListener("abort", onParentAbort);
      return { attempts: attempt };
    } catch (err) {
      clearTimeout(timeoutTimer);
      options.signal?.removeEventListener("abort", onParentAbort);
      if (options.signal?.aborted) {
        throw err;
      }
      lastError = timedOut
        ? new Error("Tempo limite ao baixar o núcleo WebAssembly do console.")
        : err;
      if (attempt < maxAttempts) {
        await sleepAbortable(retryDelayMs * attempt, options.signal);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Não foi possível carregar o núcleo WebAssembly do navegador.");
}

export function teardownWebPlayerIframe(opts: {
  iframe: HTMLIFrameElement | null;
  sessionId: string;
  targetOrigin: string;
  blobUrls: string[];
}): void {
  const { iframe, sessionId, targetOrigin, blobUrls } = opts;

  if (iframe) {
    try {
      const win = iframe.contentWindow as
        (Window & { __saudadesDestroyPlayer?: () => void }) | null;
      win?.postMessage(
        {
          channel: WEB_PLAYER_MESSAGE_CHANNEL,
          sessionId,
          type: "destroy",
        },
        targetOrigin,
      );
      win?.__saudadesDestroyPlayer?.();
    } catch {
      // Ignore cross-frame access issues during teardown.
    }

    // Must remove srcdoc before assigning about:blank so browser tears down audio/WASM immediately.
    try {
      iframe.removeAttribute("srcdoc");
      iframe.src = "about:blank";
    } catch {
      // Ignore detach errors.
    }

    try {
      iframe.remove();
    } catch {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }
  }

  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    for (const url of blobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked URLs.
      }
    }
  }
}

export function buildWebPlayerIframeHtml(config: IframeBootConfig): string {
  const safeJson = escapeJsonForHtmlScript(JSON.stringify(config));
  const hideTouchCss =
    config.touchControlsEnabled === false
      ? `.ejs_virtual_gamepad, .ejs_virtual_gamepad_left, .ejs_virtual_gamepad_right, .ejs_dpad, .ejs_buttons, .ejs_touch { display: none !important; opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }`
      : "";
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
  html, body, #saudades-ejs-player {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #000;
    touch-action: none;
  }
  /* Hide 100% of EmulatorJS native toolbar, menu buttons, context menus & floating bars */
  .ejs_menu_bar,
  .ejs_menu_bar *,
  .ejs_menu_bar_hidden,
  .ejs_menu_button,
  .ejs_context_menu,
  .ejs_bottom_bar,
  .ejs_toolbar,
  .ejs_menu_outer,
  .ejs_menu_text,
  .ejs_settings_parent,
  .ejs_cheat_parent,
  .ejs_netplay_parent,
  .ejs_save_load_parent,
  .ejs_screen_parent,
  .ejs_popup_container,
  .ejs_message,
  .ejs_tooltip,
  .ejs_menu_item {
    display: none !important;
    opacity: 0 !important;
    visibility: hidden !important;
    pointer-events: none !important;
    width: 0 !important;
    height: 0 !important;
    overflow: hidden !important;
  }
</style>
<style id="saudades-touch-style">${hideTouchCss}</style>
</head>
<body>
<div id="saudades-ejs-player"></div>
<script id="saudades-player-config" type="application/json">${safeJson}</script>
<script>
(function () {
  var raw = document.getElementById("saudades-player-config");
  if (!raw || !raw.textContent) return;
  var cfg = JSON.parse(raw.textContent);
  var destroyed = false;
  var activeScript = null;
  var audioContexts = [];
  var ejsSyncTimer = null;

  var virtualPaused = Boolean(cfg.paused);
  var rigorousLocked = Boolean(cfg.rigorousSpeedrun);
  var speedrunKeyCodes = Array.isArray(cfg.speedrunHotkeyCodes) ? cfg.speedrunHotkeyCodes.slice() : [];
  var turboKeyCode = typeof cfg.turboKeyCode === "string" && cfg.turboKeyCode ? cfg.turboKeyCode : null;
  var systemShortcutCodes = (cfg.systemShortcutCodes && typeof cfg.systemShortcutCodes === "object")
    ? {
        pause: cfg.systemShortcutCodes.pause !== undefined ? cfg.systemShortcutCodes.pause : "Escape",
        saveState: cfg.systemShortcutCodes.saveState !== undefined ? cfg.systemShortcutCodes.saveState : "F5",
        loadState: cfg.systemShortcutCodes.loadState !== undefined ? cfg.systemShortcutCodes.loadState : "F7",
        exit: cfg.systemShortcutCodes.exit !== undefined ? cfg.systemShortcutCodes.exit : "F10"
      }
    : { pause: "Escape", saveState: "F5", loadState: "F7", exit: "F10" };
  var turboActive = false;
  var virtualSpec = cfg.virtualGamepadSpec || {
    systemId: cfg.ejsSystem || "snes",
    pauseTokens: ["btn:16"],
    slots: [],
    calibrations: {}
  };
  var shimBaselines = {};
  var fallbackPadStates = {};
  var connectedVirtualPads = {};
  var nativeGetGamepads = null;
  try {
    if (typeof Navigator !== "undefined" && Navigator.prototype && typeof Navigator.prototype.getGamepads === "function") {
      nativeGetGamepads = Navigator.prototype.getGamepads.bind(navigator);
    } else if (typeof navigator !== "undefined" && typeof navigator.getGamepads === "function") {
      nativeGetGamepads = navigator.getGamepads.bind(navigator);
    }
  } catch (_) {}

  // Prevent unhandled NotAllowedError / Permissions Policy rejections from Emscripten WakeLock requests
  try {
    var createNoopWakeLockSentinel = function () {
      return {
        released: false,
        type: "screen",
        onrelease: null,
        release: function () { return Promise.resolve(); },
        addEventListener: function () {},
        removeEventListener: function () {},
        dispatchEvent: function () { return false; }
      };
    };
    if (typeof navigator !== "undefined" && navigator.wakeLock && typeof navigator.wakeLock.request === "function") {
      var nativeWakeLockReq = navigator.wakeLock.request.bind(navigator.wakeLock);
      var safeWakeLockReq = function () {
        try {
          var p = nativeWakeLockReq.apply(navigator.wakeLock, arguments);
          if (p && typeof p.catch === "function") {
            return p.catch(function () { return createNoopWakeLockSentinel(); });
          }
          return Promise.resolve(p || createNoopWakeLockSentinel());
        } catch (_) {
          return Promise.resolve(createNoopWakeLockSentinel());
        }
      };
      try {
        Object.defineProperty(navigator.wakeLock, "request", {
          configurable: true,
          writable: true,
          value: safeWakeLockReq
        });
      } catch (_) {
        try { navigator.wakeLock.request = safeWakeLockReq; } catch (__) {}
      }
    }
  } catch (_) {}

  function clearStaleEjsControlStorage() {
    try {
      var st = window.localStorage;
      if (!st) return;
      var keys = [];
      for (var i = 0; i < st.length; i++) {
        var k = st.key(i);
        if (k) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) {
        var key = keys[j];
        if (!/^ejs[-_]/i.test(key)) continue;
        var shouldRemove = /control|setting|keymap|gamepad|input/i.test(key);
        if (!shouldRemove) {
          try {
            var val = st.getItem(key) || "";
            if (/value2|BUTTON_|DPAD_|"controls"/i.test(val)) shouldRemove = true;
          } catch (_) {}
        }
        if (shouldRemove) {
          try { st.removeItem(key); } catch (_) {}
        }
      }
    } catch (_) {}
  }

  clearStaleEjsControlStorage();

  function isPovNeutral(v) {
    return typeof v !== "number" || !isFinite(v) || Math.abs(v) > 1.05;
  }

  function decodePovHat(v, baseVal) {
    var out = { up: false, down: false, left: false, right: false };
    if (isPovNeutral(v)) return out;
    if (typeof baseVal === "number" && Math.abs(baseVal) < 0.08 && Math.abs(v - baseVal) < 0.08) return out;
    if (Math.abs(v) < 0.05) return out;
    if (v <= -0.85) { out.up = true; return out; }
    if (v <= -0.57) { out.up = true; out.right = true; return out; }
    if (v <= -0.28) { out.right = true; return out; }
    if (v < -0.05) { out.down = true; out.right = true; return out; }
    if (v < 0.28) { out.down = true; return out; }
    if (v < 0.57) { out.down = true; out.left = true; return out; }
    if (v < 0.85) { out.left = true; return out; }
    out.up = true;
    out.left = true;
    return out;
  }

  function computeAxisDeflection(raw, base) {
    if (typeof raw !== "number" || !isFinite(raw)) return 0;
    var b = typeof base === "number" && isFinite(base) ? base : 0;
    if (b <= -0.82) {
      var dMin = raw - b;
      return dMin > 0 ? dMin : 0;
    }
    if (b >= 0.82) {
      var dMax = raw - b;
      return dMax < 0 ? dMax : 0;
    }
    return raw - b;
  }

  function buildNeutralVirtualPad(vIdx, timestamp) {
    var btns = [];
    for (var i = 0; i < 17; i++) {
      btns.push({ pressed: false, touched: false, value: 0 });
    }
    return {
      id: "SAUDADES Virtual Standard Controller",
      index: vIdx,
      connected: true,
      mapping: "standard",
      timestamp: timestamp || Date.now(),
      buttons: btns,
      axes: [0, 0, 0, 0],
      hapticActuators: [],
      vibrationActuator: null
    };
  }

  function applyVirtualToken(vPad, token, strength) {
    if (!token) return;
    if (token.indexOf("btn:") === 0) {
      var bIdx = Number(token.slice(4));
      if (bIdx >= 0 && bIdx < vPad.buttons.length) {
        var val = Math.min(1, Math.max(0.5, strength || 1));
        var prev = vPad.buttons[bIdx] ? vPad.buttons[bIdx].value : 0;
        vPad.buttons[bIdx] = { pressed: true, touched: true, value: Math.max(prev, val) };
      }
      return;
    }
    var axMatch = /^axis:([0-3])([+-])$/.exec(token);
    if (axMatch) {
      var axIdx = Number(axMatch[1]);
      var sign = axMatch[2] === "-" ? -1 : 1;
      var mag = Math.min(1, Math.max(0.6, Math.abs(strength || 1)));
      vPad.axes[axIdx] = sign * mag;
    }
  }

  function isStandardToken(token) {
    if (!token) return false;
    if (token.indexOf("btn:") === 0) {
      var idx = Number(token.slice(4));
      return idx >= 0 && idx <= 15 && Math.floor(idx) === idx;
    }
    return /^axis:([0-3])([+-])$/.test(token);
  }

  var CALIBRATION_CANONICAL = {
    up: "btn:12",
    down: "btn:13",
    left: "btn:14",
    right: "btn:15",
    a: "btn:0",
    b: "btn:1",
    start: "btn:9",
    select: "btn:8"
  };

  function computeFallbackSignature(vPad) {
    var bStr = [];
    for (var i = 0; i < vPad.buttons.length; i++) {
      var b = vPad.buttons[i];
      bStr.push(b && b.pressed ? "1:" + Number(b.value || 0).toFixed(2) : "0");
    }
    var aStr = [];
    for (var j = 0; j < vPad.axes.length; j++) {
      aStr.push(Number(vPad.axes[j] || 0).toFixed(3));
    }
    return bStr.join(",") + "|" + aStr.join(",");
  }

  function readPhysicalRawGamepads() {
    var pads = [];
    if (nativeGetGamepads) {
      try {
        var own = nativeGetGamepads();
        if (own && own.length > 0) return own;
      } catch (_) {}
    }
    try {
      if (window.parent && window.parent !== window && window.parent.navigator && typeof window.parent.navigator.getGamepads === "function") {
        pads = window.parent.navigator.getGamepads() || [];
      }
    } catch (_) {}
    return pads;
  }

  function computeFallbackVirtualGamepads() {
    var rawPads = readPhysicalRawGamepads();
    var connected = [];
    var activeMap = {};
    for (var i = 0; i < rawPads.length; i++) {
      var p = rawPads[i];
      if (p && p.connected) {
        connected.push(p);
        activeMap[p.index] = true;
      }
    }
    for (var k in shimBaselines) {
      if (Object.prototype.hasOwnProperty.call(shimBaselines, k) && !activeMap[k]) {
        delete shimBaselines[k];
      }
    }
    if (connected.length === 0) {
      fallbackPadStates = {};
      return [];
    }

    var slots = (virtualSpec && virtualSpec.slots) || [];
    var customizedSources = {};
    var customizedTargets = {};
    var hasLeftStickSlot = false;
    for (var sIdx = 0; sIdx < slots.length; sIdx++) {
      var sl = slots[sIdx];
      if (!sl) continue;
      if (sl.id === "ls_up" || sl.id === "ls_down" || sl.id === "ls_left" || sl.id === "ls_right") {
        hasLeftStickSlot = true;
      }
      if (sl.boundToken !== sl.targetToken) {
        customizedSources[sl.boundToken] = true;
        customizedTargets[sl.targetToken] = true;
      }
    }
    var mapLeftStickToDpad = virtualSpec && typeof virtualSpec.mapLeftStickToDpad === "boolean"
      ? virtualSpec.mapLeftStickToDpad
      : !hasLeftStickSlot;

    var pauseTokens = {};
    var pList = (virtualSpec && virtualSpec.pauseTokens) || ["btn:16"];
    for (var pt = 0; pt < pList.length; pt++) pauseTokens[pList[pt]] = true;

    var out = [];
    for (var vIdx = 0; vIdx < connected.length; vIdx++) {
      var pad = connected[vIdx];
      var padAxes = pad.axes || [];
      var base = shimBaselines[pad.index];
      if (!base || base.padId !== pad.id || base.axes.length !== padAxes.length) {
        var bAxes = [];
        var povMap = {};
        for (var ai = 0; ai < padAxes.length; ai++) {
          var av = typeof padAxes[ai] === "number" && isFinite(padAxes[ai]) ? padAxes[ai] : 0;
          bAxes.push(av);
          if (isPovNeutral(av) || (ai === 9 && (pad.mapping || "") !== "standard")) {
            povMap[ai] = true;
          }
        }
        base = { padId: pad.id, axes: bAxes, povMap: povMap };
        shimBaselines[pad.index] = base;
      }

      var vPad = buildNeutralVirtualPad(vIdx, pad.timestamp);
      if (!virtualPaused) {
        var rawActive = [];
        var rawSet = {};
        var btns = pad.buttons || [];
        for (var bi = 0; bi < btns.length; bi++) {
          var btn = btns[bi];
          if (btn && (btn.pressed || btn.value > 0.6)) {
            var bt = "btn:" + bi;
            rawActive.push(bt);
            rawSet[bt] = true;
          }
        }

        var povIndices = Object.keys(base.povMap).map(Number);
        if (padAxes.length > 9 && !base.povMap[9] && (pad.mapping || "") !== "standard") {
          povIndices.push(9);
        }
        var runtimePovSet = Object.assign({}, base.povMap);
        for (var pi = 0; pi < povIndices.length; pi++) {
          var pax = povIndices[pi];
          if (padAxes[pax] === undefined) continue;
          var decoded = decodePovHat(padAxes[pax], base.axes[pax]);
          if (decoded.up) { var hu = "hat:" + pax + ":up"; rawActive.push(hu); rawSet[hu] = true; runtimePovSet[pax] = true; }
          if (decoded.down) { var hd = "hat:" + pax + ":down"; rawActive.push(hd); rawSet[hd] = true; runtimePovSet[pax] = true; }
          if (decoded.left) { var hl = "hat:" + pax + ":left"; rawActive.push(hl); rawSet[hl] = true; runtimePovSet[pax] = true; }
          if (decoded.right) { var hr = "hat:" + pax + ":right"; rawActive.push(hr); rawSet[hr] = true; runtimePovSet[pax] = true; }
        }

        for (var ax = 0; ax < padAxes.length; ax++) {
          if (runtimePovSet[ax]) continue;
          var rawV = padAxes[ax] || 0;
          if (isPovNeutral(rawV)) continue;
          var dlt = computeAxisDeflection(rawV, base.axes[ax] || 0);
          if (Math.abs(dlt) >= 0.56) {
            var at = "axis:" + ax + (dlt < 0 ? "-" : "+");
            rawActive.push(at);
            rawSet[at] = true;
          }
        }

        var cal = virtualSpec && virtualSpec.calibrations ? virtualSpec.calibrations[pad.id] : null;
        var claimedSources = {};
        var translated = rawActive.slice();
        var translatedSet = {};
        if (cal && cal.bindings) {
          var physicalToCanonicals = {};
          for (var stepKey in CALIBRATION_CANONICAL) {
            var boundTok = cal.bindings[stepKey];
            if (boundTok) {
              claimedSources[boundTok] = true;
              if (!physicalToCanonicals[boundTok]) physicalToCanonicals[boundTok] = [];
              var cTok = CALIBRATION_CANONICAL[stepKey];
              if (physicalToCanonicals[boundTok].indexOf(cTok) === -1) {
                physicalToCanonicals[boundTok].push(cTok);
              }
            }
          }
          translated = [];
          for (var ti = 0; ti < rawActive.length; ti++) {
            var tok = rawActive[ti];
            if (claimedSources[tok] && physicalToCanonicals[tok]) {
              for (var ci = 0; ci < physicalToCanonicals[tok].length; ci++) {
                translated.push(physicalToCanonicals[tok][ci]);
              }
            } else if (!claimedSources[tok]) {
              translated.push(tok);
            }
          }
        }
        for (var ts = 0; ts < translated.length; ts++) translatedSet[translated[ts]] = true;

        for (var sax = 0; sax < 4 && sax < padAxes.length; sax++) {
          if (runtimePovSet[sax]) continue;
          var negT = "axis:" + sax + "-";
          var posT = "axis:" + sax + "+";
          if (customizedSources[negT] || customizedSources[posT] || customizedTargets[negT] || customizedTargets[posT]) continue;
          var sDelta = computeAxisDeflection(padAxes[sax] || 0, base.axes[sax] || 0);
          if (Math.abs(sDelta) >= 0.24) {
            vPad.axes[sax] = Number(Math.max(-1, Math.min(1, sDelta)).toFixed(4));
          }
        }

        if (mapLeftStickToDpad) {
          if (!runtimePovSet[0] && !claimedSources["axis:0-"] && !claimedSources["axis:0+"] && !customizedSources["axis:0-"] && !customizedSources["axis:0+"]) {
            if (vPad.axes[0] <= -0.24) applyVirtualToken(vPad, "btn:14", Math.abs(vPad.axes[0]));
            else if (vPad.axes[0] >= 0.24) applyVirtualToken(vPad, "btn:15", Math.abs(vPad.axes[0]));
          }
          if (!runtimePovSet[1] && !claimedSources["axis:1-"] && !claimedSources["axis:1+"] && !customizedSources["axis:1-"] && !customizedSources["axis:1+"]) {
            if (vPad.axes[1] <= -0.24) applyVirtualToken(vPad, "btn:12", Math.abs(vPad.axes[1]));
            else if (vPad.axes[1] >= 0.24) applyVirtualToken(vPad, "btn:13", Math.abs(vPad.axes[1]));
          }
        }

        for (var ui = 0; ui < translated.length; ui++) {
          var uTok = translated[ui];
          if (!isStandardToken(uTok) || pauseTokens[uTok]) continue;
          if (customizedSources[uTok] || customizedTargets[uTok]) continue;
          applyVirtualToken(vPad, uTok, 1);
        }

        for (var si = 0; si < slots.length; si++) {
          var slotItem = slots[si];
          if (!slotItem) continue;
          var isCustomizedSlot = slotItem.boundToken !== slotItem.targetToken;
          if (!translatedSet[slotItem.boundToken] && !(isCustomizedSlot && rawSet[slotItem.boundToken])) continue;
          var str = 1;
          var srcAxMatch = /^axis:([0-9]+)([+-])$/.exec(slotItem.boundToken);
          if (srcAxMatch) {
            var srcAxIdx = Number(srcAxMatch[1]);
            var srcDlt = Math.abs(computeAxisDeflection(padAxes[srcAxIdx] || 0, base.axes[srcAxIdx] || 0));
            if (srcDlt > 0) str = Math.min(1, srcDlt);
          }
          applyVirtualToken(vPad, slotItem.targetToken, str);
        }
      }

      var sig = computeFallbackSignature(vPad);
      var prevF = fallbackPadStates[vIdx];
      var nowF = typeof performance !== "undefined" && typeof performance.now === "function"
        ? Math.round(performance.now())
        : Date.now();
      var candTs = Math.max(isFinite(pad.timestamp) ? pad.timestamp : 0, nowF) || 1;
      var nextTs = candTs;
      if (prevF) {
        nextTs = prevF.sig !== sig ? Math.max(candTs, prevF.ts + 1) : Math.max(prevF.ts, candTs);
      }
      vPad.timestamp = nextTs;
      fallbackPadStates[vIdx] = { sig: sig, ts: nextTs };

      out.push(vPad);
    }
    return out;
  }

  function computeVirtualPadsRaw() {
    if (typeof window.__saudadesComputeVirtualGamepads === "function") {
      try {
        return window.__saudadesComputeVirtualGamepads() || [];
      } catch (_) {}
    }
    return computeFallbackVirtualGamepads();
  }

  var nativeAddEventListener = window.addEventListener ? window.addEventListener.bind(window) : null;
  var nativeRemoveEventListener = window.removeEventListener ? window.removeEventListener.bind(window) : null;
  var nativeDispatchEvent = window.dispatchEvent ? window.dispatchEvent.bind(window) : null;

  function createSyntheticGamepadEvent(type, vPad) {
    var ev;
    try {
      ev = new Event(type, { bubbles: false, cancelable: false });
    } catch (_) {
      ev = document.createEvent("Event");
      ev.initEvent(type, false, false);
    }
    try {
      Object.defineProperty(ev, "gamepad", {
        configurable: true,
        enumerable: true,
        value: vPad
      });
    } catch (_) {
      ev.gamepad = vPad;
    }
    try {
      Object.defineProperty(ev, "__saudadesVirtual", {
        configurable: false,
        enumerable: false,
        value: true
      });
    } catch (_) {
      ev.__saudadesVirtual = true;
    }
    return ev;
  }

  function invokeGamepadListener(listener, ev) {
    if (!listener) return;
    try {
      if (typeof listener === "function") {
        listener.call(window, ev);
      } else if (typeof listener.handleEvent === "function") {
        listener.handleEvent(ev);
      }
    } catch (_) {}
  }

  function syncVirtualGamepadConnectionsFromList(currentPads) {
    var list = currentPads || [];
    var nextMap = {};
    for (var i = 0; i < list.length; i++) {
      var vp = list[i];
      if (!vp || !vp.connected) continue;
      nextMap[vp.index] = vp;
      var prev = connectedVirtualPads[vp.index];
      if (!prev || prev.id !== vp.id) {
        if (prev && nativeDispatchEvent) {
          var discPrev = Object.assign({}, prev, { connected: false });
          nativeDispatchEvent(createSyntheticGamepadEvent("gamepaddisconnected", discPrev));
        }
        connectedVirtualPads[vp.index] = vp;
        if (nativeDispatchEvent) {
          nativeDispatchEvent(createSyntheticGamepadEvent("gamepadconnected", vp));
        }
      } else {
        connectedVirtualPads[vp.index] = vp;
      }
    }
    for (var oldIdx in connectedVirtualPads) {
      if (Object.prototype.hasOwnProperty.call(connectedVirtualPads, oldIdx) && !nextMap[oldIdx]) {
        var oldPad = connectedVirtualPads[oldIdx];
        delete connectedVirtualPads[oldIdx];
        if (nativeDispatchEvent && oldPad) {
          var discPad = Object.assign({}, oldPad, { connected: false });
          nativeDispatchEvent(createSyntheticGamepadEvent("gamepaddisconnected", discPad));
        }
      }
    }
  }

  function syncEjsControlsAndSelection(padsOverride) {
    try {
      var emu = window.EJS_emulator;
      if (!emu || typeof emu !== "object") return false;
      var activePads = padsOverride || computeVirtualPadsRaw() || [];
      if (typeof window.__saudadesSyncEjsGamepadSelection === "function") {
        return Boolean(window.__saudadesSyncEjsGamepadSelection(emu, activePads, cfg.defaultControls));
      }

      var readEjsPads = function () {
        var raw = emu.gamepad && emu.gamepad.gamepads;
        if (!Array.isArray(raw)) return [];
        var res = [];
        for (var i = 0; i < raw.length; i++) {
          var gp = raw[i];
          if (gp && typeof gp.id === "string" && gp.id.length > 0 && typeof gp.index === "number") {
            res.push(gp);
          }
        }
        return res;
      };

      var ejsPads = readEjsPads();
      if (ejsPads.length === 0 && activePads.length > 0) {
        try {
          if (emu.gamepad && typeof emu.gamepad.updateGamepadState === "function") {
            emu.gamepad.updateGamepadState();
          }
        } catch (_) {}
        ejsPads = readEjsPads();
        if (ejsPads.length === 0) ejsPads = activePads;
      }

      if (cfg.defaultControls && typeof cfg.defaultControls === "object") {
        try { emu.defaultControllers = cfg.defaultControls; } catch (_) {}
        if (emu.controls && typeof emu.controls === "object") {
          var prevKbMap = emu.__saudadesLastControlsKb || {};
          var nextKbMap = {};
          var controlsUpdated = false;
          var needsSetupKeys = false;
          for (var pKey in cfg.defaultControls) {
            if (!Object.prototype.hasOwnProperty.call(cfg.defaultControls, pKey)) continue;
            var pMap = cfg.defaultControls[pKey];
            if (!pMap) continue;
            if (!emu.controls[pKey]) emu.controls[pKey] = {};
            if (!nextKbMap[pKey]) nextKbMap[pKey] = {};
            for (var cKey in pMap) {
              if (!Object.prototype.hasOwnProperty.call(pMap, cKey)) continue;
              var nextEntry = pMap[cKey];
              if (!nextEntry) continue;
              nextKbMap[pKey][cKey] = nextEntry.value;
              var existing = emu.controls[pKey][cKey];
              var prevKb = prevKbMap[pKey] ? prevKbMap[pKey][cKey] : undefined;
              if (existing && typeof existing.value === "number") {
                if (prevKb !== undefined && prevKb !== nextEntry.value) {
                  emu.controls[pKey][cKey] = Object.assign({}, nextEntry);
                  controlsUpdated = true;
                  needsSetupKeys = true;
                } else if (existing.value2 !== nextEntry.value2) {
                  existing.value2 = nextEntry.value2;
                  controlsUpdated = true;
                }
              } else if (!existing || existing.value !== nextEntry.value || existing.value2 !== nextEntry.value2) {
                emu.controls[pKey][cKey] = Object.assign({}, nextEntry);
                controlsUpdated = true;
                if (typeof nextEntry.value === "string") needsSetupKeys = true;
              } else if (typeof existing.value === "string" && prevKb !== nextEntry.value) {
                needsSetupKeys = true;
              }
            }
          }
          emu.__saudadesLastControlsKb = nextKbMap;
          if ((needsSetupKeys || controlsUpdated) && typeof emu.setupKeys === "function") {
            try { emu.setupKeys(); } catch (_) {}
          }
        }
      }

      if (!Array.isArray(emu.gamepadSelection)) {
        emu.gamepadSelection = ["", "", "", ""];
      } else {
        while (emu.gamepadSelection.length < 4) emu.gamepadSelection.push("");
      }

      var activeKeys = [];
      var activeKeyMap = {};
      for (var k = 0; k < ejsPads.length; k++) {
        var g = ejsPads[k];
        var key = g.id + "_" + g.index;
        activeKeys.push(key);
        activeKeyMap[key] = true;
      }

      var changed = false;
      for (var slotIdx = 0; slotIdx < emu.gamepadSelection.length; slotIdx++) {
        var cur = typeof emu.gamepadSelection[slotIdx] === "string" ? emu.gamepadSelection[slotIdx] : "";
        if (!cur || !activeKeyMap[cur]) {
          var next = activeKeys[slotIdx] || "";
          if (cur !== next) {
            emu.gamepadSelection[slotIdx] = next;
            changed = true;
          }
        }
      }

      if (changed && typeof emu.updateGamepadLabels === "function") {
        try { emu.updateGamepadLabels(); } catch (_) {}
      }
      return changed;
    } catch (_) {
      return false;
    }
  }

  function getVirtualGamepads() {
    var pads = computeVirtualPadsRaw();
    syncVirtualGamepadConnectionsFromList(pads);
    syncEjsControlsAndSelection(pads);
    return pads;
  }

  function syncVirtualGamepadConnections() {
    getVirtualGamepads();
  }

  window.__saudadesSyncVirtualGamepads = syncVirtualGamepadConnections;

  if (nativeAddEventListener) {
    nativeAddEventListener("gamepadconnected", function (ev) {
      if (!ev || !ev.__saudadesVirtual) {
        if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
        if (typeof ev.stopPropagation === "function") ev.stopPropagation();
        syncVirtualGamepadConnections();
      }
    }, true);

    nativeAddEventListener("gamepaddisconnected", function (ev) {
      if (!ev || !ev.__saudadesVirtual) {
        if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
        if (typeof ev.stopPropagation === "function") ev.stopPropagation();
        syncVirtualGamepadConnections();
      }
    }, true);

    window.addEventListener = function (type, listener, options) {
      nativeAddEventListener(type, listener, options);
      if (type === "gamepadconnected" && listener) {
        var runInitialNotify = function () {
          if (destroyed) return;
          var pads = computeVirtualPadsRaw();
          for (var i = 0; i < pads.length; i++) {
            var vp = pads[i];
            if (vp && vp.connected) {
              connectedVirtualPads[vp.index] = vp;
              invokeGamepadListener(listener, createSyntheticGamepadEvent("gamepadconnected", vp));
              if (options && typeof options === "object" && options.once) {
                if (nativeRemoveEventListener) {
                  nativeRemoveEventListener("gamepadconnected", listener, options);
                }
                break;
              }
            }
          }
        };
        if (typeof queueMicrotask === "function") {
          queueMicrotask(runInitialNotify);
        } else {
          Promise.resolve().then(runInitialNotify);
        }
      }
    };
  }

  if (typeof Navigator !== "undefined" && Navigator.prototype) {
    try {
      Object.defineProperty(Navigator.prototype, "getGamepads", {
        configurable: true,
        writable: true,
        value: getVirtualGamepads
      });
    } catch (_) {
      try {
        Navigator.prototype.getGamepads = getVirtualGamepads;
      } catch (__) {}
    }
  }

  if (typeof navigator !== "undefined") {
    try {
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        writable: true,
        value: getVirtualGamepads
      });
    } catch (_) {
      try {
        navigator.getGamepads = getVirtualGamepads;
      } catch (__) {}
    }
  }

  function focusGameSurface() {
    try { window.focus(); } catch (_) {}
    try {
      var emuParent = window.EJS_emulator && window.EJS_emulator.elements && window.EJS_emulator.elements.parent;
      if (emuParent) {
        if (typeof emuParent.tabIndex !== "number" || emuParent.tabIndex < 0) {
          emuParent.tabIndex = 0;
        }
        if (typeof emuParent.focus === "function") {
          try { emuParent.focus({ preventScroll: true }); } catch (_) { emuParent.focus(); }
        }
      }
    } catch (_) {}
    try {
      var canvas = document.querySelector("canvas");
      if (canvas) {
        if (typeof canvas.tabIndex !== "number" || canvas.tabIndex < 0) {
          canvas.tabIndex = 0;
        }
        if (typeof canvas.focus === "function") {
          try { canvas.focus({ preventScroll: true }); } catch (_) { canvas.focus(); }
        }
      }
    } catch (_) {}
  }

  function wrapAudioCtor(name) {
    var NativeCtor = window[name];
    if (typeof NativeCtor !== "function") return;
    var WrappedCtor = function () {
      var instance = new (Function.prototype.bind.apply(NativeCtor, [null].concat(Array.prototype.slice.call(arguments))))();
      audioContexts.push(instance);
      return instance;
    };
    WrappedCtor.prototype = NativeCtor.prototype;
    window[name] = WrappedCtor;
  }
  wrapAudioCtor("AudioContext");
  wrapAudioCtor("webkitAudioContext");

  function postToParent(type, payload) {
    if (!window.parent || window.parent === window) return;
    var msg = Object.assign({
      channel: cfg.channel,
      sessionId: cfg.sessionId,
      type: type
    }, payload || {});
    var target = cfg.parentOrigin && cfg.parentOrigin !== "null" ? cfg.parentOrigin : "*";
    window.parent.postMessage(msg, target);
  }

  function cleanupGlobals() {
    var keys = [
      "EJS_player", "EJS_core", "EJS_gameName", "EJS_gameUrl",
      "EJS_biosUrl", "EJS_pathtodata", "EJS_startOnLoaded", "EJS_threads",
      "EJS_color", "EJS_volume", "EJS_language", "EJS_disableLocalStorage",
      "EJS_defaultOptions", "EJS_defaultControls", "EJS_Buttons", "EJS_cheats",
      "EJS_ready", "EJS_onGameStart", "EJS_emulator"
    ];
    for (var i = 0; i < keys.length; i++) {
      try { delete window[keys[i]]; } catch (_) { window[keys[i]] = undefined; }
    }
  }

  function setAllAudioState(state) {
    for (var i = 0; i < audioContexts.length; i++) {
      var ctx = audioContexts[i];
      if (!ctx) continue;
      try {
        if (state === "close" && typeof ctx.close === "function" && ctx.state !== "closed") {
          void ctx.close();
        } else if (state === "suspend" && typeof ctx.suspend === "function" && ctx.state === "running") {
          void ctx.suspend();
        } else if (state === "resume" && typeof ctx.resume === "function" && ctx.state === "suspended") {
          void ctx.resume();
        }
      } catch (_) {}
    }
  }

  function destroyRuntime() {
    if (destroyed) return;
    destroyed = true;
    if (ejsSyncTimer) {
      window.clearInterval(ejsSyncTimer);
      ejsSyncTimer = null;
    }
    try {
      var emu = window.EJS_emulator;
      if (emu) {
        if (typeof emu.setVolume === "function") emu.setVolume(0);
        if (typeof emu.pause === "function") emu.pause(true);
        if (emu.gameManager && typeof emu.gameManager.toggleMainLoop === "function") {
          emu.gameManager.toggleMainLoop(0);
        }
      }
    } catch (_) {}
    setAllAudioState("suspend");
    setAllAudioState("close");
    if (activeScript && activeScript.parentNode) {
      activeScript.parentNode.removeChild(activeScript);
      activeScript = null;
    }
    var mount = document.getElementById("saudades-ejs-player");
    if (mount) mount.innerHTML = "";
    cleanupGlobals();
  }

  window.__saudadesDestroyPlayer = destroyRuntime;

  function applyEmulatorFastForward(enabled) {
    var next = rigorousLocked ? false : Boolean(enabled);
    turboActive = next;
    try {
      var emu = window.EJS_emulator;
      if (emu) {
        if (typeof emu.setFastForward === "function") emu.setFastForward(next);
        if (emu.gameManager && typeof emu.gameManager.setFastForward === "function") {
          emu.gameManager.setFastForward(next);
        }
        if (typeof emu.changeSettingOption === "function") {
          emu.changeSettingOption("fastForward", next ? "enabled" : "disabled");
        }
        if (typeof emu.toggleFastForward === "function" && Boolean(emu.fastForward) !== next) {
          emu.toggleFastForward();
        }
      }
    } catch (_) {}
    return next;
  }

  window.addEventListener("keydown", function (e) {
    var pauseCode = systemShortcutCodes.pause;
    var isPauseMatch = Boolean(
      (pauseCode && e.code && e.code === pauseCode) ||
      ((pauseCode === "Escape" || virtualPaused) && e.key === "Escape")
    );
    if (isPauseMatch) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) postToParent("escape-pressed");
      return;
    }
    if (!virtualPaused) {
      if (!e.repeat && e.code && systemShortcutCodes.saveState && e.code === systemShortcutCodes.saveState) {
        e.preventDefault();
        e.stopPropagation();
        postToParent("system-shortcut", { action: "saveState" });
        return;
      }
      if (!e.repeat && e.code && systemShortcutCodes.loadState && e.code === systemShortcutCodes.loadState) {
        e.preventDefault();
        e.stopPropagation();
        postToParent("system-shortcut", { action: "loadState" });
        return;
      }
      if (!e.repeat && e.code && systemShortcutCodes.exit && e.code === systemShortcutCodes.exit) {
        e.preventDefault();
        e.stopPropagation();
        postToParent("system-shortcut", { action: "exit" });
        return;
      }
      if (e.code && turboKeyCode && e.code === turboKeyCode) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          postToParent("turbo-keydown", { code: e.code });
        }
        return;
      }
    }
    if (!e.repeat && e.code && speedrunKeyCodes.indexOf(e.code) !== -1) {
      e.preventDefault();
      e.stopPropagation();
      postToParent("speedrun-keydown", { code: e.code });
    }
  }, true);

  window.addEventListener("keyup", function (e) {
    if (e.code && turboKeyCode && e.code === turboKeyCode) {
      if (!virtualPaused) {
        e.preventDefault();
        e.stopPropagation();
      }
      postToParent("turbo-keyup", { code: e.code });
    }
  }, true);

  window.addEventListener("blur", function () {
    postToParent("player-blur");
  });

  window.addEventListener("contextmenu", function (e) {
    e.preventDefault();
  }, true);

  document.addEventListener("dblclick", function (e) {
    if (window.__saudadesDblclickBound) return;
    var t = e.target;
    if (
      t &&
      typeof t.closest === "function" &&
      t.closest(".ejs_virtual_gamepad, .ejs_dpad, .ejs_buttons, .ejs_touch, [data-no-fullscreen-dblclick], button, input, select, a")
    ) {
      return;
    }
    postToParent("dblclick-fullscreen");
  }, true);

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    if (cfg.parentOrigin && cfg.parentOrigin !== "null" && event.origin !== cfg.parentOrigin && event.origin !== "null") return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.channel !== cfg.channel || data.sessionId !== cfg.sessionId) return;

    var emu = window.EJS_emulator;
    if (data.type === "destroy") {
      destroyRuntime();
      return;
    }
    if (data.type === "pause") {
      virtualPaused = true;
      try {
        if (emu && typeof emu.pause === "function") emu.pause(true);
        else if (emu && emu.gameManager && typeof emu.gameManager.toggleMainLoop === "function") emu.gameManager.toggleMainLoop(0);
      } catch (_) {}
      setAllAudioState("suspend");
      return;
    }
    if (data.type === "resume") {
      virtualPaused = false;
      setAllAudioState("resume");
      try {
        if (emu && typeof emu.play === "function") emu.play(true);
        else if (emu && emu.gameManager && typeof emu.gameManager.toggleMainLoop === "function") emu.gameManager.toggleMainLoop(1);
      } catch (_) {}
      focusGameSurface();
      return;
    }
    if (data.type === "update-virtual-gamepad") {
      if (data.spec && typeof data.spec === "object") {
        virtualSpec = data.spec;
      }
      if (data.defaultControls && typeof data.defaultControls === "object") {
        cfg.defaultControls = data.defaultControls;
        window.EJS_defaultControls = data.defaultControls;
      }
      if (typeof data.paused === "boolean") {
        virtualPaused = data.paused;
      }
      syncVirtualGamepadConnections();
      syncEjsControlsAndSelection();
      return;
    }
    if (data.type === "sync-virtual-gamepads") {
      syncVirtualGamepadConnections();
      syncEjsControlsAndSelection();
      return;
    }
    if (data.type === "focus-surface") {
      focusGameSurface();
      return;
    }
    if (data.type === "set-volume") {
      window.EJS_volume = data.volume01;
      try {
        if (emu && typeof emu.setVolume === "function") emu.setVolume(data.volume01);
      } catch (_) {}
      return;
    }
    if (data.type === "set-touch-controls") {
      var touchStyle = document.getElementById("saudades-touch-style");
      if (touchStyle) {
        touchStyle.textContent = data.enabled
          ? ""
          : ".ejs_virtual_gamepad, .ejs_virtual_gamepad_left, .ejs_virtual_gamepad_right, .ejs_dpad, .ejs_buttons, .ejs_touch { display: none !important; opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }";
      }
      return;
    }
    if (data.type === "restart") {
      try {
        if (emu && emu.gameManager && typeof emu.gameManager.restart === "function") emu.gameManager.restart();
      } catch (_) {}
      return;
    }
    if (data.type === "set-rigorous-lock") {
      rigorousLocked = Boolean(data.locked);
      if (rigorousLocked) {
        applyEmulatorFastForward(false);
        try {
          window.EJS_Buttons = {
            saveState: false,
            loadState: false,
            quickSave: false,
            quickLoad: false,
            fastForward: false,
            slowMotion: false,
            rewind: false,
            cheat: false,
            saveSavFiles: false,
            loadSavFiles: false
          };
          window.EJS_cheats = [];
        } catch (_) {}
      }
      return;
    }
    if (data.type === "set-speedrun-hotkeys") {
      speedrunKeyCodes = Array.isArray(data.codes) ? data.codes : [];
      return;
    }
    if (data.type === "set-turbo-hotkey") {
      turboKeyCode = typeof data.code === "string" && data.code ? data.code : null;
      return;
    }
    if (data.type === "set-system-shortcuts") {
      if (data.codes && typeof data.codes === "object") {
        systemShortcutCodes = {
          pause: typeof data.codes.pause === "string" && data.codes.pause ? data.codes.pause : null,
          saveState: typeof data.codes.saveState === "string" && data.codes.saveState ? data.codes.saveState : null,
          loadState: typeof data.codes.loadState === "string" && data.codes.loadState ? data.codes.loadState : null,
          exit: typeof data.codes.exit === "string" && data.codes.exit ? data.codes.exit : null
        };
      }
      return;
    }
    if (data.type === "set-fast-forward") {
      var requestedFf = Boolean(data.enabled);
      if (rigorousLocked) {
        applyEmulatorFastForward(false);
        if (requestedFf) {
          postToParent("rigorous-violation", { reason: "Tentativa de Turbo (Fast-Forward) no Modo Rigoroso." });
        }
        postToParent("fast-forward-state", { enabled: false });
        return;
      }
      var appliedFf = applyEmulatorFastForward(requestedFf);
      postToParent("fast-forward-state", { enabled: appliedFf });
      return;
    }
    if (data.type === "save-state") {
      if (rigorousLocked) {
        postToParent("rigorous-violation", { reason: "Tentativa de Save State no Modo Rigoroso." });
        postToParent("save-state-result", {
          requestId: data.requestId,
          ok: false,
          error: "Save State bloqueado no Modo Rigoroso."
        });
        return;
      }
      try {
        var bytes = emu && emu.gameManager && typeof emu.gameManager.getState === "function"
          ? emu.gameManager.getState()
          : null;
        postToParent("save-state-result", {
          requestId: data.requestId,
          ok: true,
          bytes: bytes ? Array.from(bytes) : null
        });
      } catch (err) {
        postToParent("save-state-result", {
          requestId: data.requestId,
          ok: false,
          error: String(err)
        });
      }
      return;
    }
    if (data.type === "load-state") {
      if (rigorousLocked) {
        postToParent("rigorous-violation", { reason: "Tentativa de Load State no Modo Rigoroso." });
        postToParent("load-state-result", {
          requestId: data.requestId,
          ok: false,
          error: "Load State bloqueado no Modo Rigoroso."
        });
        return;
      }
      try {
        if (emu && emu.gameManager && typeof emu.gameManager.loadState === "function" && data.bytes) {
          emu.gameManager.loadState(new Uint8Array(data.bytes));
        }
        postToParent("load-state-result", { requestId: data.requestId, ok: true });
      } catch (err) {
        postToParent("load-state-result", { requestId: data.requestId, ok: false, error: String(err) });
      }
    }
  });

  function loadScriptOnce(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (destroyed) { reject(new Error("Cancelled")); return; }
      var done = false;
      var s = document.createElement("script");
      s.src = url;
      s.async = true;
      var timer = window.setTimeout(function () {
        if (done) return;
        done = true;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error("Tempo limite excedido ao carregar script do núcleo WebAssembly."));
      }, timeoutMs);
      s.onload = function () {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      s.onerror = function () {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error("Falha de rede ao baixar o núcleo WebAssembly."));
      };
      activeScript = s;
      document.body.appendChild(s);
    });
  }

  async function ensureBlobReady(url) {
    if (!url || typeof fetch !== "function") return;
    if (url.indexOf("blob:") !== 0) return;
    var res = await fetch(url);
    if (!res.ok) throw new Error("ROM Blob indisponível.");
    await res.arrayBuffer();
  }

  async function boot() {
    try {
      await ensureBlobReady(cfg.romUrl);
      if (cfg.biosUrl) await ensureBlobReady(cfg.biosUrl);
      if (destroyed) return;

      var attempts = Math.max(1, cfg.maxAttempts || 3);
      var timeoutMs = Math.max(1000, cfg.timeoutMs || 25000);
      var lastErr = null;

      for (var attempt = 1; attempt <= attempts; attempt++) {
        if (destroyed) return;
        postToParent("load-attempt", { attempt: attempt, maxAttempts: attempts });
        clearStaleEjsControlStorage();
        cleanupGlobals();
        syncVirtualGamepadConnections();
        window.EJS_player = "#saudades-ejs-player";
        window.EJS_core = cfg.ejsSystem;
        window.EJS_gameName = cfg.gameTitle;
        window.EJS_gameUrl = cfg.romUrl;
        if (cfg.biosUrl) window.EJS_biosUrl = cfg.biosUrl;
        window.EJS_pathtodata = cfg.cdnBase;
        window.EJS_startOnLoaded = true;
        window.EJS_threads = false;
        window.EJS_color = cfg.accentColor;
        window.EJS_volume = cfg.volume01;
        window.EJS_language = "pt-BR";
        window.EJS_disableLocalStorage = true;
        var mergedOptions = Object.assign({}, cfg.defaultOptions || {});
        if (cfg.touchControlsEnabled) {
          mergedOptions["virtual-gamepad"] = mergedOptions["virtual-gamepad"] || "enabled";
        }
        window.EJS_defaultOptions = mergedOptions;
        if (rigorousLocked) {
          var sanitizedControls = {};
          var rawCtrl = cfg.defaultControls || {};
          for (var pIdx in rawCtrl) {
            if (!Object.prototype.hasOwnProperty.call(rawCtrl, pIdx)) continue;
            var pObj = rawCtrl[pIdx] || {};
            var cleanPlayer = {};
            for (var cIdx in pObj) {
              if (!Object.prototype.hasOwnProperty.call(pObj, cIdx)) continue;
              var numIdx = Number(cIdx);
              if (isFinite(numIdx) && numIdx >= 16) continue;
              cleanPlayer[cIdx] = pObj[cIdx];
            }
            sanitizedControls[pIdx] = cleanPlayer;
          }
          window.EJS_defaultControls = sanitizedControls;
          window.EJS_Buttons = {
            saveState: false,
            loadState: false,
            quickSave: false,
            quickLoad: false,
            fastForward: false,
            slowMotion: false,
            rewind: false,
            cheat: false,
            saveSavFiles: false,
            loadSavFiles: false
          };
          window.EJS_cheats = [];
        } else {
          window.EJS_defaultControls = cfg.defaultControls || {};
        }
        window.EJS_ready = function () {
          if (!destroyed) {
            syncVirtualGamepadConnections();
            syncEjsControlsAndSelection();
            if (rigorousLocked) applyEmulatorFastForward(false);
            if (!virtualPaused) focusGameSurface();
          }
        };
        window.EJS_onGameStart = function () {
          if (!destroyed) {
            syncVirtualGamepadConnections();
            syncEjsControlsAndSelection();
            if (rigorousLocked) applyEmulatorFastForward(false);
            focusGameSurface();
            postToParent("game-start");
          }
        };

        try {
          await loadScriptOnce(cfg.cdnBase + "loader.js", timeoutMs);
          if (!destroyed) {
            syncVirtualGamepadConnections();
            syncEjsControlsAndSelection();
            if (!ejsSyncTimer) {
              var syncChecks = 0;
              ejsSyncTimer = window.setInterval(function () {
                syncChecks += 1;
                if (destroyed) {
                  window.clearInterval(ejsSyncTimer);
                  ejsSyncTimer = null;
                  return;
                }
                syncVirtualGamepadConnections();
                syncEjsControlsAndSelection();
                var emuReady = Boolean(window.EJS_emulator && Array.isArray(window.EJS_emulator.gamepadSelection) && (window.EJS_emulator.gamepadSelection[0] || (computeVirtualPadsRaw() || []).length === 0));
                if (emuReady && syncChecks >= 6) {
                  window.clearInterval(ejsSyncTimer);
                  ejsSyncTimer = null;
                } else if (syncChecks >= 32) {
                  window.clearInterval(ejsSyncTimer);
                  ejsSyncTimer = null;
                }
              }, 250);
            }
            postToParent("script-loaded");
          }
          return;
        } catch (err) {
          lastErr = err;
          cleanupGlobals();
          if (attempt < attempts) {
            await new Promise(function (r) { window.setTimeout(r, (cfg.retryDelayMs || 900) * attempt); });
          }
        }
      }

      if (!destroyed) {
        postToParent("error", {
          message: lastErr && lastErr.message ? lastErr.message : "Não foi possível carregar o núcleo WebAssembly do navegador."
        });
      }
    } catch (err) {
      if (!destroyed) {
        postToParent("error", {
          message: err && err.message ? err.message : "Falha ao inicializar emulação no iframe."
        });
      }
    }
  }

  void boot();
})();
</script>
</body>
</html>`;
}

export function EmbeddedWebPlayer({
  game,
  system,
  webCore,
  romBytes,
  romFileName,
  biosFiles,
  onExit,
  onSyncCloudState,
  onCheckCloudState,
  onRestoreCloudState,
  runtimeAdapter,
  coreLoader,
  coreTimeoutMs = CORE_LOAD_TIMEOUT_MS,
  coreMaxAttempts = CORE_LOAD_MAX_ATTEMPTS,
  coreRetryDelayMs = CORE_LOAD_RETRY_DELAY_MS,
  fpsWarmupMs = 3000,
  fpsMeasureWindowMs = 4000,
  onMeasuredFps,
  onAddPlayTime,
  playTimeFlushIntervalMs = 30_000,
  onSpeedrunRunComplete,
  onUpdateSpeedrun,
}: EmbeddedWebPlayerProps) {
  const preferences = usePreferences();
  const { settings } = preferences;
  const optionalLibrary = useOptionalLibrary();
  const cloudSync = useOptionalCloudSync();
  const device = useInputDevice(true);
  const desktopEmulatorId = useMemo(
    () => getEmulatorForSystem(system.id)?.id ?? "retroarch",
    [system.id],
  );
  const emuSettingsState = useMemo(
    () => normalizeEmulatorSettingsState(settings?.emulatorConfig),
    [settings?.emulatorConfig],
  );
  const emuConfig = useMemo(
    () => resolveEmulatorConfig(emuSettingsState, desktopEmulatorId),
    [desktopEmulatorId, emuSettingsState],
  );
  const controllerProfiles = settings?.controllerProfiles ?? DEFAULT_CONTROLLER_PROFILES_STATE;
  const controllerProfilesRef = useRef(controllerProfiles);
  controllerProfilesRef.current = controllerProfiles;

  const liveGamepads = useMemo(() => {
    if (device.gamepads.length > 0) return device.gamepads;
    if (typeof navigator !== "undefined" && typeof navigator.getGamepads === "function") {
      return listActiveGamepads(navigator.getGamepads() ?? []);
    }
    return [];
  }, [device.gamepads]);
  const connectedGamepadId = useMemo(() => {
    const calibrated = liveGamepads.find((pad) =>
      Boolean(controllerProfiles.genericCalibrations?.[pad.id]),
    );
    return calibrated?.id ?? liveGamepads[0]?.id ?? null;
  }, [controllerProfiles.genericCalibrations, liveGamepads]);

  const defaultControls = useMemo(
    () => buildEmulatorJsDefaultControls(system.id, controllerProfiles, connectedGamepadId),
    [connectedGamepadId, controllerProfiles, system.id],
  );
  const defaultControlsJson = useMemo(() => JSON.stringify(defaultControls), [defaultControls]);
  const defaultControlsRef = useRef(defaultControls);
  defaultControlsRef.current = defaultControls;

  const iframeDefaultControls = useMemo(
    () => buildEmulatorJsVirtualPadControls(system.id, controllerProfiles),
    [controllerProfiles, system.id],
  );
  const iframeDefaultControlsRef = useRef(iframeDefaultControls);
  iframeDefaultControlsRef.current = iframeDefaultControls;

  const virtualGamepadSpec = useMemo(
    () => buildVirtualGamepadSpec(system.id, controllerProfiles),
    [controllerProfiles, system.id],
  );
  const virtualGamepadSpecRef = useRef(virtualGamepadSpec);
  virtualGamepadSpecRef.current = virtualGamepadSpec;
  const virtualShimRuntimeRef = useRef(createVirtualGamepadRuntimeState());

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const runtimeRef = useRef<WebPlayerRuntimeHandle | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const sessionIdRef = useRef<string>(createSessionId());
  const pendingRpcRef = useRef<
    Map<string, { resolve: (value: unknown) => void; reject: (err: Error) => void }>
  >(new Map());
  const pendingStateRestoreRef = useRef<Uint8Array | null>(null);
  const controlsSnapshotJsonRef = useRef<string | null>(null);

  const [status, setStatus] = useState<"loading" | "running" | "error">("loading");
  const statusRef = useRef(status);
  statusRef.current = status;
  const [gameStarted, setGameStarted] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document !== "undefined" ? !document.hidden : true,
  );
  const [loadingHint, setLoadingHint] = useState<string>("Preparando núcleo do console (1ª vez)…");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const [pauseFocusId, setPauseFocusId] = useState<PauseMenuItemId>("resume");
  const pauseFocusIdRef = useRef<PauseMenuItemId>(pauseFocusId);
  pauseFocusIdRef.current = pauseFocusId;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTouchViewport, setIsTouchViewport] = useState(false);
  const [touchControlsPref, setTouchControlsPref] = useState<boolean | null>(() =>
    readStoredTouchControlsPreference(),
  );
  const effectiveTouchControls = touchControlsPref ?? (isTouchViewport && !connectedGamepadId);
  const effectiveTouchControlsRef = useRef(effectiveTouchControls);
  effectiveTouchControlsRef.current = effectiveTouchControls;
  const [controlsModalOpen, setControlsModalOpen] = useState(false);
  const controlsModalOpenRef = useRef(false);
  controlsModalOpenRef.current = controlsModalOpen;
  const [controlsInitialFilter, setControlsInitialFilter] = useState<"all" | "console" | "system">(
    "console",
  );
  const [controlsInitialControlId, setControlsInitialControlId] = useState<ConsoleControlId | null>(
    null,
  );
  const [speedrunModalOpen, setSpeedrunModalOpen] = useState(false);
  const speedrunModalOpenRef = useRef(false);
  speedrunModalOpenRef.current = speedrunModalOpen;
  const conflictOpen = Boolean(cloudSync?.activeConflict);
  const conflictOpenRef = useRef(false);
  conflictOpenRef.current = conflictOpen;
  const [hasSavedState, setHasSavedState] = useState(false);
  const [stateBusy, setStateBusy] = useState(false);
  const [loadingCloudState, setLoadingCloudState] = useState(false);
  const [restartToken, setRestartToken] = useState(0);

  // Speedrun live state & configuration
  const [localSpeedrunOverride, setLocalSpeedrunOverride] = useState<GameSpeedrunData | undefined>(
    () => sanitizeGameSpeedrunData(game.speedrun),
  );
  useEffect(() => {
    setLocalSpeedrunOverride(sanitizeGameSpeedrunData(game.speedrun));
  }, [game.id, game.speedrun]);

  const libraryMatchedGame = useMemo(
    () =>
      game.availability !== "missing"
        ? optionalLibrary?.games?.find((g) => g.id === game.id)
        : undefined,
    [game.availability, game.id, optionalLibrary?.games],
  );
  const effectiveSpeedrunData = useMemo(
    () =>
      sanitizeGameSpeedrunData(
        libraryMatchedGame?.speedrun ?? localSpeedrunOverride ?? game.speedrun,
      ),
    [game.speedrun, libraryMatchedGame?.speedrun, localSpeedrunOverride],
  );
  const speedrunMode: SpeedrunMode = effectiveSpeedrunData?.mode ?? "off";
  const isRigorousMode = speedrunMode === "rigorous";
  const isRigorousModeRef = useRef(isRigorousMode);
  isRigorousModeRef.current = isRigorousMode;
  const speedrunModeRef = useRef(speedrunMode);
  speedrunModeRef.current = speedrunMode;

  const activeSpeedrunCategory = useMemo(
    () => getActiveSpeedrunCategory(effectiveSpeedrunData) ?? createDefaultSpeedrunCategory(),
    [effectiveSpeedrunData],
  );
  const speedrunConfig = settings?.speedrunConfig ?? DEFAULT_SPEEDRUN_SETTINGS_CONFIG;
  const speedrunConfigRef = useRef(speedrunConfig);
  speedrunConfigRef.current = speedrunConfig;

  const [speedrunPhase, setSpeedrunPhase] = useState<SpeedrunRunPhase>("idle");
  const speedrunPhaseRef = useRef<SpeedrunRunPhase>(speedrunPhase);
  speedrunPhaseRef.current = speedrunPhase;
  const [speedrunElapsedMs, setSpeedrunElapsedMs] = useState(0);
  const [speedrunSplitsMs, setSpeedrunSplitsMs] = useState<number[]>([]);
  const [speedrunCurrentSplitIdx, setSpeedrunCurrentSplitIdx] = useState(0);
  const [speedrunValid, setSpeedrunValid] = useState(true);
  const speedrunValidRef = useRef(true);
  speedrunValidRef.current = speedrunValid;
  const [speedrunInvalidReason, setSpeedrunInvalidReason] = useState<string | undefined>(undefined);
  const speedrunInvalidReasonRef = useRef<string | undefined>(undefined);
  speedrunInvalidReasonRef.current = speedrunInvalidReason;
  const [speedrunAttemptNum, setSpeedrunAttemptNum] = useState<number>(() =>
    Math.max(1, (activeSpeedrunCategory.attempts || 0) + 1),
  );
  useEffect(() => {
    if (speedrunPhaseRef.current === "idle") {
      setSpeedrunAttemptNum(Math.max(1, (activeSpeedrunCategory.attempts || 0) + 1));
    }
  }, [activeSpeedrunCategory.attempts, activeSpeedrunCategory.id]);

  const keyboardTurboHeldRef = useRef(false);
  const gamepadTurboHeldRef = useRef(false);
  const turboActiveAppliedRef = useRef(false);
  const isTabVisibleRef = useRef<boolean>(
    typeof document !== "undefined" ? !document.hidden : true,
  );
  const resolvedSystemSlots = useMemo(
    () =>
      resolveSystemControllerSlotsWithCalibration(
        system.id,
        controllerProfiles,
        connectedGamepadId,
      ),
    [connectedGamepadId, controllerProfiles, system.id],
  );
  const pauseShortcutSlot = resolvedSystemSlots.find((s) => s.id === "sys_pause");
  const saveStateShortcutSlot = resolvedSystemSlots.find((s) => s.id === "sys_save_state");
  const loadStateShortcutSlot = resolvedSystemSlots.find((s) => s.id === "sys_load_state");
  const turboShortcutSlot = resolvedSystemSlots.find((s) => s.id === "sys_fast_forward");
  const exitShortcutSlot = resolvedSystemSlots.find((s) => s.id === "sys_exit");

  const pauseKeyboardCode = pauseShortcutSlot?.keyboard ?? null;
  const pauseKeyboardCodeRef = useRef<string | null>(pauseKeyboardCode);
  pauseKeyboardCodeRef.current = pauseKeyboardCode;
  const saveStateKeyboardCode = saveStateShortcutSlot?.keyboard ?? null;
  const saveStateKeyboardCodeRef = useRef<string | null>(saveStateKeyboardCode);
  saveStateKeyboardCodeRef.current = saveStateKeyboardCode;
  const loadStateKeyboardCode = loadStateShortcutSlot?.keyboard ?? null;
  const loadStateKeyboardCodeRef = useRef<string | null>(loadStateKeyboardCode);
  loadStateKeyboardCodeRef.current = loadStateKeyboardCode;
  const exitKeyboardCode = exitShortcutSlot?.keyboard ?? null;
  const exitKeyboardCodeRef = useRef<string | null>(exitKeyboardCode);
  exitKeyboardCodeRef.current = exitKeyboardCode;

  const turboKeyboardCode = turboShortcutSlot?.keyboard ?? null;
  const turboKeyboardCodeRef = useRef<string | null>(turboKeyboardCode);
  turboKeyboardCodeRef.current = turboKeyboardCode;
  const turboGamepadToken = turboShortcutSlot?.gamepad ?? null;
  const turboGamepadTokenRef = useRef<UniversalGamepadInputCode | null>(turboGamepadToken);
  turboGamepadTokenRef.current = turboGamepadToken;
  const saveStateGamepadTokenRef = useRef<UniversalGamepadInputCode | null>(
    saveStateShortcutSlot?.gamepad ?? null,
  );
  saveStateGamepadTokenRef.current = saveStateShortcutSlot?.gamepad ?? null;
  const loadStateGamepadTokenRef = useRef<UniversalGamepadInputCode | null>(
    loadStateShortcutSlot?.gamepad ?? null,
  );
  loadStateGamepadTokenRef.current = loadStateShortcutSlot?.gamepad ?? null;
  const exitGamepadTokenRef = useRef<UniversalGamepadInputCode | null>(
    exitShortcutSlot?.gamepad ?? null,
  );
  exitGamepadTokenRef.current = exitShortcutSlot?.gamepad ?? null;

  const runStartPerfRef = useRef<number>(0);
  const pausedAccumMsRef = useRef<number>(0);
  const pauseStartedPerfRef = useRef<number | null>(null);
  const autoPausedByEscRef = useRef<boolean>(false);
  const speedrunSplitsMsRef = useRef<number[]>([]);
  speedrunSplitsMsRef.current = speedrunSplitsMs;
  const speedrunCurrentSplitIdxRef = useRef<number>(0);
  speedrunCurrentSplitIdxRef.current = speedrunCurrentSplitIdx;
  const activeSpeedrunCategoryRef = useRef(activeSpeedrunCategory);
  activeSpeedrunCategoryRef.current = activeSpeedrunCategory;
  const [mutedOverride, setMutedOverride] = useState<boolean | null>(null);
  const [volumeOverride, setVolumeOverride] = useState<number | null>(null);
  const [aspectRatioOverride, setAspectRatioOverride] = useState<"4:3" | "16:9" | "stretch" | null>(
    null,
  );
  const [shaderFilterOverride, setShaderFilterOverride] = useState<
    "sharp" | "bilinear" | "crt" | null
  >(null);

  const effectiveMuted = mutedOverride ?? emuConfig.muted;
  const effectiveVolume = volumeOverride ?? emuConfig.volume;
  const effectiveAspectRatio = aspectRatioOverride ?? emuConfig.aspectRatio;
  const effectiveShaderFilter = shaderFilterOverride ?? emuConfig.shaderFilter;
  const effectiveVolume01 = effectiveMuted ? 0 : Math.max(0, Math.min(1, effectiveVolume / 100));
  const volumeRef = useRef(effectiveVolume01);
  volumeRef.current = effectiveVolume01;
  const shaderFilterRef = useRef(effectiveShaderFilter);
  shaderFilterRef.current = effectiveShaderFilter;

  const persistEmulatorPatch = useCallback(
    (patch: Partial<typeof emuConfig>) => {
      const override = emuSettingsState.perEmulator[desktopEmulatorId];
      if (override && !override.useGlobal) {
        preferences.updateEmulatorOverride?.(desktopEmulatorId, patch);
      } else {
        preferences.updateGlobalEmulatorConfig?.(patch);
      }
    },
    [desktopEmulatorId, emuSettingsState.perEmulator, preferences],
  );

  const postToIframe = useCallback((type: string, payload?: Record<string, unknown>) => {
    const iframe = iframeRef.current;
    if (!iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      {
        channel: WEB_PLAYER_MESSAGE_CHANNEL,
        sessionId: sessionIdRef.current,
        type,
        ...(payload ?? {}),
      },
      getSafeTargetOrigin(),
    );
  }, []);

  const destroySession = useCallback(() => {
    for (const [, pending] of pendingRpcRef.current) {
      pending.reject(new Error("Sessão do player encerrada."));
    }
    pendingRpcRef.current.clear();

    try {
      runtimeRef.current?.setVolume?.(0);
      runtimeRef.current?.pause?.();
      runtimeRef.current?.destroy?.();
    } catch {
      // Ignore shutdown warnings.
    }
    runtimeRef.current = null;

    teardownWebPlayerIframe({
      iframe: iframeRef.current,
      sessionId: sessionIdRef.current,
      targetOrigin: getSafeTargetOrigin(),
      blobUrls: blobUrlsRef.current,
    });
    iframeRef.current = null;
    blobUrlsRef.current = [];
  }, []);

  const isNonFullscreenDblClickTarget = useCallback((target: EventTarget | null) => {
    if (!target || typeof (target as Element).closest !== "function") return false;
    return Boolean(
      (target as Element).closest(
        ".ejs_virtual_gamepad, .ejs_dpad, .ejs_buttons, .ejs_touch, [data-no-fullscreen-dblclick], button, input, select, a",
      ),
    );
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) {
      if (typeof document.exitFullscreen === "function") {
        void Promise.resolve(document.exitFullscreen()).catch(() => {});
      }
      return;
    }
    const wrapper = containerRef.current;
    if (wrapper && typeof wrapper.requestFullscreen === "function") {
      void Promise.resolve(wrapper.requestFullscreen()).catch(() => {});
    }
  }, []);

  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const coarseQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(hover: none) and (pointer: coarse)")
        : null;
    const updateTouch = () => {
      const hasCoarse = Boolean(coarseQuery?.matches);
      setIsTouchViewport(hasCoarse);
    };
    updateTouch();
    coarseQuery?.addEventListener?.("change", updateTouch);
    return () => {
      coarseQuery?.removeEventListener?.("change", updateTouch);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkStateAvailability = async () => {
      const localFound = await hasWebSaveState(game.id);
      if (cancelled) return;
      if (localFound) {
        setHasSavedState(true);
        return;
      }
      const checker =
        onCheckCloudState ??
        (cloudSync?.hasCloudWebSaveState ? () => cloudSync.hasCloudWebSaveState!(game) : null);
      if (checker) {
        const cloudFound = await checker().catch(() => false);
        if (!cancelled) setHasSavedState(cloudFound);
      } else {
        setHasSavedState(false);
      }
    };
    void checkStateAvailability();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, cloudSync?.isConnected, cloudSync?.hasCloudWebSaveState, onCheckCloudState]);

  useEffect(() => {
    if (!conflictOpen) return;
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
  }, [conflictOpen]);

  // Apply live audio preference updates to running runtime handle or isolated iframe.
  useEffect(() => {
    runtimeRef.current?.setVolume?.(effectiveVolume01);
  }, [effectiveVolume01]);

  const attachIframeShimBridge = useCallback(
    (
      win:
        | (Window & {
            __saudadesDblclickBound?: boolean;
            __saudadesComputeVirtualGamepads?: () => unknown;
            __saudadesSyncVirtualGamepads?: () => void;
            __saudadesSyncEjsGamepadSelection?: (
              ejs: EmulatorJsInstanceLike | null | undefined,
              fallbackPads?: ReturnType<typeof computeVirtualStandardGamepads>,
              controlsOverride?: typeof iframeDefaultControlsRef.current,
            ) => boolean;
          })
        | null
        | undefined,
    ) => {
      if (!win) return;
      try {
        win.__saudadesDblclickBound = true;
        win.__saudadesComputeVirtualGamepads = () => {
          const pads =
            typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
              ? (navigator.getGamepads() ?? [])
              : [];
          const isPaused =
            pausedRef.current ||
            controlsModalOpenRef.current ||
            speedrunModalOpenRef.current ||
            conflictOpenRef.current;
          return computeVirtualStandardGamepads(
            pads,
            virtualGamepadSpecRef.current,
            virtualShimRuntimeRef.current,
            { paused: isPaused },
          );
        };
        win.__saudadesSyncEjsGamepadSelection = (ejs, fallbackPads, controlsOverride) =>
          syncEmulatorJsGamepadSelection(
            ejs,
            fallbackPads,
            controlsOverride ?? iframeDefaultControlsRef.current,
          );
        win.__saudadesSyncVirtualGamepads?.();
      } catch {
        // Ignore cross-frame restrictions.
      }
    },
    [],
  );

  const focusEmulatorSurface = useCallback(() => {
    if (
      pausedRef.current ||
      controlsModalOpenRef.current ||
      speedrunModalOpenRef.current ||
      conflictOpenRef.current
    )
      return;
    const iframe = iframeRef.current;
    if (iframe) {
      try {
        iframe.focus({ preventScroll: true });
      } catch {
        try {
          iframe.focus();
        } catch {
          // Ignore focus failures
        }
      }
      try {
        const win = iframe.contentWindow as
          (Window & { EJS_emulator?: EmulatorJsInstanceLike }) | null;
        win?.focus?.();
        const emuParent = win?.EJS_emulator?.elements?.parent;
        if (emuParent) {
          if (typeof emuParent.tabIndex !== "number" || emuParent.tabIndex < 0) {
            emuParent.tabIndex = 0;
          }
          try {
            emuParent.focus({ preventScroll: true });
          } catch {
            emuParent.focus();
          }
        }
      } catch {
        // Ignore cross-frame restrictions
      }
      try {
        const canvas = iframe.contentDocument?.querySelector("canvas");
        if (canvas instanceof HTMLElement) {
          if (canvas.tabIndex < 0) canvas.tabIndex = 0;
          try {
            canvas.focus({ preventScroll: true });
          } catch {
            canvas.focus();
          }
        }
      } catch {
        // Ignore cross-frame restrictions
      }
      postToIframe("focus-surface");
      return;
    }

    const hostCanvas = stageHostRef.current?.querySelector("canvas");
    if (hostCanvas instanceof HTMLElement) {
      if (hostCanvas.tabIndex < 0) hostCanvas.tabIndex = 0;
      try {
        hostCanvas.focus({ preventScroll: true });
      } catch {
        hostCanvas.focus();
      }
    }
  }, [postToIframe]);

  const getPerfNow = () =>
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

  const computeCurrentRunElapsedMs = useCallback(() => {
    const ph = speedrunPhaseRef.current;
    if (ph === "idle") return 0;
    if (ph === "paused" && pauseStartedPerfRef.current !== null) {
      return Math.max(
        0,
        Math.round(
          pauseStartedPerfRef.current - runStartPerfRef.current - pausedAccumMsRef.current,
        ),
      );
    }
    return Math.max(
      0,
      Math.round(getPerfNow() - runStartPerfRef.current - pausedAccumMsRef.current),
    );
  }, []);

  const invalidateActiveRigorousRun = useCallback((reason: string) => {
    if (!isRigorousModeRef.current || speedrunPhaseRef.current !== "running") return;
    speedrunValidRef.current = false;
    speedrunInvalidReasonRef.current = reason;
    setSpeedrunValid(false);
    setSpeedrunInvalidReason(reason);
    toast.error("Run invalidada", { description: reason });
  }, []);

  const pauseSpeedrunTimer = useCallback(
    (byEsc: boolean) => {
      if (isRigorousModeRef.current) return;
      if (speedrunPhaseRef.current !== "running") return;
      pauseStartedPerfRef.current = getPerfNow();
      autoPausedByEscRef.current = byEsc;
      speedrunPhaseRef.current = "paused";
      setSpeedrunPhase("paused");
      setSpeedrunElapsedMs(computeCurrentRunElapsedMs());
    },
    [computeCurrentRunElapsedMs],
  );

  const resumeSpeedrunTimer = useCallback(() => {
    if (isRigorousModeRef.current) return;
    if (speedrunPhaseRef.current !== "paused") return;
    if (pauseStartedPerfRef.current !== null) {
      pausedAccumMsRef.current += Math.max(0, getPerfNow() - pauseStartedPerfRef.current);
      pauseStartedPerfRef.current = null;
    }
    autoPausedByEscRef.current = false;
    speedrunPhaseRef.current = "running";
    setSpeedrunPhase("running");
  }, []);

  const resetSpeedrunStateOnly = useCallback(() => {
    pausedAccumMsRef.current = 0;
    pauseStartedPerfRef.current = null;
    autoPausedByEscRef.current = false;
    speedrunPhaseRef.current = "idle";
    speedrunSplitsMsRef.current = [];
    speedrunCurrentSplitIdxRef.current = 0;
    speedrunValidRef.current = true;
    speedrunInvalidReasonRef.current = undefined;
    setSpeedrunPhase("idle");
    setSpeedrunElapsedMs(0);
    setSpeedrunSplitsMs([]);
    setSpeedrunCurrentSplitIdx(0);
    setSpeedrunValid(true);
    setSpeedrunInvalidReason(undefined);
  }, []);

  const handleSpeedrunReset = useCallback(() => {
    const mode = speedrunModeRef.current;
    if (mode === "off") return;
    const category = activeSpeedrunCategoryRef.current;

    const nextAttempt = (category.attempts || 0) + 1;
    setSpeedrunAttemptNum(nextAttempt);
    if (game.availability !== "missing" && optionalLibrary?.startSpeedrunAttempt) {
      optionalLibrary.startSpeedrunAttempt(game.id, category.id);
    } else {
      setLocalSpeedrunOverride((prev) =>
        incrementSpeedrunAttempt(prev ?? effectiveSpeedrunData, category.id),
      );
    }

    // Cold reset emulator, exit pause if open, and restore focus to the game.
    pendingStateRestoreRef.current = null;
    if (runtimeRef.current?.restart) {
      runtimeRef.current.restart();
    } else {
      setRestartToken((t) => t + 1);
    }
    if (pausedRef.current) {
      pausedRef.current = false;
      setPaused(false);
      runtimeRef.current?.resume?.();
    }
    focusEmulatorSurface();

    // Start counting immediately from 00:00.00
    pausedAccumMsRef.current = 0;
    pauseStartedPerfRef.current = null;
    autoPausedByEscRef.current = false;
    runStartPerfRef.current = getPerfNow();
    speedrunSplitsMsRef.current = [];
    speedrunCurrentSplitIdxRef.current = 0;
    speedrunValidRef.current = true;
    speedrunInvalidReasonRef.current = undefined;
    speedrunPhaseRef.current = "running";
    setSpeedrunPhase("running");
    setSpeedrunElapsedMs(0);
    setSpeedrunSplitsMs([]);
    setSpeedrunCurrentSplitIdx(0);
    setSpeedrunValid(true);
    setSpeedrunInvalidReason(undefined);
  }, [effectiveSpeedrunData, focusEmulatorSurface, game.availability, game.id, optionalLibrary]);

  const handleSpeedrunStartOrSplit = useCallback(() => {
    const mode = speedrunModeRef.current;
    if (mode === "off") return;
    const category = activeSpeedrunCategoryRef.current;
    const ph = speedrunPhaseRef.current;

    if (ph === "idle" || ph === "finished") {
      // Increment attempt counter
      const nextAttempt = (category.attempts || 0) + 1;
      setSpeedrunAttemptNum(nextAttempt);
      if (game.availability !== "missing" && optionalLibrary?.startSpeedrunAttempt) {
        optionalLibrary.startSpeedrunAttempt(game.id, category.id);
      } else {
        setLocalSpeedrunOverride((prev) =>
          incrementSpeedrunAttempt(prev ?? effectiveSpeedrunData, category.id),
        );
      }

      if (mode === "rigorous") {
        // Strict clean boot from zero (never restore state).
        pendingStateRestoreRef.current = null;
        if (runtimeRef.current?.restart) {
          runtimeRef.current.restart();
        } else {
          setRestartToken((t) => t + 1);
        }
        if (pausedRef.current) {
          pausedRef.current = false;
          setPaused(false);
          runtimeRef.current?.resume?.();
        }
      }

      pausedAccumMsRef.current = 0;
      pauseStartedPerfRef.current = null;
      autoPausedByEscRef.current = false;
      runStartPerfRef.current = getPerfNow();
      speedrunSplitsMsRef.current = [];
      speedrunCurrentSplitIdxRef.current = 0;
      speedrunValidRef.current = true;
      speedrunInvalidReasonRef.current = undefined;
      speedrunPhaseRef.current = "running";
      setSpeedrunPhase("running");
      setSpeedrunElapsedMs(0);
      setSpeedrunSplitsMs([]);
      setSpeedrunCurrentSplitIdx(0);
      setSpeedrunValid(true);
      setSpeedrunInvalidReason(undefined);
      return;
    }

    // Active run: advance split (note: if paused in free mode, resume timestamp or freeze)
    const nowElapsed = computeCurrentRunElapsedMs();
    const nextSplits = [...speedrunSplitsMsRef.current, nowElapsed];
    speedrunSplitsMsRef.current = nextSplits;
    setSpeedrunSplitsMs(nextSplits);

    const totalExpected = Math.max(1, category.splits.length);
    if (nextSplits.length >= totalExpected) {
      if (pauseStartedPerfRef.current !== null) {
        pausedAccumMsRef.current += Math.max(0, getPerfNow() - pauseStartedPerfRef.current);
        pauseStartedPerfRef.current = null;
      }
      speedrunPhaseRef.current = "finished";
      setSpeedrunPhase("finished");
      setSpeedrunElapsedMs(nowElapsed);
      speedrunCurrentSplitIdxRef.current = totalExpected;
      setSpeedrunCurrentSplitIdx(totalExpected);

      const runRecord: SpeedrunRunRecord = {
        id: createSessionId(),
        categoryId: category.id,
        categoryName: category.name,
        mode: mode === "rigorous" ? "rigorous" : "free",
        valid: speedrunValidRef.current,
        ...(speedrunValidRef.current || !speedrunInvalidReasonRef.current
          ? {}
          : { invalidationReason: speedrunInvalidReasonRef.current }),
        totalMs: nowElapsed,
        splitsMs: nextSplits,
        date: Date.now(),
        ...(game.crc32 ? { romCrc32: game.crc32.toUpperCase() } : {}),
        romVerified: game.verificationStatus === "verified",
        core: webCore.core ?? webCore.label,
      };

      if (game.availability !== "missing" && optionalLibrary?.recordSpeedrunRun) {
        optionalLibrary.recordSpeedrunRun(game.id, runRecord);
      } else {
        const nextData = appendSpeedrunRunToData(
          localSpeedrunOverride ?? effectiveSpeedrunData,
          runRecord,
        );
        setLocalSpeedrunOverride(nextData);
        onUpdateSpeedrun?.(nextData);
      }
      onSpeedrunRunComplete?.(runRecord);
    } else {
      const nextIdx = nextSplits.length;
      speedrunCurrentSplitIdxRef.current = nextIdx;
      setSpeedrunCurrentSplitIdx(nextIdx);
    }
  }, [
    computeCurrentRunElapsedMs,
    effectiveSpeedrunData,
    game.availability,
    game.crc32,
    game.id,
    game.verificationStatus,
    localSpeedrunOverride,
    onSpeedrunRunComplete,
    onUpdateSpeedrun,
    optionalLibrary,
    webCore.core,
    webCore.label,
  ]);

  const handleSpeedrunPauseToggle = useCallback(() => {
    if (isRigorousModeRef.current) return;
    if (speedrunPhaseRef.current === "running") {
      pauseSpeedrunTimer(false);
    } else if (speedrunPhaseRef.current === "paused") {
      resumeSpeedrunTimer();
    }
  }, [pauseSpeedrunTimer, resumeSpeedrunTimer]);

  const handleSpeedrunUndoSplit = useCallback(() => {
    if (isRigorousModeRef.current) return;
    const ph = speedrunPhaseRef.current;
    if (ph === "idle" || speedrunSplitsMsRef.current.length === 0) return;
    const popped = speedrunSplitsMsRef.current.slice(0, -1);
    speedrunSplitsMsRef.current = popped;
    setSpeedrunSplitsMs(popped);
    speedrunCurrentSplitIdxRef.current = popped.length;
    setSpeedrunCurrentSplitIdx(popped.length);
    if (ph === "finished") {
      speedrunPhaseRef.current = "running";
      setSpeedrunPhase("running");
    }
  }, []);

  const handleSpeedrunSkipSplit = useCallback(() => {
    if (isRigorousModeRef.current) return;
    const ph = speedrunPhaseRef.current;
    if (ph !== "running" && ph !== "paused") return;
    const totalExpected = Math.max(1, activeSpeedrunCategoryRef.current.splits.length);
    if (speedrunSplitsMsRef.current.length >= totalExpected - 1) return;
    const nextSplits = [...speedrunSplitsMsRef.current, -1];
    speedrunSplitsMsRef.current = nextSplits;
    setSpeedrunSplitsMs(nextSplits);
    speedrunCurrentSplitIdxRef.current = nextSplits.length;
    setSpeedrunCurrentSplitIdx(nextSplits.length);
  }, []);

  const handleSpeedrunFinish = useCallback(() => {
    const mode = speedrunModeRef.current;
    if (mode === "off") return;
    const ph = speedrunPhaseRef.current;
    if (ph !== "running" && ph !== "paused") return;

    const category = activeSpeedrunCategoryRef.current;
    const nowElapsed = computeCurrentRunElapsedMs();
    if (pauseStartedPerfRef.current !== null) {
      pausedAccumMsRef.current += Math.max(0, getPerfNow() - pauseStartedPerfRef.current);
      pauseStartedPerfRef.current = null;
    }

    const totalExpected = Math.max(1, category.splits.length);
    const recorded = [...speedrunSplitsMsRef.current];
    let finalSplits: number[];
    if (recorded.length >= totalExpected) {
      finalSplits = recorded.slice(0, totalExpected);
    } else if (recorded.length === totalExpected - 1) {
      finalSplits = [...recorded, nowElapsed];
    } else {
      const padded = [...recorded];
      while (padded.length < totalExpected - 1) {
        padded.push(-1);
      }
      padded.push(nowElapsed);
      finalSplits = padded;
    }

    speedrunSplitsMsRef.current = finalSplits;
    speedrunCurrentSplitIdxRef.current = totalExpected;
    speedrunPhaseRef.current = "finished";
    setSpeedrunSplitsMs(finalSplits);
    setSpeedrunCurrentSplitIdx(totalExpected);
    setSpeedrunElapsedMs(nowElapsed);
    setSpeedrunPhase("finished");

    const runRecord: SpeedrunRunRecord = {
      id: createSessionId(),
      categoryId: category.id,
      categoryName: category.name,
      mode: mode === "rigorous" ? "rigorous" : "free",
      valid: speedrunValidRef.current,
      ...(speedrunValidRef.current || !speedrunInvalidReasonRef.current
        ? {}
        : { invalidationReason: speedrunInvalidReasonRef.current }),
      totalMs: nowElapsed,
      splitsMs: finalSplits,
      date: Date.now(),
      ...(game.crc32 ? { romCrc32: game.crc32.toUpperCase() } : {}),
      romVerified: game.verificationStatus === "verified",
      core: webCore.core ?? webCore.label,
    };

    if (game.availability !== "missing" && optionalLibrary?.recordSpeedrunRun) {
      optionalLibrary.recordSpeedrunRun(game.id, runRecord);
    } else {
      const nextData = appendSpeedrunRunToData(
        localSpeedrunOverride ?? effectiveSpeedrunData,
        runRecord,
      );
      setLocalSpeedrunOverride(nextData);
      onUpdateSpeedrun?.(nextData);
    }
    onSpeedrunRunComplete?.(runRecord);
  }, [
    computeCurrentRunElapsedMs,
    effectiveSpeedrunData,
    game.availability,
    game.crc32,
    game.id,
    game.verificationStatus,
    localSpeedrunOverride,
    onSpeedrunRunComplete,
    onUpdateSpeedrun,
    optionalLibrary,
    webCore.core,
    webCore.label,
  ]);

  // Monotonic performance.now() tick for live Speedrun timer (never pauses in Modo Rigoroso!).
  useEffect(() => {
    if (speedrunPhase !== "running" || typeof requestAnimationFrame !== "function") return;
    let raf = 0;
    let cancelled = false;
    const loop = () => {
      if (cancelled) return;
      setSpeedrunElapsedMs(computeCurrentRunElapsedMs());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [computeCurrentRunElapsedMs, speedrunPhase]);

  const evaluateAndApplyTurbo = useCallback(() => {
    const blocked =
      isRigorousModeRef.current ||
      pausedRef.current ||
      controlsModalOpenRef.current ||
      speedrunModalOpenRef.current ||
      conflictOpenRef.current ||
      !isTabVisibleRef.current;

    const desired = !blocked && (keyboardTurboHeldRef.current || gamepadTurboHeldRef.current);
    if (isRigorousModeRef.current) {
      if (turboActiveAppliedRef.current) {
        turboActiveAppliedRef.current = false;
      }
      runtimeRef.current?.setFastForward?.(false);
      return;
    }
    if (desired !== turboActiveAppliedRef.current) {
      turboActiveAppliedRef.current = desired;
      runtimeRef.current?.setFastForward?.(desired);
    }
  }, []);

  const evaluateAndApplyTurboRef = useRef(evaluateAndApplyTurbo);
  evaluateAndApplyTurboRef.current = evaluateAndApplyTurbo;

  const clearAllTurboHolds = useCallback(() => {
    keyboardTurboHeldRef.current = false;
    gamepadTurboHeldRef.current = false;
    if (turboActiveAppliedRef.current) {
      turboActiveAppliedRef.current = false;
      runtimeRef.current?.setFastForward?.(false);
    } else if (isRigorousModeRef.current) {
      runtimeRef.current?.setFastForward?.(false);
    }
  }, []);

  const clearAllTurboHoldsRef = useRef(clearAllTurboHolds);
  clearAllTurboHoldsRef.current = clearAllTurboHolds;

  const setPauseState = useCallback(
    (nextPaused: boolean) => {
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
      if (nextPaused) {
        clearAllTurboHolds();
        setPauseFocusId("resume");
        runtimeRef.current?.pause?.();
        // In Free mode only, pause speedrun timer while menu is open; in Rigorous mode timer keeps ticking!
        if (speedrunModeRef.current === "free" && speedrunPhaseRef.current === "running") {
          pauseSpeedrunTimer(true);
        }
      } else {
        runtimeRef.current?.resume?.();
        if (speedrunModeRef.current === "free" && autoPausedByEscRef.current) {
          resumeSpeedrunTimer();
        }
        focusEmulatorSurface();
      }
    },
    [clearAllTurboHolds, focusEmulatorSurface, pauseSpeedrunTimer, resumeSpeedrunTimer],
  );

  const handleSaveSpeedrunSetup = useCallback(
    (next: GameSpeedrunData | undefined) => {
      const clean = sanitizeGameSpeedrunData(next);
      // Detect integrity break if rigorous run was active and user modified mode/category/splits
      if (isRigorousModeRef.current && speedrunPhaseRef.current === "running" && clean) {
        const nextCat = getActiveSpeedrunCategory(clean);
        const curCat = activeSpeedrunCategoryRef.current;
        const splitsChanged =
          !nextCat ||
          nextCat.id !== curCat.id ||
          nextCat.splits.length !== curCat.splits.length ||
          nextCat.splits.some((s, i) => s !== curCat.splits[i]);
        if (clean.mode !== "rigorous" || splitsChanged) {
          invalidateActiveRigorousRun("Configuração/splits alterados durante run rigorosa.");
        }
      }

      if (game.availability !== "missing" && optionalLibrary?.setGameSpeedrun) {
        optionalLibrary.setGameSpeedrun(game.id, clean);
      } else {
        setLocalSpeedrunOverride(clean);
        onUpdateSpeedrun?.(clean);
      }

      if (clean?.mode === "off") {
        resetSpeedrunStateOnly();
      }
    },
    [
      game.availability,
      game.id,
      invalidateActiveRigorousRun,
      onUpdateSpeedrun,
      optionalLibrary,
      resetSpeedrunStateOnly,
    ],
  );

  // Enforce fast-forward disabled whenever Rigorous Mode is active or any overlay/modal opens.
  useEffect(() => {
    if (isRigorousMode || paused || controlsModalOpen || speedrunModalOpen || conflictOpen) {
      clearAllTurboHolds();
    }
  }, [
    clearAllTurboHolds,
    conflictOpen,
    controlsModalOpen,
    isRigorousMode,
    paused,
    speedrunModalOpen,
  ]);

  // Clear any held Turbo state on window blur (outside iframe) so Turbo never latches ON.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onWindowBlur = () => {
      if (
        typeof document !== "undefined" &&
        iframeRef.current &&
        document.activeElement === iframeRef.current
      ) {
        return;
      }
      clearAllTurboHolds();
    };
    window.addEventListener("blur", onWindowBlur);
    return () => window.removeEventListener("blur", onWindowBlur);
  }, [clearAllTurboHolds]);

  // Sync live Virtual Gamepad Shim spec, pause state, speedrun rigorous lock & hotkeys to isolated iframe.
  useEffect(() => {
    attachIframeShimBridge(iframeRef.current?.contentWindow as Window | null | undefined);
    const hotkeys = speedrunConfig.hotkeys;
    const codes = [
      hotkeys.splitOrStart.keyboardCode,
      hotkeys.reset.keyboardCode,
      hotkeys.pause.keyboardCode,
      hotkeys.undo.keyboardCode,
      hotkeys.skip.keyboardCode,
      hotkeys.finish?.keyboardCode,
    ].filter((c): c is string => Boolean(c));

    postToIframe("set-rigorous-lock", { locked: isRigorousMode });
    postToIframe("set-speedrun-hotkeys", { codes: speedrunMode !== "off" ? codes : [] });
    postToIframe("set-turbo-hotkey", { code: turboKeyboardCode });
    postToIframe("set-touch-controls", { enabled: effectiveTouchControls });
    postToIframe("set-system-shortcuts", {
      codes: {
        pause: pauseKeyboardCode,
        saveState: saveStateKeyboardCode,
        loadState: loadStateKeyboardCode,
        exit: exitKeyboardCode,
      },
    });
    postToIframe("update-virtual-gamepad", {
      spec: virtualGamepadSpec,
      defaultControls: iframeDefaultControls,
      paused: paused || controlsModalOpen || speedrunModalOpen || conflictOpen,
    });
    if (
      status === "running" &&
      !paused &&
      !controlsModalOpen &&
      !speedrunModalOpen &&
      !conflictOpen
    ) {
      focusEmulatorSurface();
    }
  }, [
    attachIframeShimBridge,
    conflictOpen,
    controlsModalOpen,
    effectiveTouchControls,
    exitKeyboardCode,
    focusEmulatorSurface,
    iframeDefaultControls,
    isRigorousMode,
    loadStateKeyboardCode,
    pauseKeyboardCode,
    paused,
    postToIframe,
    saveStateKeyboardCode,
    speedrunConfig.hotkeys,
    speedrunModalOpen,
    speedrunMode,
    status,
    turboKeyboardCode,
    virtualGamepadSpec,
  ]);

  // Forward parent gamepad connect/disconnect events into the isolated iframe shim immediately and release Turbo on disconnect.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onParentGamepadConnected = () => {
      attachIframeShimBridge(iframeRef.current?.contentWindow as Window | null | undefined);
      postToIframe("sync-virtual-gamepads");
    };
    const onParentGamepadDisconnected = () => {
      gamepadTurboHeldRef.current = false;
      evaluateAndApplyTurboRef.current();
      attachIframeShimBridge(iframeRef.current?.contentWindow as Window | null | undefined);
      postToIframe("sync-virtual-gamepads");
    };
    window.addEventListener("gamepadconnected", onParentGamepadConnected);
    window.addEventListener("gamepaddisconnected", onParentGamepadDisconnected);
    return () => {
      window.removeEventListener("gamepadconnected", onParentGamepadConnected);
      window.removeEventListener("gamepaddisconnected", onParentGamepadDisconnected);
    };
  }, [attachIframeShimBridge, postToIframe]);

  const speedrunActionsRef = useRef({
    splitOrStart: handleSpeedrunStartOrSplit,
    reset: handleSpeedrunReset,
    pause: handleSpeedrunPauseToggle,
    undo: handleSpeedrunUndoSplit,
    skip: handleSpeedrunSkipSplit,
    finish: handleSpeedrunFinish,
  });
  speedrunActionsRef.current = {
    splitOrStart: handleSpeedrunStartOrSplit,
    reset: handleSpeedrunReset,
    pause: handleSpeedrunPauseToggle,
    undo: handleSpeedrunUndoSplit,
    skip: handleSpeedrunSkipSplit,
    finish: handleSpeedrunFinish,
  };

  const triggerSpeedrunHotkeyAction = useCallback((action: SpeedrunHotkeyAction) => {
    if (speedrunModeRef.current === "off") return;
    if (
      isRigorousModeRef.current &&
      (action === "pause" || action === "undo" || action === "skip")
    ) {
      return;
    }
    speedrunActionsRef.current[action]();
  }, []);

  // Keyboard Pause Toggle (Esc) + Hold-to-Turbo + Speedrun Hotkeys in parent window
  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement &&
      (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

    const onKeyDown = (e: KeyboardEvent) => {
      if (controlsModalOpenRef.current || speedrunModalOpenRef.current || conflictOpenRef.current) {
        return;
      }
      const pauseCode = pauseKeyboardCodeRef.current;
      const isPauseMatch =
        (pauseCode && e.code === pauseCode) ||
        ((pauseCode === "Escape" || pausedRef.current) && e.key === "Escape");
      if (isPauseMatch) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) setPauseState(!pausedRef.current);
        return;
      }
      if (isEditableTarget(e.target)) {
        return;
      }
      const isInteractiveButtonTarget = (target: EventTarget | null): boolean =>
        target instanceof HTMLElement && Boolean(target.closest("button, [role='button'], a"));

      if (!pausedRef.current) {
        if (!e.repeat && e.code) {
          if (saveStateKeyboardCodeRef.current && e.code === saveStateKeyboardCodeRef.current) {
            e.preventDefault();
            e.stopPropagation();
            pauseMenuHandlersRef.current.saveState();
            return;
          }
          if (loadStateKeyboardCodeRef.current && e.code === loadStateKeyboardCodeRef.current) {
            e.preventDefault();
            e.stopPropagation();
            pauseMenuHandlersRef.current.loadState();
            return;
          }
          if (exitKeyboardCodeRef.current && e.code === exitKeyboardCodeRef.current) {
            e.preventDefault();
            e.stopPropagation();
            pauseMenuHandlersRef.current.exit();
            return;
          }
        }
        const isSpace = e.code === "Space" || e.key === " ";
        const isTurboKey = Boolean(
          turboKeyboardCodeRef.current && e.code === turboKeyboardCodeRef.current,
        );
        if (isTurboKey) {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          if (isRigorousModeRef.current) {
            keyboardTurboHeldRef.current = false;
            runtimeRef.current?.setFastForward?.(false);
            toast.warning("Turbo bloqueado no Modo Rigoroso");
            return;
          }
          keyboardTurboHeldRef.current = true;
          evaluateAndApplyTurboRef.current();
          return;
        }
        if (isSpace && isInteractiveButtonTarget(e.target)) {
          e.preventDefault();
        }
      }
      if (e.repeat) return;
      if (speedrunModeRef.current === "off") return;
      const hk = speedrunConfigRef.current.hotkeys;
      const actions: SpeedrunHotkeyAction[] = [
        "splitOrStart",
        "reset",
        "pause",
        "undo",
        "skip",
        "finish",
      ];
      for (const act of actions) {
        const code = hk[act]?.keyboardCode;
        if (code && e.code === code) {
          e.preventDefault();
          e.stopPropagation();
          triggerSpeedrunHotkeyAction(act);
          return;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) {
        return;
      }
      const isTurboKey = Boolean(
        turboKeyboardCodeRef.current && e.code === turboKeyboardCodeRef.current,
      );
      if (isTurboKey) {
        if (
          !pausedRef.current &&
          !controlsModalOpenRef.current &&
          !speedrunModalOpenRef.current &&
          !conflictOpenRef.current
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
        keyboardTurboHeldRef.current = false;
        evaluateAndApplyTurboRef.current();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [setPauseState, triggerSpeedrunHotkeyAction]);

  // After editing controls inside the Pause Menu, snapshot state and reload player seamlessly with new map.
  useEffect(() => {
    if (controlsModalOpen) return;
    const prevSnapshot = controlsSnapshotJsonRef.current;
    if (prevSnapshot === null) return;
    controlsSnapshotJsonRef.current = null;

    if (prevSnapshot === defaultControlsJson || status !== "running") return;

    let cancelled = false;
    const applyControlsWithStatePreservation = async () => {
      if (!isRigorousModeRef.current) {
        try {
          const captured = await runtimeRef.current?.saveState?.();
          if (cancelled) return;
          if (captured && captured.byteLength > 0) {
            pendingStateRestoreRef.current = captured;
          }
        } catch {
          // Proceed with reload even if core didn't return state bytes.
        }
      }
      if (!cancelled) {
        setRestartToken((t) => t + 1);
      }
    };
    void applyControlsWithStatePreservation();
    return () => {
      cancelled = true;
    };
  }, [controlsModalOpen, defaultControlsJson, status]);

  // Verified postMessage bridge from isolated iframe (Escape key, core start, retry status, save/load RPC).
  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) return;
      const expectedOrigin = getSafeTargetOrigin();
      if (expectedOrigin !== "*" && event.origin !== expectedOrigin && event.origin !== "null") {
        return;
      }

      const data = event.data as Record<string, unknown> | null;
      if (
        !data ||
        typeof data !== "object" ||
        data["channel"] !== WEB_PLAYER_MESSAGE_CHANNEL ||
        data["sessionId"] !== sessionIdRef.current
      ) {
        return;
      }

      const type = data["type"];
      if (type === "escape-pressed") {
        if (
          controlsModalOpenRef.current ||
          speedrunModalOpenRef.current ||
          conflictOpenRef.current
        ) {
          return;
        }
        setPauseState(!pausedRef.current);
        return;
      }

      if (type === "system-shortcut") {
        if (
          pausedRef.current ||
          controlsModalOpenRef.current ||
          speedrunModalOpenRef.current ||
          conflictOpenRef.current
        ) {
          return;
        }
        const action = data["action"];
        if (action === "saveState") pauseMenuHandlersRef.current.saveState();
        else if (action === "loadState") pauseMenuHandlersRef.current.loadState();
        else if (action === "exit") pauseMenuHandlersRef.current.exit();
        return;
      }

      if (type === "turbo-keydown") {
        if (
          pausedRef.current ||
          controlsModalOpenRef.current ||
          speedrunModalOpenRef.current ||
          conflictOpenRef.current
        ) {
          return;
        }
        if (isRigorousModeRef.current) {
          keyboardTurboHeldRef.current = false;
          runtimeRef.current?.setFastForward?.(false);
          toast.warning("Turbo bloqueado no Modo Rigoroso");
          return;
        }
        keyboardTurboHeldRef.current = true;
        evaluateAndApplyTurboRef.current();
        return;
      }

      if (type === "turbo-keyup") {
        keyboardTurboHeldRef.current = false;
        evaluateAndApplyTurboRef.current();
        return;
      }

      if (type === "player-blur") {
        if (
          typeof document === "undefined" ||
          (typeof document.hasFocus === "function" && !document.hasFocus()) ||
          document.activeElement !== iframeRef.current
        ) {
          clearAllTurboHoldsRef.current();
        }
        return;
      }

      if (type === "fast-forward-state") {
        const nextEnabled = Boolean(data["enabled"]) && !isRigorousModeRef.current;
        turboActiveAppliedRef.current = nextEnabled;
        return;
      }

      if (type === "speedrun-keydown") {
        if (
          pausedRef.current ||
          controlsModalOpenRef.current ||
          speedrunModalOpenRef.current ||
          conflictOpenRef.current
        ) {
          return;
        }
        const code = typeof data["code"] === "string" ? data["code"] : "";
        if (!code || speedrunModeRef.current === "off") return;
        const hk = speedrunConfigRef.current.hotkeys;
        const actions: SpeedrunHotkeyAction[] = [
          "splitOrStart",
          "reset",
          "pause",
          "undo",
          "skip",
          "finish",
        ];
        for (const act of actions) {
          if (hk[act]?.keyboardCode === code) {
            triggerSpeedrunHotkeyAction(act);
            return;
          }
        }
        return;
      }

      if (type === "rigorous-violation") {
        const reason =
          typeof data["reason"] === "string"
            ? data["reason"]
            : "Violação de integridade detectada no emulador.";
        invalidateActiveRigorousRun(reason);
        return;
      }

      if (type === "dblclick-fullscreen") {
        if (
          pausedRef.current ||
          controlsModalOpenRef.current ||
          speedrunModalOpenRef.current ||
          conflictOpenRef.current
        ) {
          return;
        }
        toggleFullscreenRef.current();
        return;
      }

      if (type === "load-attempt") {
        const attempt = typeof data["attempt"] === "number" ? data["attempt"] : 1;
        setLoadingHint(
          attempt > 1
            ? `Preparando núcleo do console (tentativa ${attempt}/${coreMaxAttempts})…`
            : "Preparando núcleo do console (1ª vez)…",
        );
        return;
      }

      if (type === "game-start") {
        setStatus("running");
        setGameStarted(true);
        if (!pausedRef.current && !controlsModalOpenRef.current) {
          focusEmulatorSurface();
        }
        if (pendingStateRestoreRef.current) {
          const toRestore = pendingStateRestoreRef.current;
          pendingStateRestoreRef.current = null;
          void Promise.resolve(runtimeRef.current?.loadState?.(toRestore))
            .then(() => {
              toast("Controles aplicados na partida", {
                description: "Botões atualizados mantendo seu progresso atual.",
              });
            })
            .catch(() => {
              // Ignore restore warning if core rejected temporary state
            });
        }
        return;
      }

      if (type === "script-loaded") {
        setStatus("running");
        if (!pausedRef.current && !controlsModalOpenRef.current) {
          focusEmulatorSurface();
        }
        return;
      }

      if (type === "error") {
        const msg =
          typeof data["message"] === "string"
            ? data["message"]
            : "Não foi possível iniciar o núcleo WebAssembly.";
        setStatus("error");
        setErrorMessage(msg);
        return;
      }

      if (type === "save-state-result" || type === "load-state-result") {
        const requestId = typeof data["requestId"] === "string" ? data["requestId"] : "";
        const pending = pendingRpcRef.current.get(requestId);
        if (!pending) return;
        pendingRpcRef.current.delete(requestId);
        if (data["ok"] === true) {
          pending.resolve(data);
        } else {
          pending.reject(
            new Error(
              typeof data["error"] === "string" ? data["error"] : "Erro de state no player.",
            ),
          );
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    coreMaxAttempts,
    focusEmulatorSurface,
    invalidateActiveRigorousRun,
    setPauseState,
    triggerSpeedrunHotkeyAction,
  ]);

  const pauseMenuHandlersRef = useRef<{
    enabledItems: PauseMenuItemId[];
    resume: () => void;
    saveState: () => void;
    loadState: () => void;
    restart: () => void;
    toggleTurbo: () => void;
    toggleMute: () => void;
    adjustVolume: (delta: number) => void;
    cycleAspect: (delta: -1 | 1) => void;
    cycleFilter: (delta: -1 | 1) => void;
    toggleTouchControls: () => void;
    openSpeedrun: () => void;
    openControls: () => void;
    toggleFullscreen: () => void;
    exit: () => void;
  }>({
    enabledItems: ["resume"],
    resume: () => {},
    saveState: () => {},
    loadState: () => {},
    restart: () => {},
    toggleTurbo: () => {},
    toggleMute: () => {},
    adjustVolume: () => {},
    cycleAspect: () => {},
    cycleFilter: () => {},
    toggleTouchControls: () => {},
    openSpeedrun: () => {},
    openControls: () => {},
    toggleFullscreen: () => {},
    exit: () => {},
  });

  // Universal Gamepad Pause Toggle (Guide btn:16 / sys_pause / Start+Select) & Pause Menu navigation + Speedrun hotkeys.
  useEffect(() => {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
    let raf = 0;
    let prevPauseShortcut = false;
    let prevTurboGamepadPressed = false;
    let prevSaveStateGamepadPressed = false;
    let prevLoadStateGamepadPressed = false;
    let prevExitGamepadPressed = false;
    let wasPaused = pausedRef.current;
    let wasControlsOpen = controlsModalOpenRef.current || speedrunModalOpenRef.current;
    let pauseNavLockedUntil = 0;
    const prevSpeedrunHotkeyState: Record<SpeedrunHotkeyAction, boolean> = {
      splitOrStart: false,
      reset: false,
      pause: false,
      undo: false,
      skip: false,
      finish: false,
    };
    const baselines = new Map<number, GamepadBaselineSnapshot>();
    const hysteresis = new AxisHysteresisTracker();
    const heldNav = new Map<ControlAction, number>();
    const requireRelease = new Set<ControlAction>();
    const REPEAT_NAV = new Set<ControlAction>(["up", "down", "left", "right"]);

    const isPauseComboPressed = (pad: Gamepad, baseline: GamepadBaselineSnapshot): boolean => {
      const profiles = controllerProfilesRef.current;
      const rawTokens = readPadActiveInputs(pad, baseline, 0.52);
      const rawSet = new Set<UniversalGamepadInputCode>(rawTokens);
      const calibration = profiles.genericCalibrations?.[pad.id];
      const translated = translateActiveInputsWithCalibration(rawTokens, calibration);
      const translatedSet = new Set<UniversalGamepadInputCode>(translated);

      const slots = resolveSystemControllerSlotsWithCalibration(system.id, profiles, pad.id);
      const sysPause = slots.find((s) => s.id === "sys_pause")?.gamepad ?? null;

      if (sysPause && (rawSet.has(sysPause) || translatedSet.has(sysPause))) {
        return true;
      }

      const otherSysTokens = new Set(
        slots
          .filter((s) => s.category === "system" && s.id !== "sys_pause" && s.gamepad)
          .map((s) => s.gamepad!),
      );

      const startSelectStandard =
        !otherSysTokens.has("btn:8") &&
        !otherSysTokens.has("btn:9") &&
        ((rawSet.has("btn:8") && rawSet.has("btn:9")) ||
          (translatedSet.has("btn:8") && translatedSet.has("btn:9")));
      if (startSelectStandard) return true;

      const startSlot = slots.find((s) => s.id === "start")?.gamepad;
      const selectSlot = slots.find((s) => s.id === "select")?.gamepad;
      if (
        startSlot &&
        selectSlot &&
        !otherSysTokens.has(startSlot) &&
        !otherSysTokens.has(selectSlot) &&
        (rawSet.has(startSlot) || translatedSet.has(startSlot)) &&
        (rawSet.has(selectSlot) || translatedSet.has(selectSlot))
      ) {
        return true;
      }

      return false;
    };

    const poll = (rafNow: number) => {
      const now =
        typeof rafNow === "number" && Number.isFinite(rafNow)
          ? rafNow
          : typeof performance !== "undefined"
            ? performance.now()
            : Date.now();

      const pads = navigator.getGamepads?.() ?? [];
      const profiles = controllerProfilesRef.current;
      const activeIndices = new Set<number>();
      let pauseShortcutPressed = false;
      const pressedNav = new Set<ControlAction>();

      const pressedTokens = new Set<UniversalGamepadInputCode>();
      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        activeIndices.add(pad.index);

        let baseline = baselines.get(pad.index);
        if (
          !baseline ||
          baseline.padId !== pad.id ||
          baseline.axes.length !== (pad.axes?.length ?? 0)
        ) {
          if (baseline) hysteresis.clearPad(`${pad.index}:${baseline.padId}`);
          baseline = captureGamepadBaseline(pad);
          baselines.set(pad.index, baseline);
        }

        if (isPauseComboPressed(pad, baseline)) {
          pauseShortcutPressed = true;
        }

        const calibration = profiles.genericCalibrations?.[pad.id];
        const rawTok = readPadActiveInputs(pad, baseline, 0.52);
        const transTok = translateActiveInputsWithCalibration(rawTok, calibration);
        for (const t of rawTok) pressedTokens.add(t);
        for (const t of transTok) pressedTokens.add(t);
        const padNav = extractNavigationActionsFromGamepad(pad, baseline, calibration, hysteresis);
        for (const act of padNav) pressedNav.add(act);
      }

      for (const [idx, base] of [...baselines.entries()]) {
        if (!activeIndices.has(idx)) {
          hysteresis.clearPad(`${idx}:${base.padId}`);
          baselines.delete(idx);
        }
      }

      if (controlsModalOpenRef.current || speedrunModalOpenRef.current || conflictOpenRef.current) {
        wasControlsOpen = true;
        prevPauseShortcut = pauseShortcutPressed;
        for (const act of pressedNav) {
          if (!REPEAT_NAV.has(act)) {
            requireRelease.add(act);
            heldNav.set(act, Number.POSITIVE_INFINITY);
          }
        }
        for (const act of [...heldNav.keys()]) {
          if (!pressedNav.has(act)) {
            heldNav.delete(act);
            requireRelease.delete(act);
          }
        }
        raf = requestAnimationFrame(poll);
        return;
      }

      if (wasControlsOpen) {
        wasControlsOpen = false;
        pauseNavLockedUntil = now + 220;
        for (const act of pressedNav) {
          if (!REPEAT_NAV.has(act)) {
            requireRelease.add(act);
            heldNav.set(act, Number.POSITIVE_INFINITY);
          }
        }
      }

      if (pauseShortcutPressed && !prevPauseShortcut) {
        const nextPaused = !pausedRef.current;
        setPauseState(nextPaused);
        if (nextPaused) {
          pauseNavLockedUntil = now + 200;
          for (const act of pressedNav) {
            if (!REPEAT_NAV.has(act)) {
              requireRelease.add(act);
              heldNav.set(act, Number.POSITIVE_INFINITY);
            }
          }
        }
      }
      prevPauseShortcut = pauseShortcutPressed;

      // Evaluate Hold-to-Turbo & one-shot global system shortcuts via gamepad while unpaused
      const canTriggerPadShortcuts =
        activeIndices.size > 0 &&
        !pausedRef.current &&
        !controlsModalOpenRef.current &&
        !speedrunModalOpenRef.current &&
        !conflictOpenRef.current &&
        !pauseShortcutPressed;

      const turboPadHeld =
        canTriggerPadShortcuts &&
        Boolean(turboGamepadTokenRef.current) &&
        pressedTokens.has(turboGamepadTokenRef.current!);

      if (turboPadHeld && isRigorousModeRef.current) {
        if (!prevTurboGamepadPressed) {
          gamepadTurboHeldRef.current = false;
          runtimeRef.current?.setFastForward?.(false);
          toast.warning("Turbo bloqueado no Modo Rigoroso");
        }
        prevTurboGamepadPressed = true;
      } else {
        prevTurboGamepadPressed = turboPadHeld;
        if (turboPadHeld !== gamepadTurboHeldRef.current) {
          gamepadTurboHeldRef.current = turboPadHeld;
          evaluateAndApplyTurboRef.current();
        }
      }

      const savePadHeld =
        canTriggerPadShortcuts &&
        Boolean(saveStateGamepadTokenRef.current) &&
        pressedTokens.has(saveStateGamepadTokenRef.current!);
      if (savePadHeld && !prevSaveStateGamepadPressed) {
        pauseMenuHandlersRef.current.saveState();
      }
      prevSaveStateGamepadPressed = savePadHeld;

      const loadPadHeld =
        canTriggerPadShortcuts &&
        Boolean(loadStateGamepadTokenRef.current) &&
        pressedTokens.has(loadStateGamepadTokenRef.current!);
      if (loadPadHeld && !prevLoadStateGamepadPressed) {
        pauseMenuHandlersRef.current.loadState();
      }
      prevLoadStateGamepadPressed = loadPadHeld;

      const exitPadHeld =
        canTriggerPadShortcuts &&
        Boolean(exitGamepadTokenRef.current) &&
        pressedTokens.has(exitGamepadTokenRef.current!);
      if (exitPadHeld && !prevExitGamepadPressed) {
        pauseMenuHandlersRef.current.exit();
      }
      prevExitGamepadPressed = exitPadHeld;

      // Evaluate speedrun gamepad hotkeys while actively playing (unpaused)
      if (!pausedRef.current && speedrunModeRef.current !== "off" && !pauseShortcutPressed) {
        const hk = speedrunConfigRef.current.hotkeys;
        const srActions: SpeedrunHotkeyAction[] = [
          "splitOrStart",
          "reset",
          "pause",
          "undo",
          "skip",
          "finish",
        ];
        for (const srAct of srActions) {
          const matched = matchesGamepadHotkey(pressedTokens, hk[srAct]?.gamepadTokens);
          if (matched && !prevSpeedrunHotkeyState[srAct]) {
            triggerSpeedrunHotkeyAction(srAct);
          }
          prevSpeedrunHotkeyState[srAct] = matched;
        }
      } else {
        prevSpeedrunHotkeyState.splitOrStart = false;
        prevSpeedrunHotkeyState.reset = false;
        prevSpeedrunHotkeyState.pause = false;
        prevSpeedrunHotkeyState.undo = false;
        prevSpeedrunHotkeyState.skip = false;
        prevSpeedrunHotkeyState.finish = false;
      }

      if (pausedRef.current && !wasPaused) {
        wasPaused = true;
        pauseNavLockedUntil = Math.max(pauseNavLockedUntil, now + 200);
        for (const act of pressedNav) {
          if (!REPEAT_NAV.has(act)) {
            requireRelease.add(act);
            heldNav.set(act, Number.POSITIVE_INFINITY);
          }
        }
      } else if (!pausedRef.current) {
        wasPaused = false;
        heldNav.clear();
        requireRelease.clear();
        raf = requestAnimationFrame(poll);
        return;
      }

      const handlePauseNav = (action: ControlAction) => {
        const h = pauseMenuHandlersRef.current;
        const items = h.enabledItems;
        if (items.length === 0) return;

        if (action === "back") {
          h.resume();
          return;
        }

        const curId = items.includes(pauseFocusIdRef.current) ? pauseFocusIdRef.current : items[0]!;
        const curIdx = items.indexOf(curId);

        if (action === "up" || action === "down") {
          const step = action === "up" ? -1 : 1;
          const nextId = items[(curIdx + step + items.length) % items.length]!;
          pauseFocusIdRef.current = nextId;
          setPauseFocusId(nextId);
          return;
        }

        if (action === "left" || action === "right") {
          const delta: -1 | 1 = action === "left" ? -1 : 1;
          if (curId === "volume") {
            h.adjustVolume(delta * 10);
            return;
          }
          if (curId === "aspect") {
            h.cycleAspect(delta);
            return;
          }
          if (curId === "filter") {
            h.cycleFilter(delta);
            return;
          }
          if (curId === "save-state" && items.includes("load-state")) {
            pauseFocusIdRef.current = "load-state";
            setPauseFocusId("load-state");
            return;
          }
          if (curId === "load-state" && items.includes("save-state")) {
            pauseFocusIdRef.current = "save-state";
            setPauseFocusId("save-state");
            return;
          }
          if (curId === "controls" && items.includes("fullscreen")) {
            pauseFocusIdRef.current = "fullscreen";
            setPauseFocusId("fullscreen");
            return;
          }
          if (curId === "fullscreen" && items.includes("controls")) {
            pauseFocusIdRef.current = "controls";
            setPauseFocusId("controls");
            return;
          }
          return;
        }

        if (action === "confirm") {
          switch (curId) {
            case "resume":
              h.resume();
              break;
            case "save-state":
              h.saveState();
              break;
            case "load-state":
              h.loadState();
              break;
            case "restart":
              h.restart();
              break;
            case "turbo":
              h.toggleTurbo();
              break;
            case "volume":
              h.toggleMute();
              break;
            case "aspect":
              h.cycleAspect(1);
              break;
            case "filter":
              h.cycleFilter(1);
              break;
            case "touch-controls":
              h.toggleTouchControls();
              break;
            case "speedrun":
              h.openSpeedrun();
              break;
            case "controls":
              h.openControls();
              break;
            case "fullscreen":
              h.toggleFullscreen();
              break;
            case "exit":
              h.exit();
              break;
          }
        }
      };

      for (const act of pressedNav) {
        if (!REPEAT_NAV.has(act) && requireRelease.has(act)) {
          heldNav.set(act, Number.POSITIVE_INFINITY);
          continue;
        }
        if ((act === "confirm" || act === "back") && now < pauseNavLockedUntil) {
          if (!heldNav.has(act)) {
            requireRelease.add(act);
            heldNav.set(act, Number.POSITIVE_INFINITY);
          }
          continue;
        }
        const nextAt = heldNav.get(act);
        if (nextAt === undefined) {
          handlePauseNav(act);
          heldNav.set(act, REPEAT_NAV.has(act) ? now + 360 : Number.POSITIVE_INFINITY);
        } else if (REPEAT_NAV.has(act) && now >= nextAt) {
          handlePauseNav(act);
          heldNav.set(act, now + 115);
        }
      }

      for (const act of [...heldNav.keys()]) {
        if (!pressedNav.has(act)) {
          heldNav.delete(act);
          requireRelease.delete(act);
        }
      }

      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [setPauseState, system.id, triggerSpeedrunHotkeyAction]);

  // Track active gameplay time only when game has started, overlays are closed, and browser tab is visible.
  const gameIdRef = useRef(game.id);
  gameIdRef.current = game.id;
  const onAddPlayTimeRef = useRef(onAddPlayTime);
  onAddPlayTimeRef.current = onAddPlayTime;
  const libraryAddPlayTimeRef = useRef(optionalLibrary?.addPlayTime);
  libraryAddPlayTimeRef.current = optionalLibrary?.addPlayTime;
  const activeAccumulatedMsRef = useRef(0);
  const activeSinceRef = useRef<number | null>(null);
  const isCountingPlayTime =
    gameStarted &&
    status === "running" &&
    !paused &&
    !controlsModalOpen &&
    !speedrunModalOpen &&
    !conflictOpen &&
    isTabVisible;
  const isCountingPlayTimeRef = useRef(isCountingPlayTime);
  isCountingPlayTimeRef.current = isCountingPlayTime;

  const flushPlayTime = useCallback(() => {
    const now = Date.now();
    if (activeSinceRef.current !== null) {
      activeAccumulatedMsRef.current += Math.max(0, now - activeSinceRef.current);
      activeSinceRef.current = isCountingPlayTimeRef.current ? now : null;
    }
    const wholeSeconds = Math.floor(activeAccumulatedMsRef.current / 1000);
    if (wholeSeconds <= 0) return;
    activeAccumulatedMsRef.current -= wholeSeconds * 1000;
    if (onAddPlayTimeRef.current) {
      onAddPlayTimeRef.current(wholeSeconds);
      return;
    }
    const curGameId = gameIdRef.current;
    if (!curGameId.startsWith("dat-missing-")) {
      libraryAddPlayTimeRef.current?.(curGameId, wholeSeconds);
    }
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      const visible = !document.hidden;
      isTabVisibleRef.current = visible;
      setIsTabVisible(visible);
      if (!visible) {
        clearAllTurboHolds();
        isCountingPlayTimeRef.current = false;
        flushPlayTime();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [clearAllTurboHolds, flushPlayTime]);

  useEffect(() => {
    if (!isCountingPlayTime) {
      if (activeSinceRef.current !== null) {
        activeAccumulatedMsRef.current += Math.max(0, Date.now() - activeSinceRef.current);
        activeSinceRef.current = null;
      }
      return;
    }
    if (activeSinceRef.current === null) {
      activeSinceRef.current = Date.now();
    }
    const intervalMs = Math.max(100, playTimeFlushIntervalMs);
    const timer = window.setInterval(() => {
      flushPlayTime();
    }, intervalMs);
    return () => {
      window.clearInterval(timer);
      if (activeSinceRef.current !== null) {
        activeAccumulatedMsRef.current += Math.max(0, Date.now() - activeSinceRef.current);
        activeSinceRef.current = null;
      }
    };
  }, [flushPlayTime, isCountingPlayTime, playTimeFlushIntervalMs]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPageExit = () => {
      flushPlayTime();
    };
    window.addEventListener("beforeunload", onPageExit);
    window.addEventListener("pagehide", onPageExit);
    return () => {
      window.removeEventListener("beforeunload", onPageExit);
      window.removeEventListener("pagehide", onPageExit);
      isCountingPlayTimeRef.current = false;
      flushPlayTime();
    };
  }, [flushPlayTime]);

  // Lightweight in-memory FPS monitor during active unpaused gameplay; records average per systemId once per session.
  const fpsRecordedForSessionRef = useRef(false);
  useEffect(() => {
    fpsRecordedForSessionRef.current = false;
  }, [game.id, restartToken, system.id]);

  useEffect(() => {
    if (status !== "running" || paused || fpsRecordedForSessionRef.current) return;
    if (typeof requestAnimationFrame !== "function" || typeof performance === "undefined") return;

    let raf = 0;
    let activeStart = 0;
    let measureStart = 0;
    let frameCount = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      if (activeStart === 0) activeStart = now;

      if (now - activeStart >= fpsWarmupMs) {
        if (measureStart === 0) {
          measureStart = now;
          frameCount = 0;
        } else {
          frameCount += 1;
          const elapsed = now - measureStart;
          if (elapsed >= fpsMeasureWindowMs && frameCount >= 8) {
            const avgFps = Math.round(((frameCount * 1000) / elapsed) * 10) / 10;
            fpsRecordedForSessionRef.current = true;
            recordSystemFpsSample(system.id, avgFps);
            onMeasuredFps?.(avgFps);
            return;
          }
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [fpsMeasureWindowMs, fpsWarmupMs, onMeasuredFps, paused, status, system.id]);

  // Mount isolated iframe EmulatorJS (or injected runtimeAdapter) with resilient retry and full teardown.
  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;

    const mountSessionId = createSessionId();
    sessionIdRef.current = mountSessionId;
    const abortController = new AbortController();
    let cancelled = false;

    destroySession();
    host.innerHTML = "";
    setStatus("loading");
    setGameStarted(false);
    setLoadingHint("Preparando núcleo do console (1ª vez)…");
    setErrorMessage(null);
    setPaused(false);
    clearAllTurboHoldsRef.current();

    const mountPlayer = async () => {
      if (!romBytes || romBytes.byteLength === 0) {
        throw new Error("Arquivo ROM/ISO vazio ou indisponível.");
      }

      const canCreateObjectUrl =
        typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
      const romBuffer = new Uint8Array(romBytes).buffer;
      const romUrl = canCreateObjectUrl
        ? URL.createObjectURL(new Blob([romBuffer], { type: "application/octet-stream" }))
        : `memory://rom/${encodeURIComponent(romFileName)}`;
      if (canCreateObjectUrl) blobUrlsRef.current.push(romUrl);

      let biosUrl: string | undefined;
      if (biosFiles && biosFiles.length > 0 && canCreateObjectUrl) {
        const biosBuffer = new Uint8Array(biosFiles[0]!.bytes).buffer;
        biosUrl = URL.createObjectURL(new Blob([biosBuffer], { type: "application/octet-stream" }));
        blobUrlsRef.current.push(biosUrl);
      }

      const shouldRunPreflight = !runtimeAdapter || Boolean(coreLoader);
      if (shouldRunPreflight) {
        await loadWebCoreWithRetry({
          url: `${EMULATORJS_CDN_BASE}loader.js`,
          timeoutMs: coreTimeoutMs,
          maxAttempts: coreMaxAttempts,
          retryDelayMs: coreRetryDelayMs,
          loader: coreLoader,
          signal: abortController.signal,
          onAttempt: (attempt, max) => {
            if (cancelled) return;
            setLoadingHint(
              attempt > 1
                ? `Preparando núcleo do console (tentativa ${attempt}/${max})…`
                : "Preparando núcleo do console (1ª vez)…",
            );
          },
        });
      }

      if (cancelled) return;

      if (runtimeAdapter) {
        const handle = await runtimeAdapter({
          container: host,
          romUrl,
          core: webCore.core ?? "fceumm",
          ejsSystem: webCore.ejsSystem ?? system.id,
          volume01: volumeRef.current,
          defaultControls: defaultControlsRef.current,
        });
        if (cancelled) {
          handle.destroy?.();
          return;
        }
        runtimeRef.current = handle;
        setStatus("running");
        setGameStarted(true);
        if (pendingStateRestoreRef.current) {
          const toRestore = pendingStateRestoreRef.current;
          pendingStateRestoreRef.current = null;
          await handle.loadState?.(toRestore);
          toast("Controles aplicados na partida", {
            description: "Botões atualizados mantendo seu progresso atual.",
          });
        }
        return;
      }

      const sendRpc = (
        type: "save-state" | "load-state",
        extra?: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        const requestId = createSessionId();
        return new Promise((resolve, reject) => {
          const timer = window.setTimeout(() => {
            pendingRpcRef.current.delete(requestId);
            reject(new Error("Tempo esgotado aguardando resposta do emulador."));
          }, 5000);

          pendingRpcRef.current.set(requestId, {
            resolve: (val) => {
              window.clearTimeout(timer);
              resolve(val as Record<string, unknown>);
            },
            reject: (err) => {
              window.clearTimeout(timer);
              reject(err);
            },
          });

          postToIframe(type, { requestId, ...(extra ?? {}) });
        });
      };

      runtimeRef.current = {
        pause: () => postToIframe("pause"),
        resume: () => postToIframe("resume"),
        restart: () => postToIframe("restart"),
        setVolume: (volume01: number) => postToIframe("set-volume", { volume01 }),
        setFastForward: (enabled: boolean) => postToIframe("set-fast-forward", { enabled }),
        saveState: async () => {
          const res = await sendRpc("save-state");
          const rawBytes = res["bytes"];
          return Array.isArray(rawBytes) ? new Uint8Array(rawBytes) : null;
        },
        loadState: async (bytes: Uint8Array) => {
          await sendRpc("load-state", { bytes: Array.from(bytes) });
        },
        destroy: () => postToIframe("destroy"),
      };

      const activeShader = shaderFilterRef.current;
      const defaultOptions: Record<string, string> = {
        vsync: emuConfig.vsync ? "enabled" : "disabled",
        shader: webCore.disableHeavyShadersInWeb
          ? "disabled"
          : activeShader === "crt"
            ? "crt-easymode.glslp"
            : activeShader === "bilinear"
              ? "linear"
              : "nearest",
        ...(isRigorousModeRef.current ? { rewind: "disabled" } : {}),
        ...(webCore.defaultCoreOptions ?? {}),
      };

      const iframe = document.createElement("iframe");
      iframe.title = `Emulador WebAssembly — ${game.title}`;
      iframe.setAttribute("data-testid", "web-player-iframe");
      iframe.tabIndex = 0;
      iframe.allow = "autoplay; fullscreen; gamepad";
      iframe.className = "h-full w-full border-0 bg-black";

      const handleIframeDblClick = (event: MouseEvent) => {
        if (pausedRef.current || controlsModalOpenRef.current || speedrunModalOpenRef.current)
          return;
        if (isNonFullscreenDblClickTarget(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        toggleFullscreenRef.current();
      };

      iframe.addEventListener("load", () => {
        if (cancelled) return;
        try {
          attachIframeShimBridge(iframe.contentWindow as Window | null | undefined);
          const doc = iframe.contentDocument;
          if (doc) {
            doc.addEventListener("dblclick", handleIframeDblClick, true);
          }
          if (
            !pausedRef.current &&
            !controlsModalOpenRef.current &&
            !speedrunModalOpenRef.current
          ) {
            focusEmulatorSurface();
          }
        } catch {
          // Ignore cross-frame error if document isn't accessible; postMessage fallback remains active.
        }
      });

      clearStaleEmulatorJsControlStorage();

      const bootHotkeys = speedrunConfigRef.current.hotkeys;
      const bootHotkeyCodes =
        speedrunModeRef.current !== "off"
          ? [
              bootHotkeys.splitOrStart.keyboardCode,
              bootHotkeys.reset.keyboardCode,
              bootHotkeys.pause.keyboardCode,
              bootHotkeys.undo.keyboardCode,
              bootHotkeys.skip.keyboardCode,
              bootHotkeys.finish?.keyboardCode,
            ].filter((c): c is string => Boolean(c))
          : [];

      iframe.srcdoc = buildWebPlayerIframeHtml({
        channel: WEB_PLAYER_MESSAGE_CHANNEL,
        sessionId: mountSessionId,
        parentOrigin: getSafeTargetOrigin(),
        cdnBase: EMULATORJS_CDN_BASE,
        ejsSystem: webCore.ejsSystem ?? system.id,
        coreName: webCore.core ?? "fceumm",
        gameTitle: game.title,
        romUrl,
        biosUrl: biosUrl ?? null,
        accentColor: system.palette.accent,
        volume01: volumeRef.current,
        defaultOptions,
        defaultControls: iframeDefaultControlsRef.current,
        virtualGamepadSpec: virtualGamepadSpecRef.current,
        paused: pausedRef.current || controlsModalOpenRef.current || speedrunModalOpenRef.current,
        rigorousSpeedrun: isRigorousModeRef.current,
        touchControlsEnabled: effectiveTouchControlsRef.current,
        speedrunHotkeyCodes: bootHotkeyCodes,
        turboKeyCode: turboKeyboardCodeRef.current,
        systemShortcutCodes: {
          pause: pauseKeyboardCodeRef.current,
          saveState: saveStateKeyboardCodeRef.current,
          loadState: loadStateKeyboardCodeRef.current,
          exit: exitKeyboardCodeRef.current,
        },
        timeoutMs: coreTimeoutMs,
        maxAttempts: coreMaxAttempts,
        retryDelayMs: coreRetryDelayMs,
      });

      iframeRef.current = iframe;
      host.appendChild(iframe);
      attachIframeShimBridge(iframe.contentWindow as Window | null | undefined);
      focusEmulatorSurface();
    };

    void mountPlayer().catch((err) => {
      if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
      setStatus("error");
      setErrorMessage(
        err instanceof Error ? err.message : "Falha ao inicializar emulação WebAssembly.",
      );
    });

    return () => {
      cancelled = true;
      abortController.abort();
      destroySession();
    };
  }, [
    attachIframeShimBridge,
    biosFiles,
    coreLoader,
    coreMaxAttempts,
    coreRetryDelayMs,
    coreTimeoutMs,
    destroySession,
    emuConfig.vsync,
    focusEmulatorSurface,
    game.title,
    isNonFullscreenDblClickTarget,
    postToIframe,
    restartToken,
    romBytes,
    romFileName,
    runtimeAdapter,
    system.id,
    system.palette.accent,
    webCore.core,
    webCore.defaultCoreOptions,
    webCore.disableHeavyShadersInWeb,
    webCore.ejsSystem,
  ]);

  const handleSaveState = async () => {
    if (isRigorousMode) {
      toast.warning("Save State bloqueado no Modo Rigoroso");
      invalidateActiveRigorousRun("Tentativa de Save State durante Modo Rigoroso.");
      return;
    }
    if (stateBusy) return;
    setStateBusy(true);
    try {
      const captured = await runtimeRef.current?.saveState?.();
      const bytes =
        captured ??
        new TextEncoder().encode(
          JSON.stringify({
            gameId: game.id,
            systemId: system.id,
            savedAt: new Date().toISOString(),
          }),
        );
      await saveWebSaveState(game.id, system.id, bytes);
      setHasSavedState(true);
      const syncFn =
        onSyncCloudState ??
        (cloudSync?.syncWebSaveStateToCloud
          ? (b: Uint8Array) => cloudSync.syncWebSaveStateToCloud!(game, b)
          : null);
      if (syncFn) {
        void syncFn(bytes).catch(() => {
          // Non-blocking cloud backup
        });
      }
      toast("Save state salvo", { description: `${game.title} (armazenado localmente)` });
    } catch (err) {
      toast.error("Erro ao salvar state", {
        description: err instanceof Error ? err.message : "Não foi possível gravar o state.",
      });
    } finally {
      setStateBusy(false);
    }
  };

  const handleLoadState = async () => {
    if (isRigorousMode) {
      toast.warning("Load State bloqueado no Modo Rigoroso");
      invalidateActiveRigorousRun("Tentativa de Load State durante Modo Rigoroso.");
      return;
    }
    if (stateBusy) return;
    setStateBusy(true);
    setLoadingCloudState(false);
    try {
      const restorer =
        onRestoreCloudState ??
        (cloudSync?.restoreWebSaveStateFromCloud
          ? (opts?: { onDownloadingFromDrive?: () => void }) =>
              cloudSync.restoreWebSaveStateFromCloud!(game, opts)
          : null);

      const restored = restorer
        ? await restorer({
            onDownloadingFromDrive: () => setLoadingCloudState(true),
          })
        : await loadWebSaveState(game.id).then((saved) =>
            saved ? { bytes: saved.bytes, source: "local" as const } : null,
          );

      if (!restored) {
        toast("Nenhum state salvo encontrado", { description: game.title });
        return;
      }
      await runtimeRef.current?.loadState?.(restored.bytes);
      setHasSavedState(true);
      setPauseState(false);
      toast(
        restored.source === "drive"
          ? "Save state restaurado do Google Drive"
          : "Save state carregado",
        { description: game.title },
      );
    } catch (err) {
      toast.error("Erro ao carregar state", {
        description: err instanceof Error ? err.message : "Não foi possível restaurar o state.",
      });
    } finally {
      setLoadingCloudState(false);
      setStateBusy(false);
    }
  };

  const handleRestart = () => {
    if (runtimeRef.current?.restart) {
      runtimeRef.current.restart();
      setPauseState(false);
    } else {
      setRestartToken((t) => t + 1);
    }
  };

  const handleExitPlayer = () => {
    isCountingPlayTimeRef.current = false;
    flushPlayTime();
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    destroySession();
    onExit(true);
  };

  const handleToggleMute = () => {
    const nextMuted = !effectiveMuted;
    setMutedOverride(nextMuted);
    persistEmulatorPatch({ muted: nextMuted });
  };

  const handleVolumeChange = (nextVolume: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVolume)));
    setVolumeOverride(clamped);
    if (clamped > 0 && effectiveMuted) {
      setMutedOverride(false);
      persistEmulatorPatch({ volume: clamped, muted: false });
    } else {
      persistEmulatorPatch({ volume: clamped });
    }
  };

  const handleAspectChange = (aspectRatio: "4:3" | "16:9" | "stretch") => {
    setAspectRatioOverride(aspectRatio);
    persistEmulatorPatch({ aspectRatio });
  };

  const handleShaderChange = (shaderFilter: "sharp" | "bilinear" | "crt") => {
    setShaderFilterOverride(shaderFilter);
    persistEmulatorPatch({ shaderFilter });
  };

  const handleOpenControlsModal = (
    filter: "all" | "console" | "system" = "console",
    controlId: ConsoleControlId | null = null,
  ) => {
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    controlsSnapshotJsonRef.current = defaultControlsJson;
    setControlsInitialFilter(filter === "all" ? "console" : filter);
    setControlsInitialControlId(controlId);
    setControlsModalOpen(true);
  };

  const handleOpenSpeedrunModal = () => {
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    setSpeedrunModalOpen(true);
  };

  const handleToggleTouchControls = useCallback(() => {
    const next = !effectiveTouchControlsRef.current;
    setTouchControlsPref(next);
    writeStoredTouchControlsPreference(next);
    postToIframe("set-touch-controls", { enabled: next });
  }, [postToIframe]);

  const enabledPauseItems = useMemo<PauseMenuItemId[]>(() => {
    const items: PauseMenuItemId[] = ["resume"];
    if (!stateBusy && !isRigorousMode) items.push("save-state");
    if (!stateBusy && hasSavedState && !isRigorousMode) items.push("load-state");
    items.push("restart");
    if (!isRigorousMode) items.push("turbo");
    items.push(
      "volume",
      "aspect",
      "filter",
      "touch-controls",
      "speedrun",
      "controls",
      "fullscreen",
      "exit",
    );
    return items;
  }, [hasSavedState, isRigorousMode, stateBusy]);

  const aspectChoices: readonly ("4:3" | "16:9" | "stretch")[] = ["4:3", "16:9", "stretch"];
  const filterChoices: readonly ("sharp" | "bilinear" | "crt")[] = ["sharp", "bilinear", "crt"];

  pauseMenuHandlersRef.current = {
    enabledItems: enabledPauseItems,
    resume: () => setPauseState(false),
    saveState: () => void handleSaveState(),
    loadState: () => void handleLoadState(),
    restart: handleRestart,
    toggleTurbo: () => handleOpenControlsModal("system", "sys_fast_forward"),
    toggleMute: handleToggleMute,
    adjustVolume: (delta: number) =>
      handleVolumeChange((effectiveMuted ? 0 : effectiveVolume) + delta),
    cycleAspect: (delta: -1 | 1) => {
      const idx = aspectChoices.indexOf(effectiveAspectRatio);
      const next = aspectChoices[(idx + delta + aspectChoices.length) % aspectChoices.length]!;
      handleAspectChange(next);
    },
    cycleFilter: (delta: -1 | 1) => {
      const idx = filterChoices.indexOf(effectiveShaderFilter);
      const next = filterChoices[(idx + delta + filterChoices.length) % filterChoices.length]!;
      handleShaderChange(next);
    },
    toggleTouchControls: handleToggleTouchControls,
    openSpeedrun: handleOpenSpeedrunModal,
    openControls: () => handleOpenControlsModal("console", null),
    toggleFullscreen,
    exit: handleExitPlayer,
  };

  const pauseRingClass = (id: PauseMenuItemId) =>
    pauseFocusId === id
      ? "ring-2 ring-brand ring-offset-2 ring-offset-black/80 shadow-[0_0_16px_color-mix(in_srgb,var(--brand)_45%,transparent)]"
      : undefined;

  const viewportAspectClass =
    effectiveAspectRatio === "stretch"
      ? "h-full w-full"
      : effectiveAspectRatio === "16:9"
        ? "aspect-video max-h-full max-w-full w-full"
        : "aspect-[4/3] max-h-full max-w-full h-full";

  const shaderFilterClass =
    effectiveShaderFilter === "bilinear" ? "[image-rendering:auto]" : "[image-rendering:pixelated]";

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Player integrado — ${game.title}`}
      data-gamepad-nav-ignore="true"
      style={consoleStyle(system)}
      data-testid="embedded-web-player"
      data-active-gameplay="true"
      data-aspect-ratio={effectiveAspectRatio}
      data-shader-filter={effectiveShaderFilter}
      data-volume={effectiveMuted ? 0 : effectiveVolume}
      data-fullscreen={isFullscreen ? "true" : "false"}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black text-white select-none"
    >
      {/* Discreet touch-only Pause micro-button (hidden on desktop where Esc opens menu) */}
      {!paused && (
        <button
          type="button"
          aria-label="Abrir menu de pausa"
          data-testid="web-player-touch-pause-btn"
          data-no-fullscreen-dblclick="true"
          onClick={() => setPauseState(true)}
          className={cn(
            "absolute right-3 top-3 z-20 h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/55 text-white/80 backdrop-blur-md transition-opacity hover:border-brand/70 hover:text-white",
            isTouchViewport
              ? "inline-flex"
              : "hidden [@media(hover:none)_and_(pointer:coarse)]:inline-flex",
          )}
        >
          <Pause className="h-4 w-4" />
        </button>
      )}

      {/* Stage + Optional Docked Speedrun HUD */}
      <div className="relative flex min-h-0 w-full flex-1 overflow-hidden">
        {/* Emulator Stage applying Aspect Ratio, Shader Preference & Double-Click Fullscreen */}
        <div
          data-testid="web-player-stage"
          onMouseDown={() => {
            if (
              !pausedRef.current &&
              !controlsModalOpenRef.current &&
              !speedrunModalOpenRef.current &&
              !conflictOpenRef.current
            ) {
              focusEmulatorSurface();
            }
          }}
          onDoubleClick={(e) => {
            if (pausedRef.current || controlsModalOpenRef.current || speedrunModalOpenRef.current) {
              return;
            }
            if (isNonFullscreenDblClickTarget(e.target)) return;
            e.preventDefault();
            e.stopPropagation();
            toggleFullscreen();
          }}
          className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden p-1 sm:p-2"
        >
          <div
            className={cn(
              "relative flex items-center justify-center overflow-hidden bg-black shadow-2xl",
              viewportAspectClass,
              shaderFilterClass,
            )}
          >
            <div ref={stageHostRef} className="h-full w-full" />

            {effectiveShaderFilter === "crt" && (
              <div
                aria-hidden="true"
                data-testid="web-player-crt-overlay"
                className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,rgba(0,0,0,0)_0px,rgba(0,0,0,0)_2px,rgba(0,0,0,0.28)_3px)] opacity-80"
              />
            )}

            {status === "loading" && (
              <div
                data-testid="web-player-loading-overlay"
                data-no-fullscreen-dblclick="true"
                className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center"
              >
                <Loader2 className="h-8 w-8 animate-spin text-brand" />
                <p className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                  Iniciando {webCore.label}…
                </p>
                <p className="text-xs font-medium text-brand/90">{loadingHint}</p>
                <p className="text-[11px] text-white/60">{romFileName}</p>
              </div>
            )}

            {status === "error" && (
              <div
                data-no-fullscreen-dblclick="true"
                className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/92 px-6 text-center"
              >
                <p className="font-display text-lg font-bold text-white">
                  Não foi possível iniciar o núcleo WebAssembly
                </p>
                <p className="max-w-md text-xs text-white/75">
                  {errorMessage ??
                    "Verifique sua conexão com a internet para carregar o emulador WebAssembly."}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    variant="brand"
                    onClick={() => setRestartToken((t) => t + 1)}
                  >
                    <RotateCcw className="h-4 w-4" />
                    Tentar novamente
                  </Button>
                  <Button type="button" variant="console" onClick={handleExitPlayer}>
                    <Power className="h-4 w-4" />
                    Sair para o catálogo
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {speedrunMode !== "off" && (
          <SpeedrunHud
            layout={speedrunConfig.hudLayout}
            mode={speedrunMode}
            category={activeSpeedrunCategory}
            phase={speedrunPhase}
            elapsedMs={speedrunElapsedMs}
            currentSegmentElapsedMs={Math.max(
              0,
              speedrunElapsedMs -
                (speedrunSplitsMs.length > 0
                  ? (speedrunSplitsMs[speedrunSplitsMs.length - 1] ?? 0)
                  : 0),
            )}
            splitsMs={speedrunSplitsMs}
            currentSplitIndex={speedrunCurrentSplitIdx}
            attemptNumber={speedrunAttemptNum}
            valid={speedrunValid}
            invalidationReason={speedrunInvalidReason}
            romVerified={game.verificationStatus === "verified"}
            romCrc32={game.crc32?.toUpperCase()}
            coreLabel={webCore.core ?? webCore.label}
            hotkeys={speedrunConfig.hotkeys}
            onStartOrSplit={handleSpeedrunStartOrSplit}
            onReset={handleSpeedrunReset}
            onPauseToggle={handleSpeedrunPauseToggle}
            onUndoSplit={handleSpeedrunUndoSplit}
            onSkipSplit={handleSpeedrunSkipSplit}
            onOpenSetup={handleOpenSpeedrunModal}
          />
        )}
      </div>

      {/* Native SAUDADES Pause Menu (Esc / Pause button) */}
      {paused && (
        <div
          role="region"
          aria-label="Menu de pausa"
          data-testid="web-player-pause-menu"
          data-no-fullscreen-dblclick="true"
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-5"
        >
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-brand/55 bg-popover/95 p-5 shadow-glow sm:p-6">
            <div className="mb-4 text-center">
              <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-brand">
                Pausado · {system.name}
              </p>
              <h2 className="mt-1 truncate font-display text-xl font-bold text-white">
                {game.title}
              </h2>
              <p className="mt-0.5 text-[11px] text-white/55">
                {webCore.label} · Esc, Guide ou Start+Select para retomar
              </p>
            </div>

            <div className="grid gap-2.5">
              {/* Primary action: Resume */}
              <Button
                type="button"
                variant="brand"
                size="lg"
                data-pause-item="resume"
                data-gamepad-focused={pauseFocusId === "resume" ? "true" : undefined}
                onClick={() => setPauseState(false)}
                className={cn("w-full justify-start", pauseRingClass("resume"))}
              >
                <Play className="h-4 w-4 fill-current" />
                Retomar jogo
              </Button>

              {isRigorousMode && (
                <div
                  data-testid="pause-rigorous-notice"
                  className="flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-100"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span>
                    Modo Rigoroso ativo: o cronômetro continua rodando e Save/Load State ficam
                    bloqueados.
                  </span>
                </div>
              )}

              {/* State & Restart controls */}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="console"
                  disabled={stateBusy || isRigorousMode}
                  data-testid="pause-save-state-btn"
                  data-pause-item="save-state"
                  data-gamepad-focused={pauseFocusId === "save-state" ? "true" : undefined}
                  title={isRigorousMode ? "Bloqueado no Modo Rigoroso" : undefined}
                  onClick={() => void handleSaveState()}
                  className={cn(
                    "h-11 justify-start px-3 text-xs sm:text-sm",
                    pauseRingClass("save-state"),
                  )}
                >
                  <Save className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {isRigorousMode ? "State bloqueado" : "Salvar State"}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="console"
                  disabled={stateBusy || !hasSavedState || isRigorousMode}
                  data-testid="pause-load-state-btn"
                  data-pause-item="load-state"
                  data-gamepad-focused={pauseFocusId === "load-state" ? "true" : undefined}
                  title={isRigorousMode ? "Bloqueado no Modo Rigoroso" : undefined}
                  onClick={() => void handleLoadState()}
                  className={cn(
                    "h-11 justify-start px-3 text-xs sm:text-sm",
                    pauseRingClass("load-state"),
                  )}
                >
                  {loadingCloudState ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" />
                  )}
                  <span className="truncate">
                    {isRigorousMode
                      ? "Load bloqueado"
                      : loadingCloudState
                        ? "Baixando state…"
                        : "Carregar State"}
                  </span>
                </Button>
              </div>

              <Button
                type="button"
                variant="console"
                data-pause-item="restart"
                data-gamepad-focused={pauseFocusId === "restart" ? "true" : undefined}
                onClick={handleRestart}
                className={cn("h-10 w-full justify-start", pauseRingClass("restart"))}
              >
                <RotateCcw className="h-4 w-4" />
                Reiniciar jogo
              </Button>

              <Button
                type="button"
                variant="console"
                disabled={isRigorousMode}
                data-testid="pause-turbo-btn"
                data-pause-item="turbo"
                data-gamepad-focused={pauseFocusId === "turbo" ? "true" : undefined}
                title={
                  isRigorousMode
                    ? "Turbo bloqueado no Modo Rigoroso"
                    : "Configurar atalho do Turbo (segurar para acelerar)"
                }
                onClick={() => handleOpenControlsModal("system", "sys_fast_forward")}
                className={cn("h-10 w-full justify-between", pauseRingClass("turbo"))}
              >
                <span className="inline-flex items-center gap-2">
                  <Zap className="h-4 w-4" />
                  Atalho do Turbo (Segurar)
                </span>
                <span className="truncate text-[11px] font-semibold tracking-wider opacity-85 tabular-nums">
                  {isRigorousMode
                    ? "Bloqueado"
                    : [
                        turboKeyboardCode ? formatKeyboardCodeLabel(turboKeyboardCode) : null,
                        turboGamepadToken
                          ? formatGamepadInputLabel(
                              turboGamepadToken,
                              controllerProfiles.labelStyle,
                              connectedGamepadId,
                            )
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Não definido"}
                </span>
              </Button>

              {/* Volume & Mute */}
              <div
                data-pause-item="volume"
                data-gamepad-focused={pauseFocusId === "volume" ? "true" : undefined}
                className={cn(
                  "rounded-xl border border-white/10 bg-black/35 p-3 transition-shadow",
                  pauseFocusId === "volume" && "border-brand/80",
                  pauseRingClass("volume"),
                )}
              >
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-white/85">
                  <span>Volume do jogo</span>
                  <span className="tabular-nums text-brand">
                    {effectiveMuted ? "Mudo" : `${effectiveVolume}%`}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    aria-label={effectiveMuted ? "Ativar som" : "Silenciar"}
                    data-testid="pause-mute-btn"
                    onClick={handleToggleMute}
                    className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-black/50 text-white/85 transition-colors hover:border-brand/60 hover:text-white"
                  >
                    {effectiveMuted ? (
                      <VolumeX className="h-4 w-4 text-rose-300" />
                    ) : (
                      <Volume2 className="h-4 w-4 text-brand" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    aria-label="Volume do jogo"
                    data-testid="pause-volume-slider"
                    value={effectiveMuted ? 0 : effectiveVolume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-[var(--brand)]"
                  />
                </div>
              </div>

              {/* Quick Aspect Ratio & Shader Filter */}
              <div className="grid gap-2.5 rounded-xl border border-white/10 bg-black/35 p-3">
                <div
                  data-pause-item="aspect"
                  data-gamepad-focused={pauseFocusId === "aspect" ? "true" : undefined}
                  className={cn(
                    "rounded-lg p-1 transition-shadow",
                    pauseFocusId === "aspect" && "bg-brand/10",
                    pauseRingClass("aspect"),
                  )}
                >
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                    Proporção
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "4:3", label: "Original 4:3", testId: "pause-aspect-4-3" },
                        { value: "16:9", label: "16:9", testId: "pause-aspect-16-9" },
                        { value: "stretch", label: "Tela cheia", testId: "pause-aspect-stretch" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={opt.testId}
                        aria-pressed={effectiveAspectRatio === opt.value}
                        onClick={() => handleAspectChange(opt.value)}
                        className={cn(
                          "cursor-pointer rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors",
                          effectiveAspectRatio === opt.value
                            ? "border-brand bg-brand/25 text-white"
                            : "border-white/10 bg-black/40 text-white/70 hover:border-white/25 hover:text-white",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  data-pause-item="filter"
                  data-gamepad-focused={pauseFocusId === "filter" ? "true" : undefined}
                  className={cn(
                    "rounded-lg p-1 transition-shadow",
                    pauseFocusId === "filter" && "bg-brand/10",
                    pauseRingClass("filter"),
                  )}
                >
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                    Filtro visual
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "sharp", label: "Nítido", testId: "pause-filter-sharp" },
                        { value: "bilinear", label: "Suave", testId: "pause-filter-bilinear" },
                        { value: "crt", label: "CRT", testId: "pause-filter-crt" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={opt.testId}
                        aria-pressed={effectiveShaderFilter === opt.value}
                        onClick={() => handleShaderChange(opt.value)}
                        className={cn(
                          "cursor-pointer rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors",
                          effectiveShaderFilter === opt.value
                            ? "border-brand bg-brand/25 text-white"
                            : "border-white/10 bg-black/40 text-white/70 hover:border-white/25 hover:text-white",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Mobile Touch Controls Toggle */}
              <Button
                type="button"
                variant="console"
                data-testid="pause-touch-controls-btn"
                data-pause-item="touch-controls"
                data-gamepad-focused={pauseFocusId === "touch-controls" ? "true" : undefined}
                aria-pressed={effectiveTouchControls}
                onClick={handleToggleTouchControls}
                className={cn(
                  "h-10 w-full justify-between px-3 text-xs sm:text-sm",
                  effectiveTouchControls && "border-brand/60 bg-brand/15 text-white",
                  pauseRingClass("touch-controls"),
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <Gamepad2 className="h-4 w-4 shrink-0 text-brand" />
                  <span>Controles na tela (Toque)</span>
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                    effectiveTouchControls
                      ? "bg-brand text-brand-foreground"
                      : "bg-white/10 text-white/60",
                  )}
                >
                  {effectiveTouchControls ? "Ativo" : "Oculto"}
                </span>
              </Button>

              {/* Speedrun, Controls & Fullscreen */}
              <Button
                type="button"
                variant="console"
                data-testid="pause-open-speedrun-btn"
                data-pause-item="speedrun"
                data-gamepad-focused={pauseFocusId === "speedrun" ? "true" : undefined}
                onClick={handleOpenSpeedrunModal}
                className={cn(
                  "h-10 w-full justify-start px-3 text-xs sm:text-sm",
                  pauseRingClass("speedrun"),
                )}
              >
                <Timer className="h-4 w-4 shrink-0 text-brand" />
                <span>
                  Configurar Speedrun{" "}
                  {speedrunMode === "rigorous"
                    ? "(Modo Rigoroso)"
                    : speedrunMode === "free"
                      ? "(Modo Livre)"
                      : ""}
                </span>
              </Button>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.35fr_1fr]">
                <Button
                  type="button"
                  variant="console"
                  data-testid="pause-open-controls-btn"
                  data-pause-item="controls"
                  data-gamepad-focused={pauseFocusId === "controls" ? "true" : undefined}
                  onClick={() => handleOpenControlsModal("console", null)}
                  className={cn(
                    "h-10 justify-start px-3 text-xs sm:text-sm",
                    pauseRingClass("controls"),
                  )}
                >
                  <Gamepad2 className="h-4 w-4 shrink-0" />
                  <span>Controles deste console</span>
                </Button>

                <Button
                  type="button"
                  variant="console"
                  data-testid="pause-fullscreen-btn"
                  data-pause-item="fullscreen"
                  data-gamepad-focused={pauseFocusId === "fullscreen" ? "true" : undefined}
                  onClick={toggleFullscreen}
                  className={cn(
                    "h-10 justify-start px-3 text-xs sm:text-sm",
                    pauseRingClass("fullscreen"),
                  )}
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <Maximize2 className="h-4 w-4 shrink-0" />
                  )}
                  <span>{isFullscreen ? "Sair Tela Cheia" : "Tela Cheia"}</span>
                </Button>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="lg"
                data-pause-item="exit"
                data-gamepad-focused={pauseFocusId === "exit" ? "true" : undefined}
                onClick={handleExitPlayer}
                className={cn(
                  "mt-1 w-full justify-start text-rose-300 hover:bg-rose-500/15 hover:text-rose-200",
                  pauseRingClass("exit"),
                )}
              >
                <Power className="h-4 w-4" />
                Sair para o catálogo
              </Button>
            </div>

            <p className="mt-3 text-center text-[10px] tracking-wide text-white/45">
              ↑↓ Navegar · ←→ Ajustar · A Selecionar · B Retomar
            </p>
          </div>
        </div>
      )}

      <ControllerConfigModal
        open={controlsModalOpen}
        onOpenChange={setControlsModalOpen}
        initialSystemId={system.id}
        initialSlotFilter={controlsInitialFilter}
        initialControlId={controlsInitialControlId ?? undefined}
        showConsolePicker={false}
        showHubNav={false}
        disableHomeNavigation
        style={consoleStyle(system)}
      />

      <SpeedrunSetupModal
        open={speedrunModalOpen}
        onOpenChange={setSpeedrunModalOpen}
        gameTitle={game.title}
        speedrunData={effectiveSpeedrunData}
        speedrunConfig={speedrunConfig}
        activeRunInProgress={speedrunPhase === "running" || speedrunPhase === "paused"}
        activeRunMode={speedrunMode}
        onSaveGameSpeedrun={handleSaveSpeedrunSetup}
        onUpdateSpeedrunConfig={(patch) => preferences.updateSpeedrunConfig?.(patch)}
      />
    </div>
  );
}
