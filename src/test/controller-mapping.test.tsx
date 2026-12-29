import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDeviceSnapshot, mockControllerPrefsState } = vi.hoisted(() => ({
  mockDeviceSnapshot: {
    inputMode: "keyboard" as "keyboard" | "gamepad",
    gamepads: [] as Array<{
      index: number;
      id: string;
      mapping: string;
      buttonsCount: number;
      axesCount: number;
      displayName?: string;
      brand?: "xbox" | "playstation" | "nintendo" | "generic";
      isStandard?: boolean;
    }>,
    pressedButtons: [] as number[],
    pressedKeys: [] as string[],
    axes: [0, 0] as [number, number],
    allAxes: [0, 0, 0, 0] as [number, number, number, number],
  },
  mockControllerPrefsState: {
    profiles: {
      version: 1 as const,
      labelStyle: "auto" as "auto" | "xbox" | "playstation" | "nintendo",
      perSystem: {},
    },
  },
}));

vi.mock("@/hooks/use-controls", async () => {
  const actual =
    await vi.importActual<typeof import("@/hooks/use-controls")>("@/hooks/use-controls");
  return {
    ...actual,
    useInputDevice: () => mockDeviceSnapshot,
  };
});

import { ControllerConfigModal } from "@/components/nexo/ControllerConfigModal";
import {
  CONTROLLER_LAYOUTS,
  SYSTEM_LAYOUT_MAP,
  getControllerLayoutForSystem,
} from "@/data/controller-layouts";
import { SYSTEMS } from "@/data/systems";
import { extractNavigationActionsFromGamepad } from "@/hooks/use-controls";
import {
  CONTROLLER_PROFILES_STORAGE_KEY,
  DEFAULT_CONTROLLER_PROFILES_STATE,
  DEFAULT_TURBO_KEYBOARD_CODE,
  buildEmulatorJsDefaultControls,
  buildEmulatorJsVirtualPadControls,
  copySystemControllerProfile,
  detectGamepadLabelStyle,
  formatGamepadCodeForEmulatorJs,
  formatGamepadInputLabel,
  formatKeyboardCodeForEmulatorJs,
  getDefaultSystemControlSlots,
  hasSmartControllerProfile,
  isReservedGamepadInputForTurbo,
  loadControllerProfilesState,
  mergeControllerProfilesStates,
  resetGlobalShortcuts,
  resetGlobalTurboBinding,
  resetSystemControllerProfile,
  resolveGlobalShortcut,
  resolveGlobalTurboShortcut,
  resolveSystemControllerSlots,
  saveControllerProfilesState,
  updateGlobalShortcutBinding,
  updateGlobalTurboBinding,
  updateSystemControlBinding,
} from "@/lib/controller-mapping";
import {
  AxisHysteresisTracker,
  GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY,
  captureAllGamepadBaselines,
  captureGamepadBaseline,
  decodePovHatAxis,
  formatCleanGamepadName,
  loadGenericGamepadCalibrations,
  pollFirstUniversalGamepadInput,
  saveGenericGamepadCalibrations,
  translateActiveInputsWithCalibration,
} from "@/lib/gamepad-universal";
import { PreferencesProvider } from "@/lib/preferences";

