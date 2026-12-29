import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SPEEDRUN_SETTINGS_CONFIG, type SpeedrunSettingsConfig } from "@/lib/speedrun";

const { mockPreferences, mockUpdateSpeedrunConfig } = vi.hoisted(() => {
  const updateSpeedrunConfig = vi.fn();
  return {
    mockUpdateSpeedrunConfig: updateSpeedrunConfig,
    mockPreferences: {
      emulatorConfig: {
        global: {
          aspectRatio: "4:3" as const,
          shaderFilter: "sharp" as const,
          volume: 80,
          muted: false,
          vsync: true,
        },
        perEmulator: {},
      },
      controllerProfiles: {
        version: 1 as const,
        labelStyle: "auto" as const,
        perSystem: {},
      },
      speedrunConfig: {
        hudLayout: "dock",
        hotkeys: {
          splitOrStart: { keyboardCode: "F6", gamepadTokens: ["btn:11"] },
          reset: { keyboardCode: "F8", gamepadTokens: ["btn:10", "btn:11"] },
          pause: { keyboardCode: "KeyP", gamepadTokens: [] },
          undo: { keyboardCode: "Backspace", gamepadTokens: [] },
          skip: { keyboardCode: "PageDown", gamepadTokens: [] },
          finish: { keyboardCode: "F9", gamepadTokens: [] },
        },
      } as SpeedrunSettingsConfig,
      executionMode: "auto" as const,
      preferPcAgentForWebGames: false,
      gameExecutionOverrides: {},
      screenScraper: { connectionStatus: "disconnected" as const, username: "", password: "" },
    },
  };
});

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: mockPreferences,
    setGameExecutionOverride: vi.fn(),
    updateSpeedrunConfig: mockUpdateSpeedrunConfig,
    updateGlobalEmulatorConfig: vi.fn(),
    updateEmulatorOverride: vi.fn(),
  }),
}));

vi.mock("@/lib/agent-client", () => ({
  useDesktopAgent: () => ({ readyToExecute: false }),
}));

vi.mock("@/lib/enrichment-orchestrator", () => ({
  useOptionalEnrichment: () => null,
}));

import {
  EmbeddedWebPlayer,
  WEB_PLAYER_MESSAGE_CHANNEL,
  buildWebPlayerIframeHtml,
  type WebPlayerRuntimeHandle,
} from "@/components/nexo/EmbeddedWebPlayer";
import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { getSystem } from "@/data/systems";
import { getWebCoreSpec } from "@/data/web-cores";
import { LibraryProvider, useLibrary } from "@/lib/library";
import type { Game } from "@/lib/library-core";
import { clearWebSaveState } from "@/lib/web-state-storage";

