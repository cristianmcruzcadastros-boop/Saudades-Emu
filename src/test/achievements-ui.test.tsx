import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { SYSTEMS } from "@/data/systems";
import { LibraryProvider, useLibrary } from "@/lib/library";
import {
  appendGameAchievements,
  clearGameAchievements,
  mergeCloudLibraryMetadata,
  removeGameAchievement,
  replaceGameAchievements,
  sanitizeGameForCloudSync,
  toggleGameAchievement,
  type Game,
  type GameAchievement,
} from "@/lib/library-core";

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: {
      executionMode: "auto",
      preferPcAgentForWebGames: false,
      gameExecutionOverrides: {},
      screenScraper: { connectionStatus: "disconnected", username: "", password: "" },
    },
    setGameExecutionOverride: vi.fn(),
  }),
}));

vi.mock("@/lib/agent-client", () => ({
  useDesktopAgent: () => ({ readyToExecute: false }),
}));

vi.mock("@/lib/enrichment-orchestrator", () => ({
  useOptionalEnrichment: () => null,
}));

const SNES_SYSTEM = SYSTEMS.find((s) => s.id === "snes")!;

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "seed-snes-0",
    systemId: "snes",
    title: "Super Metroid",
    year: 1994,
    genre: "Ação / Aventura",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("achievements pure helpers and cloud merge", () => {
  it("toggles, appends without duplicates, replaces, removes, and clears achievements", () => {
    const a1: GameAchievement = {
      id: "a1",
      title: "Escapar de Ceres",
      description: "Fuja da estação espacial.",
      difficulty: "facil",
      category: "progressao",
      completed: false,
      source: "ai",
    };
    const a2: GameAchievement = {
      id: "a2",
      title: "Derrotar Kraid",
      description: "Vença Kraid em Brinstar.",
      difficulty: "media",
      category: "progressao",
      completed: false,
      source: "ai",
    };

    let g = replaceGameAchievements(
      makeGame(),
      [a1, a2],
      [{ url: "https://metroid.fandom.com/wiki/Super_Metroid", title: "Metroid Wiki" }],
    );
    expect(g.achievements).toHaveLength(2);
    expect(g.achievementSources).toHaveLength(1);

    g = toggleGameAchievement(g, "a1", 12345);
    expect(g.achievements![0]!.completed).toBe(true);
    expect(g.achievements![0]!.completedAt).toBe(12345);

    g = appendGameAchievements(
      g,
      [
        { ...a1, id: "dup-id", completed: false },
        {
          id: "a3",
          title: "100% dos Itens",
          description: "Colete todos os itens do mapa.",
          difficulty: "dificil",
          category: "colecao",
          completed: false,
          source: "ai",
        },
      ],
      [{ url: "https://ign.com/wikis/super-metroid", title: "IGN" }],
    );
    expect(g.achievements).toHaveLength(3);
    expect(g.achievements![0]!.completed).toBe(true);
    expect(g.achievementSources).toHaveLength(2);

    g = removeGameAchievement(g, "a2");
    expect(g.achievements?.map((x) => x.id)).toEqual(["a1", "a3"]);

    g = clearGameAchievements(g);
    expect(g.achievements).toBeUndefined();
    expect(g.achievementSources).toBeUndefined();
  });

  it("sanitizes unsafe source URLs and merges completed progress across cloud devices", () => {
    const local = makeGame({
      achievements: [
        {
          id: "a1",
          title: "Escapar de Ceres",
          description: "Fuja da estação.",
          difficulty: "facil",
          completed: true,
          completedAt: 1000,
          source: "ai",
        },
      ],
      achievementSources: [
        { url: "https://valid.example/guide", title: "Guide" },
        { url: "javascript:evil()", title: "Bad" },
      ],
    });
    const sanitized = sanitizeGameForCloudSync(local);
    expect(sanitized.achievementSources).toEqual([
      { url: "https://valid.example/guide", title: "Guide" },
    ]);

    const cloud = makeGame({
      achievements: [
        {
          id: "a1",
          title: "Escapar de Ceres",
          description: "Fuja da estação.",
          difficulty: "facil",
          completed: false,
          source: "ai",
        },
        {
          id: "a2",
          title: "Vencer Mother Brain",
          description: "Conclua Tourian.",
          difficulty: "dificil",
          completed: true,
          completedAt: 2000,
          source: "ai",
        },
      ],
    });

    const merged = mergeCloudLibraryMetadata([local], [cloud], {
      cloudSeededSystems: ["snes"],
    });
    expect(merged).toHaveLength(1);
    expect(merged[0]!.achievements).toHaveLength(2);
    expect(merged[0]!.achievements![0]!.completed).toBe(true);
    expect(merged[0]!.achievements![1]!.completed).toBe(true);
  });
});

