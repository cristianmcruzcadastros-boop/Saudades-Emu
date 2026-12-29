import { useEffect } from "react";

import { extractNavigationActionsFromGamepad, type ControlAction } from "@/hooks/use-controls";
import {
  AxisHysteresisTracker,
  captureGamepadBaseline,
  getCachedGenericGamepadCalibrations,
  type GamepadBaselineSnapshot,
} from "@/lib/gamepad-universal";

const REPEATABLE = new Set<ControlAction>(["left", "right", "up", "down"]);
const MODAL_TRANSITION_LOCK_MS = 200;

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  '[role="tab"]:not([disabled])',
  '[role="option"]:not([disabled])',
  '[role="radio"]:not([disabled])',
  '[role="checkbox"]:not([disabled])',
  '[role="switch"]:not([disabled])',
  'input:not([type="hidden"]):not([disabled])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(", ");

function isHiddenByCss(
  el: HTMLElement,
  styleCache?: WeakMap<HTMLElement, CSSStyleDeclaration>,
): boolean {
  if (el.hidden) return true;
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.getAttribute("aria-hidden") === "true") return true;
    let cs = styleCache?.get(cur);
    if (!cs) {
      cs = window.getComputedStyle(cur);
      styleCache?.set(cur, cs);
    }
    if (cs.display === "none" || cs.visibility === "hidden") return true;
    cur = cur.parentElement;
  }
  return false;
}

function getNumericZIndex(el: HTMLElement): number {
  const z = Number.parseInt(window.getComputedStyle(el).zIndex || "0", 10);
  return Number.isFinite(z) ? z : 0;
}

export function getTopmostNavigableModal(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const rawDialogs = document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [role="alertdialog"]',
  );
  if (rawDialogs.length === 0) return null;

  const styleCache = new WeakMap<HTMLElement, CSSStyleDeclaration>();
  const dialogs = Array.from(rawDialogs).filter((el) => !isHiddenByCss(el, styleCache));

  if (dialogs.length === 0) return null;

  let best: HTMLElement = dialogs[dialogs.length - 1]!;
  let bestZ = dialogs.length > 1 ? getNumericZIndex(best) : 0;

  for (let i = 0; i < dialogs.length - 1; i++) {
    const candidate = dialogs[i]!;
    const z = getNumericZIndex(candidate);
    if (z > bestZ) {
      best = candidate;
      bestZ = z;
    }
  }

  if (
    best.hasAttribute("data-gamepad-nav-ignore") ||
    best.getAttribute("data-gamepad-capture-active") === "true"
  ) {
    return null;
  }

  return best;
}

export function getModalFocusables(modal: HTMLElement): HTMLElement[] {
  const styleCache = new WeakMap<HTMLElement, CSSStyleDeclaration>();
  const raw = Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !isHiddenByCss(el, styleCache),
  );
  if (raw.length === 0) return [];

  const rects = raw.map((el) => el.getBoundingClientRect());
  const hasRealLayout = rects.some((r) => r.width > 0 || r.height > 0);
  if (!hasRealLayout) return raw;

  return raw.filter((_, idx) => {
    const r = rects[idx]!;
    return r.width > 0 && r.height > 0;
  });
}

function clearModalFocusHighlight(scope?: HTMLElement | null) {
  if (typeof document === "undefined") return;
  const root = scope ?? document;
  const prev = root.querySelectorAll<HTMLElement>('[data-gamepad-focused="true"]');
  for (const el of prev) {
    el.removeAttribute("data-gamepad-focused");
  }
}

function applyModalFocusHighlight(modal: HTMLElement, target: HTMLElement, skipDomFocus = false) {
  clearModalFocusHighlight(document.body);
  target.setAttribute("data-gamepad-focused", "true");
  if (!skipDomFocus) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      try {
        target.focus();
      } catch {
        // Ignore focus failures in synthetic environments
      }
    }
  }
  try {
    target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  } catch {
    // Ignore jsdom missing scrollIntoView
  }
}