describe("Speedrun integration in EmbeddedWebPlayer and GameInfoModal", () => {
  const snes = getSystem("snes")!;
  const snesCore = getWebCoreSpec("snes");

  const baseGame: Game = {
    id: "speedrun-test-smw",
    systemId: "snes",
    title: "Super Mario World",
    romFileName: "Super Mario World (USA).sfc",
    verificationStatus: "verified",
    crc32: "b19ed489",
    source: "local",
    availability: "available",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
    speedrun: {
      mode: "rigorous",
      activeCategoryId: "cat-any",
      categories: [
        {
          id: "cat-any",
          name: "Any%",
          splits: ["Yoshi's Island", "Bowser"],
          attempts: 0,
          completedRuns: 0,
        },
      ],
    },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockPreferences.speedrunConfig = {
      ...DEFAULT_SPEEDRUN_SETTINGS_CONFIG,
      hudLayout: "dock",
      hotkeys: {
        splitOrStart: { keyboardCode: "F6", gamepadTokens: ["btn:11"] },
        reset: { keyboardCode: "F8", gamepadTokens: ["btn:10", "btn:11"] },
        pause: { keyboardCode: "KeyP", gamepadTokens: [] },
        undo: { keyboardCode: "Backspace", gamepadTokens: [] },
        skip: { keyboardCode: "PageDown", gamepadTokens: [] },
        finish: { keyboardCode: "F9", gamepadTokens: [] },
      },
    };
    await clearWebSaveState(baseGame.id);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("embeds strict Rigorous lock inside iframe HTML disabling EmulatorJS states, rewind, fast-forward and cheats", () => {
    const html = buildWebPlayerIframeHtml({
      channel: WEB_PLAYER_MESSAGE_CHANNEL,
      sessionId: "sess-rigor",
      parentOrigin: "*",
      cdnBase: "https://cdn.emulatorjs.org/stable/data/",
      ejsSystem: "snes",
      coreName: "snes9x",
      gameTitle: "Super Mario World",
      romUrl: "blob:rom",
      biosUrl: null,
      accentColor: "#ff4400",
      volume01: 0.8,
      defaultOptions: { rewind: "disabled" },
      defaultControls: {
        0: { 0: { value: "z", value2: "BUTTON_2" }, 16: { value: "q" } },
        1: {},
        2: {},
        3: {},
      },
      virtualGamepadSpec: {
        systemId: "snes",
        pauseTokens: ["btn:16"],
        slots: [],
        calibrations: {},
      },
      rigorousSpeedrun: true,
      speedrunHotkeyCodes: ["F6", "F8"],
      timeoutMs: 5000,
      maxAttempts: 1,
      retryDelayMs: 100,
    });

    expect(html).toContain('"rigorousSpeedrun":true');
    expect(html).toContain("window.EJS_Buttons");
    expect(html).toContain("saveState: false");
    expect(html).toContain("loadState: false");
    expect(html).toContain("fastForward: false");
    expect(html).toContain("rewind: false");
    expect(html).toContain("cheat: false");
    expect(html).toContain("rigorous-violation");
  });

  it("enforces Modo Rigoroso: clean restart on start, disables Save/Load State & Undo/Skip/Pause, and keeps timer running when Esc opens Pause Menu", async () => {
    let fakeNow = 10_000;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => fakeNow);

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => new Uint8Array([1, 2, 3])),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      destroy: vi.fn(),
    };
    const onRunComplete = vi.fn();

    render(
      <EmbeddedWebPlayer
        game={baseGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => handle}
        onSpeedrunRunComplete={onRunComplete}
        onExit={vi.fn()}
      />,
    );

    const hud = await screen.findByTestId("speedrun-hud");
    expect(hud).toHaveAttribute("data-layout", "dock");
    expect(hud).toHaveAttribute("data-mode", "rigorous");
    expect(screen.getByTestId("speedrun-mode-badge")).toHaveTextContent("RIGOROSO");

    const strip = screen.getByTestId("speedrun-rigorous-strip");
    expect(strip).toHaveTextContent(".dat Verificada ✓");
    expect(strip).toHaveTextContent("CRC32 B19ED489");
    expect(strip).toHaveTextContent("Core: snes9x");
    expect(strip).toHaveTextContent("States/Turbo OFF");

    // Start rigorous attempt -> clean restart() called
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(handle.restart).toHaveBeenCalledTimes(1);

    // Pause/Undo/Skip buttons must be disabled in Rigorous mode
    expect(screen.getByTestId("speedrun-pause-btn")).toBeDisabled();
    expect(screen.getByTestId("speedrun-undo-btn")).toBeDisabled();
    expect(screen.getByTestId("speedrun-skip-btn")).toBeDisabled();

    // Advance clock 2.5s, then open Esc Pause Menu
    fakeNow += 2_500;
    fireEvent.keyDown(window, { key: "Escape" });

    const pauseMenu = await screen.findByTestId("web-player-pause-menu");
    expect(pauseMenu).toBeInTheDocument();
    expect(screen.getByTestId("pause-rigorous-notice")).toBeInTheDocument();
    expect(screen.getByTestId("pause-save-state-btn")).toBeDisabled();
    expect(screen.getByTestId("pause-load-state-btn")).toBeDisabled();

    // Advance monotonic clock ANOTHER 3.0s WHILE paused on Esc -> Rigorous timer MUST NOT pause!
    fakeNow += 3_000;
    fireEvent.keyDown(window, { key: "Escape" });

    // Split 1 -> recorded elapsed time must be ~5,500ms (2,500 + 3,000), proving Esc did NOT pause the timer!
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).toHaveTextContent("00:05.50");

    // Advance 4.5s and complete final split
    fakeNow += 4_500;
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));

    expect(onRunComplete).toHaveBeenCalledTimes(1);
    expect(onRunComplete.mock.calls[0]?.[0]).toMatchObject({
      mode: "rigorous",
      valid: true,
      totalMs: 10_000,
      splitsMs: [5_500, 10_000],
      romCrc32: "B19ED489",
      romVerified: true,
      core: "snes9x",
    });
    expect(screen.getByTestId("speedrun-hud-pb")).toHaveTextContent("00:10.00");

    perfSpy.mockRestore();
  });

  it("allows Pause/Resume (including auto-pause on Esc), Undo, Skip and Save States in Modo Livre", async () => {
    let fakeNow = 50_000;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => fakeNow);

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => new Uint8Array([9, 8, 7])),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      destroy: vi.fn(),
    };
    const freeGame: Game = {
      ...baseGame,
      id: "speedrun-test-free",
      speedrun: {
        mode: "free",
        activeCategoryId: "cat-any",
        categories: [
          {
            id: "cat-any",
            name: "Any%",
            splits: ["Stage 1", "Stage 2", "Boss"],
            attempts: 0,
            completedRuns: 0,
          },
        ],
      },
    };
    const onRunComplete = vi.fn();

    render(
      <EmbeddedWebPlayer
        game={freeGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => handle}
        onSpeedrunRunComplete={onRunComplete}
        onExit={vi.fn()}
      />,
    );

    const hud = await screen.findByTestId("speedrun-hud");
    expect(hud).toHaveAttribute("data-mode", "free");
    expect(screen.getByTestId("speedrun-mode-badge")).toHaveTextContent("LIVRE");

    // Start free run -> does NOT force restart
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(handle.restart).not.toHaveBeenCalled();

    // Play 2.0s, then open Esc Pause Menu -> Free timer pauses for 5.0s while menu is open
    fakeNow += 2_000;
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await screen.findByTestId("pause-save-state-btn")).not.toBeDisabled();

    fakeNow += 5_000;
    fireEvent.keyDown(window, { key: "Escape" });

    // Split 1: elapsed must exclude the 5.0s spent paused on Esc -> 00:02.00
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).toHaveTextContent("00:02.00");

    // Test Undo Split -> rolls back split 0 so we are back at split index 0
    fireEvent.click(screen.getByTestId("speedrun-undo-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).not.toHaveTextContent("00:02.00");

    // Test Skip Split -> marks Stage 1 as "Pulado" and moves to Stage 2
    fireEvent.click(screen.getByTestId("speedrun-skip-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).toHaveTextContent("Pulado");

    // Manual Pause / Retomar works in Free mode
    fakeNow += 3_000;
    fireEvent.click(screen.getByTestId("speedrun-pause-btn"));
    expect(screen.getByTestId("speedrun-pause-btn")).toHaveTextContent("Retomar");
    fakeNow += 10_000;
    fireEvent.click(screen.getByTestId("speedrun-pause-btn"));

    // Finish Stage 2 & Boss after 1.0s
    fakeNow += 1_000;
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    fakeNow += 1_000;
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));

    expect(onRunComplete).toHaveBeenCalledTimes(1);
    expect(onRunComplete.mock.calls[0]?.[0]).toMatchObject({
      mode: "free",
      valid: true,
      totalMs: 7_000,
      splitsMs: [-1, 6_000, 7_000],
    });

    perfSpy.mockRestore();
  });

  it("renders PB, attempts, Rigorous/Free history and configures splits inside GameInfoModal", async () => {
    const gameWithHistory: Game = {
      ...baseGame,
      id: "dat-missing-snes-smw-history",
      availability: "missing",
      speedrun: {
        mode: "rigorous",
        activeCategoryId: "cat-any",
        categories: [
          {
            id: "cat-any",
            name: "Any%",
            splits: ["Start", "Finish"],
            pbTotalMs: 42_500,
            pbSplitsMs: [15_000, 42_500],
            attempts: 7,
            completedRuns: 2,
          },
        ],
        history: [
          {
            id: "run-r",
            categoryId: "cat-any",
            categoryName: "Any%",
            mode: "rigorous",
            valid: true,
            totalMs: 42_500,
            splitsMs: [15_000, 42_500],
            date: 2000,
          },
          {
            id: "run-f",
            categoryId: "cat-any",
            categoryName: "Any%",
            mode: "free",
            valid: false,
            invalidationReason: "Teste",
            totalMs: 39_100,
            splitsMs: [14_000, 39_100],
            date: 1000,
          },
        ],
      },
    };

    const onUpdateSpeedrun = vi.fn();

    render(
      <LibraryProvider>
        <GameInfoModal
          open={true}
          onOpenChange={vi.fn()}
          game={gameWithHistory}
          system={snes}
          allGamesInSystem={[gameWithHistory]}
          datEntries={[]}
          preferredVariants={{}}
          onPlayPrincipal={vi.fn()}
          onPlayVariant={vi.fn()}
          onSetPrincipalVariant={vi.fn()}
          onToggleFavorite={vi.fn()}
          onApplyMedia={vi.fn()}
          onUpdateSpeedrun={onUpdateSpeedrun}
        />
      </LibraryProvider>,
    );

    expect(await screen.findByTestId("game-info-speedrun-section")).toBeInTheDocument();
    expect(screen.getByTestId("game-info-speedrun-pb")).toHaveTextContent("00:42.50");
    expect(screen.getByTestId("game-info-speedrun-attempts")).toHaveTextContent("7");
    const historyBlock = screen.getByTestId("game-info-speedrun-history");
    expect(historyBlock).toHaveTextContent("Rigoroso");
    expect(historyBlock).toHaveTextContent("Livre");
    expect(historyBlock).toHaveTextContent("Invalidada");

    // Open Configurar Speedrun modal & edit bulk splits
    fireEvent.click(screen.getByTestId("game-info-speedrun-setup-btn"));
    const bulkTextarea = await screen.findByTestId("speedrun-bulk-splits-textarea");
    fireEvent.change(bulkTextarea, { target: { value: "Fase A\nFase B\nChefe" } });
    fireEvent.click(screen.getByTestId("speedrun-apply-bulk-btn"));

    await waitFor(() => {
      expect(onUpdateSpeedrun).toHaveBeenCalled();
    });
    const lastCall = onUpdateSpeedrun.mock.calls.at(-1)?.[1];
    expect(lastCall?.categories?.[0]?.splits).toEqual(["Fase A", "Fase B", "Chefe"]);

    // Verify helper hook usage does not conflict with LibraryProvider (starts clean by default)
    function Probe() {
      const lib = useLibrary();
      return <span data-testid="probe-count">{lib.ready ? lib.games.length : -1}</span>;
    }
    render(
      <LibraryProvider>
        <Probe />
      </LibraryProvider>,
    );
    expect(Number(screen.getByTestId("probe-count").textContent)).toBe(0);
  });

  it("restarts the game and immediately starts counting from 00:00.00 when Resetar Run is triggered, and finishes without exiting on Encerrar Speedrun hotkey", async () => {
    let fakeNow = 100_000;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => fakeNow);

    const handle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => new Uint8Array([1])),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      setFastForward: vi.fn(),
      destroy: vi.fn(),
    };
    const onRunComplete = vi.fn();
    const onExit = vi.fn();

    render(
      <EmbeddedWebPlayer
        game={baseGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => handle}
        onSpeedrunRunComplete={onRunComplete}
        onExit={onExit}
      />,
    );

    const hud = await screen.findByTestId("speedrun-hud");

    // Start first run, split once
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(hud).toHaveTextContent("Tentativa #1");
    expect(handle.restart).toHaveBeenCalledTimes(1);
    fakeNow += 3_000;
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).toHaveTextContent("00:03.00");

    // Press Resetar Run -> cold restart + increment attempts + auto-start counting from 00:00.00!
    fireEvent.click(screen.getByTestId("speedrun-reset-btn"));
    expect(handle.restart).toHaveBeenCalledTimes(2);
    expect(hud).toHaveTextContent("Tentativa #2");
    expect(screen.getByTestId("speedrun-split-row-0")).not.toHaveTextContent("00:03.00");

    // Because timer auto-started immediately at 00:00.00, advancing clock and splitting records from reset instant
    fakeNow += 4_250;
    fireEvent.click(screen.getByTestId("speedrun-split-btn"));
    expect(screen.getByTestId("speedrun-split-row-0")).toHaveTextContent("00:04.25");

    // Trigger Encerrar Speedrun (F9) while run is active -> stops timer and completes without restarting or exiting
    fakeNow += 2_000;
    fireEvent.keyDown(window, { code: "F9", key: "F9" });

    expect(onRunComplete).toHaveBeenCalledTimes(1);
    expect(onRunComplete.mock.calls[0]?.[0]).toMatchObject({
      totalMs: 6_250,
      splitsMs: [4_250, 6_250],
    });
    expect(handle.restart).toHaveBeenCalledTimes(2);
    expect(onExit).not.toHaveBeenCalled();

    perfSpy.mockRestore();
  });

  it("activates Hold-to-Turbo on Space with zero on-screen text, prevents HTML button clicks, auto-disables on Pause/blur/hidden, and strictly blocks in Modo Rigoroso", async () => {
    const freeHandle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => new Uint8Array([1])),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      setFastForward: vi.fn(),
      destroy: vi.fn(),
    };

    const freeGame: Game = {
      ...baseGame,
      id: "turbo-free-game",
      speedrun: {
        mode: "free",
        activeCategoryId: "cat-any",
        categories: [
          { id: "cat-any", name: "Any%", splits: ["Stage 1"], attempts: 0, completedRuns: 0 },
        ],
      },
    };

    const { unmount } = render(
      <EmbeddedWebPlayer
        game={freeGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => freeHandle}
        onExit={vi.fn()}
      />,
    );

    await screen.findByTestId("speedrun-hud");

    // Holding Space activates Turbo (1 call true) with ZERO text/badge overlaid on the game stage
    const adjacentSplitBtn = screen.getByTestId("speedrun-split-btn");
    adjacentSplitBtn.focus();
    const clickSpy = vi.fn();
    adjacentSplitBtn.addEventListener("click", clickSpy);

    const spaceDownEvent = new KeyboardEvent("keydown", {
      code: "Space",
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(spaceDownEvent);
    });
    expect(spaceDownEvent.defaultPrevented).toBe(true);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(true);
    expect(screen.queryByTestId("web-player-turbo-badge")).not.toBeInTheDocument();
    expect(screen.queryByText(/Fast-Forward ativo/i)).not.toBeInTheDocument();

    // Key repeat while held does NOT re-trigger or toggle off
    fireEvent.keyDown(window, { code: "Space", key: " ", repeat: true });
    expect(freeHandle.setFastForward).toHaveBeenCalledTimes(1);

    // Releasing Space immediately returns to 1x
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(false);

    // Auto-disables when Esc Pause Menu opens
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(false);

    // Pause Menu displays Turbo shortcut "Espaço" and opens ControllerConfigModal on Atalhos tab
    const turboPauseBtn = await screen.findByTestId("pause-turbo-btn");
    expect(turboPauseBtn).not.toBeDisabled();
    expect(turboPauseBtn).toHaveTextContent("Espaço");
    fireEvent.click(turboPauseBtn);
    expect(await screen.findByTestId("controller-config-modal")).toBeInTheDocument();

    // Close controls modal and resume gameplay
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("controller-config-modal")).not.toBeInTheDocument();
    });
    fireEvent.keyDown(window, { key: "Escape" });

    // Auto-disables on window blur
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(true);
    fireEvent.blur(window);
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(false);

    // Auto-disables on tab visibilitychange (hidden)
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(true);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(freeHandle.setFastForward).toHaveBeenLastCalledWith(false);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });

    unmount();

    // Rigorous Mode strictly blocks Turbo on Space hold & disables pause-turbo-btn
    const rigHandle: WebPlayerRuntimeHandle = {
      pause: vi.fn(),
      resume: vi.fn(),
      restart: vi.fn(),
      saveState: vi.fn(async () => new Uint8Array([1])),
      loadState: vi.fn(async () => undefined),
      setVolume: vi.fn(),
      setFastForward: vi.fn(),
      destroy: vi.fn(),
    };

    render(
      <EmbeddedWebPlayer
        game={baseGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Super Mario World (USA).sfc"
        runtimeAdapter={async () => rigHandle}
        onExit={vi.fn()}
      />,
    );

    await screen.findByTestId("speedrun-hud");
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(rigHandle.setFastForward).not.toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("web-player-turbo-badge")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    const rigPauseTurbo = await screen.findByTestId("pause-turbo-btn");
    expect(rigPauseTurbo).toBeDisabled();
    expect(rigPauseTurbo).toHaveTextContent("Bloqueado");
  });

  it("resets speedrun attempts cleanly with confirmation in GameInfoModal and SpeedrunSetupModal while preserving PB", async () => {
    const gameWithPb: Game = {
      ...baseGame,
      id: "dat-missing-reset-attempts-test",
      availability: "missing",
      speedrun: {
        mode: "rigorous",
        activeCategoryId: "cat-any",
        categories: [
          {
            id: "cat-any",
            name: "Any%",
            splits: ["Start", "Finish"],
            pbTotalMs: 33_330,
            pbSplitsMs: [12_000, 33_330],
            attempts: 9,
            completedRuns: 2,
          },
        ],
      },
    };
    const onUpdateFromInfo = vi.fn();

    const { unmount } = render(
      <LibraryProvider>
        <GameInfoModal
          open={true}
          onOpenChange={vi.fn()}
          game={gameWithPb}
          system={snes}
          allGamesInSystem={[gameWithPb]}
          datEntries={[]}
          preferredVariants={{}}
          onPlayPrincipal={vi.fn()}
          onPlayVariant={vi.fn()}
          onSetPrincipalVariant={vi.fn()}
          onToggleFavorite={vi.fn()}
          onApplyMedia={vi.fn()}
          onUpdateSpeedrun={onUpdateFromInfo}
        />
      </LibraryProvider>,
    );

    // 1. Zerar tentativas inside GameInfoModal with confirmation
    fireEvent.click(await screen.findByTestId("game-info-speedrun-reset-attempts-btn"));
    expect(screen.getByTestId("game-info-speedrun-reset-attempts-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("game-info-speedrun-confirm-reset-attempts-btn"));

    await waitFor(() => {
      expect(onUpdateFromInfo).toHaveBeenCalled();
    });
    const afterInfoReset = onUpdateFromInfo.mock.calls.at(-1)?.[1];
    expect(afterInfoReset?.categories?.[0]?.attempts).toBe(0);
    expect(afterInfoReset?.categories?.[0]?.pbTotalMs).toBe(33_330);
    expect(afterInfoReset?.categories?.[0]?.splits).toEqual(["Start", "Finish"]);

    unmount();

    // 2. Zerar tentativas inside SpeedrunSetupModal with confirmation (fresh game with 9 attempts)
    const onUpdateFromSetup = vi.fn();
    render(
      <LibraryProvider>
        <GameInfoModal
          open={true}
          onOpenChange={vi.fn()}
          game={gameWithPb}
          system={snes}
          allGamesInSystem={[gameWithPb]}
          datEntries={[]}
          preferredVariants={{}}
          onPlayPrincipal={vi.fn()}
          onPlayVariant={vi.fn()}
          onSetPrincipalVariant={vi.fn()}
          onToggleFavorite={vi.fn()}
          onApplyMedia={vi.fn()}
          onUpdateSpeedrun={onUpdateFromSetup}
        />
      </LibraryProvider>,
    );

    fireEvent.click(await screen.findByTestId("game-info-speedrun-setup-btn"));
    fireEvent.click(await screen.findByTestId("speedrun-setup-reset-attempts-btn"));
    expect(screen.getByTestId("speedrun-setup-reset-attempts-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("speedrun-setup-confirm-reset-attempts-btn"));

    await waitFor(() => {
      expect(onUpdateFromSetup).toHaveBeenCalled();
    });
    const afterSetupReset = onUpdateFromSetup.mock.calls.at(-1)?.[1];
    expect(afterSetupReset?.categories?.[0]?.attempts).toBe(0);
    expect(afterSetupReset?.categories?.[0]?.pbTotalMs).toBe(33_330);
  });
});