function LiveModalHarness() {
  const lib = useLibrary();
  const game = lib.games.find((g) => g.systemId === "snes") ?? lib.games[0]!;
  return (
    <GameInfoModal
      open
      onOpenChange={vi.fn()}
      game={game}
      system={SNES_SYSTEM}
      allGamesInSystem={lib.games}
      datEntries={[]}
      preferredVariants={{}}
      onPlayPrincipal={vi.fn()}
      onPlayVariant={vi.fn()}
      onSetPrincipalVariant={vi.fn()}
      onToggleFavorite={vi.fn()}
      onApplyMedia={vi.fn()}
    />
  );
}

describe("GameInfoModal achievements UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "nexo-library-v1",
      JSON.stringify({
        version: 8,
        libraryMode: "user",
        games: [makeGame()],
        seededSystems: ["snes"],
        preferredVariants: {},
      }),
    );
  });

  it("generates, toggles, appends, adds manual, confirms regeneration, deletes item, and clears list", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { mode?: string };
      if (payload.mode === "append") {
        return new Response(
          JSON.stringify({
            ok: true,
            configured: true,
            mode: "append",
            achievements: [
              {
                id: "ach-3",
                title: "Derrotar Ridley",
                description: "Vença Ridley em Lower Norfair.",
                difficulty: "dificil",
                category: "progressao",
                completed: false,
                source: "ai",
              },
            ],
            sources: [{ url: "https://metroid.wiki/ridley", title: "Metroid Wiki" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          configured: true,
          mode: "generate",
          achievements: [
            {
              id: "ach-1",
              title: "Fuga de Ceres",
              description: "Complete o prólogo na estação.",
              difficulty: "facil",
              category: "progressao",
              completed: false,
              source: "ai",
            },
            {
              id: "ach-2",
              title: "Morph Ball",
              description: "Encontre a Morph Ball em Crateria.",
              difficulty: "facil",
              category: "colecao",
              completed: false,
              source: "ai",
            },
          ],
          sources: [{ url: "https://snesguide.example/metroid", title: "SNES Guide" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      render(
        <LibraryProvider>
          <LiveModalHarness />
        </LibraryProvider>,
      );

      // 1. Empty state -> generate
      const createBtn = screen.getByRole("button", { name: /criar lista de conquistas/i });
      fireEvent.click(createBtn);

      await waitFor(() => {
        expect(screen.getByText("Fuga de Ceres")).toBeInTheDocument();
      });
      expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
        "0 / 2 concluídas",
      );
      const sourceLink = screen.getByRole("link", { name: /snes guide/i });
      expect(sourceLink).toHaveAttribute("href", "https://snesguide.example/metroid");
      expect(sourceLink).toHaveAttribute("rel", "noopener noreferrer");

      // 2. Toggle completion
      const checkbox = screen.getByRole("checkbox", { name: /marcar conquista fuga de ceres/i });
      fireEvent.click(checkbox);
      expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
        "1 / 2 concluídas",
      );

      // 3. Append more achievements (preserves existing completed state)
      fireEvent.click(screen.getByRole("button", { name: /criar mais conquistas/i }));
      await waitFor(() => {
        expect(screen.getByText("Derrotar Ridley")).toBeInTheDocument();
      });
      expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
        "1 / 3 concluídas",
      );

      // 4. Add manual achievement
      fireEvent.click(screen.getByRole("button", { name: /^manual$/i }));
      fireEvent.change(screen.getByPlaceholderText(/mestre da primeira fase/i), {
        target: { value: "Speedrun Sub-2h" },
      });
      fireEvent.change(screen.getByPlaceholderText(/descreva o que o jogador/i), {
        target: { value: "Zere em menos de duas horas." },
      });
      fireEvent.click(screen.getByRole("button", { name: /salvar conquista/i }));
      expect(screen.getByText("Speedrun Sub-2h")).toBeInTheDocument();
      expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
        "1 / 4 concluídas",
      );

      // 5. Delete single achievement
      fireEvent.click(screen.getByRole("button", { name: /excluir conquista morph ball/i }));
      expect(screen.queryByText("Morph Ball")).not.toBeInTheDocument();
      expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
        "1 / 3 concluídas",
      );

      // 6. Regenerate prompts confirmation when there is completed progress
      fireEvent.click(screen.getByRole("button", { name: /refazer lista/i }));
      expect(screen.getByTestId("achievements-confirm-banner")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /confirmar refazer/i }));
      await waitFor(() => {
        expect(screen.getByTestId("achievements-progress-badge")).toHaveTextContent(
          "0 / 2 concluídas",
        );
      });

      // 7. Clear whole list with confirmation
      fireEvent.click(screen.getByRole("button", { name: /excluir lista/i }));
      fireEvent.click(screen.getByRole("button", { name: /confirmar exclusão/i }));
      expect(
        screen.getByRole("button", { name: /criar lista de conquistas/i }),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