function pickNextSpatialElement(
  focusables: HTMLElement[],
  current: HTMLElement | null,
  direction: "up" | "down" | "left" | "right",
): HTMLElement | null {
  if (focusables.length === 0) return null;
  const curIdx = current ? focusables.indexOf(current) : -1;
  if (curIdx === -1) {
    return direction === "up" || direction === "left"
      ? focusables[focusables.length - 1]!
      : focusables[0]!;
  }

  const curEl = focusables[curIdx]!;
  const rects = focusables.map((el) => el.getBoundingClientRect());
  const hasRealLayout = rects.some((r) => r.width > 0 || r.height > 0);

  if (hasRealLayout) {
    const curRect = rects[curIdx]!;
    const cx = curRect.left + curRect.width / 2;
    const cy = curRect.top + curRect.height / 2;

    let bestEl: HTMLElement | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let i = 0; i < focusables.length; i++) {
      if (i === curIdx) continue;
      const r = rects[i]!;
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;

      let primary = 0;
      let perp = 0;
      if (direction === "right") {
        if (dx <= 4) continue;
        primary = dx;
        perp = Math.abs(dy);
      } else if (direction === "left") {
        if (dx >= -4) continue;
        primary = -dx;
        perp = Math.abs(dy);
      } else if (direction === "down") {
        if (dy <= 4) continue;
        primary = dy;
        perp = Math.abs(dx);
      } else {
        if (dy >= -4) continue;
        primary = -dy;
        perp = Math.abs(dx);
      }

      const score = primary + perp * 2.2;
      if (score < bestScore) {
        bestScore = score;
        bestEl = focusables[i]!;
      }
    }

    if (bestEl && bestEl !== curEl) {
      return bestEl;
    }
  }

  const step = direction === "up" || direction === "left" ? -1 : 1;
  return focusables[(curIdx + step + focusables.length) % focusables.length]!;
}

