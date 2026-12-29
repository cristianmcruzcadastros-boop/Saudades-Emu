import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  updateSystemControlBinding,
  type ControllerProfilesState,
} from "@/lib/controller-mapping";

const { mockPreferences, mockSetControllerProfiles } = vi.hoisted(() => ({
  mockPreferences: {
    emulatorConfig: {
      global: {
        aspectRatio: "16:9" as const,
        shaderFilter: "crt" as const,
        volume: 65,
        muted: false,
        vsync: true,
      },
      perEmulator: {},
    },
    controllerProfiles: {
      version: 1,
      labelStyle: "auto",
      perSystem: {},
    } as ControllerProfilesState,
  },
  mockSetControllerProfiles: vi.fn(),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: mockPreferences,
    updateControllerBinding: vi.fn((systemId, controlId, patch) => {
      mockPreferences.controllerProfiles = updateSystemControlBinding(
        mockPreferences.controllerProfiles,
        systemId,
        controlId,
        patch,
      );
      mockSetControllerProfiles(mockPreferences.controllerProfiles);
    }),
    resetControllerProfile: vi.fn(),
    copyControllerProfile: vi.fn(),
    setGamepadLabelStyle: vi.fn(),
    upsertGenericGamepadCalibration: vi.fn(),
    removeGenericGamepadCalibration: vi.fn(),
  }),
}));

import {
  EmbeddedWebPlayer,
  type WebPlayerRuntimeHandle,
} from "@/components/nexo/EmbeddedWebPlayer";
import { getSystem } from "@/data/systems";
import { getWebCoreSpec } from "@/data/web-cores";
import { clearSystemFpsHistory, readSystemFpsAverage } from "@/lib/launch-router";
import type { Game } from "@/lib/library-core";
import { clearWebSaveState, loadWebSaveState } from "@/lib/web-state-storage";
import type { EmulatorJsInstanceLike } from "@/lib/virtual-gamepad-shim";