describe("Controller Mapping Engine & 57-Console Layouts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockDeviceSnapshot.inputMode = "keyboard";
    mockDeviceSnapshot.gamepads = [];
    mockDeviceSnapshot.pressedButtons = [];
    mockDeviceSnapshot.pressedKeys = [];
    mockDeviceSnapshot.axes = [0, 0];
    mockDeviceSnapshot.allAxes = [0, 0, 0, 0];
    mockControllerPrefsState.profiles = DEFAULT_CONTROLLER_PROFILES_STATE;
  });

  it("maps every single one of the 57 systems to a smart default profile and a valid visual layout", () => {
    expect(SYSTEMS).toHaveLength(57);

    for (const sys of SYSTEMS) {
      expect(hasSmartControllerProfile(sys.id)).toBe(true);
      expect(SYSTEM_LAYOUT_MAP[sys.id]).toBeDefined();

      const layout = getControllerLayoutForSystem(sys.id);
      expect(CONTROLLER_LAYOUTS[layout.id]).toBeDefined();
      expect(layout.hotspots.length).toBeGreaterThanOrEqual(5);

      expect(layout.customImageUrl).toBeTruthy();
      expect(layout.aspectRatio).toBeGreaterThan(0);

      const slots = getDefaultSystemControlSlots(sys.id);
      const slotIds = new Set(slots.map((s) => s.id));
      for (const spot of layout.hotspots) {
        expect(slotIds.has(spot.controlId)).toBe(true);
      }

      expect(slots.some((s) => s.id === "up")).toBe(true);
      expect(slots.some((s) => s.id === "sys_pause")).toBe(true);
      expect(slots.some((s) => s.id === "sys_save_state")).toBe(true);
      expect(slots.some((s) => s.id === "sys_load_state")).toBe(true);
      expect(slots.some((s) => s.id === "sys_exit")).toBe(true);
      const turboSlot = slots.find((s) => s.id === "sys_fast_forward");
      expect(turboSlot?.defaultKeyboard).toBe("Space");
      expect(turboSlot?.defaultGamepad).toBeNull();
    }

    // Aligned desktop console slot families
    expect(getDefaultSystemControlSlots("vectrex").map((s) => s.id)).toContain("y");
    expect(getDefaultSystemControlSlots("cdi").find((s) => s.id === "x")?.label).toBe(
      "Botão 3 / C",
    );
    expect(getDefaultSystemControlSlots("3do").find((s) => s.id === "start")?.label).toBe(
      "Play / Pause",
    );
    expect(getDefaultSystemControlSlots("jaguar").find((s) => s.id === "select")?.label).toBe(
      "Option",
    );
    expect(getDefaultSystemControlSlots("wii").find((s) => s.id === "l2")?.label).toBe("Nunchuk Z");
    expect(getDefaultSystemControlSlots("wiiu").map((s) => s.id)).toContain("r3");
    expect(getDefaultSystemControlSlots("xbox").find((s) => s.id === "l")?.label).toBe(
      "Botão Branco (LB)",
    );

    // Aligned handheld & arcade slot families
    const vbIds = getDefaultSystemControlSlots("virtualboy").map((s) => s.id);
    expect(vbIds).toContain("rs_up");
    expect(vbIds).toContain("l");
    expect(vbIds).toContain("r");
    expect(vbIds).not.toContain("x");
    expect(vbIds).not.toContain("y");

    const threeDsIds = getDefaultSystemControlSlots("3ds").map((s) => s.id);
    expect(threeDsIds).toContain("ls_up");
    expect(threeDsIds).toContain("l2");
    expect(threeDsIds).toContain("r2");

    expect(getDefaultSystemControlSlots("psvita").map((s) => s.id)).toContain("rs_up");
    expect(getDefaultSystemControlSlots("switch").map((s) => s.id)).toContain("l3");
    expect(getDefaultSystemControlSlots("switch").map((s) => s.id)).toContain("r3");
    expect(getDefaultSystemControlSlots("wonderswan").map((s) => s.id)).toContain("rs_up");
    expect(getDefaultSystemControlSlots("wsc").find((s) => s.id === "up")?.label).toBe(
      "Botão X1 (Cima)",
    );
    expect(getDefaultSystemControlSlots("pokemini").map((s) => s.id)).toContain("c");
    expect(getDefaultSystemControlSlots("gamepocket").map((s) => s.id)).toContain("x");
    expect(getDefaultSystemControlSlots("arcade").map((s) => s.id)).toContain("r2");

    // N64 Z trigger no longer conflicts with Space
    const n64Z = getDefaultSystemControlSlots("n64").find((s) => s.id === "z");
    expect(n64Z?.defaultKeyboard).not.toBe("Space");
  });

  it("shares all 5 global system shortcuts across all 57 consoles, accepts any gamepad button freely, and syncs via cloud merge", () => {
    expect(DEFAULT_TURBO_KEYBOARD_CODE).toBe("Space");
    expect(isReservedGamepadInputForTurbo("btn:16")).toBe(false);
    expect(isReservedGamepadInputForTurbo("btn:5")).toBe(false);

    let state = updateGlobalTurboBinding(DEFAULT_CONTROLLER_PROFILES_STATE, {
      keyboard: "KeyF",
      gamepad: "btn:5",
    });
    expect(resolveGlobalTurboShortcut(state)).toEqual({ keyboard: "KeyF", gamepad: "btn:5" });
    expect(
      resolveSystemControllerSlots("snes", state).find((s) => s.id === "sys_fast_forward"),
    ).toMatchObject({ keyboard: "KeyF", gamepad: "btn:5" });
    expect(
      resolveSystemControllerSlots("ps2", state).find((s) => s.id === "sys_fast_forward"),
    ).toMatchObject({ keyboard: "KeyF", gamepad: "btn:5" });

    // Every sys_* shortcut is shared globally across all consoles and accepts ANY gamepad button (including btn:16)
    state = updateGlobalShortcutBinding(state, "sys_fast_forward", { gamepad: "btn:16" });
    expect(resolveGlobalTurboShortcut(state).gamepad).toBe("btn:16");
    expect(
      resolveSystemControllerSlots("gba", state).find((s) => s.id === "sys_fast_forward")?.gamepad,
    ).toBe("btn:16");

    state = updateGlobalShortcutBinding(state, "sys_save_state", {
      keyboard: "KeyI",
      gamepad: "btn:10",
    });
    state = updateGlobalShortcutBinding(state, "sys_load_state", {
      keyboard: "KeyO",
      gamepad: "btn:11",
    });
    state = updateGlobalShortcutBinding(state, "sys_pause", {
      keyboard: "KeyP",
      gamepad: "btn:8",
    });
    state = updateGlobalShortcutBinding(state, "sys_exit", {
      keyboard: "KeyQ",
      gamepad: "btn:9",
    });

    for (const sysId of ["nes", "snes", "n64", "gba", "ps1", "switch"]) {
      const slots = resolveSystemControllerSlots(sysId, state);
      expect(slots.find((s) => s.id === "sys_save_state")).toMatchObject({
        keyboard: "KeyI",
        gamepad: "btn:10",
      });
      expect(slots.find((s) => s.id === "sys_load_state")).toMatchObject({
        keyboard: "KeyO",
        gamepad: "btn:11",
      });
      expect(slots.find((s) => s.id === "sys_pause")).toMatchObject({
        keyboard: "KeyP",
        gamepad: "btn:8",
      });
      expect(slots.find((s) => s.id === "sys_exit")).toMatchObject({
        keyboard: "KeyQ",
        gamepad: "btn:9",
      });
    }

    // Newer cloud globalShortcuts & globalTurbo merge cleanly
    const merged = mergeControllerProfilesStates(DEFAULT_CONTROLLER_PROFILES_STATE, {
      version: 1,
      labelStyle: "auto",
      perSystem: {},
      globalTurbo: {
        keyboard: "KeyG",
        gamepad: "btn:7",
        updatedAt: "2099-01-01T00:00:00.000Z",
      },
      globalShortcuts: {
        sys_save_state: {
          keyboard: "F6",
          gamepad: "btn:6",
          updatedAt: "2099-01-01T00:00:00.000Z",
        },
      },
    });
    expect(resolveGlobalTurboShortcut(merged)).toEqual({ keyboard: "KeyG", gamepad: "btn:7" });
    expect(resolveGlobalShortcut(merged, "sys_save_state")).toEqual({
      keyboard: "F6",
      gamepad: "btn:6",
    });

    const resetTurbo = resetGlobalTurboBinding(merged);
    expect(resolveGlobalTurboShortcut(resetTurbo)).toEqual({ keyboard: "Space", gamepad: null });

    const resetAll = resetGlobalShortcuts(merged);
    expect(resolveGlobalShortcut(resetAll, "sys_save_state")).toEqual({
      keyboard: "F5",
      gamepad: null,
    });
  });

  it("handles independent per-console inheritance, customization, copy, and single-console reset", () => {
    let state = DEFAULT_CONTROLLER_PROFILES_STATE;

    // Customize SNES A button without affecting Mega Drive or NES
    state = updateSystemControlBinding(state, "snes", "a", { keyboard: "KeyM" });
    state = updateSystemControlBinding(state, "nes", "a", { keyboard: "KeyN" });

    const snesA = resolveSystemControllerSlots("snes", state).find((s) => s.id === "a");
    const nesA = resolveSystemControllerSlots("nes", state).find((s) => s.id === "a");
    const mdA = resolveSystemControllerSlots("megadrive", state).find((s) => s.id === "a");

    expect(snesA?.keyboard).toBe("KeyM");
    expect(snesA?.isCustomized).toBe(true);
    expect(nesA?.keyboard).toBe("KeyN");
    expect(mdA?.isCustomized).toBe(false);

    // Copy SNES profile into Super Nintendo sibling / Game Boy Advance
    state = copySystemControllerProfile(state, "snes", "gba");
    const gbaA = resolveSystemControllerSlots("gba", state).find((s) => s.id === "a");
    expect(gbaA?.keyboard).toBe("KeyM");

    // Reset ONLY SNES; NES and GBA remain customized
    state = resetSystemControllerProfile(state, "snes");
    expect(
      resolveSystemControllerSlots("snes", state).find((s) => s.id === "a")?.isCustomized,
    ).toBe(false);
    expect(resolveSystemControllerSlots("nes", state).find((s) => s.id === "a")?.keyboard).toBe(
      "KeyN",
    );
    expect(resolveSystemControllerSlots("gba", state).find((s) => s.id === "a")?.keyboard).toBe(
      "KeyM",
    );
  });

  it("formats adaptive gamepad labels (Auto/Xbox/PlayStation/Nintendo), persists to localStorage, and merges cloud profiles", () => {
    expect(detectGamepadLabelStyle("DualSense Wireless Controller (Vendor: 054c)")).toBe(
      "playstation",
    );
    expect(detectGamepadLabelStyle("Nintendo Switch Pro Controller (057e)")).toBe("nintendo");
    expect(detectGamepadLabelStyle("Xbox Wireless Controller")).toBe("xbox");

    expect(formatGamepadInputLabel("btn:0", "playstation")).toBe("✕");
    expect(formatGamepadInputLabel("btn:3", "playstation")).toBe("△");
    expect(formatGamepadInputLabel("btn:0", "nintendo")).toBe("B");
    expect(formatGamepadInputLabel("btn:0", "xbox")).toBe("A");
    expect(formatGamepadInputLabel("btn:2", "auto", "Sony DualShock 4 Controller")).toBe("□");

    let local = updateSystemControlBinding(DEFAULT_CONTROLLER_PROFILES_STATE, "snes", "a", {
      keyboard: "KeyP",
    });
    saveControllerProfilesState(local);
    expect(window.localStorage.getItem(CONTROLLER_PROFILES_STORAGE_KEY)).toBeTruthy();
    expect(loadControllerProfilesState().perSystem["snes"]?.bindings.a?.keyboard).toBe("KeyP");

    const newerCloud = {
      version: 1 as const,
      labelStyle: "playstation" as const,
      perSystem: {
        ps1: {
          bindings: { a: { keyboard: "KeyV" } },
          updatedAt: "2099-01-01T00:00:00.000Z",
        },
      },
    };
    local = mergeControllerProfilesStates(local, newerCloud);
    expect(local.perSystem["snes"]?.bindings.a?.keyboard).toBe("KeyP");
    expect(local.perSystem["ps1"]?.bindings.a?.keyboard).toBe("KeyV");
  });

  it("formats EmulatorJS button names using exact 1-indexed face buttons and semantic shoulder/select/start labels", () => {
    expect(formatGamepadCodeForEmulatorJs("btn:0")).toBe("BUTTON_1");
    expect(formatGamepadCodeForEmulatorJs("btn:1")).toBe("BUTTON_2");
    expect(formatGamepadCodeForEmulatorJs("btn:2")).toBe("BUTTON_3");
    expect(formatGamepadCodeForEmulatorJs("btn:3")).toBe("BUTTON_4");
    expect(formatGamepadCodeForEmulatorJs("btn:4")).toBe("LEFT_TOP_SHOULDER");
    expect(formatGamepadCodeForEmulatorJs("btn:5")).toBe("RIGHT_TOP_SHOULDER");
    expect(formatGamepadCodeForEmulatorJs("btn:6")).toBe("LEFT_BOTTOM_SHOULDER");
    expect(formatGamepadCodeForEmulatorJs("btn:7")).toBe("RIGHT_BOTTOM_SHOULDER");
    expect(formatGamepadCodeForEmulatorJs("btn:8")).toBe("SELECT");
    expect(formatGamepadCodeForEmulatorJs("btn:9")).toBe("START");
    expect(formatGamepadCodeForEmulatorJs("btn:10")).toBe("LEFT_STICK");
    expect(formatGamepadCodeForEmulatorJs("btn:11")).toBe("RIGHT_STICK");
    expect(formatGamepadCodeForEmulatorJs("btn:12")).toBe("DPAD_UP");
    expect(formatGamepadCodeForEmulatorJs("btn:13")).toBe("DPAD_DOWN");
    expect(formatGamepadCodeForEmulatorJs("btn:14")).toBe("DPAD_LEFT");
    expect(formatGamepadCodeForEmulatorJs("btn:15")).toBe("DPAD_RIGHT");
    expect(formatGamepadCodeForEmulatorJs("axis:0-")).toBe("LEFT_STICK_X:-1");
    expect(formatGamepadCodeForEmulatorJs("axis:1+")).toBe("LEFT_STICK_Y:+1");
    expect(formatGamepadCodeForEmulatorJs("axis:2-")).toBe("RIGHT_STICK_X:-1");
    expect(formatGamepadCodeForEmulatorJs("axis:3+")).toBe("RIGHT_STICK_Y:+1");
  });

  it("replaces claimed physical tokens in translateActiveInputsWithCalibration without leaving phantom duplicate inputs", () => {
    const calibration = {
      gamepadId: "Generic Swap Pad",
      displayName: "Generic Swap Pad",
      brand: "generic" as const,
      updatedAt: "2026-01-01T00:00:00.000Z",
      bindings: {
        a: "btn:2" as const,
        b: "btn:0" as const,
        up: "hat:9:up" as const,
        start: "btn:11" as const,
      },
    };

    // Physical btn:2 becomes canonical btn:0 ONLY (btn:2 must NOT stay active)
    expect(translateActiveInputsWithCalibration(["btn:2"], calibration)).toEqual(["btn:0"]);
    // Swapping btn:0 -> btn:1 does not leave btn:0 active
    expect(translateActiveInputsWithCalibration(["btn:0"], calibration)).toEqual(["btn:1"]);
    // Combined calibrated + uncalibrated shoulder input
    expect(
      translateActiveInputsWithCalibration(["hat:9:up", "btn:11", "btn:4"], calibration),
    ).toEqual(["btn:12", "btn:9", "btn:4"]);
  });
});