function adjustRangeInput(input: HTMLInputElement, deltaSign: -1 | 1) {
  const min = Number(input.min || "0");
  const max = Number(input.max || "100");
  const step = Number(input.step || "5") || 5;
  const cur = Number(input.value || "0");
  const next = Math.max(min, Math.min(max, cur + deltaSign * step));
  if (next === cur) return;

  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (nativeSetter) {
    nativeSetter.call(input, String(next));
  } else {
    input.value = String(next);
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function dispatchEscapeToModal(modal: HTMLElement, focusedEl: HTMLElement | null) {
  const target = focusedEl && modal.contains(focusedEl) ? focusedEl : modal;
  const ev = new KeyboardEvent("keydown", {
    key: "Escape",
    code: "Escape",
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(ev);
}

let refCount = 0;
let stopLoop: (() => void) | null = null;

const navBaselines = new Map<number, GamepadBaselineSnapshot>();
const navHysteresis = new AxisHysteresisTracker();

export function resetModalGamepadNavigationState() {
  navBaselines.clear();
  navHysteresis.clearAll();
  clearModalFocusHighlight();
}

function hasConnectedGamepad(pads: ArrayLike<Gamepad | null> = navigator.getGamepads?.() ?? []) {
  for (let i = 0; i < pads.length; i++) {
    if (pads[i]?.connected) return true;
  }
  return false;
}

function startModalLoop() {
  if (typeof window === "undefined" || stopLoop) return;

  let raf = 0;
  let activeModal: HTMLElement | null = null;
  let focusedEl: HTMLElement | null = null;
  let modalActivatedAt = 0;
  let wasCaptureBlocked = false;
  const held = new Map<ControlAction, number>();
  const requireRelease = new Set<ControlAction>();

  const clearDisconnectedState = () => {
    if (navBaselines.size > 0) {
      navBaselines.clear();
      navHysteresis.clearAll();
    }
    if (held.size > 0 || requireRelease.size > 0) {
      held.clear();
      requireRelease.clear();
    }
    if (activeModal) {
      clearModalFocusHighlight(activeModal);
      activeModal = null;
      focusedEl = null;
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
    const now =
      typeof rafNow === "number" && Number.isFinite(rafNow)
        ? rafNow
        : typeof performance !== "undefined"
          ? performance.now()
          : Date.now();

    const pads = navigator.getGamepads?.() ?? [];
    if (!hasConnectedGamepad(pads)) {
      clearDisconnectedState();
      // Suspend rAF until a gamepad connects.
      return;
    }

    const calibrations = getCachedGenericGamepadCalibrations();
    const pressed = new Set<ControlAction>();
    const activeIndices = new Set<number>();

    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      activeIndices.add(pad.index);

      let baseline = navBaselines.get(pad.index);
      if (
        !baseline ||
        baseline.padId !== pad.id ||
        baseline.axes.length !== (pad.axes?.length ?? 0)
      ) {
        if (baseline) navHysteresis.clearPad(`${pad.index}:${baseline.padId}`);
        baseline = captureGamepadBaseline(pad);
        navBaselines.set(pad.index, baseline);
      }

      const padActions = extractNavigationActionsFromGamepad(
        pad,
        baseline,
        calibrations[pad.id],
        navHysteresis,
      );
      for (const act of padActions) pressed.add(act);
    }

    for (const [idx, base] of [...navBaselines.entries()]) {
      if (!activeIndices.has(idx)) {
        navHysteresis.clearPad(`${idx}:${base.padId}`);
        navBaselines.delete(idx);
      }
    }

    const rawCaptureBlocked = Boolean(
      document.querySelector('[data-gamepad-capture-active="true"]'),
    );
    const modal = rawCaptureBlocked ? null : getTopmostNavigableModal();

    if (!modal || rawCaptureBlocked) {
      if (activeModal) {
        clearModalFocusHighlight(activeModal);
        activeModal = null;
        focusedEl = null;
      }
      if (rawCaptureBlocked) {
        wasCaptureBlocked = true;
      }
      for (const act of pressed) {
        if (!REPEATABLE.has(act)) {
          requireRelease.add(act);
          held.set(act, Number.POSITIVE_INFINITY);
        }
      }
      for (const act of [...held.keys()]) {
        if (!pressed.has(act)) {
          held.delete(act);
          requireRelease.delete(act);
        }
      }
      raf = requestAnimationFrame(poll);
      return;
    }

    if (modal !== activeModal || wasCaptureBlocked) {
      if (activeModal && activeModal !== modal) {
        clearModalFocusHighlight(activeModal);
      }
      activeModal = modal;
      wasCaptureBlocked = false;
      modalActivatedAt = now;
      focusedEl =
        document.activeElement instanceof HTMLElement && modal.contains(document.activeElement)
          ? document.activeElement
          : null;

      for (const act of pressed) {
        if (!REPEATABLE.has(act)) {
          requireRelease.add(act);
          held.set(act, Number.POSITIVE_INFINITY);
        }
      }
    }

    if (pressed.size === 0 && held.size === 0) {
      raf = requestAnimationFrame(poll);
      return;
    }

    const focusables = getModalFocusables(modal);
    if (focusedEl && !focusables.includes(focusedEl)) {
      focusedEl = focusables[0] ?? null;
    }

    const handleAction = (action: ControlAction) => {
      if (action === "back") {
        dispatchEscapeToModal(modal, focusedEl);
        return;
      }

      if (action === "lb" || action === "rb") {
        const styleCache = new WeakMap<HTMLElement, CSSStyleDeclaration>();
        const tabs = Array.from(
          modal.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])'),
        ).filter((t) => !isHiddenByCss(t, styleCache));
        if (tabs.length > 1) {
          const curTabIdx = Math.max(
            0,
            tabs.findIndex((t) => t.getAttribute("aria-selected") === "true"),
          );
          const delta = action === "lb" ? -1 : 1;
          const nextTab = tabs[(curTabIdx + delta + tabs.length) % tabs.length]!;
          focusedEl = nextTab;
          applyModalFocusHighlight(modal, nextTab, false);
          nextTab.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
          );
          nextTab.click();
          return;
        }
        const activeEl = document.activeElement;
        const typingInField =
          activeEl instanceof HTMLElement &&
          (activeEl.isContentEditable ||
            ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName));
        if (!typingInField) {
          const navSelector =
            action === "lb" ? '[data-testid="hub-prev-btn"]' : '[data-testid="hub-next-btn"]';
          const navBtn = modal.querySelector<HTMLElement>(navSelector);
          if (navBtn && !isHiddenByCss(navBtn, styleCache)) {
            navBtn.click();
          }
        }
        return;
      }

      if (
        (action === "left" || action === "right") &&
        focusedEl instanceof HTMLInputElement &&
        focusedEl.type === "range"
      ) {
        adjustRangeInput(focusedEl, action === "left" ? -1 : 1);
        return;
      }

      if (action === "up" || action === "down" || action === "left" || action === "right") {
        const nextEl = pickNextSpatialElement(focusables, focusedEl, action);
        if (nextEl) {
          focusedEl = nextEl;
          applyModalFocusHighlight(modal, nextEl, nextEl.getAttribute("role") === "tab");
        }
        return;
      }

      if (action === "confirm") {
        const target =
          focusedEl && focusables.includes(focusedEl) ? focusedEl : (focusables[0] ?? null);
        if (!target) return;
        focusedEl = target;
        applyModalFocusHighlight(modal, target);
        if (
          target instanceof HTMLInputElement &&
          !["checkbox", "radio", "button", "submit", "reset", "range"].includes(target.type)
        ) {
          target.focus();
          return;
        }
        if (target.getAttribute("role") === "tab") {
          target.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
          );
        }
        target.click();
      }
    };

    for (const action of pressed) {
      if (!REPEATABLE.has(action) && requireRelease.has(action)) {
        held.set(action, Number.POSITIVE_INFINITY);
        continue;
      }

      if (
        (action === "confirm" || action === "back") &&
        now - modalActivatedAt < MODAL_TRANSITION_LOCK_MS
      ) {
        if (!held.has(action)) {
          requireRelease.add(action);
          held.set(action, Number.POSITIVE_INFINITY);
        }
        continue;
      }

      const nextAt = held.get(action);
      if (nextAt === undefined) {
        handleAction(action);
        held.set(action, REPEATABLE.has(action) ? now + 360 : Number.POSITIVE_INFINITY);
      } else if (REPEATABLE.has(action) && now >= nextAt) {
        handleAction(action);
        held.set(action, now + 115);
      }
    }

    for (const action of [...held.keys()]) {
      if (!pressed.has(action)) {
        held.delete(action);
        requireRelease.delete(action);
      }
    }

    raf = requestAnimationFrame(poll);
  };

  const ensurePolling = () => {
    if (raf === 0 && hasConnectedGamepad()) {
      raf = requestAnimationFrame(poll);
    }
  };

  const onGamepadConnected = () => ensurePolling();
  const onGamepadDisconnected = () => {
    if (!hasConnectedGamepad()) {
      stopPolling();
      clearDisconnectedState();
    }
  };

  window.addEventListener("gamepadconnected", onGamepadConnected);
  window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
  ensurePolling();

  stopLoop = () => {
    window.removeEventListener("gamepadconnected", onGamepadConnected);
    window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
    stopPolling();
    clearModalFocusHighlight();
    stopLoop = null;
  };
}

export function useModalGamepadNavigation(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    refCount += 1;
    if (refCount === 1) {
      startModalLoop();
    }
    return () => {
      refCount = Math.max(0, refCount - 1);
      if (refCount === 0 && stopLoop) {
        stopLoop();
      }
    };
  }, [enabled]);
}
