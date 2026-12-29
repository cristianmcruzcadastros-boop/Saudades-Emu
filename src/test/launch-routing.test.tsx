import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockParams,
  mockGames,
  mockReadCachedRomBytes,
  mockDownloadDriveRomToCache,
  mockWriteCachedRomBytes,
  mockBackupSaveAfterExit,
  mockPlay,
  mockWakeAndWait,
  mockPair,
  mockAgentRefresh,
  mockAgentState,
  mockPreferencesState,
} = vi.hoisted(() => ({
  mockParams: { systemId: "snes" },
  mockGames: [
    {
      id: "snes-cloud-only",
      systemId: "snes",
      title: "Chrono Trigger",
      officialName: "Chrono Trigger (USA)",
      romFileName: "Chrono Trigger (USA).sfc",
      driveFileId: "drv-ct-1",
      fileSize: 4194304,
      source: "drive" as const,
      availability: "available" as const,
      screenshots: ["https://img.local/ct-menu.png"],
      coverUrl: "https://img.local/ct-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "snes-local-cached",
      systemId: "snes",
      title: "Zelda A Link to the Past",
      officialName: "Legend of Zelda, The - A Link to the Past (USA)",
      romFileName: "Zelda (USA).sfc",
      localRomPath: "cache/roms/snes/Zelda (USA).sfc",
      romPath: "cache/roms/snes/Zelda (USA).sfc",
      fileSize: undefined as number | undefined,
      source: "local" as const,
      availability: "available" as const,
      screenshots: ["https://img.local/zelda-menu.png"],
      coverUrl: "https://img.local/zelda-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-02T00:00:00.000Z",
    },
    {
      id: "ps1-mgs",
      systemId: "ps1",
      title: "Metal Gear Solid",
      officialName: "Metal Gear Solid (USA)",
      romFileName: "Metal Gear Solid (USA).chd",
      localRomPath: "cache/roms/ps1/Metal Gear Solid (USA).chd",
      romPath: "cache/roms/ps1/Metal Gear Solid (USA).chd",
      fileSize: 420 * 1024 * 1024,
      source: "local" as const,
      availability: "available" as const,
      screenshots: ["https://img.local/mgs-menu.png"],
      coverUrl: "https://img.local/mgs-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-03T00:00:00.000Z",
    },
    {
      id: "ps2-gow",
      systemId: "ps2",
      title: "God of War",
      officialName: "God of War (USA)",
      romFileName: "God of War (USA).iso",
      driveFileId: "drv-gow-1",
      source: "drive" as const,
      availability: "available" as const,
      screenshots: ["https://img.local/gow-menu.png"],
      coverUrl: "https://img.local/gow-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  mockReadCachedRomBytes: vi.fn(),
  mockDownloadDriveRomToCache: vi.fn(),
  mockWriteCachedRomBytes: vi.fn(),
  mockBackupSaveAfterExit: vi.fn(async () => "local-only" as const),
  mockPlay: vi.fn(),
  mockWakeAndWait: vi.fn(),
  mockPair: vi.fn(),
  mockAgentRefresh: vi.fn(),
  mockAgentState: {
    connected: false,
    port: null as number | null,
    version: null as string | null,
    platform: null as string | null,
    paired: false,
    readyToExecute: false,
    emulators: {},
    allowedFolderCount: 0,
    checking: false,
    pairing: false,
    waking: false,
    lastError: null as string | null,
  },
  mockPreferencesState: {
    executionMode: "auto" as "auto" | "prefer-browser" | "prefer-pc",
    preferPcAgentForWebGames: false,
    gameExecutionOverrides: {} as Record<string, "browser" | "pc">,
  },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
    useParams: () => ({ systemId: mockParams.systemId }),
    useSearch: () => ({}),
  }),
  notFound: () => new Error("notFound"),
  useNavigate: () => vi.fn(),
  Link: ({
    to,
    children,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/hooks/use-controls", () => ({
  useControls: vi.fn(),
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
  }),
}));

vi.mock("@/lib/agent-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/agent-client")>("@/lib/agent-client");
  return {
    ...actual,
    useDesktopAgent: () => ({
      ...mockAgentState,
      refresh: mockAgentRefresh,
      pair: mockPair,
      unpair: vi.fn(),
      wakeAndWait: mockWakeAndWait,
      scanFolder: vi.fn(),
      removeCachedRom: vi.fn(),
    }),
  };
});

