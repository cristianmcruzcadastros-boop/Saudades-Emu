import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Game } from "@/lib/library-core";

const {
  mockNavigate,
  mockFavorite,
  mockSetLastSystemId,
  mockRecordVisitedSystem,
  mockRequestPriorityOne,
  mockHydrateSystemFromCache,
  mockEnsureCatalogLoaded,
  mockPickRomFile,
  mockAddGame,
  sampleGames,
} = vi.hoisted(() => {
  const games: Game[] = [
    {
      id: "snes-chrono",
      systemId: "snes",
      title: "Chrono Trigger",
      year: 1995,
      genre: "RPG",
      developer: "Square",
      publisher: "Square",
      players: "1",
      synopsis: "Um clássico RPG de viagem no tempo.",
      coverUrl: "https://example.com/chrono-cover.png",
      screenshots: ["https://example.com/chrono-menu.png", "https://example.com/chrono-gp1.png"],
      localRomPath: "/roms/snes/chrono.sfc",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "ps1-castlevania",
      systemId: "ps1",
      title: "Castlevania: Symphony of the Night",
      year: 1997,
      genre: "Ação",
      developer: "Konami",
      synopsis: "Alucard explora o castelo de Drácula.",
      favorite: true,
      plays: 4,
      lastPlayed: "2026-12-01T12:00:00.000Z",
      addedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "gba-aria",
      systemId: "gba",
      title: "Castlevania: Aria of Sorrow",
      year: 2003,
      genre: "Ação",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  return {
    mockNavigate: vi.fn(),
    mockFavorite: vi.fn(),
    mockSetLastSystemId: vi.fn(),
    mockRecordVisitedSystem: vi.fn(),
    mockRequestPriorityOne: vi.fn(),
    mockHydrateSystemFromCache: vi.fn(async () => undefined),
    mockEnsureCatalogLoaded: vi.fn(async () => null),
    mockPickRomFile: vi.fn(async () => null),
    mockAddGame: vi.fn((_sysId: string, draft: Partial<Game>) => ({
      id: "created-game-id",
      systemId: _sysId,
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
      title: draft.title ?? "Novo Jogo",
      ...draft,
    })),
    sampleGames: games,
  };
});

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
    useSearch: () => ({}),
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
    games: sampleGames,
    preferredVariants: {},
    lastSystemId: "snes",
    setLastSystemId: mockSetLastSystemId,
    setPreferredVariant: vi.fn(),
    addGame: mockAddGame,
    setGameFields: vi.fn(),
    favorite: mockFavorite,
    play: vi.fn(),
  }),
}));

vi.mock("@/lib/dat-catalog", () => ({
  useDatCatalog: () => ({
    summaries: {},
    loadingSystemIds: {},
    getCatalogEntries: () => [],
    ensureCatalogLoaded: mockEnsureCatalogLoaded,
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
    requestPriorityOne: mockRequestPriorityOne,
    hydrateSystemFromCache: mockHydrateSystemFromCache,
    enrichGameNow: vi.fn(),
  };
  return {
    useEnrichment: () => ctx,
    useOptionalEnrichment: () => ctx,
  };
});

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    favoriteSystemIds: ["snes"],
    recentSystemIds: ["snes", "ps1"],
    recordVisitedSystem: mockRecordVisitedSystem,
    settings: {
      animations: true,
      unifiedBackground: true,
      catalog1G1R: true,
      autoEnrichMetadata: true,
      screenScraper: { username: "", password: "" },
    },
  }),
}));

vi.mock("@/lib/desktop-bridge", () => ({
  getDesktopBridge: () => ({
    isElectron: false,
    pickRomFile: mockPickRomFile,
    stopSimulatedLaunch: vi.fn(),
  }),
  formatBytes: (b: number) => `${b} B`,
}));

vi.mock("@/hooks/use-controls", () => ({
  useControls: () => undefined,
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
  }),
}));

vi.mock("@/components/nexo/LaunchOverlay", () => ({
  LaunchOverlay: ({ game }: { game: Game }) => (
    <div data-testid="launch-overlay">Iniciando {game.title}</div>
  ),
}));

import { Route as SearchRoute } from "@/routes/pesquisar";

const SearchPage = SearchRoute.options.component as React.ComponentType;

describe("/pesquisar global search & modal details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders a prominent search bar and minimalist cards without inline action buttons", () => {
    render(<SearchPage />);

    const input = screen.getByRole("textbox", { name: /Pesquisar jogos em todos os consoles/i });
    expect(input).toBeInTheDocument();

    // Minimalist cards should NOT render inline Jogar or Abrir no console buttons on the grid
    expect(screen.queryByRole("button", { name: "Abrir no console" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Jogar" })).not.toBeInTheDocument();

    // Recommendations showcase displays Chrono Trigger cleanly
    expect(screen.getByText("Chrono Trigger")).toBeInTheDocument();
  });

  it("opens GameInfoModal with large gallery & details on click, triggers P1 enrichment on gaps, and keeps query on close", async () => {
    render(<SearchPage />);

    const input = screen.getByRole("textbox", { name: /Pesquisar jogos em todos os consoles/i });
    fireEvent.change(input, { target: { value: "Chrono" } });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });

    const card = screen.getByRole("button", { name: /Chrono Trigger — Super Nintendo/i });
    fireEvent.click(card);

    // Must NOT navigate away immediately
    expect(mockNavigate).not.toHaveBeenCalled();

    // Modal opens with details, gallery counter, and Jogar primary CTA (ROM is linked)
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Um clássico RPG de viagem no tempo.")).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    // Triggers P1 enrichment because Chrono Trigger has < 4 gameplay screenshots & no physical media
    await waitFor(() => {
      expect(mockRequestPriorityOne).toHaveBeenCalledWith(
        expect.objectContaining({ id: "snes-chrono" }),
      );
    });

    // ArrowRight steps through screenshots inside GameGallery
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    // Primary button is Jogar since localRomPath exists
    expect(screen.getByRole("button", { name: /^Jogar$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Favoritar/i })).toBeInTheDocument();

    // Discreet Abrir no console button navigates on demand
    const openConsoleBtn = screen.getByRole("button", { name: /Abrir no console/i });
    expect(openConsoleBtn).toBeInTheDocument();

    // Closing modal via Voltar preserves the exact search query & results
    fireEvent.click(screen.getByRole("button", { name: /Voltar$/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(input).toHaveValue("Chrono");
    expect(
      screen.getByRole("button", { name: /Chrono Trigger — Super Nintendo/i }),
    ).toBeInTheDocument();
  });

  it("shows Vincular jogo as the primary CTA when the selected game has no linked ROM file", async () => {
    render(<SearchPage />);

    const input = screen.getByRole("textbox", { name: /Pesquisar jogos em todos os consoles/i });
    fireEvent.change(input, { target: { value: "Aria of Sorrow" } });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });

    fireEvent.click(screen.getByRole("button", { name: /Castlevania: Aria of Sorrow/i }));

    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: /Vincular jogo/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Jogar$/i })).not.toBeInTheDocument();
  });
});
