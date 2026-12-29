import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GameGallery } from "@/components/nexo/GameGallery";
import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { getSystem, SYSTEMS } from "@/data/systems";
import { DatCatalogProvider, useDatCatalog } from "@/lib/dat-catalog";
import { EnrichmentProvider, useEnrichment } from "@/lib/enrichment-orchestrator";
import { LibraryProvider } from "@/lib/library";
import type { Game } from "@/lib/library-core";
import { clearEnricherCache, clearScreenScraperPauseState } from "@/lib/media-enricher";
import { PreferencesProvider } from "@/lib/preferences";

const SAMPLE_DAT_XML = `<?xml version="1.0"?>
<datafile>
  <header>
    <name>Nintendo - Super Nintendo Entertainment System</name>
    <version>2026-12-01</version>
  </header>
  <game name="Chrono Trigger (USA)">
    <description>Chrono Trigger (USA)</description>
    <rom name="Chrono Trigger (USA).sfc" size="4194304" crc="deadbeef"/>
  </game>
  <game name="EarthBound (USA)">
    <description>EarthBound (USA)</description>
    <rom name="EarthBound (USA).sfc" size="3145728" crc="12345678"/>
  </game>
</datafile>`;

function DatAutoTriggerHarness() {
  const dat = useDatCatalog();
  const enrichment = useEnrichment();
  const progress = enrichment.systemProgressBySystem["snes"];

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          void dat.importManualCatalog("snes", {
            name: "snes-test.dat",
            text: async () => SAMPLE_DAT_XML,
          })
        }
      >
        Importar DAT Teste
      </button>
      <button
        type="button"
        onClick={() =>
          void enrichment.completeSystemMediaNow("snes", [], {
            scope: "owned-only",
            includeQuotaLimitedSources: true,
          })
        }
      >
        Completar Só Meus Jogos
      </button>
      <button type="button" onClick={() => void enrichment.cancelSystemEnrichment("snes")}>
        Cancelar Fila SNES
      </button>
      <div data-testid="progress-summary">
        {progress ? `${progress.completed}/${progress.total}:${progress.paused}` : "idle"}
      </div>
      <div data-testid="enriched-count">{enrichment.enrichedCount}</div>
      <div data-testid="session-stats">
        {`${enrichment.sessionStats.processed}:${enrichment.sessionStats.coversAdded}:${enrichment.sessionStats.screenshotsAdded}:${enrichment.sessionStats.synopsesAdded}`}
      </div>
      <div data-testid="active-tasks-count">{enrichment.activeTasks.length}</div>
    </div>
  );
}