vi.mock("@/lib/desktop-bridge", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/desktop-bridge")>("@/lib/desktop-bridge");
  return {
    ...actual,
    getDesktopBridge: () => ({
      isElectron: false,
      platform: "web",
      readCachedRomBytes: mockReadCachedRomBytes,
      writeCachedRomBytes: mockWriteCachedRomBytes,
      readLocalFileBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
      hasLocalFile: vi.fn(async () => true),
      getManifest: vi.fn(async () => ({ version: 1, emulators: {}, roms: {} })),
      getCacheStats: vi.fn(async () => ({
        emulatorsBytes: 0,
        romsBytes: 0,
        biosBytes: 0,
        totalBytes: 0,
        emulatorCount: 0,
        romCount: 0,
      })),
      onDownloadProgress: () => () => {},
      onLaunchStatus: () => () => {},
    }),
  };
});

vi.mock("@/lib/library", () => ({
  useLibrary: () => ({
    games: mockGames,
    preferredVariants: {},
    setLastSystemId: vi.fn(),
    favorite: vi.fn(),
    play: mockPlay,
    addGame: vi.fn(),
    updateGame: vi.fn(),
    removeGame: vi.fn(),
    setGameFields: vi.fn(),
    setPreferredVariant: vi.fn(),
    detachLocalCache: vi.fn(),
    applyRomScanBatch: vi.fn(() => ({ addedCount: 0, updatedCount: 0 })),
  }),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: {
      catalog1G1R: true,
      autoEnrichMetadata: false,
      unifiedBackground: false,
      cacheLimitGb: null,
      executionMode: mockPreferencesState.executionMode,
      preferPcAgentForWebGames: mockPreferencesState.preferPcAgentForWebGames,
      gameExecutionOverrides: mockPreferencesState.gameExecutionOverrides,
      pcLocalFolders: [],
      screenScraper: { username: "", password: "" },
    },
    recordVisitedSystem: vi.fn(),
    upsertPcLocalFolder: vi.fn(),
    setGameExecutionOverride: vi.fn(),
  }),
}));

vi.mock("@/lib/emulator-manager", () => ({
  useEmulatorManager: () => ({
    updates: {},
    activeDownloads: {},
    installOrUpdate: vi.fn(),
  }),
}));

vi.mock("@/lib/cloud-sync", () => ({
  useOptionalCloudSync: () => null,
  useCloudSync: () => ({
    isConnected: true,
    isSyncing: false,
    activeConflict: null,
    syncLibraryNow: vi.fn(),
    downloadDriveRomToCache: mockDownloadDriveRomToCache,
    removeLocalCachedRom: vi.fn(),
    ensureBiosAvailable: vi.fn(async () => ({ status: "not-needed", filesCount: 0 })),
    backupSaveAfterExit: mockBackupSaveAfterExit,
    syncWebSaveStateToCloud: vi.fn(async () => undefined),
  }),
}));

vi.mock("@/lib/dat-catalog", () => ({
  useDatCatalog: () => ({
    summaries: {},
    loadingSystemIds: {},
    verifying: false,
    ensureCatalogLoaded: vi.fn(async () => null),
    getCatalogEntries: () => [],
    downloadOfficialCatalog: vi.fn(),
    importManualCatalog: vi.fn(),
    verifySystemGames: vi.fn(),
    verifySingleGame: vi.fn(),
  }),
}));

vi.mock("@/lib/enrichment-orchestrator", () => ({
  useEnrichment: () => ({
    sourcesStatusReady: false,
    sourcesStatus: {},
    activeTasks: [],
    systemProgressBySystem: {},
    missingOverlayMap: {},
    cacheOverlayByKey: {},
    recentActivity: [],
    sessionStats: {
      processed: 0,
      coversAdded: 0,
      screenshotsAdded: 0,
      synopsesAdded: 0,
      noNewData: 0,
      gamesPerSecond: 0,
    },
    screenScraperPause: null,
    hydrateSystemFromCache: vi.fn(async () => undefined),
    requestPriorityOne: vi.fn(),
    queueSystemCatalog: vi.fn(),
    completeSystemMediaNow: vi.fn(async () => ({ enqueued: 0 })),
    pauseSystemEnrichment: vi.fn(),
    resumeSystemEnrichment: vi.fn(),
    cancelSystemEnrichment: vi.fn(),
  }),
  useOptionalEnrichment: () => null,
}));

