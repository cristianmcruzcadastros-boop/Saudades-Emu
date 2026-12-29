import { describe, expect, it } from "vitest";

import type { DatGameEntry } from "@/lib/dat-parser";
import type { Game } from "@/lib/library-core";
import {
  DEFAULT_SEARCH_RESULT_LIMIT,
  analyzeGamerProfile,
  buildGlobalSearchIndex,
  buildPersonalizedRecommendations,
  normalizeSearchText,
  resolveDeepLinkTarget,
  searchGlobalGames,
} from "@/lib/recommendations";

function makeGame(overrides: Partial<Game> & Pick<Game, "id" | "systemId" | "title">): Game {
  return {
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeDatEntry(name: string, crc32: string): DatGameEntry {
  return {
    name,
    description: name,
    baseTitle: name.replace(/\s*\([^)]*\)/g, "").trim(),
    region: "USA",
    regions: ["USA"],
    releaseTypes: ["Retail"],
    romName: `${name}.sfc`,
    crc32,
    roms: [{ name: `${name}.sfc`, crc32 }],
  };
}

describe("Global multi-console search", () => {
  it("normalizes diacritics and searches across titles, officialName, genre, developer, year, and system", () => {
    const games: Game[] = [
      makeGame({
        id: "g1",
        systemId: "snes",
        title: "Chrono Trigger",
        officialName: "Chrono Trigger (USA)",
        genre: "RPG",
        developer: "Square",
        year: 1995,
        localRomPath: "/roms/snes/chrono.sfc",
      }),
      makeGame({
        id: "g2",
        systemId: "ps1",
        title: "Ação Espacial: Pokémon",
        genre: "Ação",
        developer: "Capcom",
        year: 1998,
      }),
      makeGame({
        id: "g3",
        systemId: "megadrive",
        title: "Sonic the Hedgehog 2",
        genre: "Plataforma",
        developer: "Sonic Team",
        year: 1992,
      }),
    ];

    const datCatalogsBySystem = {
      snes: [
        makeDatEntry("Chrono Trigger (USA)", "11111111"),
        makeDatEntry("Terranigma (Europe)", "22222222"),
      ],
    };

    const index = buildGlobalSearchIndex({
      games,
      datCatalogsBySystem,
      cacheOverlayByKey: {
        "snes:crc:22222222": {
          genre: "RPG de ação",
          developer: "Quintet",
          year: 1995,
        },
      },
    });

    // Diacritic-insensitive search matches "Ação" and "Pokémon" without accents
    const accentRes = searchGlobalGames(index, { query: "acao pokemon" });
    expect(accentRes.results.map((r) => r.game.id)).toEqual(["g2"]);

    // Search by developer hydrated from enrichment cache on .dat item
    const devRes = searchGlobalGames(index, { query: "quintet" });
    expect(devRes.results).toHaveLength(1);
    expect(devRes.results[0]?.cleanTitle).toBe("Terranigma");
    expect(devRes.results[0]?.isAvailable).toBe(false);

    // Search by console name / short name & year
    const snes1995 = searchGlobalGames(index, { query: "super nintendo", availability: "all" });
    expect(snes1995.results.length).toBe(2);

    const yearRes = searchGlobalGames(index, { query: "1995" });
    expect(yearRes.results.map((r) => r.cleanTitle).sort()).toEqual([
      "Chrono Trigger",
      "Terranigma",
    ]);
  });

  it("filters accurately by availability, systemId, and genre and respects top-60 cap", () => {
    const bulkGames: Game[] = Array.from({ length: 85 }, (_, i) =>
      makeGame({
        id: `bulk-${i}`,
        systemId: i % 2 === 0 ? "snes" : "gba",
        title: `Mega Adventure ${String(i).padStart(2, "0")}`,
        genre: i % 3 === 0 ? "RPG" : "Plataforma",
        localRomPath: i < 40 ? `/roms/${i}.rom` : undefined,
      }),
    );

    const datEntries = [makeDatEntry("Mega Adventure Missing (USA)", "deadbeef")];
    const index = buildGlobalSearchIndex({
      games: bulkGames,
      datCatalogsBySystem: { snes: datEntries },
    });

    // Cap at default top 60
    const allMega = searchGlobalGames(index, { query: "mega adventure" });
    expect(allMega.totalMatches).toBe(86);
    expect(allMega.results).toHaveLength(DEFAULT_SEARCH_RESULT_LIMIT);
    expect(allMega.hasMore).toBe(true);

    // Available filter excludes dat-missing items
    const onlyAvail = searchGlobalGames(index, {
      query: "mega adventure",
      availability: "available",
    });
    expect(onlyAvail.results.every((r) => r.isAvailable)).toBe(true);
    expect(onlyAvail.totalMatches).toBe(85);

    // System + Genre combined filters
    const snesRpg = searchGlobalGames(index, {
      systemId: "snes",
      genre: "RPG",
      availability: "available",
    });
    expect(snesRpg.results.length).toBeGreaterThan(0);
    expect(snesRpg.results.every((r) => r.system.id === "snes" && r.game.genre === "RPG")).toBe(
      true,
    );
  });

  it("normalizes diacritics deterministically", () => {
    expect(normalizeSearchText("  Ação & Época — São Paulo  ")).toBe("acao & epoca — sao paulo");
  });
});

describe("Local gamer profile & personalized recommendations", () => {
  it("analyzes history/favorites, excludes recently played games, and explains recommendations in PT-BR", () => {
    const games: Game[] = [
      // Recently played + favorited SNES RPGs
      makeGame({
        id: "played-fav-1",
        systemId: "snes",
        title: "Super Metroid",
        genre: "Aventura",
        year: 1994,
        favorite: true,
        plays: 8,
        lastPlayed: "2026-12-05T18:00:00.000Z",
        localRomPath: "/roms/snes/super-metroid.sfc",
      }),
      makeGame({
        id: "played-2",
        systemId: "snes",
        title: "Chrono Trigger",
        genre: "RPG",
        year: 1995,
        favorite: true,
        plays: 5,
        lastPlayed: "2026-12-04T20:00:00.000Z",
        localRomPath: "/roms/snes/chrono.sfc",
      }),
      // Unplayed owned candidate matching Metroid & SNES era
      makeGame({
        id: "ready-1",
        systemId: "gba",
        title: "Metroid Fusion",
        genre: "Aventura",
        year: 2002,
        plays: 0,
        localRomPath: "/roms/gba/metroid-fusion.gba",
      }),
      // Unplayed owned SNES RPG candidate
      makeGame({
        id: "ready-2",
        systemId: "snes",
        title: "Final Fantasy VI",
        genre: "RPG",
        year: 1994,
        plays: 0,
        localRomPath: "/roms/snes/ff6.sfc",
      }),
      // Unrelated sports game
      makeGame({
        id: "ready-unrelated",
        systemId: "ps2",
        title: "FIFA Soccer 2005",
        genre: "Esportes",
        year: 2004,
        plays: 0,
      }),
    ];

    const datCatalogsBySystem = {
      snes: [
        makeDatEntry("Super Metroid (Japan, USA)", "aaaa1111"),
        makeDatEntry("Chrono Trigger (USA)", "bbbb2222"),
        makeDatEntry("Secret of Mana (USA)", "cccc3333"),
      ],
    };

    const index = buildGlobalSearchIndex({
      games,
      datCatalogsBySystem,
      cacheOverlayByKey: {
        "snes:crc:cccc3333": {
          genre: "RPG",
          year: 1993,
          developer: "Square",
        },
      },
    });

    const profile = analyzeGamerProfile(games, {
      favoriteSystemIds: ["snes"],
      nowMs: Date.parse("2026-12-06T12:00:00.000Z"),
    });
    expect(profile.hasHistory).toBe(true);
    expect(profile.topSystems[0]?.system.id).toBe("snes");
    expect(profile.recentPlayedIds.has("played-fav-1")).toBe(true);
    expect(profile.recentPlayedIds.has("played-2")).toBe(true);

    const bundle = buildPersonalizedRecommendations(index, {
      favoriteSystemIds: ["snes"],
      nowMs: Date.parse("2026-12-06T12:00:00.000Z"),
    });

    expect(bundle.isStarterFallback).toBe(false);
    // Recently played games are strictly excluded
    const readyIds = bundle.readyToPlay.map((r) => r.item.game.id);
    expect(readyIds).not.toContain("played-fav-1");
    expect(readyIds).not.toContain("played-2");
    expect(readyIds).toContain("ready-1");
    expect(readyIds).toContain("ready-2");

    const metroidRec = bundle.readyToPlay.find((r) => r.item.game.id === "ready-1");
    expect(metroidRec?.reason).toMatch(/Super Metroid/i);

    const ff6Rec = bundle.readyToPlay.find((r) => r.item.game.id === "ready-2");
    expect(ff6Rec?.reason).toMatch(/RPG|SNES|1994/i);

    // .dat discovery item is surfaced in discoveries with cache metadata
    const discoveryTitles = bundle.discoveries.map((d) => d.item.cleanTitle);
    expect(discoveryTitles).toContain("Secret of Mana");
  });

  it("returns starter suggestions fallback when user has no play history or favorites", () => {
    const games: Game[] = [
      makeGame({
        id: "seed-1",
        systemId: "snes",
        title: "Super Mario World",
        genre: "Plataforma",
        year: 1990,
      }),
      makeGame({
        id: "seed-2",
        systemId: "ps1",
        title: "Castlevania: Symphony of the Night",
        genre: "Ação",
        year: 1997,
      }),
    ];

    const index = buildGlobalSearchIndex({ games });
    const bundle = buildPersonalizedRecommendations(index);

    expect(bundle.isStarterFallback).toBe(true);
    expect(bundle.readyToPlay).toHaveLength(0);
    expect(bundle.discoveries).toHaveLength(0);
    expect(bundle.starterSuggestions.length).toBeGreaterThanOrEqual(2);
    expect(bundle.starterSuggestions[0]?.reason).toMatch(/Clássico|Destaque/i);
  });
});

describe("resolveDeepLinkTarget", () => {
  const owned = makeGame({ id: "owned-1", systemId: "snes", title: "Super Mario World" });
  const datMissing = makeGame({
    id: "dat-missing-snes-deadbeef",
    systemId: "snes",
    title: "Terranigma",
    availability: "missing",
  });

  it("resolves directly when the target game is already in the active list", () => {
    const res = resolveDeepLinkTarget({
      targetGameId: "owned-1",
      currentFilter: "available",
      currentList: [owned],
      collectionGames: [owned, datMissing],
    });
    expect(res).toEqual({ status: "resolved", index: 0 });
  });

  it("switches to collection filter automatically when targeting a dat-missing item", () => {
    const res = resolveDeepLinkTarget({
      targetGameId: "dat-missing-snes-deadbeef",
      currentFilter: "available",
      currentList: [owned],
      collectionGames: [owned, datMissing],
    });
    expect(res).toEqual({ status: "switch-filter", nextFilter: "collection" });
  });
});
