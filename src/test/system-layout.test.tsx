import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockParams, mockUseControls, mockSystemGames, mockEnrichmentState } = vi.hoisted(() => ({
  mockParams: { systemId: "intellivision" },
  mockUseControls: vi.fn(),
  mockEnrichmentState: {
    processed: 0,
  },
  mockSystemGames: [
    {
      id: "g-astro",
      systemId: "intellivision",
      title: "Astrosmash (USA, Europe)",
      officialName: "Astrosmash (USA, Europe)",
      screenshots: ["https://img.local/astro-menu.png", "https://img.local/astro-gp1.png"],
      coverUrl: "https://img.local/astro-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "g-snes-smw",
      systemId: "snes",
      title: "Super Mario World (USA)",
      officialName: "Super Mario World (USA)",
      screenshots: ["https://img.local/smw-menu.png"],
      coverUrl: "https://img.local/smw-box.png",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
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
  useControls: (...args: unknown[]) => mockUseControls(...args),
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
  }),
}));

vi.mock("@/lib/library", () => ({
  useLibrary: () => ({
    games: mockSystemGames,
    preferredVariants: {},
    setLastSystemId: vi.fn(),
    favorite: vi.fn(),
    play: vi.fn(),
    addGame: vi.fn(),
    updateGame: vi.fn(),
    removeGame: vi.fn(),
    setGameFields: vi.fn(),
    setPreferredVariant: vi.fn(),
    applyRomScanBatch: vi.fn(() => ({ addedCount: 0, updatedCount: 0 })),
  }),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: {
      catalog1G1R: true,
      autoEnrichMetadata: false,
      unifiedBackground: false,
      screenScraper: { username: "", password: "" },
    },
    recordVisitedSystem: vi.fn(),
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
    isConnected: false,
    isSyncing: false,
    activeConflict: null,
    syncLibraryNow: vi.fn(),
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
      processed: mockEnrichmentState.processed,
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

import { Route as SystemRoute } from "@/routes/sistema.$systemId";

const SystemPage = SystemRoute.options.component as React.ComponentType;

describe("Unified Console Screen Layout (57 consoles)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockParams.systemId = "intellivision";
    mockEnrichmentState.processed = 0;
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("renders reduced S mark logo, puts search+region above action buttons, places dynamic console footer below GameGallery, and pauses controls on fullscreen", () => {
    render(<SystemPage />);

    // 1. Uses reduced S monogram ("mark") rather than full SDDS logo
    const logoImgs = screen.getAllByAltText("SAUDADES");
    expect(logoImgs.length).toBeGreaterThanOrEqual(1);
    for (const img of logoImgs) {
      expect(img).toHaveAttribute("data-logo-variant", "mark");
      expect(img.getAttribute("src")).toContain("sdds-mark");
    }

    // 2. Dynamic console identity sits at the bottom-right footer directly below GameGallery
    const bottomIdentity = screen.getByTestId("system-bottom-identity");
    expect(bottomIdentity).toHaveTextContent("Consoles · Mattel · 1979");
    expect(bottomIdentity).toHaveTextContent("Intellivision");

    // 3. Left bottom controls stack Play + LetterJump + Fav + Info ABOVE Search + Region
    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const searchInput = within(leftControls).getByLabelText("Buscar jogos na lista");
    const playBtn = within(leftControls).getByRole("button", { name: /^Jogar$/i });
    expect(leftControls.contains(searchInput)).toBe(true);
    expect(leftControls.contains(playBtn)).toBe(true);
    expect(
      playBtn.compareDocumentPosition(searchInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 3b. Conectar ROMs button renders next to Verificar in top .dat bar (Row 1)
    const datRow = screen.getByTestId("system-dat-row");
    const verifyBtn = within(datRow).getByRole("button", { name: /^Verificar$/i });
    const connectBtn = within(datRow).getByRole("button", { name: /Conectar ROMs/i });
    expect(
      verifyBtn.compareDocumentPosition(connectBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 4. Fullscreen screenshot lightbox pauses background useControls when opened by double-click
    expect(mockUseControls).toHaveBeenLastCalledWith(expect.any(Object), true);
    fireEvent.dblClick(screen.getByTestId("gallery-stage"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockUseControls).toHaveBeenLastCalledWith(expect.any(Object), false);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockUseControls).toHaveBeenLastCalledWith(expect.any(Object), true);
  });

  it("places both Mídias live progress badge and verificados counter in Row 2 right after Controles button", () => {
    mockEnrichmentState.processed = 4;
    render(<SystemPage />);

    const datRow = screen.getByTestId("system-dat-row");
    const tabsRow = screen.getByTestId("system-tabs-row");

    expect(within(datRow).queryByTestId("system-enrichment-progress")).not.toBeInTheDocument();
    expect(within(datRow).queryByTestId("system-verified-counter")).not.toBeInTheDocument();

    const controlsBtn = within(tabsRow).getByRole("button", { name: /^Controles$/i });
    const mediaBadge = within(tabsRow).getByTestId("system-enrichment-progress");
    const verifiedCounter = within(tabsRow).getByTestId("system-verified-counter");

    expect(mediaBadge).toHaveTextContent(/Mídias:\s*4\s*proc\./i);
    expect(verifiedCounter).toHaveTextContent(/verificados/i);

    expect(
      controlsBtn.compareDocumentPosition(mediaBadge) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      mediaBadge.compareDocumentPosition(verifiedCounter) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(mediaBadge);
    expect(screen.getByTestId("live-enrichment-monitor")).toBeInTheDocument();
  });

  it("keeps equal vertical gap above and below GameGallery between the tabs row and bottom console identity", () => {
    render(<SystemPage />);

    const rightColumn = screen.getByTestId("system-right-column");
    const topHeader = screen.getByTestId("system-top-header");
    const tabsRow = screen.getByTestId("system-tabs-row");
    const galleryFrame = screen.getByTestId("system-gallery-frame");
    const bottomIdentity = screen.getByTestId("system-bottom-identity");

    expect(rightColumn).toHaveClass("gap-[clamp(10px,1.2vh,18px)]");
    expect(topHeader).toHaveClass("lg:items-end");
    expect(topHeader).not.toHaveClass("lg:items-center");

    for (const el of [topHeader, tabsRow, galleryFrame, bottomIdentity]) {
      expect(el.className).not.toMatch(/\b(mt|mb|pt|pb|my|py)-/);
    }

    expect(
      tabsRow.compareDocumentPosition(galleryFrame) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      galleryFrame.compareDocumentPosition(bottomIdentity) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("stacks the 3 bottom-left rows (Play, Search+Region, Routing Hint) in a single container with uniform gap and flush left alignment", () => {
    render(<SystemPage />);

    const leftControls = screen.getByTestId("system-left-bottom-controls");
    const actionRow = screen.getByTestId("system-left-action-row");
    const searchRow = screen.getByTestId("system-left-search-row");
    const routingHint = screen.getByTestId("play-cta-routing-hint");

    expect(leftControls).toHaveClass("flex", "flex-col", "gap-[clamp(8px,1vh,12px)]");
    expect(Array.from(leftControls.children)).toEqual([actionRow, searchRow, routingHint]);

    for (const row of [actionRow, searchRow, routingHint]) {
      expect(row.className).not.toMatch(/\b(mt|mb|pt|pb|my|py|px|pl|ml)-/);
    }
  });

  it("dynamically adapts bottom identity, maker, year, and category across other consoles (e.g. SNES)", () => {
    mockParams.systemId = "snes";
    render(<SystemPage />);

    const bottomIdentity = screen.getByTestId("system-bottom-identity");
    expect(bottomIdentity).toHaveTextContent("Consoles · Nintendo · 1990");
    expect(bottomIdentity).toHaveTextContent("Super Nintendo");
  });
});