vi.mock("@/components/nexo/EmbeddedWebPlayer", () => ({
  EmbeddedWebPlayer: ({
    game,
    webCore,
    onExit,
  }: {
    game: { title: string };
    webCore: { core?: string };
    onExit: (played: boolean) => void;
  }) => (
    <div data-testid="mock-embedded-web-player">
      <span>{game.title}</span>
      <span>{webCore.core}</span>
      <button type="button" onClick={() => onExit(true)}>
        Sair player mock
      </button>
    </div>
  ),
}));

vi.mock("@/components/nexo/LaunchOverlay", () => ({
  LaunchOverlay: ({
    game,
    viaAgent,
    onDone,
  }: {
    game: { title: string };
    viaAgent?: boolean;
    onDone: (played: boolean) => void;
  }) => (
    <div data-testid="mock-launch-overlay" data-via-agent={String(Boolean(viaAgent))}>
      <span>{game.title}</span>
      <button type="button" onClick={() => onDone(true)}>
        Concluir overlay mock
      </button>
    </div>
  ),
}));

vi.mock("@/components/nexo/GameInfoModal", () => ({
  GameInfoModal: () => null,
}));
vi.mock("@/components/nexo/GameDialog", () => ({
  GameDialog: () => null,
}));
vi.mock("@/components/nexo/EmulatorConfigTab", () => ({
  EmulatorConfigDialog: () => null,
}));
vi.mock("@/components/nexo/HomeModals", () => ({
  ControlsDialog: () => null,
}));
vi.mock("@/components/nexo/RomFolderScanDialog", () => ({
  RomFolderScanDialog: () => null,
}));

import { clearSystemFpsHistory, recordSystemFpsSample } from "@/lib/launch-router";
import { Route as SystemRoute } from "@/routes/sistema.$systemId";

const SystemPage = SystemRoute.options.component as React.ComponentType;

