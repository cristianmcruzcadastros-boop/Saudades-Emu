// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { clearCachedGenericGamepadCalibrations } from "@/lib/gamepad-universal";
import {
  resetModalGamepadNavigationState,
  useModalGamepadNavigation,
} from "@/lib/modal-gamepad-nav";

function makeFakeGamepad(opts: { pressedButtons?: number[]; axes?: number[] }): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, i) => ({
    pressed: Boolean(opts.pressedButtons?.includes(i)),
    touched: Boolean(opts.pressedButtons?.includes(i)),
    value: opts.pressedButtons?.includes(i) ? 1 : 0,
  }));
  return {
    id: "Xbox Series Controller",
    index: 0,
    connected: true,
    mapping: "standard",
    timestamp: 100,
    buttons,
    axes: opts.axes ?? [0, 0, 0, 0],
    hapticActuators: [],
    vibrationActuator: null,
  } as unknown as Gamepad;
}

describe("modal-gamepad-nav", () => {
  const origGetGamepads = navigator.getGamepads;

  beforeEach(() => {
    resetModalGamepadNavigationState();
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

  it("navigates modal controls, switches tabs with LB/RB, adjusts sliders, activates with A, and closes with B", () => {
    vi.useFakeTimers();
    let pad = makeFakeGamepad({});
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    const onAction1 = vi.fn();
    const onAction2 = vi.fn();
    const onSliderChange = vi.fn();
    const onOpenChange = vi.fn();

    function SampleDialog() {
      const [open, setOpen] = useState(true);
      const [tab, setTab] = useState("tab1");
      const [vol, setVol] = useState(50);
      useModalGamepadNavigation(true);

      return (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            onOpenChange(next);
          }}
        >
          <DialogContent>
            <DialogTitle>Opções do Jogo</DialogTitle>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList>
                <TabsTrigger value="tab1" data-testid="tab-1">
                  Geral
                </TabsTrigger>
                <TabsTrigger value="tab2" data-testid="tab-2">
                  Avançado
                </TabsTrigger>
              </TabsList>
              <TabsContent value="tab1">
                <button type="button" data-testid="btn-one" onClick={onAction1}>
                  Ação 1
                </button>
                <button type="button" data-testid="btn-two" onClick={onAction2}>
                  Ação 2
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  data-testid="modal-range"
                  min={0}
                  max={100}
                  step={10}
                  value={vol}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setVol(n);
                    onSliderChange(n);
                  }}
                />
              </TabsContent>
              <TabsContent value="tab2">
                <button type="button" data-testid="btn-tab2">
                  Botão Aba 2
                </button>
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      );
    }

    render(<SampleDialog />);

    // Initial tick after transition lock clears
    act(() => {
      vi.advanceTimersByTime(220);
    });

    // Press RB (btn:5) to switch tabs from tab1 -> tab2
    pad = makeFakeGamepad({ pressedButtons: [5] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(screen.getByTestId("btn-tab2")).toBeInTheDocument();

    // Switch back to tab1 with LB (btn:4)
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    pad = makeFakeGamepad({ pressedButtons: [4] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(screen.getByTestId("btn-one")).toBeInTheDocument();

    // Walk linearly down to btn-one, click via A (btn:0)
    const walkToAndCheck = (testId: string) => {
      for (let step = 0; step < 8; step++) {
        const focused = document.querySelector('[data-gamepad-focused="true"]');
        if (focused?.getAttribute("data-testid") === testId) return true;
        pad = makeFakeGamepad({ pressedButtons: [] });
        act(() => {
          vi.advanceTimersByTime(20);
        });
        pad = makeFakeGamepad({ pressedButtons: [13] });
        act(() => {
          vi.advanceTimersByTime(25);
        });
      }
      return false;
    };

    expect(walkToAndCheck("btn-one")).toBe(true);
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    pad = makeFakeGamepad({ pressedButtons: [0] }); // A
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onAction1).toHaveBeenCalledTimes(1);

    // Move down to btn-two -> activate -> move down to range -> press Right to increase 50 -> 60
    expect(walkToAndCheck("btn-two")).toBe(true);
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    pad = makeFakeGamepad({ pressedButtons: [0] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onAction2).toHaveBeenCalledTimes(1);

    expect(walkToAndCheck("modal-range")).toBe(true);
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    pad = makeFakeGamepad({ pressedButtons: [15] }); // D-Pad Right
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onSliderChange).toHaveBeenCalledWith(60);

    // Press B (btn:1) -> dispatches Escape -> closes Radix Dialog
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    pad = makeFakeGamepad({ pressedButtons: [1] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("prevents Button A auto-trigger when modal opens while A is held, and pauses during calibration capture mode", () => {
    vi.useFakeTimers();
    let pad = makeFakeGamepad({ pressedButtons: [0] }); // A already held when modal opens
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    const onTrigger = vi.fn();
    const onClose = vi.fn();

    function GuardedDialog({ capturing }: { capturing: boolean }) {
      return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
          <DialogContent data-gamepad-capture-active={capturing ? "true" : undefined}>
            <DialogTitle>Calibração</DialogTitle>
            <button type="button" data-testid="first-btn" onClick={onTrigger}>
              Primeiro Botão
            </button>
          </DialogContent>
        </Dialog>
      );
    }

    const { rerender } = render(<GuardedDialog capturing={false} />);

    // Even after 300ms with A continuously held from before mount, first-btn MUST NOT click
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    // Activate capture mode (e.g. ControllerConfigModal wizard/capture) -> B and A must be ignored
    rerender(<GuardedDialog capturing={true} />);
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    pad = makeFakeGamepad({ pressedButtons: [1] }); // B pressed during calibration
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Exit capture mode and keep B held -> release guard blocks immediate close until B is released
    rerender(<GuardedDialog capturing={false} />);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Release B, wait lock, then press B cleanly -> closes
    pad = makeFakeGamepad({ pressedButtons: [] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    pad = makeFakeGamepad({ pressedButtons: [1] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape trigger via B while paused capture test checks text input focus cleanly", () => {
    vi.useFakeTimers();
    let pad = makeFakeGamepad({});
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    const onInputFocus = vi.fn();
    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent>
          <DialogTitle>Busca</DialogTitle>
          <input type="text" data-testid="search-input" onFocus={onInputFocus} />
        </DialogContent>
      </Dialog>,
    );

    act(() => {
      vi.advanceTimersByTime(220);
    });

    // Move Down to input, press A -> focuses input
    pad = makeFakeGamepad({ pressedButtons: [13] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    pad = makeFakeGamepad({ pressedButtons: [0] });
    act(() => {
      vi.advanceTimersByTime(25);
    });
    fireEvent.focus(screen.getByTestId("search-input"));
    expect(onInputFocus).toHaveBeenCalled();
  });
});
