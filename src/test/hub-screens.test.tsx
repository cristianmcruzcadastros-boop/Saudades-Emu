import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNavigate, mockSearchParams } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSearchParams: { current: {} as Record<string, unknown> },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
    useSearch: () => mockSearchParams.current,
    useParams: () => ({}),
  }),
  useNavigate: () => mockNavigate,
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

vi.mock("@/lib/library", () => ({
  useOptionalLibrary: () => null,
  useLibrary: () => ({
    games: [
      {
        id: "g-snes-smw",
        systemId: "snes",
        title: "Super Mario World",
        plays: 3,
        playTimeSeconds: 1800,
        lastPlayed: "2026-06-01T12:00:00.000Z",
        favorite: true,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    preferredVariants: {},
    lastSystemId: "snes",
    setLastSystemId: vi.fn(),
    setPreferredVariant: vi.fn(),
    addGame: vi.fn(),
    setGameFields: vi.fn(),
    favorite: vi.fn(),
    play: vi.fn(),
    resetToSamples: vi.fn(),
  }),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: {
      animations: true,
      confirmExit: true,
      unifiedBackground: false,
      executionMode: "auto",
      preferPcAgentForWebGames: false,
      pcLocalFolders: [],
      biosDirectory: "",
      biosLinks: {},
      cacheLimitGb: null,
      autoSyncDrive: false,
      saveConflictPolicy: "ask",
      catalog1G1R: true,
      autoEnrichMetadata: true,
      screenScraper: { connectionStatus: "disconnected", username: "", password: "" },
      emulatorConfig: {
        global: {
          resolutionScale: "2x",
          graphicsApi: "auto",
          aspectRatio: "4:3",
          vsync: true,
          shaderFilter: "sharp",
          volume: 80,
          muted: false,
          exitShortcut: "start-select",
        },
        perEmulator: {},
      },
      controllerProfiles: {
        version: 1,
        labelStyle: "auto",
        perSystem: {},
      },
    },
    favoriteSystemIds: ["snes", "ps1"],
    recentSystemIds: ["snes", "gba"],
    isFavoriteSystem: (id: string) => id === "snes" || id === "ps1",
    toggleFavoriteSystem: vi.fn(() => true),
    recordVisitedSystem: vi.fn(),
    removeFavoriteSystem: vi.fn(),
    updateSettings: vi.fn(),
    setBiosLink: vi.fn(),
    removePcLocalFolder: vi.fn(),
    resetPreferences: vi.fn(),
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

vi.mock("@/lib/emulator-manager", () => ({
  useEmulatorManager: () => ({
    manifest: { version: 1, emulators: {}, roms: {} },
    updates: {},
    activeDownloads: {},
    updatableCount: 2,
    checkingUpdates: false,
    lastCheckedAt: null,
    rateLimitRemaining: null,
    cacheStats: { totalBytes: 0, emulatorsBytes: 0, romsBytes: 0 },
    paths: null,
    checkForUpdates: vi.fn(),
    installOrUpdate: vi.fn(),
    pruneToLimit: vi.fn(),
    clearGameCache: vi.fn(),
  }),
}));

vi.mock("@/lib/cloud-sync", () => ({
  useOptionalCloudSync: () => null,
  useCloudSync: () => ({
    isConnected: false,
    isSyncing: false,
    profile: { mode: "none", email: null, displayName: null },
    hasViteClientId: false,
    hasFirebaseOAuth: false,
    lastError: null,
    lastSyncAt: null,
    pendingSavesCount: 0,
    connectGoogle: vi.fn(),
    connectDemo: vi.fn(),
    disconnect: vi.fn(),
    syncLibraryNow: vi.fn(),
  }),
}));

vi.mock("@/lib/dat-catalog", () => ({
  useDatCatalog: () => ({
    summaries: {},
    loadingSystemIds: {},
    batchProgress: null,
    verifying: false,
    getCatalogEntries: () => [],
    ensureCatalogLoaded: vi.fn(async () => undefined),
    downloadAllOfficialCatalogs: vi.fn(),
    clearAllCatalogs: vi.fn(),
    downloadOfficialCatalog: vi.fn(),
    importManualCatalog: vi.fn(),
    verifyEntireLibrary: vi.fn(),
    verifySingleGame: vi.fn(async () => false),
  }),
}));

vi.mock("@/lib/enrichment-orchestrator", () => {
  const ctx = {
    sourcesStatusReady: true,
    activePriorityOneGameId: null,
    activePriorityOneStage: null,
    missingOverlayMap: {},
    cacheOverlayByKey: {},
    requestPriorityOne: vi.fn(),
    hydrateSystemFromCache: vi.fn(async () => undefined),
    enrichGameNow: vi.fn(),
  };
  return {
    useEnrichment: () => ctx,
    useOptionalEnrichment: () => ctx,
  };
});

vi.mock("@/lib/agent-client", () => ({
  useDesktopAgent: () => ({
    connected: false,
    port: null,
    paired: false,
    readyToExecute: false,
    checking: false,
    pairing: false,
    waking: false,
    lastError: null,
    refresh: vi.fn(),
    pair: vi.fn(),
    unpair: vi.fn(),
    wakeAndWait: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-controls", () => ({
  useControls: vi.fn(),
  extractNavigationActionsFromGamepad: () => new Set(),
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
    activeTokens: [],
  }),
}));

import { HomeModals } from "@/components/nexo/HomeModals";
import {
  HUB_SCREENS,
  HubScreenHeader,
  getAdjacentHubScreens,
} from "@/components/nexo/HubScreenHeader";
import { getSystem } from "@/data/systems";
import { Route as HomeRoute } from "@/routes/index";
import { Route as SearchRoute } from "@/routes/pesquisar";

const HomePage = HomeRoute.options.component as React.ComponentType;
const SearchPage = SearchRoute.options.component as React.ComponentType;

describe("Standardized full-screen Hub screens & circular navigation", () => {
  const snes = getSystem("snes")!;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.current = {};
  });

  it("cycles through all 5 hub screens in circular TOP_MENU_ITEMS order (excluding Sair)", () => {
    expect(HUB_SCREENS.map((s) => s.id)).toEqual([
      "config",
      "controls",
      "favorites",
      "history",
      "search",
    ]);

    expect(getAdjacentHubScreens("config").prev.id).toBe("search");
    expect(getAdjacentHubScreens("config").next.id).toBe("controls");
    expect(getAdjacentHubScreens("search").prev.id).toBe("history");
    expect(getAdjacentHubScreens("search").next.id).toBe("config");
  });

  it("renders HubScreenHeader with Voltar, lateral arrows, badge, Clock, and Logo returning Home", () => {
    const onBack = vi.fn();
    const onNavigateHub = vi.fn();
    const onGoHome = vi.fn();

    render(
      <HubScreenHeader
        screenId="config"
        badgeCount={3}
        onBack={onBack}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />,
    );

    const header = screen.getByTestId("hub-screen-header");
    expect(header.className).toContain("grid-cols-[1fr_auto_1fr]");
    expect(header).toHaveTextContent("Configurações");
    expect(header).toHaveTextContent("3");
    expect(header.querySelector("time")).not.toBeNull();
    expect(screen.getByRole("heading", { name: /Configurações/i }).className).toContain(
      "text-[clamp(18px,min(3.2vw,4.9vh),62px)]",
    );

    fireEvent.click(screen.getByTestId("hub-prev-btn"));
    expect(onNavigateHub).toHaveBeenCalledWith("search");

    fireEvent.click(screen.getByTestId("hub-next-btn"));
    expect(onNavigateHub).toHaveBeenCalledWith("controls");

    fireEvent.click(screen.getByRole("button", { name: /^Voltar$/i }));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /SAUDADES — Início/i }));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  it("renders Configurações, Consoles Favoritos, and Histórico inside a single persistent opaque shell without fade animations", () => {
    const onClose = vi.fn();
    const onNavigateHub = vi.fn();
    const onGoHome = vi.fn();

    const { rerender } = render(
      <HomeModals
        openModal="config"
        activeSystem={snes}
        onClose={onClose}
        onEnterStandby={vi.fn()}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />,
    );

    const settingsScreen = screen.getByTestId("settings-screen");
    expect(settingsScreen.className).toContain("fixed inset-0");
    expect(settingsScreen.className).toContain("h-dvh");
    expect(settingsScreen.className).toContain("bg-[#08090c]");
    expect(settingsScreen.className).not.toContain("animate-in");
    expect(settingsScreen.className).not.toContain("fade-in");
    expect(screen.getByTestId("settings-header")).toHaveTextContent("Configurações");
    expect(screen.getByRole("tab", { name: /Emuladores/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Nuvem e Saves/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Catálogo & Dat-o-Matic/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Mídia & Scraper/i })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-prev-btn"));
    expect(onNavigateHub).toHaveBeenCalledWith("search");

    rerender(
      <HomeModals
        openModal="favorites"
        activeSystem={snes}
        onClose={onClose}
        onEnterStandby={vi.fn()}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />,
    );

    const favScreen = screen.getByTestId("favorites-screen");
    expect(favScreen).toBe(settingsScreen);
    expect(favScreen.className).toContain("fixed inset-0");
    expect(screen.getByTestId("favorites-header")).toHaveTextContent("Consoles Favoritos");
    expect(screen.getByText("Super Nintendo")).toBeInTheDocument();
    expect(screen.getByText("PlayStation")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-next-btn"));
    expect(onNavigateHub).toHaveBeenCalledWith("history");

    rerender(
      <HomeModals
        openModal="history"
        activeSystem={snes}
        onClose={onClose}
        onEnterStandby={vi.fn()}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />,
    );

    const historyScreen = screen.getByTestId("history-screen");
    expect(historyScreen).toBe(settingsScreen);
    expect(historyScreen.className).toContain("fixed inset-0");
    expect(screen.getByTestId("history-header")).toHaveTextContent("Histórico");
    expect(screen.getByText("Super Mario World")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-next-btn"));
    expect(onNavigateHub).toHaveBeenCalledWith("search");

    fireEvent.click(screen.getByTestId("history-close-btn"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders ?hub=history synchronously on / without waiting for a post-paint effect", () => {
    mockSearchParams.current = { hub: "history", returnTo: "/sistema/snes" };
    render(<HomePage />);

    const historyScreen = screen.getByTestId("history-screen");
    expect(historyScreen).toBeInTheDocument();
    expect(historyScreen.className).toContain("bg-[#08090c]");
    expect(screen.getByTestId("history-header")).toHaveTextContent("Histórico");
  });

  it("wires /pesquisar with an opaque shell, HubScreenHeader, circular prev/next links, Home Logo, and returnTo origin", () => {
    mockSearchParams.current = { returnTo: "/sistema/snes" };
    render(<SearchPage />);

    const searchScreen = screen.getByTestId("search-screen");
    expect(searchScreen.className).toContain("fixed inset-0");
    expect(searchScreen.className).toContain("bg-[#08090c]");

    const header = screen.getByTestId("search-header");
    expect(header).toHaveTextContent("Pesquisar");

    fireEvent.click(screen.getByTestId("hub-prev-btn"));
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/",
      search: { hub: "history", returnTo: "/sistema/snes" },
    });

    fireEvent.click(screen.getByTestId("hub-next-btn"));
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/",
      search: { hub: "config", returnTo: "/sistema/snes" },
    });

    // Voltar goes back to origin console (/sistema/snes)
    fireEvent.click(screen.getByTestId("search-back-btn"));
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/sistema/$systemId",
      params: { systemId: "snes" },
    });

    // Logo S always navigates directly to Home "/"
    fireEvent.click(screen.getByRole("button", { name: /SAUDADES — Início/i }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
  });
});