describe("Browser vs Desktop Launch Routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSystemFpsHistory();
    Element.prototype.scrollIntoView = vi.fn();
    mockAgentState.connected = false;
    mockAgentState.port = null;
    mockAgentState.paired = false;
    mockAgentState.readyToExecute = false;
    mockPreferencesState.executionMode = "auto";
    mockPreferencesState.preferPcAgentForWebGames = false;
    mockPreferencesState.gameExecutionOverrides = {};
    delete (mockGames[1] as { fileSize?: number | undefined }).fileSize;
  });

  it("shows 'Baixar e Jogar' for cloud-only web-wasm games, downloads once on demand, and opens EmbeddedWebPlayer", async () => {
    mockParams.systemId = "snes";
    mockReadCachedRomBytes
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Uint8Array([10, 20, 30]));
    mockDownloadDriveRomToCache.mockResolvedValueOnce({
      localPath: "cache/roms/snes/Chrono Trigger (USA).sfc",
      bytes: 4194304,
    });

    render(<SystemPage />);

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const ctaBtn = within(leftControls).getByRole("button", { name: /Baixar e Jogar/i });
    fireEvent.click(ctaBtn);

    await waitFor(() => {
      expect(mockDownloadDriveRomToCache).toHaveBeenCalledTimes(1);
    });
    const player = await screen.findByTestId("mock-embedded-web-player");
    expect(player).toHaveTextContent("Chrono Trigger");
    expect(player).toHaveTextContent("snes9x");

    fireEvent.click(within(player).getByRole("button", { name: /Sair player mock/i }));
    expect(mockPlay).toHaveBeenCalledWith("snes-cloud-only");
    expect(mockBackupSaveAfterExit).toHaveBeenCalled();
  });

  it("launches locally cached web-wasm games directly in EmbeddedWebPlayer without re-downloading", async () => {
    mockParams.systemId = "snes";
    mockReadCachedRomBytes.mockResolvedValueOnce(new Uint8Array([99, 88, 77]));

    render(<SystemPage />);

    // Select the second game ("Zelda A Link to the Past") which has localRomPath
    fireEvent.click(screen.getByText("Zelda A Link to the Past"));

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const ctaBtn = within(leftControls).getByRole("button", { name: /^Jogar$/i });
    fireEvent.click(ctaBtn);

    const player = await screen.findByTestId("mock-embedded-web-player");
    expect(player).toHaveTextContent("Zelda A Link to the Past");
    expect(mockDownloadDriveRomToCache).not.toHaveBeenCalled();
  });

  it("opens 'Execução via App Desktop' dialog for desktop-only systems like PS2 in browser mode and wakes agent via saudades://", async () => {
    mockParams.systemId = "ps2";
    mockWakeAndWait.mockResolvedValueOnce({
      connected: true,
      port: 48720,
      paired: true,
    });

    render(<SystemPage />);

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const ctaBtn = within(leftControls).getByRole("button", { name: /Baixar e Jogar/i });
    fireEvent.click(ctaBtn);

    const dialog = await screen.findByTestId("desktop-required-dialog");
    expect(dialog).toHaveTextContent("Execução via App Desktop");
    expect(dialog).toHaveTextContent("App Desktop ainda não conectado");
    expect(mockDownloadDriveRomToCache).not.toHaveBeenCalled();

    const wakeBtn = within(dialog).getByRole("button", {
      name: /Abrir SAUDADES no PC \(saudades:\/\/\)/i,
    });
    fireEvent.click(wakeBtn);

    await waitFor(() => {
      expect(mockWakeAndWait).toHaveBeenCalledWith("saudades://open");
    });
    const overlay = await screen.findByTestId("mock-launch-overlay");
    expect(overlay).toHaveAttribute("data-via-agent", "true");
    expect(overlay).toHaveTextContent("God of War");
  });

  it("routes desktop-only systems directly to LaunchOverlay (viaAgent=true) when PC Agent is connected and paired", async () => {
    mockParams.systemId = "ps2";
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;

    render(<SystemPage />);

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const ctaBtn = within(leftControls).getByRole("button", { name: /Baixar e Jogar/i });
    fireEvent.click(ctaBtn);

    const overlay = await screen.findByTestId("mock-launch-overlay");
    expect(overlay).toHaveAttribute("data-via-agent", "true");
    expect(overlay).toHaveTextContent("God of War");
    expect(screen.queryByTestId("desktop-required-dialog")).not.toBeInTheDocument();
  });

  it("routes web-wasm systems to PC Agent when prefer-pc mode is enabled and agent is paired", async () => {
    mockParams.systemId = "snes";
    mockPreferencesState.executionMode = "prefer-pc";
    mockPreferencesState.preferPcAgentForWebGames = true;
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;

    render(<SystemPage />);

    fireEvent.click(screen.getByText("Zelda A Link to the Past"));

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    expect(within(leftControls).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /Rodará no PC/i,
    );
    const ctaBtn = within(leftControls).getByRole("button", { name: /^Jogar$/i });
    fireEvent.click(ctaBtn);

    const overlay = await screen.findByTestId("mock-launch-overlay");
    expect(overlay).toHaveAttribute("data-via-agent", "true");
    expect(overlay).toHaveTextContent("Zelda A Link to the Past");
    expect(screen.queryByTestId("mock-embedded-web-player")).not.toBeInTheDocument();
  });

  it("falls back cleanly to EmbeddedWebPlayer on web-playable systems when prefer-pc is on but PC Agent is offline", async () => {
    mockParams.systemId = "snes";
    mockPreferencesState.executionMode = "prefer-pc";
    mockPreferencesState.preferPcAgentForWebGames = true;
    mockAgentState.connected = false;
    mockAgentState.paired = false;
    mockAgentState.readyToExecute = false;
    mockReadCachedRomBytes.mockResolvedValueOnce(new Uint8Array([99, 88, 77]));

    render(<SystemPage />);

    fireEvent.click(screen.getByText("Zelda A Link to the Past"));

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    expect(within(leftControls).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /Rodará no Navegador/i,
    );
    const ctaBtn = within(leftControls).getByRole("button", { name: /^Jogar$/i });
    fireEvent.click(ctaBtn);

    const player = await screen.findByTestId("mock-embedded-web-player");
    expect(player).toHaveTextContent("Zelda A Link to the Past");
    expect(screen.queryByTestId("desktop-required-dialog")).not.toBeInTheDocument();
  });

  it("in auto mode with PC Agent connected, runs light-2d SNES in browser while routing heavy-browser PS1 to PC Agent", async () => {
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;

    // 1. SNES (light-2d) -> Browser
    mockParams.systemId = "snes";
    mockReadCachedRomBytes.mockResolvedValueOnce(new Uint8Array([99, 88, 77]));
    const { unmount } = render(<SystemPage />);
    fireEvent.click(screen.getByText("Zelda A Link to the Past"));

    const snesControls = screen.getByTestId("system-left-bottom-controls");
    expect(within(snesControls).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /Rodará no Navegador/i,
    );
    fireEvent.click(within(snesControls).getByRole("button", { name: /^Jogar$/i }));
    expect(await screen.findByTestId("mock-embedded-web-player")).toHaveTextContent(
      "Zelda A Link to the Past",
    );
    unmount();

    // 2. PS1 (heavy-browser) -> PC Agent
    mockParams.systemId = "ps1";
    render(<SystemPage />);
    const ps1Controls = screen.getByTestId("system-left-bottom-controls");
    expect(within(ps1Controls).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /Rodará no PC/i,
    );
    fireEvent.click(within(ps1Controls).getByRole("button", { name: /^Jogar$/i }));
    const overlay = await screen.findByTestId("mock-launch-overlay");
    expect(overlay).toHaveAttribute("data-via-agent", "true");
    expect(overlay).toHaveTextContent("Metal Gear Solid");
  });

  it("in auto mode with PC Agent connected, diverts light-2d SNES to PC Agent when measured FPS < 48 or file > 100 MB", async () => {
    mockParams.systemId = "snes";
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;

    // Case A: measured FPS < 48
    recordSystemFpsSample("snes", 36);
    const { unmount } = render(<SystemPage />);
    fireEvent.click(screen.getByText("Zelda A Link to the Past"));
    const controlsA = screen.getByTestId("system-left-bottom-controls");
    expect(within(controlsA).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /FPS histórico abaixo de 48/i,
    );
    fireEvent.click(within(controlsA).getByRole("button", { name: /^Jogar$/i }));
    expect(await screen.findByTestId("mock-launch-overlay")).toHaveAttribute(
      "data-via-agent",
      "true",
    );
    unmount();

    // Case B: FPS cleared, but ROM > 100 MB
    clearSystemFpsHistory();
    mockGames[1]!.fileSize = 140 * 1024 * 1024;
    render(<SystemPage />);
    fireEvent.click(screen.getByText("Zelda A Link to the Past"));
    const controlsB = screen.getByTestId("system-left-bottom-controls");
    expect(within(controlsB).getByTestId("play-cta-routing-hint")).toHaveTextContent(/> 100 MB/i);
    fireEvent.click(within(controlsB).getByRole("button", { name: /^Jogar$/i }));
    expect(await screen.findByTestId("mock-launch-overlay")).toHaveAttribute(
      "data-via-agent",
      "true",
    );
  });

  it("keeps heavy-browser PS1 inside EmbeddedWebPlayer when user chooses prefer-browser mode", async () => {
    mockParams.systemId = "ps1";
    mockPreferencesState.executionMode = "prefer-browser";
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;
    mockReadCachedRomBytes.mockResolvedValueOnce(new Uint8Array([1, 2, 3, 4]));

    render(<SystemPage />);
    const controls = screen.getByTestId("system-left-bottom-controls");
    expect(within(controls).getByTestId("play-cta-routing-hint")).toHaveTextContent(
      /Rodará no Navegador/i,
    );
    fireEvent.click(within(controls).getByRole("button", { name: /^Jogar$/i }));

    const player = await screen.findByTestId("mock-embedded-web-player");
    expect(player).toHaveTextContent("Metal Gear Solid");
    expect(screen.queryByTestId("mock-launch-overlay")).not.toBeInTheDocument();
  });

  it("auto-falls back to EmbeddedWebPlayer if live check discovers PC Agent went offline before launch", async () => {
    mockParams.systemId = "snes";
    mockPreferencesState.executionMode = "prefer-pc";
    mockPreferencesState.preferPcAgentForWebGames = true;
    mockAgentState.connected = true;
    mockAgentState.port = 48720;
    mockAgentState.paired = true;
    mockAgentState.readyToExecute = true;
    mockAgentRefresh.mockResolvedValueOnce({
      connected: false,
      paired: false,
      port: null,
    });
    mockReadCachedRomBytes.mockResolvedValueOnce(new Uint8Array([99, 88, 77]));

    render(<SystemPage />);
    fireEvent.click(screen.getByText("Zelda A Link to the Past"));

    const controls = screen.getByTestId("system-left-bottom-controls");
    fireEvent.click(within(controls).getByRole("button", { name: /^Jogar$/i }));

    const player = await screen.findByTestId("mock-embedded-web-player");
    expect(player).toHaveTextContent("Zelda A Link to the Past");
    expect(screen.queryByTestId("mock-launch-overlay")).not.toBeInTheDocument();
  });
});
