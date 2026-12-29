import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  type ControllerProfilesState,
} from "@/lib/controller-mapping";
import type { Game } from "@/lib/library-core";

const { mockGames, mockAddPlayTime, mockLaunchViaAgent, mockGetAgentJobStatus, mockPreferences } =
  vi.hoisted(() => ({
    mockGames: {
      list: [] as Game[],
    },
    mockAddPlayTime: vi.fn(),
    mockLaunchViaAgent: vi.fn(),
    mockGetAgentJobStatus: vi.fn(),
    mockPreferences: {
      emulatorConfig: {
        global: {
          resolutionScale: "2x" as const,
          graphicsApi: "auto" as const,
          aspectRatio: "4:3" as const,
          vsync: true,
          shaderFilter: "sharp" as const,
          volume: 80,
          muted: false,
          exitShortcut: "start-select" as const,
        },
        perEmulator: {},
      },
      cacheLimitGb: null,
      biosDirectory: "",
      biosLinks: {} as Record<string, string>,
      animations: true,
      confirmExit: false,
      unifiedBackground: false,
      executionMode: "auto" as const,
      preferPcAgentForWebGames: false,
      pcLocalFolders: [],
      screenScraper: {
        connectionStatus: "disconnected" as const,
        username: "",
        password: "",
      },
      recentSystemIds: ["snes"],
      favoriteSystemIds: [],
      controllerProfiles: {
        version: 1,
        labelStyle: "auto",
        perSystem: {},
      } as ControllerProfilesState,
    },
  }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
}));

vi.mock("@/lib/library", () => ({
  useOptionalLibrary: () => ({
    games: mockGames.list,
    addPlayTime: mockAddPlayTime,
  }),
  useLibrary: () => ({
    games: mockGames.list,
    lastSystemId: "snes",
    setLastSystemId: vi.fn(),
    addPlayTime: mockAddPlayTime,
    resetToSamples: vi.fn(),
  }),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: mockPreferences,
    favoriteSystemIds: mockPreferences.favoriteSystemIds,
    recentSystemIds: mockPreferences.recentSystemIds,
    recordVisitedSystem: vi.fn(),
    updateGlobalEmulatorConfig: vi.fn(),
    updateEmulatorOverride: vi.fn(),
    updateControllerBinding: vi.fn(),
    resetControllerProfile: vi.fn(),
    copyControllerProfile: vi.fn(),
    setGamepadLabelStyle: vi.fn(),
    upsertGenericGamepadCalibration: vi.fn(),
    removeGenericGamepadCalibration: vi.fn(),
  }),
}));

vi.mock("@/lib/dat-catalog", () => ({
  useDatCatalog: () => ({
    status: {},
    lastVerification: null,
    progress: null,
    verifyLibrary: vi.fn(),
    importCustomDat: vi.fn(),
    clearDat: vi.fn(),
  }),
}));

vi.mock("@/lib/cloud-sync", () => ({
  useOptionalCloudSync: () => null,
  useCloudSync: () => ({
    isConnected: false,
    userEmail: null,
    busy: false,
    activeConflict: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    syncNow: vi.fn(),
    ensureBiosAvailable: vi.fn(async () => ({ status: "not-needed", filesCount: 0 })),
    prepareSaveBeforeLaunch: vi.fn(async () => undefined),
    downloadDriveRomToCache: vi.fn(),
    backupSaveAfterExit: vi.fn(async () => "local-only"),
    prepareAgentSaveBeforeLaunch: vi.fn(async () => undefined),
    backupAgentSaveAfterExit: vi.fn(async () => "local-only"),
    pendingSavesCount: 0,
  }),
}));

vi.mock("@/lib/emulator-manager", () => ({
  useEmulatorManager: () => ({
    manifest: { version: 1, emulators: { pcsx2: { version: "2.0.0" } }, roms: {} },
    installOrUpdate: vi.fn(async () => true),
    activeDownloads: {},
    updatableCount: 0,
    refreshState: vi.fn(async () => undefined),
  }),
}));

vi.mock("@/lib/agent-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/agent-client")>("@/lib/agent-client");
  return {
    ...actual,
    launchViaAgent: mockLaunchViaAgent,
    getAgentJobStatus: mockGetAgentJobStatus,
    stopAgentJob: vi.fn(async () => undefined),
    useDesktopAgent: () => ({
      connected: true,
      port: 48720,
      version: "1.0.0",
      platform: "win32",
      paired: true,
      emulators: { pcsx2: { version: "2.0.0" } },
      allowedFolderCount: 1,
      checking: false,
      pairing: false,
      waking: false,
      lastError: null,
      readyToExecute: true,
      refresh: vi.fn(),
      pair: vi.fn(),
      unpair: vi.fn(),
      wakeAndWait: vi.fn(),
      scanFolder: vi.fn(),
      removeCachedRom: vi.fn(),
    }),
  };
});

