import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetUseControlsNavigationState, useControls, useInputDevice } from "@/hooks/use-controls";
import { clearCachedGenericGamepadCalibrations } from "@/lib/gamepad-universal";

function TestHarness({ onConfirm }: { onConfirm: () => void }) {
  const device = useInputDevice(true);
  useControls({ confirm: onConfirm }, true);
  return <div data-testid="mode">{device.inputMode}</div>;
}

function makeFakeGamepad(opts: {
  id?: string;
  index?: number;
  mapping?: GamepadMappingType;
  pressedButtons?: number[];
  axes?: number[];
}): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, i) => ({
    pressed: Boolean(opts.pressedButtons?.includes(i)),
    touched: Boolean(opts.pressedButtons?.includes(i)),
    value: opts.pressedButtons?.includes(i) ? 1 : 0,
  }));
  return {
    id: opts.id ?? "Xbox Controller",
    index: opts.index ?? 0,
    connected: true,
    mapping: opts.mapping ?? "standard",
    timestamp: 100,
    buttons,
    axes: opts.axes ?? [0, 0, 0, 0],
    hapticActuators: [],
    vibrationActuator: null,
  } as unknown as Gamepad;
}

describe("use-controls", () => {
  const origGetGamepads = navigator.getGamepads;

  beforeEach(() => {
    resetUseControlsNavigationState();
    clearCachedGenericGamepadCalibrations();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: origGetGamepads,
    });
  });

  it("ignores synthetic keydown and keyup events with undefined key without throwing", () => {
    const onConfirm = vi.fn();
    render(<TestHarness onConfirm={onConfirm} />);

    expect(() => {
      act(() => {
        const downEv = new Event("keydown", { bubbles: true });
        const upEv = new Event("keyup", { bubbles: true });
        window.dispatchEvent(downEv);
        window.dispatchEvent(upEv);
      });
    }).not.toThrow();

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("prevents Button A bleed across screen transition until released and transition lock clears", () => {
    vi.useFakeTimers();

    let pad = makeFakeGamepad({ pressedButtons: [] });
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    const onScreenAConfirm = vi.fn();
    const onScreenBConfirm = vi.fn();

    function ScreenA({ onGo }: { onGo: () => void }) {
      useControls({
        confirm: () => {
          onScreenAConfirm();
          onGo();
        },
      });
      return <div data-testid="screen-a" />;
    }

    function ScreenB() {
      useControls({ confirm: onScreenBConfirm });
      return <div data-testid="screen-b" />;
    }

    function AppFlow() {
      const [screenName, setScreenName] = useState<"a" | "b">("a");
      return screenName === "a" ? <ScreenA onGo={() => setScreenName("b")} /> : <ScreenB />;
    }

    render(<AppFlow />);
    expect(screen.getByTestId("screen-a")).toBeInTheDocument();

    // Baseline frame + clear ScreenA's initial 200ms mount transition lock
    act(() => {
      vi.advanceTimersByTime(220);
    });

    // User presses Button A on Screen A and KEEPS holding it while Screen B mounts
    pad = makeFakeGamepad({ pressedButtons: [0] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onScreenAConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("screen-b")).toBeInTheDocument();
    expect(onScreenBConfirm).not.toHaveBeenCalled();

    // Even after waiting > 300ms while A stays continuously held, Screen B MUST NOT fire confirm
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onScreenBConfirm).not.toHaveBeenCalled();

    // Releasing A clears the release guard
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(30);
    });
    expect(onScreenBConfirm).not.toHaveBeenCalled();

    // Pressing A cleanly on Screen B now fires confirm once
    pad = makeFakeGamepad({ pressedButtons: [0] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onScreenBConfirm).toHaveBeenCalledTimes(1);
  });

  it("prevents held Enter key bleed across screen mount transitions", () => {
    vi.useFakeTimers();

    const onScreenAConfirm = vi.fn();
    const onScreenBConfirm = vi.fn();

    function ScreenA({ onGo }: { onGo: () => void }) {
      useControls({
        confirm: () => {
          onScreenAConfirm();
          onGo();
        },
      });
      return <div data-testid="screen-a" />;
    }

    function ScreenB() {
      useControls({ confirm: onScreenBConfirm });
      return <div data-testid="screen-b" />;
    }

    function AppFlow() {
      const [screenName, setScreenName] = useState<"a" | "b">("a");
      return screenName === "a" ? <ScreenA onGo={() => setScreenName("b")} /> : <ScreenB />;
    }

    render(<AppFlow />);

    // Press Enter on Screen A without sending keyup yet
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onScreenAConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("screen-b")).toBeInTheDocument();
    expect(onScreenBConfirm).not.toHaveBeenCalled();

    // Even a rapid repeated Enter keydown before keyup must not fire Screen B confirm
    act(() => {
      vi.advanceTimersByTime(50);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onScreenBConfirm).not.toHaveBeenCalled();

    // Release Enter and clear 200ms transition lock, then press Enter again
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
      vi.advanceTimersByTime(220);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onScreenBConfirm).toHaveBeenCalledTimes(1);
  });

  it("ignores resting -1/+1 triggers and decodes DirectInput POV Hat axes[9] in useControls", () => {
    vi.useFakeTimers();

    // Non-standard USB pad with resting trigger axis[5] = -1, axis[6] = +1, and POV Hat neutral 3.2857 on axis[9]
    let pad = makeFakeGamepad({
      id: "Generic USB Joypad",
      index: 2,
      mapping: "",
      pressedButtons: [],
      axes: [0, 0, 0, 0, 0, -1, 1, 0, 0, 3.2857],
    });
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [null, null, pad],
    });

    const onUp = vi.fn();
    const onLeft = vi.fn();
    const onRight = vi.fn();

    function NavProbe() {
      useControls({ up: onUp, left: onLeft, right: onRight });
      return null;
    }

    render(<NavProbe />);

    // Baseline frame: resting -1/+1 axes must NOT trigger up/left/right
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onUp).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();
    expect(onRight).not.toHaveBeenCalled();

    // POV Hat pushed UP (-1 on axes[9])
    pad = makeFakeGamepad({
      id: "Generic USB Joypad",
      index: 2,
      mapping: "",
      pressedButtons: [],
      axes: [0, 0, 0, 0, 0, -1, 1, 0, 0, -1],
    });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onUp).toHaveBeenCalledTimes(1);
  });

  it("does not trigger re-renders across idle frames when gamepad state is unchanged", () => {
    vi.useFakeTimers();

    const pad = makeFakeGamepad({ pressedButtons: [], axes: [0, 0, 0, 0] });
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    let renders = 0;
    function RenderCounter() {
      const device = useInputDevice(true);
      renders += 1;
      return <div data-testid="btns">{device.pressedButtons.join(",")}</div>;
    }

    render(<RenderCounter />);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    const baselineRenders = renders;

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(renders).toBe(baselineRenders);
  });

  it("suspends rAF when no gamepad is connected and wakes on gamepadconnected / stops on gamepaddisconnected", () => {
    vi.useFakeTimers();

    let pads: (Gamepad | null)[] = [];
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => pads,
    });

    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const onConfirm = vi.fn();

    function IdleProbe() {
      useInputDevice(true);
      useControls({ confirm: onConfirm }, true);
      return null;
    }

    render(<IdleProbe />);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(rafSpy).not.toHaveBeenCalled();

    // Connect a gamepad -> wakes polling immediately
    const connectedPad = makeFakeGamepad({ pressedButtons: [] });
    pads = [connectedPad];
    act(() => {
      window.dispatchEvent(new Event("gamepadconnected"));
      vi.advanceTimersByTime(60);
    });
    expect(rafSpy.mock.calls.length).toBeGreaterThan(0);

    // Disconnect gamepad -> suspends polling
    pads = [];
    act(() => {
      window.dispatchEvent(new Event("gamepaddisconnected"));
    });
    const callsAfterDisconnect = rafSpy.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(rafSpy.mock.calls.length).toBe(callsAfterDisconnect);

    rafSpy.mockRestore();
  });
});