describe("ControllerConfigModal Interactive Diagram & Capture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockDeviceSnapshot.inputMode = "keyboard";
    mockDeviceSnapshot.gamepads = [];
    mockDeviceSnapshot.pressedButtons = [];
    mockDeviceSnapshot.pressedKeys = [];
    mockDeviceSnapshot.axes = [0, 0];
    mockDeviceSnapshot.allAxes = [0, 0, 0, 0];
  });

  it("opens on initialSystemId in Botões tab, supports smart console search auto-switch, captures keyboard without closing on Esc, and resets after confirmation", async () => {
    mockDeviceSnapshot.pressedKeys = ["X"];

    const onOpenChange = vi.fn();
    render(
      <PreferencesProvider>
        <ControllerConfigModal
          open
          onOpenChange={onOpenChange}
          initialSystemId="snes"
          initialSlotFilter="all"
        />
      </PreferencesProvider>,
    );

    const diagram = await screen.findByTestId("controller-diagram");
    expect(diagram).toHaveAttribute("data-layout-id", "snes");

    // Only Botões and Atalhos tabs exist, and Botões is selected by default (even when "all" passed)
    expect(screen.queryByRole("tab", { name: "Todos" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Botões" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Atalhos" })).toHaveAttribute("aria-selected", "false");

    // Default SNES "a" keyboard binding is KeyX -> pressing "X" illuminates hotspot-a
    expect(screen.getByTestId("hotspot-a")).toHaveAttribute("data-pressed", "true");

    // Click hotspot-a to enter capture mode
    fireEvent.click(screen.getByTestId("hotspot-a"));
    expect(await screen.findByTestId("capture-banner")).toBeInTheDocument();

    // Pressing Escape cancels capture safely WITHOUT closing the modal
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(screen.queryByTestId("capture-banner")).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // Click keyboard cell for Botão A and bind KeyM
    fireEvent.click(screen.getByTestId("bind-kb-a"));
    expect(await screen.findByTestId("capture-banner")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "m", code: "KeyM" });

    await waitFor(() => {
      expect(screen.getByTestId("bind-kb-a")).toHaveTextContent("M");
    });

    // Smart console search auto-switches on exact match ("Game Boy" -> gb, then "Game Boy Color" -> gbc)
    const searchInput = screen.getByLabelText("Filtrar console");
    fireEvent.change(searchInput, { target: { value: "Game Boy" } });
    expect(screen.getByTestId("controller-diagram")).toHaveAttribute("data-layout-id", "gb");
    fireEvent.change(searchInput, { target: { value: "Game Boy Color" } });
    expect(screen.getByTestId("controller-diagram")).toHaveAttribute("data-layout-id", "gbc");

    // Switch via active console select to N64 and back to SNES to verify independent persistence
    fireEvent.change(screen.getByTestId("active-console-select"), { target: { value: "n64" } });
    expect(screen.getByTestId("controller-diagram")).toHaveAttribute("data-layout-id", "n64");
    fireEvent.change(screen.getByTestId("active-console-select"), { target: { value: "snes" } });
    expect(screen.getByTestId("bind-kb-a")).toHaveTextContent("M");

    // Reset SNES back to default (X) via safe in-UI confirmation
    fireEvent.click(screen.getByRole("button", { name: /Restaurar padrão/i }));
    expect(await screen.findByTestId("reset-confirm-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-reset-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("bind-kb-a")).toHaveTextContent("X");
    });

    // Green Salvar button closes cleanly
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("captures physical gamepad input (including btn:16 on Atalhos tab freely) and switches adaptive labels", async () => {
    let pressedBtnIdx = 3;
    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [
        {
          id: "DualSense Wireless Controller",
          index: 0,
          connected: true,
          mapping: "standard",
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, (_, i) => ({
            pressed: i === pressedBtnIdx,
            touched: i === pressedBtnIdx,
            value: i === pressedBtnIdx ? 1 : 0,
          })),
          timestamp: 100,
          hapticActuators: [],
          vibrationActuator: null,
        },
      ],
    });

    mockDeviceSnapshot.inputMode = "gamepad";
    mockDeviceSnapshot.gamepads = [
      {
        index: 0,
        id: "DualSense Wireless Controller",
        mapping: "standard",
        buttonsCount: 17,
        axesCount: 4,
      },
    ];

    try {
      render(
        <PreferencesProvider>
          <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="ps1" />
        </PreferencesProvider>,
      );

      expect(screen.getByTestId("controller-diagram")).toHaveAttribute(
        "data-layout-id",
        "playstation-ds",
      );
      expect(screen.getByTestId("bind-pad-a")).toHaveTextContent("✕");

      // Enter gamepad capture mode on Botão ✕
      fireEvent.click(screen.getByTestId("bind-pad-a"));
      expect(await screen.findByTestId("capture-banner")).toBeInTheDocument();

      await waitFor(
        () => {
          expect(screen.getByTestId("bind-pad-a")).toHaveTextContent("△");
        },
        { timeout: 1500 },
      );

      // Switching label style to Xbox turns btn:3 into "Y"
      fireEvent.change(screen.getByTestId("label-style-select"), { target: { value: "xbox" } });
      expect(screen.getByTestId("bind-pad-a")).toHaveTextContent("Y");

      // Switch to Atalhos tab and bind btn:16 to Turbo freely
      fireEvent.click(screen.getByRole("tab", { name: "Atalhos" }));
      expect(await screen.findByTestId("global-shortcuts-notice")).toBeInTheDocument();
      pressedBtnIdx = 16;
      fireEvent.click(screen.getByTestId("bind-pad-sys_fast_forward"));
      await waitFor(
        () => {
          expect(screen.getByTestId("bind-pad-sys_fast_forward")).toHaveTextContent(/Guide/i);
        },
        { timeout: 1500 },
      );
    } finally {
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("enforces full-screen viewport bounds, real controller image containment, and bidirectional hover", async () => {
    const { rerender } = render(
      <PreferencesProvider>
        <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="ps2" />
      </PreferencesProvider>,
    );

    const modal = await screen.findByTestId("controller-config-modal");
    expect(modal.className).toContain("fixed");
    expect(modal.className).toContain("inset-0");
    expect(modal.className).toContain("w-screen");
    expect(modal.className).toContain("h-dvh");
    expect(modal.className).toContain("overflow-hidden");
    expect(modal.className).toContain("flex-col");

    const workspace = screen.getByTestId("controls-workspace");
    expect(workspace.className).toContain("min-h-0");
    expect(workspace.className).toContain("overflow-hidden");
    expect(workspace.className).toContain("lg:grid-cols-[1.12fr_0.98fr]");

    const diagram = screen.getByTestId("controller-diagram");
    expect(diagram.className).toContain("overflow-visible");
    const stage = screen.getByTestId("controller-image-stage");
    expect(stage.style.aspectRatio).toBeTruthy();
    const img = stage.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.className).toContain("object-contain");

    // Bidirectional hover: diagram hotspot -> highlights list row & shows compact legend
    fireEvent.mouseEnter(screen.getByTestId("hotspot-a"));
    expect(screen.getByTestId("control-row-a")).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByTestId("diagram-hotspot-legend")).toHaveTextContent(/Cruz/i);

    fireEvent.mouseLeave(screen.getByTestId("hotspot-a"));
    expect(screen.getByTestId("control-row-a")).toHaveAttribute("data-highlighted", "false");

    // Reverse direction: list row -> highlights diagram hotspot & updates compact legend
    fireEvent.mouseEnter(screen.getByTestId("control-row-b"));
    expect(screen.getByTestId("hotspot-b")).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByTestId("diagram-hotspot-legend")).toHaveTextContent(/Bolinha/i);

    const scrollList = screen.getByTestId("controls-list-scroll");
    expect(scrollList.className).toContain("overflow-y-auto");
    expect(scrollList.className).toContain("min-h-0");

    // Handhelds & Arcade also use real hardware artwork with proportional image stage
    rerender(
      <PreferencesProvider>
        <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="gba" />
      </PreferencesProvider>,
    );
    const gbaDiagram = await screen.findByTestId("controller-diagram");
    expect(gbaDiagram).toHaveAttribute("data-layout-id", "gba");
    const gbaStage = screen.getByTestId("controller-image-stage");
    expect(gbaStage.style.aspectRatio).toBeTruthy();
    expect(gbaStage.querySelector("img")?.className).toContain("object-contain");

    rerender(
      <PreferencesProvider>
        <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="gb" />
      </PreferencesProvider>,
    );
    const gbDiagram = await screen.findByTestId("controller-diagram");
    expect(gbDiagram).toHaveAttribute("data-layout-id", "gb");
    const gbStage = screen.getByTestId("controller-image-stage");
    expect(gbStage.style.aspectRatio).toBeTruthy();
    expect(gbStage.querySelector("img")?.className).toContain("object-contain");
  });

  it("renders SAUDADES top header (circular Voltar + centered title + S mark) and filters consoles by category pills", async () => {
    const onOpenChange = vi.fn();
    render(
      <PreferencesProvider>
        <ControllerConfigModal open onOpenChange={onOpenChange} initialSystemId="snes" />
      </PreferencesProvider>,
    );

    const header = await screen.findByTestId("controls-header");
    expect(header.className).toContain("grid-cols-[1fr_auto_1fr]");
    expect(header).toHaveTextContent("Controles");

    const backBtn = screen.getByRole("button", { name: /^Voltar$/i });
    expect(backBtn).toBeInTheDocument();
    expect(backBtn.className).toContain("rounded-full");
    expect(screen.queryByRole("button", { name: /^Close$/i })).not.toBeInTheDocument();

    const sLogo = header.querySelector('img[data-logo-variant="mark"]');
    expect(sLogo).not.toBeNull();
    expect(sLogo).toHaveAttribute("alt", "SAUDADES");

    // Initially "Todos" shows all 57 systems
    expect(screen.getByTestId("category-pill-all")).toHaveAttribute("aria-pressed", "true");
    const consoleSelect = screen.getByTestId("active-console-select") as HTMLSelectElement;
    expect(consoleSelect.options.length).toBe(57);

    // Selecting "Portáteis" while on SNES switches automatically to first handheld (gameandwatch) and scopes dropdown/search/navigation
    fireEvent.click(screen.getByTestId("category-pill-portatil"));
    expect(screen.getByTestId("category-pill-portatil")).toHaveAttribute("aria-pressed", "true");
    expect(consoleSelect.value).toBe("gameandwatch");
    expect(consoleSelect.options.length).toBe(20);
    expect(screen.getByTestId("controller-diagram")).toHaveAttribute(
      "data-layout-id",
      "gameandwatch",
    );

    // Search while in "Portáteis" should not switch to or suggest "Super Nintendo"
    const searchInput = screen.getByLabelText("Filtrar console");
    fireEvent.change(searchInput, { target: { value: "Super Nintendo" } });
    expect(consoleSelect.value).toBe("gameandwatch");
    expect(screen.getByTestId("console-search-dropdown")).toHaveTextContent(
      /Nenhum console encontrado/i,
    );

    // Cycling ">" advances to next handheld ("gamepocket")
    fireEvent.click(screen.getByTestId("console-next-btn"));
    expect(consoleSelect.value).toBe("gamepocket");

    // Selecting "Arcade" switches directly to "arcade" (1 option) and disables prev/next
    fireEvent.click(screen.getByTestId("category-pill-arcade"));
    expect(consoleSelect.value).toBe("arcade");
    expect(consoleSelect.options.length).toBe(1);
    expect(screen.getByTestId("console-prev-btn")).toBeDisabled();
    expect(screen.getByTestId("console-next-btn")).toBeDisabled();
    expect(screen.getByTestId("controller-diagram")).toHaveAttribute("data-layout-id", "arcade-8");

    // Selecting "Console de mesa" switches automatically to first home console ("channelf") with 36 options
    fireEvent.click(screen.getByTestId("category-pill-mesa"));
    expect(consoleSelect.value).toBe("channelf");
    expect(consoleSelect.options.length).toBe(36);
    expect(screen.getByTestId("console-prev-btn")).not.toBeDisabled();

    // Selecting "Todos" restores all 57 consoles
    fireEvent.click(screen.getByTestId("category-pill-all"));
    expect(consoleSelect.options.length).toBe(57);

    // Circular Voltar button closes Controles
    fireEvent.click(backBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hides lateral hub navigation and disables Home logo link when opened in-game (showConsolePicker=false)", async () => {
    const onNavigateHub = vi.fn();
    const onGoHome = vi.fn();
    render(
      <PreferencesProvider>
        <ControllerConfigModal
          open
          onOpenChange={vi.fn()}
          initialSystemId="snes"
          showConsolePicker={false}
          onNavigateHub={onNavigateHub}
          onGoHome={onGoHome}
        />
      </PreferencesProvider>,
    );

    const header = await screen.findByTestId("controls-header");
    expect(header).toHaveTextContent("Controles");
    expect(screen.queryByTestId("hub-prev-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-next-btn")).not.toBeInTheDocument();
    // Logo renders statically (not clickable button/link) so active game cannot be exited accidentally
    expect(screen.queryByRole("button", { name: /SAUDADES — Início/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /SAUDADES — Início/i })).not.toBeInTheDocument();
    expect(header.querySelector('img[data-logo-variant="mark"]')).not.toBeNull();
  });
});