describe("EmbeddedWebPlayer", () => {
  const snes = getSystem("snes")!;
  const snesCore = getWebCoreSpec("snes");
  const sampleGame: Game = {
    id: "test-snes-smw",
    systemId: "snes",
    title: "Super Mario World",
    romFileName: "Super Mario World (USA).sfc",
    source: "local",
    availability: "available",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockPreferences.controllerProfiles = { ...DEFAULT_CONTROLLER_PROFILES_STATE, perSystem: {} };
    clearSystemFpsHistory();
    await clearWebSaveState(sampleGame.id);
  });

  it("applies user preferences (aspectRatio, shaderFilter, volume) and supports SAUDADES pause menu save/load/restart/exit", async () => {
    const savedPayload = new Uint8Array([1, 2, 3, 4, 5]);
    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => savedPayload),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      destroy: vi.fn(),
    };
    const runtimeAdapter = vi.fn(async () => handle);
    const onExit = vi.fn();
    const onSyncCloudState = vi.fn(async () => undefined);

    render(
      <EmbeddedWebPlayer
        game={sampleGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([0x4e, 0x45, 0x53])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={runtimeAdapter}
        onSyncCloudState={onSyncCloudState}
        onExit={onExit}
      />,
    );

    const dialog = await screen.findByTestId("embedded-web-player");
    expect(dialog).toHaveAttribute("data-aspect-ratio", "16:9");
    expect(dialog).toHaveAttribute("data-shader-filter", "crt");
    expect(dialog).toHaveAttribute("data-volume", "65");
    expect(screen.getByTestId("web-player-crt-overlay")).toBeInTheDocument();

    await waitFor(() => {
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);
    });

    // Open SAUDADES Pause Menu with Escape
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();
    expect(handle.pause).toHaveBeenCalledTimes(1);

    // Save State stores bytes in IndexedDB + syncs cloud state
    fireEvent.click(screen.getByRole("button", { name: /Salvar State/i }));
    await waitFor(async () => {
      const stored = await loadWebSaveState(sampleGame.id);
      expect(stored?.bytes).toEqual(savedPayload);
    });
    expect(onSyncCloudState).toHaveBeenCalledWith(savedPayload);

    // Load State passes saved bytes to runtime and resumes
    const loadBtn = screen.getByRole("button", { name: /Carregar State/i });
    expect(loadBtn).not.toBeDisabled();
    fireEvent.click(loadBtn);
    await waitFor(() => {
      expect(handle.loadState).toHaveBeenCalledWith(savedPayload);
      expect(handle.resume).toHaveBeenCalled();
    });

    // Re-open menu and trigger Restart
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reiniciar/i }));
    expect(handle.restart).toHaveBeenCalledTimes(1);

    // Re-open menu and exit to catalog
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: /Sair para o catálogo/i }));
    expect(handle.destroy).toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledWith(true);
  });

  it("isolates EmulatorJS inside an iframe (never polluting main window), verifies postMessage, and resets iframe.src to about:blank + revokes Blob URLs on unmount", async () => {
    const createUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/rom-123");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const removeListenerSpy = vi.spyOn(window, "removeEventListener");
    const ps1 = getSystem("ps1")!;
    const ps1Core = getWebCoreSpec("ps1");
    const ps1Game: Game = {
      ...sampleGame,
      id: "test-ps1-mgs",
      systemId: "ps1",
      title: "Metal Gear Solid",
      romFileName: "Metal Gear Solid (USA).chd",
    };

    const coreLoader = vi.fn(async () => undefined);
    const { unmount } = render(
      <EmbeddedWebPlayer
        game={ps1Game}
        system={ps1}
        webCore={ps1Core}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Metal Gear Solid (USA).chd"
        biosFiles={[{ name: "scph5501.bin", bytes: new Uint8Array([9, 9]) }]}
        coreLoader={coreLoader}
        onExit={vi.fn()}
      />,
    );

    expect(screen.getByText(/Preparando núcleo do console \(1ª vez\)/i)).toBeInTheDocument();

    const iframe = (await screen.findByTestId("web-player-iframe")) as HTMLIFrameElement;
    expect(iframe.srcdoc).toContain("pcsx_rearmed");
    expect(iframe.srcdoc).toContain('"shader":"disabled"');
    expect(iframe.srcdoc).toContain(".ejs_menu_bar");
    expect(iframe.srcdoc).toContain(".ejs_menu_button");
    expect(iframe.srcdoc).toContain(".ejs_context_menu");
    expect(iframe.srcdoc).toContain("display: none !important");
    expect(screen.queryByRole("button", { name: /Menu \(Esc\)/i })).not.toBeInTheDocument();
    expect((window as unknown as Record<string, unknown>)["EJS_emulator"]).toBeUndefined();
    expect((window as unknown as Record<string, unknown>)["EJS_gameUrl"]).toBeUndefined();

    // Untrusted forged Escape message must be ignored
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://evil.example",
        data: { channel: "saudades-web-player", type: "escape-pressed" },
      }),
    );
    expect(screen.queryByTestId("web-player-pause-menu")).not.toBeInTheDocument();

    // Parse sessionId embedded safely in iframe config JSON and verify trusted Escape message opens pause menu
    const match = iframe.srcdoc.match(/"sessionId":"([^"]+)"/);
    expect(match?.[1]).toBeTruthy();
    const sessionId = match![1]!;

    const postMessageSpy = vi.fn();
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: { postMessage: postMessageSpy },
    });

    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: iframe.contentWindow,
        data: {
          channel: "saudades-web-player",
          sessionId,
          type: "escape-pressed",
        },
      }),
    );
    expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();

    const srcSetterSpy = vi.spyOn(iframe, "src", "set");
    unmount();

    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "saudades-web-player",
        sessionId,
        type: "destroy",
      }),
      expect.any(String),
    );
    expect(srcSetterSpy).toHaveBeenCalledWith("about:blank");
    expect(createUrlSpy).toHaveBeenCalledTimes(2);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(2);
    expect(removeListenerSpy).toHaveBeenCalledWith("keydown", expect.any(Function), true);
    expect(removeListenerSpy).toHaveBeenCalledWith("message", expect.any(Function));

    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
    removeListenerSpy.mockRestore();
  });

  it("retries transient network failures up to 3 attempts silently on 1st load (e.g. GBA) before succeeding, and surfaces error only after exhaustion", async () => {
    const gba = getSystem("gba")!;
    const gbaCore = getWebCoreSpec("gba");
    const gbaGame: Game = {
      ...sampleGame,
      id: "test-gba-minish",
      systemId: "gba",
      title: "The Legend of Zelda: The Minish Cap",
      romFileName: "Minish Cap (USA).gba",
    };

    let attempts = 0;
    const flakyLoader = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error("Transient CDN timeout");
      }
    });
    const runtimeAdapter = vi.fn(async () => ({ destroy: vi.fn() }));

    const { rerender } = render(
      <EmbeddedWebPlayer
        game={gbaGame}
        system={gba}
        webCore={gbaCore}
        romBytes={new Uint8Array([0x2e, 0x00, 0x00, 0xea])}
        romFileName="Minish Cap (USA).gba"
        coreLoader={flakyLoader}
        coreRetryDelayMs={5}
        coreMaxAttempts={3}
        runtimeAdapter={runtimeAdapter}
        onExit={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(flakyLoader).toHaveBeenCalledTimes(3);
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByText(/Não foi possível iniciar o núcleo WebAssembly/i),
    ).not.toBeInTheDocument();

    // Now test failure after all 3 attempts fail
    const failingLoader = vi.fn(async () => {
      throw new Error("CDN offline");
    });

    rerender(
      <EmbeddedWebPlayer
        game={{ ...gbaGame, id: "test-gba-fail" }}
        system={gba}
        webCore={gbaCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Minish Cap (USA).gba"
        coreLoader={failingLoader}
        coreRetryDelayMs={5}
        coreMaxAttempts={3}
        runtimeAdapter={vi.fn()}
        onExit={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/Não foi possível iniciar o núcleo WebAssembly/i),
    ).toBeInTheDocument();
    expect(failingLoader).toHaveBeenCalledTimes(3);
  });

  it("records lightweight average FPS per system during active unpaused play", async () => {
    const onMeasuredFps = vi.fn();
    const runtimeAdapter = vi.fn(async () => ({ destroy: vi.fn() }));

    render(
      <EmbeddedWebPlayer
        game={sampleGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={runtimeAdapter}
        fpsWarmupMs={0}
        fpsMeasureWindowMs={25}
        onMeasuredFps={onMeasuredFps}
        onExit={vi.fn()}
      />,
    );

    await waitFor(
      () => {
        expect(onMeasuredFps).toHaveBeenCalledTimes(1);
      },
      { timeout: 2000 },
    );

    const measured = onMeasuredFps.mock.calls[0]?.[0];
    expect(typeof measured).toBe("number");
    expect(measured).toBeGreaterThan(0);
    expect(readSystemFpsAverage("snes")).not.toBeNull();
  });

  it("translates per-console profiles & generic calibration into EJS_defaultControls and reloads with in-memory state after Pause Menu control edits", async () => {
    // Configure custom SNES A key + generic calibration for connected pad
    const customProfile = updateSystemControlBinding(
      DEFAULT_CONTROLLER_PROFILES_STATE,
      "snes",
      "a",
      { keyboard: "KeyK" },
    );
    mockPreferences.controllerProfiles = {
      ...customProfile,
      genericCalibrations: {
        "USB Generic Joypad": {
          gamepadId: "USB Generic Joypad",
          displayName: "USB Generic Joypad",
          brand: "generic",
          updatedAt: "2026-01-01T00:00:00.000Z",
          bindings: { a: "btn:2" },
        },
      },
    };

    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [
        {
          id: "USB Generic Joypad",
          index: 0,
          connected: true,
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
          axes: [0, 0, 0, 0],
          mapping: "",
          timestamp: 100,
          hapticActuators: [],
          vibrationActuator: null,
        } as unknown as Gamepad,
      ],
    });

    try {
      const liveStateBytes = new Uint8Array([42, 43, 44, 45]);
      const handle1: WebPlayerRuntimeHandle = {
        pause: vi.fn(),
        resume: vi.fn(),
        restart: vi.fn(),
        saveState: vi.fn(async () => liveStateBytes),
        loadState: vi.fn(async () => undefined),
        setVolume: vi.fn(),
        destroy: vi.fn(),
      };
      const handle2: WebPlayerRuntimeHandle = {
        pause: vi.fn(),
        resume: vi.fn(),
        restart: vi.fn(),
        saveState: vi.fn(async () => liveStateBytes),
        loadState: vi.fn(async () => undefined),
        setVolume: vi.fn(),
        destroy: vi.fn(),
      };

      const runtimeAdapter = vi.fn().mockResolvedValueOnce(handle1).mockResolvedValueOnce(handle2);

      const stableRomBytes = new Uint8Array([1, 2, 3]);
      const { rerender } = render(
        <EmbeddedWebPlayer
          game={sampleGame}
          system={snes}
          webCore={snesCore}
          romBytes={stableRomBytes}
          romFileName="Super Mario World (USA).sfc"
          runtimeAdapter={runtimeAdapter}
          onExit={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(runtimeAdapter).toHaveBeenCalledTimes(1);
      });

      const firstCallArgs = runtimeAdapter.mock.calls[0]?.[0];
      expect(firstCallArgs?.defaultControls?.[0]?.["8"]?.value).toBe("k");
      // SNES 'b' defaults to btn:0 (south), calibrated to btn:2 -> BUTTON_3
      expect(firstCallArgs?.defaultControls?.[0]?.["0"]?.value2).toBe("BUTTON_3");

      // Open Pause Menu -> click "Controles deste console"
      fireEvent.keyDown(window, { key: "Escape" });
      expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("pause-open-controls-btn"));
      expect(await screen.findByTestId("controller-config-modal")).toBeInTheDocument();

      // Rebind SNES 'a' keyboard key to 'KeyJ' inside modal
      fireEvent.click(screen.getByTestId("bind-kb-a"));
      fireEvent.keyDown(window, { code: "KeyJ", key: "j" });

      // Force rerender with updated mockPreferences (simulating React context state propagation)
      rerender(
        <EmbeddedWebPlayer
          game={sampleGame}
          system={snes}
          webCore={snesCore}
          romBytes={stableRomBytes}
          romFileName="Super Mario World (USA).sfc"
          runtimeAdapter={runtimeAdapter}
          onExit={vi.fn()}
        />,
      );

      // Close ControllerConfigModal via Voltar button
      const closeBtn = screen.getByRole("button", { name: /^Voltar$/i });
      fireEvent.click(closeBtn);

      await waitFor(() => {
        expect(handle1.saveState).toHaveBeenCalledTimes(1);
        expect(runtimeAdapter).toHaveBeenCalledTimes(2);
      });

      const secondCallArgs = runtimeAdapter.mock.calls[1]?.[0];
      expect(secondCallArgs?.defaultControls?.[0]?.["8"]?.value).toBe("j");
      await waitFor(() => {
        expect(handle2.loadState).toHaveBeenCalledWith(liveStateBytes);
      });
    } finally {
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("centralizes volume, mute, aspect ratio, shader filter, and fullscreen toggle inside the Esc Pause Menu without rebooting the game", async () => {
    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      setVolume: vi.fn(),
      destroy: vi.fn(),
    };
    const runtimeAdapter = vi.fn(async () => handle);

    render(
      <EmbeddedWebPlayer
        game={sampleGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={runtimeAdapter}
        onExit={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);
    });

    const playerDialog = screen.getByTestId("embedded-web-player");
    const requestFullscreenMock = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: playerDialog,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    const exitFullscreenMock = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    Object.defineProperty(playerDialog, "requestFullscreen", {
      configurable: true,
      value: requestFullscreenMock,
    });
    const origExitFullscreen = document.exitFullscreen;
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreenMock,
    });

    try {
      // Open Esc Pause Menu
      fireEvent.keyDown(window, { key: "Escape" });
      expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();

      // Volume slider & mute button
      const slider = screen.getByTestId("pause-volume-slider") as HTMLInputElement;
      fireEvent.change(slider, { target: { value: "35" } });
      expect(playerDialog).toHaveAttribute("data-volume", "35");
      expect(handle.setVolume).toHaveBeenLastCalledWith(0.35);

      fireEvent.click(screen.getByTestId("pause-mute-btn"));
      expect(playerDialog).toHaveAttribute("data-volume", "0");
      expect(handle.setVolume).toHaveBeenLastCalledWith(0);

      fireEvent.click(screen.getByTestId("pause-mute-btn"));
      expect(playerDialog).toHaveAttribute("data-volume", "35");

      // Quick Aspect Ratio & Shader switches without rebooting runtime
      fireEvent.click(screen.getByTestId("pause-aspect-stretch"));
      expect(playerDialog).toHaveAttribute("data-aspect-ratio", "stretch");

      fireEvent.click(screen.getByTestId("pause-filter-sharp"));
      expect(playerDialog).toHaveAttribute("data-shader-filter", "sharp");
      expect(screen.queryByTestId("web-player-crt-overlay")).not.toBeInTheDocument();
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);

      // Fullscreen toggle button inside Esc Menu
      fireEvent.click(screen.getByTestId("pause-fullscreen-btn"));
      expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
      expect(playerDialog).toHaveAttribute("data-fullscreen", "true");
      expect(screen.getByTestId("pause-fullscreen-btn")).toHaveTextContent(/Sair Tela Cheia/i);

      fireEvent.click(screen.getByTestId("pause-fullscreen-btn"));
      expect(exitFullscreenMock).toHaveBeenCalledTimes(1);
      expect(playerDialog).toHaveAttribute("data-fullscreen", "false");
    } finally {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      Object.defineProperty(document, "exitFullscreen", {
        configurable: true,
        value: origExitFullscreen,
      });
    }
  });

  it("toggles fullscreen on the outer wrapper on double-click (ignoring Pause Menu & virtual touch controls)", async () => {
    const coreLoader = vi.fn(async () => undefined);
    render(
      <EmbeddedWebPlayer
        game={sampleGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        coreLoader={coreLoader}
        onExit={vi.fn()}
      />,
    );

    const playerDialog = screen.getByTestId("embedded-web-player");
    const stage = screen.getByTestId("web-player-stage");
    const iframe = (await screen.findByTestId("web-player-iframe")) as HTMLIFrameElement;

    const requestFullscreenMock = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: playerDialog,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    const exitFullscreenMock = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    Object.defineProperty(playerDialog, "requestFullscreen", {
      configurable: true,
      value: requestFullscreenMock,
    });
    const origExitFullscreen = document.exitFullscreen;
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreenMock,
    });

    try {
      // Double-clicking a virtual touch control must NOT toggle fullscreen
      const virtualPad = document.createElement("div");
      virtualPad.className = "ejs_virtual_gamepad";
      stage.appendChild(virtualPad);
      fireEvent.dblClick(virtualPad);
      expect(requestFullscreenMock).not.toHaveBeenCalled();

      // Double-clicking the game stage enters fullscreen on outer wrapper
      fireEvent.dblClick(stage);
      expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
      expect(playerDialog).toHaveAttribute("data-fullscreen", "true");

      // Double-clicking again exits fullscreen
      fireEvent.dblClick(stage);
      expect(exitFullscreenMock).toHaveBeenCalledTimes(1);
      expect(playerDialog).toHaveAttribute("data-fullscreen", "false");

      // Forwarded iframe dblclick also toggles fullscreen
      const match = iframe.srcdoc.match(/"sessionId":"([^"]+)"/);
      const sessionId = match![1]!;
      const postMessageSpy = vi.fn();
      Object.defineProperty(iframe, "contentWindow", {
        configurable: true,
        value: { postMessage: postMessageSpy },
      });
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: iframe.contentWindow,
          data: {
            channel: "saudades-web-player",
            sessionId,
            type: "dblclick-fullscreen",
          },
        }),
      );
      expect(requestFullscreenMock).toHaveBeenCalledTimes(2);

      // While Pause Menu is open, double-clicks must be ignored
      fireEvent.keyDown(window, { key: "Escape" });
      expect(await screen.findByTestId("web-player-pause-menu")).toBeInTheDocument();
      fireEvent.dblClick(stage);
      expect(exitFullscreenMock).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      Object.defineProperty(document, "exitFullscreen", {
        configurable: true,
        value: origExitFullscreen,
      });
    }
  });

  it("translates generic calibrated & custom-mapped pads into a Virtual Standard Gamepad inside the iframe shim and zeros inputs while paused", async () => {
    const { buildEmulatorJsVirtualPadControls, updateSystemControlBinding } =
      await import("@/lib/controller-mapping");
    const {
      buildVirtualGamepadSpec,
      computeVirtualStandardGamepads,
      createVirtualGamepadRuntimeState,
    } = await import("@/lib/virtual-gamepad-shim");

    // 1. Custom SNES remap: SNES 'a' uses physical standard South (btn:0 -> default is btn:1)
    let profiles = updateSystemControlBinding(DEFAULT_CONTROLLER_PROFILES_STATE, "snes", "a", {
      gamepad: "btn:0",
    });
    // Plus Generic USB calibration: physical btn:7 acts as canonical South ('a' -> btn:0),
    // and physical POV Hat axes[9] acts as D-pad
    profiles = {
      ...profiles,
      genericCalibrations: {
        "USB Arcade Pad": {
          gamepadId: "USB Arcade Pad",
          displayName: "USB Arcade Pad",
          brand: "generic",
          updatedAt: "2026-01-01T00:00:00.000Z",
          bindings: {
            a: "btn:7",
            b: "btn:6",
            up: "hat:9:up",
            start: "btn:11",
            select: "btn:10",
          },
        },
      },
    };

    const spec = buildVirtualGamepadSpec("snes", profiles);
    const ejsControls = buildEmulatorJsVirtualPadControls("snes", profiles);
    // EmulatorJS SNES index 0 (B -> btn:0) expects BUTTON_1; index 8 (A -> btn:1) expects BUTTON_2
    expect(ejsControls[0]?.["0"]?.value2).toBe("BUTTON_1");
    expect(ejsControls[0]?.["8"]?.value2).toBe("BUTTON_2");
    expect(ejsControls[0]?.["2"]?.value2).toBe("SELECT");
    expect(ejsControls[0]?.["3"]?.value2).toBe("START");
    expect(ejsControls[0]?.["10"]?.value2).toBe("LEFT_TOP_SHOULDER");
    expect(ejsControls[0]?.["11"]?.value2).toBe("RIGHT_TOP_SHOULDER");
    // EmulatorJS SNES index 4 (UP) expects DPAD_UP (virtual button 12)
    expect(ejsControls[0]?.["4"]?.value2).toBe("DPAD_UP");

    const runtime = createVirtualGamepadRuntimeState();
    const makeGenericPad = (pressedButtons: number[], hatVal = 3.2857, trigger5 = -1): Gamepad =>
      ({
        id: "USB Arcade Pad",
        index: 1,
        connected: true,
        mapping: "",
        timestamp: 200,
        buttons: Array.from({ length: 16 }, (_, idx) => ({
          pressed: pressedButtons.includes(idx),
          touched: pressedButtons.includes(idx),
          value: pressedButtons.includes(idx) ? 1 : 0,
        })),
        // axis 5 rests at -1 (must not misfire), axis 9 is POV hat
        axes: [0, 0, 0, 0, 0, trigger5, 0, 0, 0, hatVal],
        hapticActuators: [],
        vibrationActuator: null,
      }) as unknown as Gamepad;

    // Neutral baseline scan first
    const baselineOut = computeVirtualStandardGamepads([null, makeGenericPad([])], spec, runtime);
    expect(baselineOut).toHaveLength(1);
    expect(baselineOut[0]!.mapping).toBe("standard");
    expect(baselineOut[0]!.index).toBe(0);
    expect(baselineOut[0]!.buttons.every((b) => !b.pressed)).toBe(true);

    // Press calibrated physical btn:7 (-> canonical btn:0 -> SNES 'a' slot -> target btn:1) + POV Hat Up (-1 on axes[9] -> btn:12)
    const activeOut = computeVirtualStandardGamepads(
      [null, makeGenericPad([7], -1, -1)],
      spec,
      runtime,
    );
    expect(activeOut[0]!.buttons[1]!.pressed).toBe(true);
    expect(activeOut[0]!.buttons[12]!.pressed).toBe(true);
    // Claimed physical btn:7 must NOT phantom-trigger virtual button 7
    expect(activeOut[0]!.buttons[7]!.pressed).toBe(false);
    // Resting trigger at -1 stays 0
    expect(activeOut[0]!.axes).toEqual([0, 0, 0, 0]);
    expect(activeOut[0]!.timestamp).toBeGreaterThan(baselineOut[0]!.timestamp);

    // While paused, all virtual buttons/axes MUST read neutral
    const pausedOut = computeVirtualStandardGamepads(
      [null, makeGenericPad([7], -1, -1)],
      spec,
      runtime,
      { paused: true },
    );
    expect(pausedOut[0]!.buttons.every((b) => !b.pressed && b.value === 0)).toBe(true);
    expect(pausedOut[0]!.axes).toEqual([0, 0, 0, 0]);

    // Also verify buildWebPlayerIframeHtml embeds the shim before loader.js and installs navigator.getGamepads in the iframe
    mockPreferences.controllerProfiles = profiles;
    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [null, makeGenericPad([7], -1, -1)],
    });

    try {
      const coreLoader = vi.fn(async () => undefined);
      render(
        <EmbeddedWebPlayer
          game={sampleGame}
          system={snes}
          webCore={snesCore}
          romBytes={new Uint8Array([1, 2, 3])}
          romFileName="Super Mario World (USA).sfc"
          coreLoader={coreLoader}
          onExit={vi.fn()}
        />,
      );

      const iframe = (await screen.findByTestId("web-player-iframe")) as HTMLIFrameElement;
      const shimPos = iframe.srcdoc.indexOf("getVirtualGamepads");
      const loaderPos = iframe.srcdoc.indexOf('cfg.cdnBase + "loader.js"');
      expect(shimPos).toBeGreaterThan(0);
      expect(loaderPos).toBeGreaterThan(shimPos);

      // Verify focus is placed on iframe & canvas when game starts and when Pause Menu closes
      const canvasFocusSpy = vi.fn();
      const fakeCanvas = document.createElement("canvas");
      fakeCanvas.focus = canvasFocusSpy;
      const iframeDoc = document.implementation.createHTMLDocument("iframe");
      iframeDoc.body.appendChild(fakeCanvas);
      Object.defineProperty(iframe, "contentDocument", {
        configurable: true,
        value: iframeDoc,
      });

      const match = iframe.srcdoc.match(/"sessionId":"([^"]+)"/);
      const sessionId = match![1]!;
      const iframeWin = { postMessage: vi.fn(), focus: vi.fn() };
      Object.defineProperty(iframe, "contentWindow", {
        configurable: true,
        value: iframeWin,
      });

      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: iframeWin as unknown as Window,
          data: {
            channel: "saudades-web-player",
            sessionId,
            type: "game-start",
          },
        }),
      );

      await waitFor(() => {
        expect(canvasFocusSpy).toHaveBeenCalled();
      });
    } finally {
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("opens Pause Menu via Guide or calibrated Start+Select, navigates items/volume/aspect/filter via gamepad, and resumes with B", async () => {
    vi.useFakeTimers();

    mockPreferences.controllerProfiles = {
      ...DEFAULT_CONTROLLER_PROFILES_STATE,
      genericCalibrations: {
        "USB Pad": {
          gamepadId: "USB Pad",
          displayName: "USB Pad",
          brand: "generic",
          updatedAt: "2026-01-01T00:00:00.000Z",
          bindings: {
            start: "btn:11",
            select: "btn:10",
          },
        },
      },
    };

    const makePad = (pressedButtons: number[]): Gamepad =>
      ({
        id: "USB Pad",
        index: 0,
        connected: true,
        mapping: "",
        timestamp: 100,
        buttons: Array.from({ length: 17 }, (_, idx) => ({
          pressed: pressedButtons.includes(idx),
          touched: pressedButtons.includes(idx),
          value: pressedButtons.includes(idx) ? 1 : 0,
        })),
        axes: [0, 0, 0, 0],
        hapticActuators: [],
        vibrationActuator: null,
      }) as unknown as Gamepad;

    let currentPad = makePad([]);
    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [currentPad],
    });

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      setVolume: vi.fn(),
      destroy: vi.fn(),
    };
    const runtimeAdapter = vi.fn(async () => handle);

    try {
      render(
        <EmbeddedWebPlayer
          game={sampleGame}
          system={snes}
          webCore={snesCore}
          romBytes={new Uint8Array([1, 2, 3, 4])}
          romFileName="Super Mario World (USA).sfc"
          runtimeAdapter={runtimeAdapter}
          onExit={vi.fn()}
        />,
      );

      // Flush async mount + initial RAF
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(30);
      });

      // Calibrated Start+Select (btn:11 + btn:10) opens Pause Menu
      currentPad = makePad([10, 11]);
      act(() => {
        vi.advanceTimersByTime(25);
      });
      expect(screen.getByTestId("web-player-pause-menu")).toBeInTheDocument();
      expect(handle.pause).toHaveBeenCalledTimes(1);

      // Release Start+Select and clear 200ms pause open lock
      currentPad = makePad([]);
      act(() => {
        vi.advanceTimersByTime(230);
      });

      // Focus begins on "resume"
      expect(
        screen.getByTestId("web-player-pause-menu").querySelector('[data-pause-item="resume"]'),
      ).toHaveAttribute("data-gamepad-focused", "true");

      const pressNavButton = (btnIdx: number) => {
        currentPad = makePad([btnIdx]);
        act(() => {
          vi.advanceTimersByTime(25);
        });
        currentPad = makePad([]);
        act(() => {
          vi.advanceTimersByTime(25);
        });
      };

      // Move down: resume -> save-state -> restart -> volume
      pressNavButton(13); // down -> save-state
      expect(
        screen.getByTestId("web-player-pause-menu").querySelector('[data-pause-item="save-state"]'),
      ).toHaveAttribute("data-gamepad-focused", "true");

      pressNavButton(13); // down -> restart
      pressNavButton(13); // down -> turbo
      expect(
        screen.getByTestId("web-player-pause-menu").querySelector('[data-pause-item="turbo"]'),
      ).toHaveAttribute("data-gamepad-focused", "true");
      pressNavButton(13); // down -> volume
      expect(
        screen.getByTestId("web-player-pause-menu").querySelector('[data-pause-item="volume"]'),
      ).toHaveAttribute("data-gamepad-focused", "true");

      // Right increases volume (+10%: 65 -> 75)
      pressNavButton(15);
      const playerDialog = screen.getByTestId("embedded-web-player");
      expect(playerDialog).toHaveAttribute("data-volume", "75");

      // Down -> aspect; Right cycles 16:9 -> stretch
      pressNavButton(13);
      pressNavButton(15);
      expect(playerDialog).toHaveAttribute("data-aspect-ratio", "stretch");

      // Down -> filter; A (btn:0) cycles crt -> sharp
      pressNavButton(13);
      pressNavButton(0);
      expect(playerDialog).toHaveAttribute("data-shader-filter", "sharp");

      // B (btn:1) closes Pause Menu and resumes
      pressNavButton(1);
      expect(screen.queryByTestId("web-player-pause-menu")).not.toBeInTheDocument();
      expect(handle.resume).toHaveBeenCalled();

      // Guide button (btn:16) also opens Pause Menu
      pressNavButton(16);
      expect(screen.getByTestId("web-player-pause-menu")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("maps left analog stick beyond deadzone to D-pad on 2D consoles (SNES) without leaking into 3D consoles (N64), and eliminates phantom calibrated buttons", async () => {
    const {
      buildVirtualGamepadSpec,
      computeVirtualStandardGamepads,
      createVirtualGamepadRuntimeState,
    } = await import("@/lib/virtual-gamepad-shim");

    const snesSpec = buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE);
    const snesRuntime = createVirtualGamepadRuntimeState();

    const makeStickPad = (ax0: number, ax1: number, pressed: number[] = []): Gamepad =>
      ({
        id: "Xbox Wireless Controller",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 500,
        buttons: Array.from({ length: 17 }, (_, idx) => ({
          pressed: pressed.includes(idx),
          touched: pressed.includes(idx),
          value: pressed.includes(idx) ? 1 : 0,
        })),
        axes: [ax0, ax1, 0, 0],
        hapticActuators: [],
        vibrationActuator: null,
      }) as unknown as Gamepad;

    // Capture neutral baseline first
    computeVirtualStandardGamepads([makeStickPad(0, 0)], snesSpec, snesRuntime);

    // Inside deadzone: D-pad stays neutral
    const neutralSnes = computeVirtualStandardGamepads(
      [makeStickPad(0.1, -0.15)],
      snesSpec,
      snesRuntime,
    );
    expect(neutralSnes[0]!.buttons[12]!.pressed).toBe(false);
    expect(neutralSnes[0]!.buttons[15]!.pressed).toBe(false);

    // Beyond deadzone on 2D SNES: left stick right + up drives D-pad right (15) & up (12)
    const activeSnes = computeVirtualStandardGamepads(
      [makeStickPad(0.75, -0.6)],
      snesSpec,
      snesRuntime,
    );
    expect(activeSnes[0]!.buttons[15]!.pressed).toBe(true);
    expect(activeSnes[0]!.buttons[12]!.pressed).toBe(true);
    expect(activeSnes[0]!.buttons[13]!.pressed).toBe(false);
    expect(activeSnes[0]!.buttons[14]!.pressed).toBe(false);

    // On 3D N64 (has dedicated LEFT_STICK_SLOTS), left stick MUST NOT press D-pad buttons
    const n64Spec = buildVirtualGamepadSpec("n64", DEFAULT_CONTROLLER_PROFILES_STATE);
    const n64Runtime = createVirtualGamepadRuntimeState();
    computeVirtualStandardGamepads([makeStickPad(0, 0)], n64Spec, n64Runtime);
    const activeN64 = computeVirtualStandardGamepads(
      [makeStickPad(0.75, -0.6)],
      n64Spec,
      n64Runtime,
    );
    expect(activeN64[0]!.axes[0]).toBeCloseTo(0.75, 2);
    expect(activeN64[0]!.axes[1]).toBeCloseTo(-0.6, 2);
    expect(activeN64[0]!.buttons[12]!.pressed).toBe(false);
    expect(activeN64[0]!.buttons[15]!.pressed).toBe(false);

    // Generic swap calibration on SNES: physical btn:2 -> canonical btn:0; physical btn:0 -> canonical btn:1
    const swapSpec = buildVirtualGamepadSpec("snes", {
      ...DEFAULT_CONTROLLER_PROFILES_STATE,
      genericCalibrations: {
        "Swap Pad": {
          gamepadId: "Swap Pad",
          displayName: "Swap Pad",
          brand: "generic",
          updatedAt: "2026-01-01T00:00:00.000Z",
          bindings: { a: "btn:2", b: "btn:0" },
        },
      },
    });
    const swapRuntime = createVirtualGamepadRuntimeState();
    const swapPad = (pressed: number[]): Gamepad =>
      ({
        id: "Swap Pad",
        index: 0,
        connected: true,
        mapping: "",
        timestamp: 100,
        buttons: Array.from({ length: 12 }, (_, idx) => ({
          pressed: pressed.includes(idx),
          touched: pressed.includes(idx),
          value: pressed.includes(idx) ? 1 : 0,
        })),
        axes: [0, 0, 0, 0],
        hapticActuators: [],
        vibrationActuator: null,
      }) as unknown as Gamepad;

    const outA = computeVirtualStandardGamepads([swapPad([2])], swapSpec, swapRuntime);
    expect(outA[0]!.buttons[0]!.pressed).toBe(true);
    expect(outA[0]!.buttons[2]!.pressed).toBe(false);

    const outB = computeVirtualStandardGamepads([swapPad([0])], swapSpec, swapRuntime);
    expect(outB[0]!.buttons[1]!.pressed).toBe(true);
    expect(outB[0]!.buttons[0]!.pressed).toBe(false);
  });

  it("overrides Navigator.prototype.getGamepads in iframe, synthesizes gamepadconnected on listener registration, suppresses raw hardware events, and clears stale ejs-* localStorage keys", async () => {
    const { buildWebPlayerIframeHtml } = await import("@/components/nexo/EmbeddedWebPlayer");
    const { buildVirtualGamepadSpec, clearStaleEmulatorJsControlStorage } =
      await import("@/lib/virtual-gamepad-shim");
    const { buildEmulatorJsVirtualPadControls } = await import("@/lib/controller-mapping");

    // 1. Verify stale ejs-* localStorage control/settings cleanup preserves SAUDADES keys
    window.localStorage.setItem("ejs-snes-controls", '{"0":{"0":{"value2":"BUTTON_0"}}}');
    window.localStorage.setItem("ejs-settings", '{"controls":{"0":{}}}');
    window.localStorage.setItem("saudades-controller-profiles-v1", '{"version":1}');
    const removed = clearStaleEmulatorJsControlStorage(window.localStorage);
    expect(removed).toContain("ejs-snes-controls");
    expect(removed).toContain("ejs-settings");
    expect(window.localStorage.getItem("ejs-snes-controls")).toBeNull();
    expect(window.localStorage.getItem("ejs-settings")).toBeNull();
    expect(window.localStorage.getItem("saudades-controller-profiles-v1")).toBe('{"version":1}');

    // 2. Verify inline iframe shim script executes Navigator.prototype override + synthetic gamepadconnected
    const html = buildWebPlayerIframeHtml({
      channel: "saudades-web-player",
      sessionId: "test-session",
      parentOrigin: "*",
      cdnBase: "https://cdn.emulatorjs.org/stable/data/",
      ejsSystem: "snes",
      coreName: "snes9x",
      gameTitle: "Super Mario World",
      romUrl: "memory://rom/smw.sfc",
      biosUrl: null,
      accentColor: "#ff0000",
      volume01: 0.7,
      defaultOptions: {},
      defaultControls: buildEmulatorJsVirtualPadControls("snes", DEFAULT_CONTROLLER_PROFILES_STATE),
      virtualGamepadSpec: buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE),
      paused: false,
      timeoutMs: 1000,
      maxAttempts: 1,
      retryDelayMs: 10,
    });

    const configMatch = html.match(
      /<script id="saudades-player-config" type="application\/json">([\s\S]*?)<\/script>\s*<script>([\s\S]*?)<\/script>/,
    );
    expect(configMatch?.[1]).toBeTruthy();
    expect(configMatch?.[2]).toBeTruthy();

    const rawPad: Gamepad = {
      id: "DragonRise Generic USB",
      index: 2,
      connected: true,
      mapping: "",
      timestamp: 42,
      buttons: Array.from({ length: 12 }, () => ({ pressed: false, touched: false, value: 0 })),
      axes: [0, 0, 0, 0],
      hapticActuators: [],
      vibrationActuator: null,
    } as unknown as Gamepad;

    const fakeTarget = new EventTarget();
    const fakeNavigator = { getGamepads: () => [null, null, rawPad] };
    class FakeNavigator {
      getGamepads(): (Gamepad | null)[] {
        return [null, null, rawPad];
      }
    }
    FakeNavigator.prototype.getGamepads = () => [null, null, rawPad];
    Object.setPrototypeOf(fakeNavigator, FakeNavigator.prototype);

    const fakeWindow: Record<string, unknown> = {
      localStorage: window.localStorage,
      navigator: fakeNavigator,
      Navigator: FakeNavigator,
      parent: null,
      addEventListener: fakeTarget.addEventListener.bind(fakeTarget),
      removeEventListener: fakeTarget.removeEventListener.bind(fakeTarget),
      dispatchEvent: fakeTarget.dispatchEvent.bind(fakeTarget),
      setTimeout: () => 0,
      clearTimeout: () => {},
      focus: () => {},
    };
    fakeWindow["window"] = fakeWindow;
    fakeWindow["parent"] = fakeWindow;

    const fakeDocument = {
      getElementById: (id: string) =>
        id === "saudades-player-config"
          ? { textContent: configMatch![1] }
          : id === "saudades-ejs-player"
            ? { innerHTML: "" }
            : null,
      addEventListener: () => {},
      querySelector: () => null,
      createElement: () => ({}),
      body: { appendChild: () => {} },
    };

    // Strip void boot() at the tail so we test the synchronous shim setup directly without loading loader.js
    const shimBody = configMatch![2]!.replace(/void boot\(\);\s*\}\)\(\);?\s*$/, "})();");
    const runner = new Function("window", "document", "navigator", "Navigator", shimBody);
    runner(fakeWindow, fakeDocument, fakeNavigator, FakeNavigator);

    // Navigator.prototype.getGamepads AND navigator.getGamepads now return the Virtual Standard pad at index 0
    const protoPads = FakeNavigator.prototype.getGamepads.call(fakeNavigator);
    expect(protoPads).toHaveLength(1);
    expect(protoPads[0]?.id).toBe("SAUDADES Virtual Standard Controller");
    expect(protoPads[0]?.index).toBe(0);
    expect(protoPads[0]?.mapping).toBe("standard");

    // Registering a gamepadconnected listener after pad is active fires synthetic event via microtask
    const onConnected = vi.fn();
    (fakeWindow["addEventListener"] as typeof window.addEventListener)(
      "gamepadconnected",
      onConnected,
    );
    await Promise.resolve();
    expect(onConnected).toHaveBeenCalledTimes(1);
    const syntheticEvent = onConnected.mock.calls[0]?.[0] as unknown as { gamepad: Gamepad };
    expect(syntheticEvent.gamepad.id).toBe("SAUDADES Virtual Standard Controller");
    expect(syntheticEvent.gamepad.index).toBe(0);
    expect(syntheticEvent.gamepad.mapping).toBe("standard");

    // Raw hardware gamepadconnected event is suppressed in capture phase and never passes raw id/index
    const rawEvent = new Event("gamepadconnected") as unknown as { gamepad: Gamepad };
    Object.defineProperty(rawEvent, "gamepad", { value: rawPad });
    (fakeWindow["dispatchEvent"] as typeof window.dispatchEvent)(rawEvent as unknown as Event);
    for (const call of onConnected.mock.calls) {
      const ev = call[0] as unknown as { gamepad: Gamepad };
      expect(ev.gamepad.id).toBe("SAUDADES Virtual Standard Controller");
      expect(ev.gamepad.index).toBe(0);
    }
  });

  it("syncs EJS_emulator.gamepadSelection when GamepadHandler constructor beats listener registration, sets pt-BR & disableLocalStorage, and absorbs WakeLock NotAllowedError", async () => {
    const { buildWebPlayerIframeHtml } = await import("@/components/nexo/EmbeddedWebPlayer");
    const {
      buildVirtualGamepadSpec,
      computeVirtualStandardGamepads,
      createVirtualGamepadRuntimeState,
      syncEmulatorJsGamepadSelection,
    } = await import("@/lib/virtual-gamepad-shim");
    const { buildEmulatorJsVirtualPadControls } = await import("@/lib/controller-mapping");

    // 1. Direct unit test: simulate GamepadHandler constructor polling before EmulatorJS registered listener,
    // leaving EJS_emulator.gamepadSelection as ["", "", "", ""]
    const spec = buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE);
    const runtime = createVirtualGamepadRuntimeState();
    const rawPad: Gamepad = {
      id: "DualSense Wireless Controller",
      index: 0,
      connected: true,
      mapping: "standard",
      timestamp: 100,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      axes: [0, 0, 0, 0],
      hapticActuators: [],
      vibrationActuator: null,
    } as unknown as Gamepad;
    const virtualPads = computeVirtualStandardGamepads([rawPad], spec, runtime);
    expect(virtualPads[0]?.id).toBe("SAUDADES Virtual Standard Controller");

    const updateGamepadLabelsSpy = vi.fn();
    const simulatedEjs = {
      gamepadSelection: ["", "", "", ""],
      gamepad: {
        gamepads: [virtualPads[0]!],
        updateGamepadState: vi.fn(),
      },
      controls: { 0: {} } as Record<number, Record<string, { value?: string; value2?: string }>>,
      defaultControllers: {} as Record<number, Record<string, { value?: string; value2?: string }>>,
      updateGamepadLabels: updateGamepadLabelsSpy,
    };

    const defaultControls = buildEmulatorJsVirtualPadControls(
      "snes",
      DEFAULT_CONTROLLER_PROFILES_STATE,
    );
    const changed = syncEmulatorJsGamepadSelection(simulatedEjs, virtualPads, defaultControls);
    expect(changed).toBe(true);
    expect(simulatedEjs.gamepadSelection[0]).toBe("SAUDADES Virtual Standard Controller_0");
    expect(updateGamepadLabelsSpy).toHaveBeenCalledTimes(1);
    expect(simulatedEjs.controls[0]?.["0"]?.value2).toBe("BUTTON_1");
    expect(simulatedEjs.controls[0]?.["3"]?.value2).toBe("START");

    // Also test case where ejs.gamepad.gamepads starts empty and updateGamepadState populates it
    const updateLabels2 = vi.fn();
    const delayedEjs: {
      gamepadSelection: string[];
      gamepad: {
        gamepads: { id: string; index: number; connected: boolean }[];
        updateGamepadState: () => void;
      };
      updateGamepadLabels: () => void;
    } = {
      gamepadSelection: ["", "", "", ""],
      gamepad: {
        gamepads: [],
        updateGamepadState: vi.fn(() => {
          delayedEjs.gamepad.gamepads = [virtualPads[0]!];
        }),
      },
      updateGamepadLabels: updateLabels2,
    };
    expect(syncEmulatorJsGamepadSelection(delayedEjs, virtualPads)).toBe(true);
    expect(delayedEjs.gamepad.updateGamepadState).toHaveBeenCalledTimes(1);
    expect(delayedEjs.gamepadSelection[0]).toBe("SAUDADES Virtual Standard Controller_0");
    expect(updateLabels2).toHaveBeenCalledTimes(1);

    // 2. Verify iframe srcdoc configures EJS_language = "pt-BR", EJS_disableLocalStorage = true, EJS_ready, and WakeLock safe wrapper
    const html = buildWebPlayerIframeHtml({
      channel: "saudades-web-player",
      sessionId: "test-ejs-sync",
      parentOrigin: "*",
      cdnBase: "https://cdn.emulatorjs.org/stable/data/",
      ejsSystem: "snes",
      coreName: "snes9x",
      gameTitle: "Super Mario World",
      romUrl: "memory://rom/smw.sfc",
      biosUrl: null,
      accentColor: "#ff0000",
      volume01: 0.7,
      defaultOptions: {},
      defaultControls,
      virtualGamepadSpec: spec,
      paused: false,
      timeoutMs: 1000,
      maxAttempts: 1,
      retryDelayMs: 10,
    });

    expect(html).toContain('window.EJS_language = "pt-BR"');
    expect(html).toContain("window.EJS_disableLocalStorage = true");
    expect(html).toContain("window.EJS_ready = function");

    const configMatch = html.match(
      /<script id="saudades-player-config" type="application\/json">([\s\S]*?)<\/script>\s*<script>([\s\S]*?)<\/script>/,
    );
    const wakeLockSpy = vi.fn(async () => {
      throw new DOMException("Access denied by Permissions Policy", "NotAllowedError");
    });
    const fakeTarget = new EventTarget();
    const fakeNavigator = {
      getGamepads: () => [rawPad],
      wakeLock: { request: wakeLockSpy },
    };
    const iframeEjsLabelsSpy = vi.fn();
    const fakeWindow: Record<string, unknown> = {
      localStorage: window.localStorage,
      navigator: fakeNavigator,
      parent: null,
      addEventListener: fakeTarget.addEventListener.bind(fakeTarget),
      removeEventListener: fakeTarget.removeEventListener.bind(fakeTarget),
      dispatchEvent: fakeTarget.dispatchEvent.bind(fakeTarget),
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      focus: () => {},
      EJS_emulator: {
        gamepadSelection: ["", "", "", ""],
        gamepad: {
          gamepads: [virtualPads[0]!],
          updateGamepadState: () => {},
        },
        updateGamepadLabels: iframeEjsLabelsSpy,
      },
    };
    fakeWindow["window"] = fakeWindow;
    fakeWindow["parent"] = fakeWindow;

    const fakeDocument = {
      getElementById: (id: string) =>
        id === "saudades-player-config"
          ? { textContent: configMatch![1] }
          : id === "saudades-ejs-player"
            ? { innerHTML: "" }
            : null,
      addEventListener: () => {},
      querySelector: () => null,
      createElement: () => ({}),
      body: { appendChild: () => {} },
    };

    const shimBody = configMatch![2]!.replace(/void boot\(\);\s*\}\)\(\);?\s*$/, "})();");
    new Function("window", "document", "navigator", shimBody)(
      fakeWindow,
      fakeDocument,
      fakeNavigator,
    );

    // Calling navigator.wakeLock.request must NOT throw or reject unhandled on NotAllowedError
    const sentinel = await (
      fakeNavigator.wakeLock.request as (type: string) => Promise<{
        released: boolean;
        release: () => Promise<void>;
      }>
    )("screen");
    expect(wakeLockSpy).toHaveBeenCalledTimes(1);
    expect(sentinel.released).toBe(false);
    await expect(sentinel.release()).resolves.toBeUndefined();

    // Calling syncVirtualGamepads inside iframe populates EJS_emulator.gamepadSelection[0]
    (fakeWindow["__saudadesSyncVirtualGamepads"] as () => void)();
    const emuAfter = fakeWindow["EJS_emulator"] as { gamepadSelection: string[] };
    expect(emuAfter.gamepadSelection[0]).toBe("SAUDADES Virtual Standard Controller_0");
    expect(iframeEjsLabelsSpy).toHaveBeenCalledTimes(1);
  });

  it("supports custom keyboard & gamepad Hold-to-Turbo and auto-disables on gamepaddisconnected", async () => {
    vi.useFakeTimers();

    mockPreferences.controllerProfiles = {
      version: 1,
      labelStyle: "xbox",
      perSystem: {},
      globalTurbo: {
        keyboard: "KeyF",
        gamepad: "btn:5",
        updatedAt: "2026-06-01T00:00:00.000Z",
      },
    };

    const makePad = (pressedButtons: number[]): Gamepad =>
      ({
        id: "Xbox Wireless Controller",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 100,
        buttons: Array.from({ length: 17 }, (_, idx) => ({
          pressed: pressedButtons.includes(idx),
          touched: pressedButtons.includes(idx),
          value: pressedButtons.includes(idx) ? 1 : 0,
        })),
        axes: [0, 0, 0, 0],
        hapticActuators: [],
        vibrationActuator: null,
      }) as unknown as Gamepad;

    let currentPad: Gamepad | null = makePad([]);
    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => (currentPad ? [currentPad] : []),
    });

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      setVolume: vi.fn(),
      setFastForward: vi.fn(),
      destroy: vi.fn(),
    };
    const runtimeAdapter = vi.fn(async () => handle);

    try {
      render(
        <EmbeddedWebPlayer
          game={sampleGame}
          system={snes}
          webCore={snesCore}
          romBytes={new Uint8Array([1, 2, 3, 4])}
          romFileName="Super Mario World (USA).sfc"
          runtimeAdapter={runtimeAdapter}
          onExit={vi.fn()}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(runtimeAdapter).toHaveBeenCalledTimes(1);

      // Custom keyboard KeyF hold/release
      fireEvent.keyDown(window, { code: "KeyF", key: "f" });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(true);
      fireEvent.keyUp(window, { code: "KeyF", key: "f" });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(false);

      // Gamepad btn:5 hold activates Turbo, release immediately deactivates
      currentPad = makePad([5]);
      act(() => {
        vi.advanceTimersByTime(30);
      });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(true);
      expect(screen.queryByTestId("web-player-turbo-badge")).not.toBeInTheDocument();

      currentPad = makePad([]);
      act(() => {
        vi.advanceTimersByTime(30);
      });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(false);

      // Gamepad disconnect while holding immediately turns Turbo off
      currentPad = makePad([5]);
      act(() => {
        vi.advanceTimersByTime(30);
      });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(true);
      currentPad = null;
      act(() => {
        window.dispatchEvent(new Event("gamepaddisconnected"));
      });
      expect(handle.setFastForward).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
      Object.defineProperty(navigator, "getGamepads", {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });

  it("preserves numeric keyCodes and calls setupKeys() on control updates without overwriting keys across 60fps getGamepads() polls", async () => {
    const { buildWebPlayerIframeHtml } = await import("@/components/nexo/EmbeddedWebPlayer");
    const {
      buildVirtualGamepadSpec,
      computeVirtualStandardGamepads,
      createVirtualGamepadRuntimeState,
      syncEmulatorJsGamepadSelection,
    } = await import("@/lib/virtual-gamepad-shim");
    const { buildEmulatorJsVirtualPadControls, updateSystemControlBinding } =
      await import("@/lib/controller-mapping");

    const KEY_MAP: Record<string, number> = {
      z: 90,
      x: 88,
      a: 65,
      s: 83,
      q: 81,
      e: 69,
      k: 75,
      enter: 13,
      shift: 16,
      "up arrow": 38,
      "down arrow": 40,
      "left arrow": 37,
      "right arrow": 39,
    };

    const makeEmulatorWithSetupKeys = (): EmulatorJsInstanceLike & {
      setupKeys: ReturnType<typeof vi.fn>;
    } => {
      const emu: EmulatorJsInstanceLike & { setupKeys: ReturnType<typeof vi.fn> } = {
        gamepadSelection: ["", "", "", ""],
        gamepad: { gamepads: [], updateGamepadState: vi.fn() },
        controls: {
          0: {
            "0": { value: 90, value2: "BUTTON_1" },
            "3": { value: 13, value2: "START" },
            "4": { value: 38, value2: "DPAD_UP" },
          },
        },
        defaultControllers: {},
        setupKeys: vi.fn(() => {
          const p0 = emu.controls?.[0];
          if (!p0) return;
          for (const k of Object.keys(p0)) {
            const raw = p0[k]?.value;
            if (typeof raw === "string") {
              p0[k]!.value = KEY_MAP[raw.toLowerCase()] ?? -1;
            }
          }
        }),
        updateGamepadLabels: vi.fn(),
      };
      return emu;
    };

    const defaultControls = buildEmulatorJsVirtualPadControls(
      "snes",
      DEFAULT_CONTROLLER_PROFILES_STATE,
    );
    const spec = buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE);
    const runtime = createVirtualGamepadRuntimeState();
    const pad: Gamepad = {
      id: "Xbox Wireless Controller",
      index: 0,
      connected: true,
      mapping: "standard",
      timestamp: 100,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      axes: [0, 0, 0, 0],
      hapticActuators: [],
      vibrationActuator: null,
    } as unknown as Gamepad;
    const vPads = computeVirtualStandardGamepads([pad], spec, runtime);

    // 1. Repeated 60fps syncs NEVER overwrite numeric keyCodes (90, 13, 38) with strings ("z", "enter", "up arrow")
    const ejs = makeEmulatorWithSetupKeys();
    for (let frame = 0; frame < 5; frame += 1) {
      syncEmulatorJsGamepadSelection(ejs, vPads, defaultControls);
    }
    expect(ejs.controls?.[0]?.["0"]?.value).toBe(90);
    expect(ejs.controls?.[0]?.["0"]?.value2).toBe("BUTTON_1");
    expect(ejs.controls?.[0]?.["3"]?.value).toBe(13);
    expect(ejs.controls?.[0]?.["3"]?.value2).toBe("START");
    expect(ejs.controls?.[0]?.["4"]?.value).toBe(38);
    expect(ejs.controls?.[0]?.["4"]?.value2).toBe("DPAD_UP");
    expect(ejs.controls?.[0]?.["8"]?.value).toBe(88); // initialized from "x" & converted by setupKeys()
    expect(ejs.controls?.[0]?.["8"]?.value2).toBe("BUTTON_2");
    expect(ejs.setupKeys).toHaveBeenCalledTimes(1);

    // 2. Changing a keyboard binding at runtime updates the key and re-runs setupKeys() -> numeric 75
    const updatedProfiles = updateSystemControlBinding(
      DEFAULT_CONTROLLER_PROFILES_STATE,
      "snes",
      "a",
      { keyboard: "KeyK" },
    );
    const updatedControls = buildEmulatorJsVirtualPadControls("snes", updatedProfiles);
    syncEmulatorJsGamepadSelection(ejs, vPads, updatedControls);
    expect(ejs.controls?.[0]?.["8"]?.value).toBe(75);
    expect(ejs.controls?.[0]?.["8"]?.value2).toBe("BUTTON_2");
    expect(ejs.setupKeys).toHaveBeenCalledTimes(2);

    // 3. Inline iframe fallback getGamepads() loop also preserves numeric keyCodes & calls setupKeys()
    const html = buildWebPlayerIframeHtml({
      channel: "saudades-web-player",
      sessionId: "test-keys-preserve",
      parentOrigin: "*",
      cdnBase: "https://cdn.emulatorjs.org/stable/data/",
      ejsSystem: "snes",
      coreName: "snes9x",
      gameTitle: "Super Mario World",
      romUrl: "memory://rom/smw.sfc",
      biosUrl: null,
      accentColor: "#ff0000",
      volume01: 0.7,
      defaultOptions: {},
      defaultControls,
      virtualGamepadSpec: spec,
      paused: false,
      timeoutMs: 1000,
      maxAttempts: 1,
      retryDelayMs: 10,
    });
    const configMatch = html.match(
      /<script id="saudades-player-config" type="application\/json">([\s\S]*?)<\/script>\s*<script>([\s\S]*?)<\/script>/,
    );
    const inlineEjs = makeEmulatorWithSetupKeys();
    const fakeTarget = new EventTarget();
    const fakeNavigator = { getGamepads: () => [pad] };
    const fakeWindow: Record<string, unknown> = {
      localStorage: window.localStorage,
      navigator: fakeNavigator,
      parent: null,
      addEventListener: fakeTarget.addEventListener.bind(fakeTarget),
      removeEventListener: fakeTarget.removeEventListener.bind(fakeTarget),
      dispatchEvent: fakeTarget.dispatchEvent.bind(fakeTarget),
      setTimeout: () => 0,
      clearTimeout: () => {},
      focus: () => {},
      EJS_emulator: inlineEjs,
    };
    fakeWindow["window"] = fakeWindow;
    fakeWindow["parent"] = fakeWindow;
    const fakeDocument = {
      getElementById: (id: string) =>
        id === "saudades-player-config" ? { textContent: configMatch![1] } : null,
      addEventListener: () => {},
      querySelector: () => null,
      createElement: () => ({}),
      body: { appendChild: () => {} },
    };
    const shimBody = configMatch![2]!.replace(/void boot\(\);\s*\}\)\(\);?\s*$/, "})();");
    new Function("window", "document", "navigator", shimBody)(
      fakeWindow,
      fakeDocument,
      fakeNavigator,
    );
    (fakeNavigator.getGamepads as () => Gamepad[])();
    (fakeNavigator.getGamepads as () => Gamepad[])();
    expect(inlineEjs.controls?.[0]?.["0"]?.value).toBe(90);
    expect(inlineEjs.controls?.[0]?.["3"]?.value).toBe(13);
    expect(inlineEjs.controls?.[0]?.["8"]?.value).toBe(88);
    expect(inlineEjs.setupKeys).toHaveBeenCalledTimes(1);
  });

  it("intercepts ONLY the configured Turbo key without calling preventDefault/stopPropagation on gameplay keys, and restores focus to ejs.elements.parent", async () => {
    const { buildWebPlayerIframeHtml } = await import("@/components/nexo/EmbeddedWebPlayer");
    const { buildVirtualGamepadSpec } = await import("@/lib/virtual-gamepad-shim");
    const { buildEmulatorJsVirtualPadControls } = await import("@/lib/controller-mapping");

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      setVolume: vi.fn(),
      setFastForward: vi.fn(),
      destroy: vi.fn(),
    };
    render(
      <EmbeddedWebPlayer
        game={sampleGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => handle}
        onExit={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("embedded-web-player")).toBeInTheDocument();
    });

    // Parent window: Space triggers Turbo & prevents default, while ArrowUp, KeyZ, Enter pass cleanly untouched
    for (const gpKey of [
      { code: "ArrowUp", key: "ArrowUp" },
      { code: "KeyZ", key: "z" },
      { code: "Enter", key: "Enter" },
    ]) {
      const ev = new KeyboardEvent("keydown", {
        ...gpKey,
        bubbles: true,
        cancelable: true,
      });
      const stopSpy = vi.spyOn(ev, "stopPropagation");
      act(() => {
        window.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
      expect(stopSpy).not.toHaveBeenCalled();
      expect(handle.setFastForward).not.toHaveBeenCalledWith(true);
    }

    const spaceEv = new KeyboardEvent("keydown", {
      code: "Space",
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(spaceEv);
    });
    expect(spaceEv.defaultPrevented).toBe(true);
    expect(handle.setFastForward).toHaveBeenLastCalledWith(true);
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(handle.setFastForward).toHaveBeenLastCalledWith(false);

    // Iframe capture listener & focusGameSurface (ejs.elements.parent + canvas)
    const html = buildWebPlayerIframeHtml({
      channel: "saudades-web-player",
      sessionId: "test-iframe-keys",
      parentOrigin: "*",
      cdnBase: "https://cdn.emulatorjs.org/stable/data/",
      ejsSystem: "snes",
      coreName: "snes9x",
      gameTitle: "Super Mario World",
      romUrl: "memory://rom/smw.sfc",
      biosUrl: null,
      accentColor: "#ff0000",
      volume01: 0.7,
      defaultOptions: {},
      defaultControls: buildEmulatorJsVirtualPadControls("snes", DEFAULT_CONTROLLER_PROFILES_STATE),
      virtualGamepadSpec: buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE),
      paused: false,
      turboKeyCode: "Space",
      timeoutMs: 1000,
      maxAttempts: 1,
      retryDelayMs: 10,
    });
    const configMatch = html.match(
      /<script id="saudades-player-config" type="application\/json">([\s\S]*?)<\/script>\s*<script>([\s\S]*?)<\/script>/,
    );
    const fakeTarget = new EventTarget();
    const emuParentEl = document.createElement("div");
    const emuParentFocusSpy = vi.fn();
    emuParentEl.focus = emuParentFocusSpy;
    const canvasEl = document.createElement("canvas");
    const canvasFocusSpy = vi.fn();
    canvasEl.focus = canvasFocusSpy;
    const postToParentSpy = vi.fn();

    const fakeWindow: Record<string, unknown> = {
      localStorage: window.localStorage,
      navigator: { getGamepads: () => [] },
      parent: { postMessage: postToParentSpy },
      addEventListener: fakeTarget.addEventListener.bind(fakeTarget),
      removeEventListener: fakeTarget.removeEventListener.bind(fakeTarget),
      dispatchEvent: fakeTarget.dispatchEvent.bind(fakeTarget),
      setTimeout: () => 0,
      clearTimeout: () => {},
      focus: vi.fn(),
      EJS_emulator: { elements: { parent: emuParentEl } },
    };
    fakeWindow["window"] = fakeWindow;
    const fakeDocument = {
      getElementById: (id: string) =>
        id === "saudades-player-config" ? { textContent: configMatch![1] } : null,
      addEventListener: () => {},
      querySelector: (sel: string) => (sel === "canvas" ? canvasEl : null),
      createElement: () => ({}),
      body: { appendChild: () => {} },
    };
    const shimBody = configMatch![2]!.replace(/void boot\(\);\s*\}\)\(\);?\s*$/, "})();");
    new Function("window", "document", "navigator", shimBody)(
      fakeWindow,
      fakeDocument,
      fakeWindow["navigator"],
    );

    // Gameplay keys in iframe must reach EJS_emulator.elements.parent untouched
    const childKeySpy = vi.fn();
    fakeTarget.addEventListener("keydown", childKeySpy);
    for (const gpKey of [
      { code: "ArrowUp", key: "ArrowUp" },
      { code: "KeyZ", key: "z" },
      { code: "Enter", key: "Enter" },
    ]) {
      const ev = new KeyboardEvent("keydown", { ...gpKey, bubbles: true, cancelable: true });
      fakeTarget.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(childKeySpy).toHaveBeenCalledTimes(3);

    // focus-surface message inside iframe focuses both EJS_emulator.elements.parent & canvas
    fakeTarget.dispatchEvent(
      new MessageEvent("message", {
        origin: "*",
        source: fakeWindow["parent"] as Window,
        data: {
          channel: "saudades-web-player",
          sessionId: "test-iframe-keys",
          type: "focus-surface",
        },
      }),
    );
    expect(emuParentFocusSpy).toHaveBeenCalled();
    expect(canvasFocusSpy).toHaveBeenCalled();
  });
});