describe("Automatic .dat catalog enrichment & GameInfoModal refresh", () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "nexo-library-v1",
      JSON.stringify({
        version: 7,
        games: [],
        seededSystems: SYSTEMS.map((s) => s.id),
        preferredVariants: {},
      }),
    );
    await clearEnricherCache();
    clearScreenScraperPauseState();
    vi.restoreAllMocks();
  });

  it("automatically enqueues .dat entries on import and protects ScreenScraper & TheGamesDB quotas", async () => {
    const calledUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);

      if (url === "/api/sources/status") {
        return new Response(
          JSON.stringify({
            libretro: true,
            wikipedia: true,
            igdb: { configured: true },
            thegamesdb: { configured: true },
            screenscraper: { configured: true },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("raw.githubusercontent.com/libretro-thumbnails")) {
        return new Response(null, { status: 200 });
      }
      if (url.includes("wikipedia.org") || url.includes("wikidata.org")) {
        return new Response(
          JSON.stringify({
            title: "Retro Game",
            extract: "Um clássico do Super Nintendo.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/igdb/search") {
        return new Response(
          JSON.stringify({
            ok: true,
            configured: true,
            source: "igdb",
            sourceId: "1450",
            screenshots: [
              "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc1.jpg",
              "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc2.jpg",
              "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc3.jpg",
              "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc4.jpg",
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Unexpected call", { status: 500 });
    });

    render(
      <PreferencesProvider>
        <LibraryProvider>
          <DatCatalogProvider>
            <EnrichmentProvider>
              <DatAutoTriggerHarness />
            </EnrichmentProvider>
          </DatCatalogProvider>
        </LibraryProvider>
      </PreferencesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Importar DAT Teste" }));

    await waitFor(
      () => {
        expect(Number(screen.getByTestId("enriched-count").textContent)).toBeGreaterThanOrEqual(2);
      },
      { timeout: 5000 },
    );

    // Free cascade + IGDB ran automatically, while quota-limited endpoints were NEVER touched by bulk .dat scan
    expect(calledUrls.some((u) => u === "/api/igdb/search")).toBe(true);
    expect(calledUrls.some((u) => u.includes("/api/thegamesdb"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/screenscraper"))).toBe(false);
  });

  it("runs full cascade and shows inline per-source feedback in GameInfoModal when clicking 'Atualizar mídias e ficha agora'", async () => {
    const calledUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.includes("raw.githubusercontent.com/libretro-thumbnails")) {
        return new Response(null, { status: 404 });
      }
      if (url.includes("wikipedia.org") || url.includes("wikidata.org")) {
        return new Response(
          JSON.stringify({
            title: "Chrono Trigger",
            extract: "Aventura temporal clássica da Square.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const snes = getSystem("snes")!;
    const game: Game = {
      id: "modal-chrono",
      systemId: "snes",
      title: "Chrono Trigger",
      officialName: "Chrono Trigger (USA)",
      favorite: false,
      plays: 0,
      addedAt: "2026-12-01T00:00:00.000Z",
      availability: "available",
    };

    const onApplyMedia = vi.fn();

    render(
      <PreferencesProvider>
        <GameInfoModal
          open
          onOpenChange={() => {}}
          game={game}
          system={snes}
          allGamesInSystem={[game]}
          datEntries={[]}
          preferredVariants={{}}
          onPlayPrincipal={() => {}}
          onPlayVariant={() => {}}
          onSetPrincipalVariant={() => {}}
          onToggleFavorite={() => {}}
          onApplyMedia={onApplyMedia}
          onEdit={() => {}}
        />
      </PreferencesProvider>,
    );

    const refreshBtn = screen.getByRole("button", { name: /Atualizar mídias e ficha agora/i });
    fireEvent.click(refreshBtn);

    const feedback = await screen.findByTestId("game-info-media-feedback");
    expect(feedback).toHaveTextContent(/Wikipedia\/Wikidata/i);
    expect(onApplyMedia).toHaveBeenCalled();
    expect(calledUrls.some((u) => u.includes("wikipedia.org"))).toBe(true);
  });

  it("keeps Fast Lane running while Quota Lane is blocked on TheGamesDB, updates live sessionStats, and supports owned-only + cancel", async () => {
    let releaseTgdb = () => {};
    let tgdbCallCount = 0;

    window.localStorage.setItem(
      "nexo-library-v1",
      JSON.stringify({
        version: 7,
        games: [
          {
            id: "owned-sm",
            systemId: "snes",
            title: "Super Metroid",
            officialName: "Super Metroid (USA)",
            favorite: false,
            plays: 0,
            addedAt: "2026-12-01T00:00:00.000Z",
            availability: "available",
          },
        ],
        seededSystems: SYSTEMS.map((s) => s.id),
        preferredVariants: {},
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/sources/status") {
        return new Response(
          JSON.stringify({
            libretro: true,
            wikipedia: true,
            igdb: { configured: false },
            thegamesdb: { configured: true },
            screenscraper: { configured: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("raw.githubusercontent.com/libretro-thumbnails")) {
        return new Response(null, { status: 200 });
      }
      if (url.includes("wikipedia.org") || url.includes("wikidata.org")) {
        return new Response(
          JSON.stringify({
            title: "Retro Game",
            extract: "Um clássico do Super Nintendo.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/thegamesdb/search") {
        tgdbCallCount += 1;
        await new Promise<void>((resolve) => {
          releaseTgdb = resolve;
        });
        return new Response(
          JSON.stringify({
            ok: true,
            configured: true,
            source: "thegamesdb",
            sourceId: "88",
            screenshots: [
              "https://cdn.thegamesdb.net/images/large/screenshots/88-2.jpg",
              "https://cdn.thegamesdb.net/images/large/screenshots/88-3.jpg",
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    render(
      <PreferencesProvider>
        <LibraryProvider>
          <DatCatalogProvider>
            <EnrichmentProvider>
              <DatAutoTriggerHarness />
            </EnrichmentProvider>
          </DatCatalogProvider>
        </LibraryProvider>
      </PreferencesProvider>,
    );

    // Wait for owned game's Fast Lane -> Quota Lane (held on /api/thegamesdb/search)
    await waitFor(
      () => {
        expect(tgdbCallCount).toBe(1);
      },
      { timeout: 3000 },
    );

    // Even while Quota Lane is blocked on TGDB, importing .dat runs Fast Lane for both catalog games!
    fireEvent.click(screen.getByRole("button", { name: "Importar DAT Teste" }));

    await waitFor(
      () => {
        expect(Number(screen.getByTestId("enriched-count").textContent)).toBeGreaterThanOrEqual(2);
        const [processed, covers, shots, synopses] = screen
          .getByTestId("session-stats")
          .textContent!.split(":")
          .map(Number);
        expect(processed).toBeGreaterThanOrEqual(3);
        expect(covers).toBeGreaterThanOrEqual(2);
        expect(shots).toBeGreaterThanOrEqual(2);
        expect(synopses).toBeGreaterThanOrEqual(2);
      },
      { timeout: 3000 },
    );

    // Unblock Quota Lane and verify cancel clears queue cleanly
    releaseTgdb();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar Fila SNES" }));
    await waitFor(() => {
      expect(screen.getByTestId("progress-summary").textContent).toBe("idle");
    });
  });

  it("renders temporary gallery enriching badge during active P1 search and removes it when finished", () => {
    const snes = getSystem("snes")!;
    const game: Game = {
      id: "badge-game",
      systemId: "snes",
      title: "Chrono Trigger",
      officialName: "Chrono Trigger (USA)",
      favorite: false,
      plays: 0,
      addedAt: "2026-12-01T00:00:00.000Z",
      screenshots: ["", "https://example.com/snap1.png"],
    };

    const { rerender } = render(
      <GameGallery game={game} system={snes} enrichingLabel="Buscando prints e ficha (IGDB)…" />,
    );
    expect(screen.getByTestId("gallery-enriching-badge")).toHaveTextContent(
      "Buscando prints e ficha (IGDB)…",
    );

    rerender(<GameGallery game={game} system={snes} enrichingLabel={undefined} />);
    expect(screen.queryByTestId("gallery-enriching-badge")).toBeNull();
  });
});