function makeMockGamepad(overrides: Partial<Gamepad> & { index: number; id: string }): Gamepad {
  const buttons = Array.from({ length: overrides.buttons?.length ?? 16 }, (_, i) => ({
    pressed: overrides.buttons?.[i]?.pressed ?? false,
    touched: overrides.buttons?.[i]?.touched ?? false,
    value: overrides.buttons?.[i]?.value ?? (overrides.buttons?.[i]?.pressed ? 1 : 0),
  }));
  return {
    connected: true,
    mapping: "",
    axes: [0, 0, 0, 0],
    timestamp: 100,
    hapticActuators: [],
    vibrationActuator: null,
    ...overrides,
    buttons,
  } as Gamepad;
}

describe("Universal Gamepad Support (Non-Standard, POV Hat, Baselines & Hysteresis)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockDeviceSnapshot.inputMode = "keyboard";
    mockDeviceSnapshot.gamepads = [];
    mockDeviceSnapshot.pressedButtons = [];
    mockDeviceSnapshot.pressedKeys = [];
    mockDeviceSnapshot.axes = [0, 0];
    mockDeviceSnapshot.allAxes = [0, 0, 0, 0];
  });

  it("scans all gamepad slots, preserves mapping !== 'standard', decodes POV Hat axes[9], ignores resting -1/+1 triggers, and enforces hysteresis", () => {
    const genericPad = makeMockGamepad({
      index: 2,
      id: "Twin USB Joystick (Vendor: 0810 Product: 0001)",
      mapping: "",
      axes: [0, 0, 0, 0, 1, -1, 0, 0, 0, 3.2857141],
    });
    const standardPad = makeMockGamepad({
      index: 3,
      id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)",
      mapping: "standard",
      axes: [0, 0, 0, 0],
    });

    expect(formatCleanGamepadName(genericPad.id)).toBe("Twin USB Joystick");
    expect(formatCleanGamepadName(standardPad.id)).toBe("Xbox Wireless Controller");

    // Resting baseline captures -1 on axis 5, +1 on axis 4, and 3.2857 neutral POV on axis 9
    const baselines = captureAllGamepadBaselines([null, null, genericPad, standardPad]);
    expect(baselines.has(2)).toBe(true);
    expect(baselines.has(3)).toBe(true);

    // At rest, axes[4]=+1 and axes[5]=-1 and axes[9]=3.2857 MUST NOT trigger any input!
    expect(
      pollFirstUniversalGamepadInput([null, null, genericPad, standardPad], { baselines }),
    ).toBeNull();

    // Unused axis resting at 0.0 must never decode as POV Down
    expect(decodePovHatAxis(0, 0)).toEqual({
      up: false,
      down: false,
      left: false,
      right: false,
    });
    expect(decodePovHatAxis(-1.0, 3.2857)).toEqual({
      up: true,
      down: false,
      left: false,
      right: false,
    });
    expect(decodePovHatAxis(-0.4285, 3.2857)).toEqual({
      up: false,
      down: false,
      left: false,
      right: true,
    });
    expect(decodePovHatAxis(0.1428, 3.2857)).toEqual({
      up: false,
      down: true,
      left: false,
      right: false,
    });
    expect(decodePovHatAxis(0.7142, 3.2857)).toEqual({
      up: false,
      down: false,
      left: true,
      right: false,
    });

    // Moving POV Hat axes[9] to -1.0 detects hat:9:up on slot index 2
    const hatUpPad = makeMockGamepad({
      ...genericPad,
      axes: [0, 0, 0, 0, 1, -1, 0, 0, 0, -1.0],
    });
    const detectedHat = pollFirstUniversalGamepadInput([null, null, hatUpPad, standardPad], {
      baselines,
    });
    expect(detectedHat).toEqual({
      padIndex: 2,
      padId: genericPad.id,
      input: "hat:9:up",
    });

    // Navigation extracts "up" from POV Hat and applies hysteresis against stick drift
    const hysteresis = new AxisHysteresisTracker();
    const padBase = captureGamepadBaseline(genericPad);
    expect([
      ...extractNavigationActionsFromGamepad(hatUpPad, padBase, undefined, hysteresis),
    ]).toContain("up");

    // Hysteresis test: enter right at 0.60, stay active at 0.40, release below 0.34
    const stickRightStrong = makeMockGamepad({
      ...genericPad,
      axes: [0.6, 0, 0, 0, 1, -1, 0, 0, 0, 3.2857],
    });
    const stickRightDrift = makeMockGamepad({
      ...genericPad,
      axes: [0.4, 0, 0, 0, 1, -1, 0, 0, 0, 3.2857],
    });
    const stickReleased = makeMockGamepad({
      ...genericPad,
      axes: [0.2, 0, 0, 0, 1, -1, 0, 0, 0, 3.2857],
    });
    expect([
      ...extractNavigationActionsFromGamepad(stickRightStrong, padBase, undefined, hysteresis),
    ]).toContain("right");
    expect([
      ...extractNavigationActionsFromGamepad(stickRightDrift, padBase, undefined, hysteresis),
    ]).toContain("right");
    expect([
      ...extractNavigationActionsFromGamepad(stickReleased, padBase, undefined, hysteresis),
    ]).not.toContain("right");
  });

  it("shows plug hint when idle, lets user pick between multiple slots, calibrates a generic gamepad in 1-step wizard, persists & syncs", async () => {
    const { unmount } = render(
      <PreferencesProvider>
        <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="snes" />
      </PreferencesProvider>,
    );
    expect(await screen.findByTestId("no-pad-hint")).toHaveTextContent(
      /Plugado\? Aperte qualquer botão para ativar/i,
    );
    unmount();

    const genericId = "DragonRise Inc. Generic USB Joystick (Vendor: 0079 Product: 0006)";
    let activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, 3.2857];
    let activeBtnIdx: number | null = null;

    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => {
        const pad1 = makeMockGamepad({
          index: 1,
          id: "Xbox Wireless Controller",
          mapping: "standard",
        });
        const buttons2 = Array.from({ length: 12 }, (_, i) => ({
          pressed: activeBtnIdx === i,
          touched: activeBtnIdx === i,
          value: activeBtnIdx === i ? 1 : 0,
        }));
        const pad2 = makeMockGamepad({
          index: 2,
          id: genericId,
          mapping: "",
          axes: [...activeAxes],
          buttons: buttons2,
        });
        return [null, pad1, pad2];
      },
    });

    mockDeviceSnapshot.inputMode = "gamepad";
    mockDeviceSnapshot.gamepads = [
      {
        index: 1,
        id: "Xbox Wireless Controller",
        mapping: "standard",
        buttonsCount: 16,
        axesCount: 4,
        displayName: "Xbox Wireless Controller",
        brand: "xbox",
        isStandard: true,
      },
      {
        index: 2,
        id: genericId,
        mapping: "",
        buttonsCount: 12,
        axesCount: 10,
        displayName: "DragonRise Inc. Generic USB Joystick",
        brand: "generic",
        isStandard: false,
      },
    ];

    try {
      render(
        <PreferencesProvider>
          <ControllerConfigModal open onOpenChange={vi.fn()} initialSystemId="snes" />
        </PreferencesProvider>,
      );

      // Select generic gamepad in slot #3 (index 2)
      const padSelect = await screen.findByTestId("active-gamepad-select");
      fireEvent.change(padSelect, { target: { value: "2" } });

      expect(await screen.findByTestId("generic-pad-prompt")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Calibrar agora" }));

      expect(await screen.findByTestId("generic-calibration-wizard")).toBeInTheDocument();
      expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Cima");

      // Step 1: Up via POV Hat axes[9] = -1.0 (while axes[5] rests at -1.0!)
      activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, -1.0];
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Baixo");
      });

      // Step 2: Down via POV Hat axes[9] = +0.143
      activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, 0.143];
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Esquerda");
      });

      // Step 3: Left via POV Hat axes[9] = +0.714
      activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, 0.714];
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Direita");
      });

      // Step 4: Right via POV Hat axes[9] = -0.429
      activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, -0.429];
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Confirmar (A)");
      });

      // Release POV Hat and press button 2 for Confirmar (A)
      activeAxes = [0, 0, 0, 0, 0, -1, 0, 0, 0, 3.2857];
      activeBtnIdx = 2;
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Voltar (B)");
      });

      // Press button 1 for Voltar (B)
      activeBtnIdx = 1;
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Start");
      });

      // Press button 9 for Start
      activeBtnIdx = 9;
      await waitFor(() => {
        expect(screen.getByTestId("wizard-step-prompt")).toHaveTextContent("Aperte Select");
      });

      // Press button 8 for Select -> completes wizard!
      activeBtnIdx = 8;
      await waitFor(() => {
        expect(screen.queryByTestId("generic-calibration-wizard")).not.toBeInTheDocument();
      });

      // Saved in localStorage & controllerProfiles for cloud sync
      const savedCalibrations = loadGenericGamepadCalibrations();
      expect(savedCalibrations[genericId]?.bindings).toEqual({
        up: "hat:9:up",
        down: "hat:9:down",
        left: "hat:9:left",
        right: "hat:9:right",
        a: "btn:2",
        b: "btn:1",
        start: "btn:9",
        select: "btn:8",
      });
      expect(window.localStorage.getItem(GENERIC_GAMEPAD_CALIBRATIONS_STORAGE_KEY)).toBeTruthy();

      const syncedState = loadControllerProfilesState();
      expect(syncedState.genericCalibrations?.[genericId]?.bindings.a).toBe("btn:2");

      // Verify cloud merge retains newer generic calibration
      const merged = mergeControllerProfilesStates(DEFAULT_CONTROLLER_PROFILES_STATE, syncedState);
      expect(merged.genericCalibrations?.[genericId]?.bindings.up).toBe("hat:9:up");

      // Verify frontend navigation recognizes saved generic calibration automatically
      const navPad = makeMockGamepad({
        index: 2,
        id: genericId,
        mapping: "",
        axes: [0, 0, 0, 0, 0, -1, 0, 0, 0, -1.0],
        buttons: Array.from({ length: 12 }, (_, i) => ({
          pressed: i === 2,
          touched: i === 2,
          value: i === 2 ? 1 : 0,
        })),
      });
      const actions = extractNavigationActionsFromGamepad(
        navPad,
        captureGamepadBaseline(
          makeMockGamepad({
            index: 2,
            id: genericId,
            axes: [0, 0, 0, 0, 0, -1, 0, 0, 0, 3.2857],
          }),
        ),
        savedCalibrations[genericId],
        new AxisHysteresisTracker(),
      );
      expect(actions.has("up")).toBe(true);
      expect(actions.has("confirm")).toBe(true);
      saveGenericGamepadCalibrations({});
    } finally {
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("allows configuring and resetting global Turbo shortcut (default Espaço) inside EmulatorConfigPanel", async () => {
    const { EmulatorConfigPanel } = await import("@/components/nexo/EmulatorConfigTab");
    const { EmulatorManagerProvider } = await import("@/lib/emulator-manager");
    const prevResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    try {
      render(
        <PreferencesProvider>
          <EmulatorManagerProvider>
            <EmulatorConfigPanel />
          </EmulatorManagerProvider>
        </PreferencesProvider>,
      );

      const kbBtn = await screen.findByTestId("global-turbo-kb-btn");
      expect(kbBtn).toHaveTextContent("Teclado: Espaço");
      expect(screen.getByTestId("global-turbo-pad-btn")).toHaveTextContent(
        "Controle: Não definido",
      );

      fireEvent.click(kbBtn);
      expect(kbBtn).toHaveTextContent("Pressione uma tecla");
      fireEvent.keyDown(window, { code: "KeyT", key: "t" });

      await waitFor(() => {
        expect(screen.getByTestId("global-turbo-kb-btn")).toHaveTextContent("Teclado: T");
      });

      fireEvent.click(screen.getByTestId("global-turbo-reset-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("global-turbo-kb-btn")).toHaveTextContent("Teclado: Espaço");
      });
    } finally {
      globalThis.ResizeObserver = prevResizeObserver;
    }
  });

  it("formats keyboard codes to exact EmulatorJS keyMap names and always keeps both keyboard value and gamepad value2 in EJS_defaultControls[0]", () => {
    expect(formatKeyboardCodeForEmulatorJs("ArrowUp")).toBe("up arrow");
    expect(formatKeyboardCodeForEmulatorJs("ArrowDown")).toBe("down arrow");
    expect(formatKeyboardCodeForEmulatorJs("ArrowLeft")).toBe("left arrow");
    expect(formatKeyboardCodeForEmulatorJs("ArrowRight")).toBe("right arrow");
    expect(formatKeyboardCodeForEmulatorJs("Enter")).toBe("enter");
    expect(formatKeyboardCodeForEmulatorJs("ShiftRight")).toBe("shift");
    expect(formatKeyboardCodeForEmulatorJs("ControlLeft")).toBe("ctrl");
    expect(formatKeyboardCodeForEmulatorJs("AltLeft")).toBe("alt");
    expect(formatKeyboardCodeForEmulatorJs("KeyZ")).toBe("z");
    expect(formatKeyboardCodeForEmulatorJs("KeyX")).toBe("x");
    expect(formatKeyboardCodeForEmulatorJs("KeyA")).toBe("a");
    expect(formatKeyboardCodeForEmulatorJs("KeyS")).toBe("s");
    expect(formatKeyboardCodeForEmulatorJs("KeyQ")).toBe("q");
    expect(formatKeyboardCodeForEmulatorJs("KeyE")).toBe("e");
    expect(formatKeyboardCodeForEmulatorJs("Space")).toBe("space");
    expect(formatKeyboardCodeForEmulatorJs("BracketLeft")).toBe("open bracket");
    expect(formatKeyboardCodeForEmulatorJs("BracketRight")).toBe("close bracket");
    expect(formatKeyboardCodeForEmulatorJs("Slash")).toBe("forward slash");
    expect(formatKeyboardCodeForEmulatorJs("Equal")).toBe("equal sign");
    expect(formatKeyboardCodeForEmulatorJs("NumpadAdd")).toBe("add");
    expect(formatKeyboardCodeForEmulatorJs("Numpad0")).toBe("numpad 0");

    // Both direct and virtual-pad EJS_defaultControls[0] populate BOTH keyboard (`value`) and gamepad (`value2`)
    for (const sysId of ["nes", "snes", "gba", "megadrive", "ps1", "n64"]) {
      const direct = buildEmulatorJsDefaultControls(sysId, DEFAULT_CONTROLLER_PROFILES_STATE, null);
      const virtual = buildEmulatorJsVirtualPadControls(sysId, DEFAULT_CONTROLLER_PROFILES_STATE);
      for (const map of [direct[0], virtual[0]]) {
        expect(map["0"]?.value).toBeTruthy();
        expect(map["0"]?.value2).toBeTruthy();
        expect(map["3"]?.value).toBe("enter");
        expect(map["3"]?.value2).toBe("START");
        expect(map["4"]?.value).toBe("up arrow");
        expect(map["4"]?.value2).toBe("DPAD_UP");
        expect(map["8"]?.value).toBeTruthy();
        expect(map["8"]?.value2).toBeTruthy();
      }
    }
  });
});