vi.mock("@/hooks/use-controls", () => ({
  useControls: vi.fn(),
  extractNavigationActionsFromGamepad: () => [],
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
    activeTokens: [],
  }),
}));

import { EmbeddedWebPlayer } from "@/components/nexo/EmbeddedWebPlayer";
import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { HomeModals } from "@/components/nexo/HomeModals";
import { LaunchOverlay } from "@/components/nexo/LaunchOverlay";
import { getSystem } from "@/data/systems";
import { getWebCoreSpec } from "@/data/web-cores";
import { consoleStyle } from "@/lib/console-theme";

describe("Play Time tracking and UI display", () => {
  const snes = getSystem("snes")!;
  const ps2 = getSystem("ps2")!;
  const snesCore = getWebCoreSpec("snes");

  const sampleSnesGame: Game = {
    id: "snes-chrono",
    systemId: "snes",
    title: "Chrono Trigger",
    romFileName: "Chrono Trigger (USA).sfc",
    source: "local",
    availability: "available",
    favorite: false,
    plays: 4,
    playTimeSeconds: 3 * 3600 + 15 * 60, // 3h 15min
    lastPlayed: "2026-06-15T20:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mockPreferences.controllerProfiles = { ...DEFAULT_CONTROLLER_PROFILES_STATE, perSystem: {} };
    mockGames.list = [sampleSnesGame];
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  it("EmbeddedWebPlayer counts active seconds only after game-start, pauses on Esc/hidden tab, and flushes every 30s + exit", async () => {
    vi.useFakeTimers();
    const coreLoader = vi.fn(async () => undefined);
    const onExit = vi.fn();

    render(
      <EmbeddedWebPlayer
        game={sampleSnesGame}
        system={snes}
        webCore={snesCore}
        romBytes={new Uint8Array([1, 2, 3, 4])}
        romFileName="Chrono Trigger (USA).sfc"
        coreLoader={coreLoader}
        onExit={onExit}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const iframe = screen.getByTestId("web-player-iframe") as HTMLIFrameElement;
    const match = iframe.srcdoc.match(/"sessionId":"([^"]+)"/);
    const sessionId = match![1]!;
    const fakeWin = { postMessage: vi.fn(), focus: vi.fn() };
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: fakeWin,
    });

    const sendIframeMsg = (type: string) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: fakeWin as unknown as Window,
          data: {
            channel: "saudades-web-player",
            sessionId,
            type,
          },
        }),
      );
    };

    // 1. Before game-start (only script-loaded), NO playtime should accumulate
    act(() => {
      sendIframeMsg("script-loaded");
    });
    act(() => {
      vi.advanceTimersByTime(35_000);
    });
    expect(mockAddPlayTime).not.toHaveBeenCalled();

    // 2. game-start arrives -> starts counting and flushes 30s at the 30s boundary
    act(() => {
      sendIframeMsg("game-start");
    });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mockAddPlayTime).toHaveBeenCalledTimes(1);
    expect(mockAddPlayTime).toHaveBeenLastCalledWith(sampleSnesGame.id, 30);

    // Play 10s more (buffered) then open Pause Menu (Esc) -> must stop counting during pause
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("web-player-pause-menu")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(45_000);
    });
    // Still only the initial 30s flush
    expect(mockAddPlayTime).toHaveBeenCalledTimes(1);

    // Resume from Pause Menu and play 5s -> hide browser tab via visibilitychange
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("web-player-pause-menu")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    act(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // 10s + 5s = 15s flushed safely when tab becomes hidden
    expect(mockAddPlayTime).toHaveBeenCalledTimes(2);
    expect(mockAddPlayTime).toHaveBeenLastCalledWith(sampleSnesGame.id, 15);

    // While hidden, advancing 40s adds ZERO seconds
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    expect(mockAddPlayTime).toHaveBeenCalledTimes(2);

    // Tab becomes visible again -> play 7s -> open Pause Menu -> click "Sair para o catálogo"
    act(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(7_000);
    });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /Sair para o catálogo/i }));

    expect(mockAddPlayTime).toHaveBeenCalledTimes(3);
    expect(mockAddPlayTime).toHaveBeenLastCalledWith(sampleSnesGame.id, 7);
    expect(onExit).toHaveBeenCalledWith(true);
    vi.useRealTimers();
  });

  it("LaunchOverlay records elapsed time between PC Agent 'running' and 'exited', ignoring launches that error before opening", async () => {
    vi.useFakeTimers();
    const ps2Game: Game = {
      id: "ps2-sotc",
      systemId: "ps2",
      title: "Shadow of the Colossus",
      localRomPath: "C:\\Roms\\PS2\\sotc.iso",
      source: "local",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    let pollCount = 0;
    let runningStartedAt: number | null = null;
    mockLaunchViaAgent.mockResolvedValueOnce({ jobId: "job-playtime-1" });
    mockGetAgentJobStatus.mockImplementation(async (jobId: string) => {
      pollCount += 1;
      if (pollCount === 1) {
        return {
          jobId,
          gameId: ps2Game.id,
          systemId: "ps2",
          title: ps2Game.title,
          phase: "launching",
          progress: 50,
          receivedBytes: 0,
          totalBytes: 0,
          message: "Abrindo...",
          startedAt: 1000,
        };
      }
      if (runningStartedAt === null) {
        runningStartedAt = Date.now();
      }
      if (Date.now() - runningStartedAt < 12_000) {
        return {
          jobId,
          gameId: ps2Game.id,
          systemId: "ps2",
          title: ps2Game.title,
          phase: "running",
          progress: 100,
          receivedBytes: 0,
          totalBytes: 0,
          message: "Jogando...",
          startedAt: 1000,
        };
      }
      return {
        jobId,
        gameId: ps2Game.id,
        systemId: "ps2",
        title: ps2Game.title,
        phase: "exited",
        progress: 100,
        receivedBytes: 0,
        totalBytes: 0,
        message: "Encerrado.",
        startedAt: 1000,
      };
    });

    const onDone = vi.fn();
    render(<LaunchOverlay game={ps2Game} system={ps2} viaAgent onDone={onDone} />);

    // Flush launchViaAgent + first poll ("launching")
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Advance into "running" and stay running across 450ms polls + 12s play session
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    // Let exit + backupAgentSaveAfterExit resolve
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(onDone).toHaveBeenCalledWith(true);
    expect(mockAddPlayTime).toHaveBeenCalledTimes(1);
    const recordedSeconds = mockAddPlayTime.mock.calls[0]?.[1] as number;
    expect(recordedSeconds).toBeGreaterThanOrEqual(12);

    // Failed pre-launch attempt must NOT record playtime
    mockAddPlayTime.mockClear();
    mockLaunchViaAgent.mockResolvedValueOnce({ jobId: "job-fail" });
    mockGetAgentJobStatus.mockResolvedValueOnce({
      jobId: "job-fail",
      gameId: ps2Game.id,
      systemId: "ps2",
      title: ps2Game.title,
      phase: "error",
      progress: 0,
      receivedBytes: 0,
      totalBytes: 0,
      error: "BIOS ausente",
      startedAt: 1000,
    });

    render(<LaunchOverlay game={ps2Game} system={ps2} viaAgent onDone={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(mockAddPlayTime).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("displays 'Tempo jogado' formatted in GameInfoModal and in HomeModals Histórico", () => {
    render(
      <GameInfoModal
        open={true}
        onOpenChange={vi.fn()}
        game={sampleSnesGame}
        system={snes}
        allGamesInSystem={[sampleSnesGame]}
        datEntries={[]}
        preferredVariants={{}}
        onPlayPrincipal={vi.fn()}
        onPlayVariant={vi.fn()}
        onSetPrincipalVariant={vi.fn()}
        onToggleFavorite={vi.fn()}
        onApplyMedia={vi.fn()}
      />,
    );

    expect(screen.getByText("Tempo jogado")).toBeInTheDocument();
    expect(screen.getByTestId("game-info-play-time")).toHaveTextContent("3h 15min");

    render(
      <HomeModals
        openModal="history"
        activeSystem={snes}
        onClose={vi.fn()}
        onEnterStandby={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        (_, node) =>
          node?.tagName === "P" &&
          /Super Nintendo · 4 partidas · 3h 15min/i.test(node.textContent ?? ""),
      ),
    ).toBeInTheDocument();

    // Unplayed game renders "Ainda não jogado"
    const unplayed: Game = {
      ...sampleSnesGame,
      id: "snes-unplayed",
      plays: 0,
      playTimeSeconds: undefined,
      lastPlayed: undefined,
    };
    render(
      <GameInfoModal
        open={true}
        onOpenChange={vi.fn()}
        game={unplayed}
        system={snes}
        allGamesInSystem={[unplayed]}
        datEntries={[]}
        preferredVariants={{}}
        onPlayPrincipal={vi.fn()}
        onPlayVariant={vi.fn()}
        onSetPrincipalVariant={vi.fn()}
        onToggleFavorite={vi.fn()}
        onApplyMedia={vi.fn()}
      />,
    );
    const playTimeEls = screen.getAllByTestId("game-info-play-time");
    expect(playTimeEls.some((el) => el.textContent === "Ainda não jogado")).toBe(true);
    expect(consoleStyle(snes)).toBeTruthy();
  });
});
