import { beforeEach, describe, expect, it, vi } from "vitest";

import { PriorityEnrichmentQueue } from "@/lib/enrichment-orchestrator";
import {
  mergeCloudLibraryMetadata,
  projectGameWithPreferredVariant,
  sanitizeGameForCloudSync,
  type Game,
} from "@/lib/library-core";
import {
  analyzeGameMetadataGaps,
  buildDatCatalogEnrichmentCandidates,
  clearEnricherCache,
  clearPersistedEnrichmentJobsForSystem,
  clearScreenScraperPauseState,
  countSystemMissingMediaStats,
  enrichGameCascade,
  getEnricherCacheEntriesBySystem,
  getEnricherCacheEntry,
  getScreenScraperPauseState,
  listPersistedEnrichmentJobs,
  listPersistedSystemQueueMeta,
  pauseScreenScraperForToday,
  removePersistedEnrichmentJob,
  savePersistedEnrichmentJobs,
  savePersistedSystemQueueMeta,
  seedEnricherCacheFromGames,
  shouldPauseScreenScraperForQuota,
} from "@/lib/media-enricher";
import {
  clearExternalSourcesServerStateForTest,
  handleMediaSourcesApiRequest,
  sanitizeSearchQueryText,
} from "@/lib/media-sources.server";

function makeBaseGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "g-1",
    systemId: "snes",
    title: "Chrono Trigger",
    officialName: "Chrono Trigger (USA)",
    favorite: false,
    plays: 0,
    addedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("media-sources.server (/api/sources/status, IGDB, TheGamesDB)", () => {
  beforeEach(() => {
    clearExternalSourcesServerStateForTest();
  });

  it("GET /api/sources/status exposes only booleans and never leaks server secrets", async () => {
    const res = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/sources/status", { method: "GET" }),
      {
        igdbClientId: "secret-igdb-id-999",
        igdbClientSecret: "secret-igdb-sec-999",
        theGamesDbApiKey: "secret-tgdb-key-999",
        screenScraperDeps: { devId: "secret-ss-dev", devPassword: "secret-ss-pass" },
      },
    );
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("secret-");
    expect(JSON.parse(bodyText)).toEqual({
      libretro: true,
      wikipedia: true,
      igdb: { configured: true },
      thegamesdb: { configured: true },
      screenscraper: { configured: true },
    });
  });

  it("caches Twitch OAuth token for IGDB, sanitizes query, and returns normalized media", async () => {
    let tokenCalls = 0;
    let igdbCalls = 0;
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://id.twitch.tv/oauth2/token")) {
        tokenCalls += 1;
        return new Response(JSON.stringify({ access_token: "tok-abc", expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url === "https://api.igdb.com/v4/games") {
        igdbCalls += 1;
        expect(String(init?.body ?? "")).not.toContain("drop table");
        expect(String(init?.body ?? "")).toContain('search "Chrono Trigger"');
        return new Response(
          JSON.stringify([
            {
              id: 1450,
              name: "Chrono Trigger",
              summary: "RPG clássico de viagem no tempo.",
              first_release_date: 794880000, // 1995-03-11
              genres: [{ name: "Role-playing (RPG)" }],
              involved_companies: [
                { developer: true, publisher: true, company: { name: "Square" } },
              ],
              cover: { image_id: "co1234" },
              screenshots: [{ image_id: "sc1" }, { image_id: "sc2" }],
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const deps = {
      igdbClientId: "cid",
      igdbClientSecret: "csec",
      fetchImpl: mockFetch,
      minIgdbIntervalMs: 0,
    };

    const r1 = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/igdb/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: 'Chrono "Trigger";\n(USA)', systemId: "snes" }),
      }),
      deps,
    );
    const r2 = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/igdb/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Chrono Trigger", systemId: "snes" }),
      }),
      deps,
    );

    expect(sanitizeSearchQueryText('Chrono "Trigger"; (USA)\ndrop')).toBe("Chrono Trigger drop");
    expect(tokenCalls).toBe(1); // Reused cached OAuth token
    expect(igdbCalls).toBe(2);

    const p1 = (await r1.json()) as Record<string, unknown>;
    expect(p1["ok"]).toBe(true);
    expect(p1["sourceId"]).toBe("1450");
    expect(p1["year"]).toBe(1995);
    expect(p1["developer"]).toBe("Square");
    expect(p1["coverUrl"]).toBe("https://images.igdb.com/igdb/image/upload/t_cover_big/co1234.jpg");
    expect(p1["screenshots"]).toEqual([
      "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc1.jpg",
      "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc2.jpg",
    ]);
    expect(JSON.stringify(p1)).not.toContain("csec");
    expect((await r2.json()).ok).toBe(true);
  });

  it("queries TheGamesDB server-side without exposing apikey in returned payload or image URLs", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("apikey")).toBe("super-secret-tgdb");
      return new Response(
        JSON.stringify({
          data: {
            games: [
              {
                id: 88,
                game_title: "Super Metroid",
                release_date: "1994-03-19",
                overview: "Samus Aran returns to Zebes.",
                players: 1,
                genres: [1],
                developers: [10],
                publishers: [20],
              },
            ],
          },
          include: {
            boxart: {
              base_url: { medium: "https://cdn.thegamesdb.net/images/medium/" },
              data: {
                "88": [
                  { type: "boxart", side: "front", filename: "boxart/front/88-1.jpg" },
                  { type: "screenshot", filename: "screenshots/88-1.jpg" },
                ],
              },
            },
            genres: { data: { "1": { name: "Action" } } },
            developers: { data: { "10": { name: "Nintendo R&D1" } } },
            publishers: { data: { "20": { name: "Nintendo" } } },
          },
        }),
        { status: 200 },
      );
    });

    const res = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/thegamesdb/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Super Metroid", systemId: "snes" }),
      }),
      { theGamesDbApiKey: "super-secret-tgdb", fetchImpl: mockFetch },
    );

    const text = await res.text();
    expect(text).not.toContain("super-secret-tgdb");
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed["ok"]).toBe(true);
    expect(parsed["coverUrl"]).toBe(
      "https://cdn.thegamesdb.net/images/medium/boxart/front/88-1.jpg",
    );
    expect(parsed["developer"]).toBe("Nintendo R&D1");
    expect(parsed["players"]).toBe("1");
  });

  it("falls back to unfiltered search on IGDB, fetches secondary TheGamesDB /Games/Images when <4 prints, and exposes /api/sources/test without secrets", async () => {
    let igdbCallCount = 0;
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://id.twitch.tv/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "tok-fallback", expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url === "https://api.igdb.com/v4/games") {
        igdbCallCount += 1;
        const body = String(init?.body ?? "");
        if (body.includes("where platforms")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 777,
              name: "Super Mario World",
              summary: "Aventura clássica de Mario no Dinosaur Land.",
              first_release_date: 659145600,
              cover: { image_id: "co777" },
              screenshots: [{ image_id: "sc777a" }, { image_id: "sc777b" }],
            },
          ]),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.thegamesdb.net/v1.1/Games/ByGameName")) {
        const parsed = new URL(url);
        expect(parsed.searchParams.get("fields")).toContain("developers");
        return new Response(
          JSON.stringify({
            data: {
              games: [
                {
                  id: 99,
                  game_title: "Super Mario World",
                  release_date: "1990-11-21",
                  developers: [10],
                },
              ],
            },
            include: {
              boxart: {
                base_url: { large: "https://cdn.thegamesdb.net/images/large/" },
                data: {
                  "99": [{ type: "screenshot", filename: "screenshots/99-1.jpg" }],
                },
              },
              developers: { data: { "10": { name: "Nintendo EAD" } } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://api.thegamesdb.net/v1/Games/Images")) {
        return new Response(
          JSON.stringify({
            data: {
              base_url: { large: "https://cdn.thegamesdb.net/images/large/" },
              images: {
                "99": [
                  { type: "boxart", side: "front", filename: "boxart/front/99-front.jpg" },
                  { type: "screenshot", filename: "screenshots/99-2.jpg" },
                  { type: "screenshot", filename: "screenshots/99-3.jpg" },
                  { type: "screenshot", filename: "screenshots/99-4.jpg" },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const igdbRes = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/igdb/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Super Mario World", systemId: "snes" }),
      }),
      {
        igdbClientId: "secret-cid",
        igdbClientSecret: "secret-csec",
        fetchImpl: mockFetch,
        minIgdbIntervalMs: 0,
      },
    );
    expect(igdbCallCount).toBe(2);
    const igdbJson = (await igdbRes.json()) as Record<string, unknown>;
    expect(igdbJson["ok"]).toBe(true);
    expect((igdbJson["screenshots"] as string[]).length).toBe(2);

    const tgdbRes = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/thegamesdb/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Super Mario World", systemId: "snes" }),
      }),
      { theGamesDbApiKey: "secret-tgdb-key", fetchImpl: mockFetch },
    );
    const tgdbText = await tgdbRes.text();
    expect(tgdbText).not.toContain("secret-tgdb-key");
    const tgdbJson = JSON.parse(tgdbText) as Record<string, unknown>;
    expect(tgdbJson["ok"]).toBe(true);
    expect(tgdbJson["coverUrl"]).toBe(
      "https://cdn.thegamesdb.net/images/large/boxart/front/99-front.jpg",
    );
    expect((tgdbJson["screenshots"] as string[]).length).toBe(4);
    expect(tgdbJson["developer"]).toBe("Nintendo EAD");

    const diagUnconf = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/sources/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "thegamesdb" }),
      }),
      { fetchImpl: mockFetch },
    );
    const diagUnconfJson = (await diagUnconf.json()) as Record<string, unknown>;
    expect(diagUnconfJson["ok"]).toBe(false);
    expect(String(diagUnconfJson["message"])).toContain("THEGAMESDB_API_KEY");

    const diagIgdb = await handleMediaSourcesApiRequest(
      new Request("https://saudades.local/api/sources/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "igdb" }),
      }),
      {
        igdbClientId: "secret-cid",
        igdbClientSecret: "secret-csec",
        fetchImpl: mockFetch,
        minIgdbIntervalMs: 0,
      },
    );
    const diagIgdbText = await diagIgdb.text();
    expect(diagIgdbText).not.toContain("secret-c");
    expect((JSON.parse(diagIgdbText) as Record<string, unknown>)["ok"]).toBe(true);
  });
});

describe("media-enricher cascade, gap analyzer & quota pause", () => {
  beforeEach(async () => {
    await clearEnricherCache();
    clearScreenScraperPauseState();
  });

  it("stops immediately without calling any external source when a game has zero gaps", async () => {
    const completeGame = makeBaseGame({
      coverUrl: "https://example.com/cover.png",
      mediaUrl: "https://example.com/cart.png",
      screenshots: [
        "https://example.com/menu.png",
        "https://example.com/g1.png",
        "https://example.com/g2.png",
        "https://example.com/g3.png",
        "https://example.com/g4.png",
        "https://example.com/g5.png",
        "https://example.com/g6.png",
        "https://example.com/g7.png",
        "https://example.com/g8.png",
        "https://example.com/g9.png",
      ],
      synopsis: "Sinopse já preenchida.",
      year: 1995,
      genre: "RPG",
      developer: "Square",
      publisher: "Square",
      players: "1",
      jeuid: "999",
    });

    const libretroSpy = vi.fn();
    const wikiSpy = vi.fn();
    const igdbSpy = vi.fn();
    const tgdbSpy = vi.fn();
    const ssSpy = vi.fn();

    const res = await enrichGameCascade(completeGame, {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: true },
        thegamesdb: { configured: true },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "user",
        password: "pw",
        connectionStatus: "verified",
      },
      libretroLookup: libretroSpy,
      wikipediaLookup: wikiSpy,
      igdbLookup: igdbSpy,
      tgdbLookup: tgdbSpy,
      screenScraperLookup: ssSpy,
    });

    expect(res.usedSources).toEqual([]);
    expect(libretroSpy).not.toHaveBeenCalled();
    expect(wikiSpy).not.toHaveBeenCalled();
    expect(igdbSpy).not.toHaveBeenCalled();
    expect(tgdbSpy).not.toHaveBeenCalled();
    expect(ssSpy).not.toHaveBeenCalled();
  });

  it("skips ScreenScraper completely when free sources (Libretro + Wikipedia + IGDB) fill every core gap", async () => {
    const game = makeBaseGame({ availability: "missing" });
    const ssSpy = vi.fn();

    const res = await enrichGameCascade(game, {
      allowScreenScraperPhysicalMedia: false,
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: true },
        thegamesdb: { configured: true },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/box.png",
        screenshots: [
          "https://raw.githubusercontent.com/libretro-thumbnails/title.png",
          "https://raw.githubusercontent.com/libretro-thumbnails/snap1.png",
        ],
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Chrono Trigger",
        synopsis: "Um RPG icônico em português.",
        year: 1995,
        genre: "RPG",
        developer: "Square",
        publisher: "Square",
      }),
      igdbLookup: async () => ({
        ok: true,
        configured: true,
        source: "igdb" as const,
        sourceId: "1450",
        screenshots: [
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc2.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc3.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc4.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc5.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc6.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc7.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc8.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc9.jpg",
        ],
      }),
      tgdbLookup: vi.fn(async () => ({
        ok: false,
        configured: true,
        source: "thegamesdb" as const,
      })),
      screenScraperLookup: ssSpy,
    });

    expect(ssSpy).not.toHaveBeenCalled();
    expect(res.usedSources).toEqual(["libretro", "wikipedia", "igdb"]);
    expect(res.patch.coverUrl).toContain("box.png");
    expect(res.patch.synopsis).toBe("Um RPG icônico em português.");
    expect(res.patch.screenshots?.filter(Boolean)).toHaveLength(10);
    expect(analyzeGameMetadataGaps({ ...game, ...res.patch }).hasCoreGaps).toBe(false);
  });

  it("calls ScreenScraper ONLY as last resort for remaining gaps without overwriting earlier free sources", async () => {
    const game = makeBaseGame({ availability: "available", crc32: "deadbeef" });
    const ssSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      jeuid: "555",
      synopsis: "Sinopse do ScreenScraper",
      mediaUrl: "/api/screenscraper/media?systemeid=4&jeuid=555&media=support-2D&region=us",
      coverUrl: "/api/screenscraper/media?systemeid=4&jeuid=555&media=box-2D&region=us",
      screenshots: ["", "/api/screenscraper/media?systemeid=4&jeuid=555&media=ss&region=us"],
    }));

    const res = await enrichGameCascade(game, {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: false },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
        quota: {
          username: "RetroPlayer",
          requestsToday: 100,
          maxRequestsPerDay: 20000,
          remainingRequestsToday: 19900,
          maxThreads: 1,
          checkedAt: "2026-12-04T00:00:00.000Z",
        },
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/box.png",
        screenshots: ["https://raw.githubusercontent.com/libretro-thumbnails/title.png", ""],
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Chrono Trigger",
        synopsis: "Sinopse da Wikipedia PT-BR",
        year: 1995,
        genre: "RPG",
        developer: "Square",
        publisher: "Square",
      }),
      screenScraperLookup: ssSpy,
    });

    expect(ssSpy).toHaveBeenCalledTimes(1);
    expect(res.patch.coverUrl).toBe(
      "https://raw.githubusercontent.com/libretro-thumbnails/box.png",
    );
    expect(res.patch.synopsis).toBe("Sinopse da Wikipedia PT-BR");
    expect(res.patch.mediaUrl).toContain("support-2D");
    expect(res.patch.jeuid).toBe("555");
    expect(res.usedSources).toEqual(["libretro", "wikipedia", "screenscraper"]);
  });

  it("pauses ONLY ScreenScraper on >=90% quota or 429/430/431 while keeping free sources active, and resets next day", async () => {
    expect(
      shouldPauseScreenScraperForQuota({
        username: "u",
        requestsToday: 18000,
        maxRequestsPerDay: 20000,
        remainingRequestsToday: 2000,
        maxThreads: 1,
        checkedAt: "2026-12-04T00:00:00.000Z",
      }),
    ).toBe(true);

    const day1 = Date.parse("2026-12-04T12:00:00.000Z");
    const day2 = Date.parse("2026-12-05T00:05:00.000Z");
    pauseScreenScraperForToday({
      reason: "rate-limit",
      message: "Limite 429 hoje.",
      now: day1,
    });
    expect(getScreenScraperPauseState(day1)?.paused).toBe(true);
    expect(getScreenScraperPauseState(day2)).toBeNull();

    // Test 429 pause during cascade and ensuring free sources still populate
    clearScreenScraperPauseState();
    const ssSpy = vi.fn(async () => ({
      ok: false,
      configured: true,
      reason: "rate-limit" as const,
      errorCode: 429,
      message: "Cota diária atingida (HTTP 429).",
    }));

    const res = await enrichGameCascade(makeBaseGame({ availability: "available" }), {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: false },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/box.png",
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Chrono Trigger",
        synopsis: "Sinopse gratuita.",
      }),
      screenScraperLookup: ssSpy,
    });

    expect(res.screenScraperPaused).toBe(true);
    expect(res.patch.coverUrl).toContain("box.png");
    expect(res.patch.synopsis).toBe("Sinopse gratuita.");

    // Next call while paused must skip ScreenScraper completely
    ssSpy.mockClear();
    const game2 = makeBaseGame({
      id: "g-2",
      title: "EarthBound",
      officialName: "EarthBound (USA)",
    });
    const res2 = await enrichGameCascade(game2, {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: false },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/eb.png",
      }),
      wikipediaLookup: async () => null,
      screenScraperLookup: ssSpy,
    });
    expect(ssSpy).not.toHaveBeenCalled();
    expect(res2.patch.coverUrl).toContain("eb.png");
  });

  it("clears 404 guessed Libretro URLs and accumulates >=4 gameplay shots across IGDB + TheGamesDB without overwriting valid slots", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes("Named_Boxarts") || url.includes("Named_Titles")) {
        return new Response(null, { status: 404 });
      }
      if (url.includes("Named_Snaps")) {
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    });

    const gameWithGuesses = makeBaseGame({
      availability: "missing",
      coverUrl:
        "https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Super_Nintendo_Entertainment_System/master/Named_Boxarts/Chrono%20Trigger%20(USA).png",
      screenshots: [
        "https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Super_Nintendo_Entertainment_System/master/Named_Titles/Chrono%20Trigger%20(USA).png",
        "https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Super_Nintendo_Entertainment_System/master/Named_Snaps/Chrono%20Trigger%20(USA).png",
      ],
    });

    const res = await enrichGameCascade(gameWithGuesses, {
      fetchImpl: mockFetch,
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: true },
        thegamesdb: { configured: true },
        screenscraper: { configured: false },
      },
      wikipediaLookup: async () => ({
        wikipediaTitle: "Chrono Trigger",
        synopsis: "RPG clássico.",
        year: 1995,
        genre: "RPG",
        developer: "Square",
        publisher: "Square",
      }),
      igdbLookup: async () => ({
        ok: true,
        configured: true,
        source: "igdb",
        sourceId: "1450",
        coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/co1450.jpg",
        screenshots: [
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc1.jpg",
          "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc2.jpg",
        ],
      }),
      tgdbLookup: async () => ({
        ok: true,
        configured: true,
        source: "thegamesdb",
        sourceId: "99",
        screenshots: [
          "https://cdn.thegamesdb.net/images/large/screenshots/99-3.jpg",
          "https://cdn.thegamesdb.net/images/large/screenshots/99-4.jpg",
        ],
      }),
    });

    expect(res.patch.coverUrl).toBe(
      "https://images.igdb.com/igdb/image/upload/t_cover_big/co1450.jpg",
    );
    expect(res.patch.screenshots?.[0]).toBe("");
    expect(res.patch.screenshots?.[1]).toContain("Named_Snaps");
    expect(res.patch.screenshots?.[2]).toContain("sc1.jpg");
    expect(res.patch.screenshots?.[3]).toContain("sc2.jpg");
    expect(res.patch.screenshots?.[4]).toContain("99-3.jpg");
    expect(res.patch.screenshots?.[5]).toContain("99-4.jpg");
    expect(res.sourceLogs.map((l) => l.source)).toEqual([
      "libretro",
      "wikipedia",
      "igdb",
      "thegamesdb",
      "screenscraper",
    ]);

    const hydrated = await getEnricherCacheEntriesBySystem("snes");
    expect(hydrated.length).toBeGreaterThanOrEqual(1);
    expect(hydrated[0]?.payload.screenshots?.filter(Boolean).length).toBe(5);
  });

  it("resumes partial cache when a new source (IGDB) becomes configured", async () => {
    const game = makeBaseGame({
      availability: "missing",
      title: "Illusion of Gaia",
      officialName: "Illusion of Gaia (USA)",
    });

    // First run: only Libretro (1 snap) + Wikipedia
    const first = await enrichGameCascade(game, {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: false },
        screenscraper: { configured: false },
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/box.png",
        screenshots: ["", "https://raw.githubusercontent.com/libretro-thumbnails/snap1.png"],
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Illusion of Gaia",
        synopsis: "Aventura em português.",
        year: 1993,
        genre: "Action RPG",
        developer: "Quintet",
        publisher: "Enix",
      }),
    });
    expect(first.gapsRemaining.needsGameplayCount).toBe(8);

    // Second run: IGDB now configured -> resumes partial cache and adds extra gameplay shots
    const igdbSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      source: "igdb" as const,
      sourceId: "222",
      screenshots: [
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/ig1.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/ig2.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/ig3.jpg",
      ],
    }));

    const second = await enrichGameCascade(game, {
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: true },
        thegamesdb: { configured: false },
        screenscraper: { configured: false },
      },
      libretroLookup: async () => ({}),
      igdbLookup: igdbSpy,
    });
    expect(igdbSpy).toHaveBeenCalledTimes(1);
    expect(second.patch.screenshots?.filter(Boolean)).toHaveLength(4);
  });

  it("preserves enriched coverUrl and screenshots in projectGameWithPreferredVariant without overwriting with guessed art", () => {
    const base = makeBaseGame({
      coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/enriched.jpg",
      screenshots: [
        "https://cdn.example.com/title.png",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/g1.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/g2.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/g3.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/g4.jpg",
      ],
      datGroupKey: "chrono-trigger",
      preferredVariantName: "Chrono Trigger (USA)",
    });

    const projected = projectGameWithPreferredVariant(
      base,
      "snes",
      [
        {
          name: "Chrono Trigger (USA)",
          baseTitle: "Chrono Trigger",
          description: "Chrono Trigger (USA)",
          romName: "Chrono Trigger (USA).sfc",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          roms: [],
        },
      ],
      {
        resolveArt: (officialName: string) => ({
          coverUrl: `https://raw.githubusercontent.com/libretro-thumbnails/box/${officialName}.png`,
          screenshots: [
            `https://raw.githubusercontent.com/libretro-thumbnails/title/${officialName}.png`,
            `https://raw.githubusercontent.com/libretro-thumbnails/snap/${officialName}.png`,
          ],
        }),
      },
    );

    expect(projected.coverUrl).toBe(
      "https://images.igdb.com/igdb/image/upload/t_cover_big/enriched.jpg",
    );
    expect(projected.screenshots?.filter(Boolean)).toHaveLength(5);
    expect(projected.screenshots?.[2]).toContain("g2.jpg");
  });
});

describe("PriorityEnrichmentQueue (P1 > P2 > P3)", () => {
  it("executes P1 ahead of P2 and P3 and upgrades priority when re-enqueued", async () => {
    const order: string[] = [];
    const queue = new PriorityEnrichmentQueue({ backgroundDelayMs: 0 });

    const p3a = queue.enqueue("cat-1", 3, async () => {
      order.push("cat-1(P3)");
    });
    const p2a = queue.enqueue("owned-1", 2, async () => {
      order.push("owned-1(P2)");
    });
    const p3b = queue.enqueue("cat-2", 3, async () => {
      order.push("cat-2(P1-upgraded)");
    });
    const p3bUpgraded = queue.enqueue("cat-2", 1, async () => {
      order.push("cat-2(P1-upgraded)");
    });
    const p1a = queue.enqueue("selected-1", 1, async () => {
      order.push("selected-1(P1)");
    });

    await Promise.all([p3a, p2a, p3b, p3bUpgraded, p1a]);

    expect(order[0]).toBe("cat-1(P3)");
    expect(order.indexOf("cat-2(P1-upgraded)")).toBeLessThan(order.indexOf("owned-1(P2)"));
    expect(order.indexOf("selected-1(P1)")).toBeLessThan(order.indexOf("owned-1(P2)"));
  });

  it("upgrades policy from 'free-mass' to 'full' on P1 jump and respects isSystemPaused for background jobs", async () => {
    let paused = true;
    const ran: string[] = [];
    const queue = new PriorityEnrichmentQueue({
      backgroundDelayMs: 0,
      isSystemPaused: (sys) => sys === "snes" && paused,
    });

    const p3 = queue.enqueue(
      "snes::g1",
      3,
      async () => {
        ran.push("g1-bg");
      },
      { systemId: "snes", policy: "free-mass" },
    );

    const p1 = queue.enqueue(
      "snes::selected",
      1,
      async () => {
        ran.push("selected-p1");
      },
      { systemId: "snes", policy: "full" },
    );

    await p1;
    // Background P3 job stays paused while P1 runs immediately
    expect(ran).toEqual(["selected-p1"]);
    expect(queue.size()).toBe(1);

    // Upgrade paused P3 job to P1 -> runs immediately even while system is paused
    await queue.enqueue(
      "snes::g1",
      1,
      async () => {
        ran.push("g1-p1-full");
      },
      { systemId: "snes", policy: "full" },
    );
    await p3;
    expect(ran).toEqual(["selected-p1", "g1-p1-full"]);

    // Unpaused job resumes cleanly after notify()
    const p3b = queue.enqueue(
      "snes::g2",
      3,
      async () => {
        ran.push("g2-bg");
      },
      { systemId: "snes", policy: "free-mass" },
    );
    expect(queue.size()).toBe(1);
    paused = false;
    queue.notify();
    await p3b;
    expect(ran).toEqual(["selected-p1", "g1-p1-full", "g2-bg"]);
  });

  it("runs up to 3 tasks concurrently when concurrency=3 and cancels P2/P3 tasks on clearSystem while keeping P1", async () => {
    const queue = new PriorityEnrichmentQueue({ concurrency: 3, backgroundDelayMs: 0 });
    let activeNow = 0;
    let peakActive = 0;
    const resolvers: Array<() => void> = [];

    const makeJob = () =>
      new Promise<void>((resolve) => {
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        resolvers.push(() => {
          activeNow -= 1;
          resolve();
        });
      });

    const j1 = queue.enqueue("snes::a", 2, makeJob, { systemId: "snes" });
    const j2 = queue.enqueue("snes::b", 2, makeJob, { systemId: "snes" });
    const j3 = queue.enqueue("snes::c", 2, makeJob, { systemId: "snes" });
    const j4 = queue.enqueue("snes::d", 3, makeJob, { systemId: "snes" });

    await new Promise((r) => setTimeout(r, 10));
    expect(peakActive).toBe(3);
    expect(queue.active()).toBe(3);
    expect(queue.size()).toBe(1);

    // Cancel remaining queued background jobs for snes while adding a P1 that must survive clearSystem
    const cancelledRan: string[] = [];
    const p3ToCancel = queue.enqueue(
      "snes::e",
      3,
      async () => {
        cancelledRan.push("e");
      },
      { systemId: "snes" },
    );
    const p1Preserved = queue.enqueue(
      "snes::p1",
      1,
      async () => {
        cancelledRan.push("p1");
      },
      { systemId: "snes" },
    );
    const removedCount = queue.clearSystem("snes");
    expect(removedCount).toBe(2); // j4 + e removed, p1 preserved

    // Unblock initial 3 concurrent jobs
    while (resolvers.length > 0) {
      resolvers.shift()?.();
    }
    await Promise.all([j1, j2, j3, p1Preserved]);
    expect(cancelledRan).toEqual(["p1"]);
    // Note: j4 and p3ToCancel are silently dropped from queue when cleared
    void j4;
    void p3ToCancel;
  });
});

describe("Smart quota policy ('free-mass' vs 'full') & persisted .dat queue", () => {
  beforeEach(async () => {
    await clearEnricherCache();
    clearScreenScraperPauseState();
  });

  it("skips TheGamesDB and ScreenScraper in 'free-mass' mode without marking them checked, then completes them in 'full' mode", async () => {
    const game = makeBaseGame({
      availability: "missing",
      title: "Secret of Mana",
      officialName: "Secret of Mana (USA)",
    });

    const tgdbSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      source: "thegamesdb" as const,
      sourceId: "333",
      screenshots: [
        "https://cdn.thegamesdb.net/images/large/screenshots/333-2.jpg",
        "https://cdn.thegamesdb.net/images/large/screenshots/333-3.jpg",
      ],
    }));
    const ssSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      jeuid: "888",
      screenshots: [
        "",
        "",
        "",
        "",
        "/api/screenscraper/media?systemeid=4&jeuid=888&media=ss&region=us",
      ],
    }));

    const massRes = await enrichGameCascade(game, {
      quotaPolicy: "free-mass",
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: true },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/som-box.png",
        screenshots: ["https://raw.githubusercontent.com/libretro-thumbnails/som-title.png"],
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Secret of Mana",
        synopsis: "Action RPG clássico da Square.",
        year: 1993,
      }),
      tgdbLookup: tgdbSpy,
      screenScraperLookup: ssSpy,
    });

    expect(tgdbSpy).not.toHaveBeenCalled();
    expect(ssSpy).not.toHaveBeenCalled();
    expect(massRes.usedSources).toEqual(["libretro", "wikipedia"]);
    expect(massRes.sourceLogs.find((l) => l.source === "thegamesdb")?.detail).toContain("cota");
    expect(massRes.sourceLogs.find((l) => l.source === "screenscraper")?.detail).toContain("cota");

    // Selecting or manually refreshing the same game runs "full" cascade and checks TheGamesDB & ScreenScraper!
    const fullRes = await enrichGameCascade(game, {
      quotaPolicy: "full",
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: true },
        screenscraper: { configured: true },
      },
      screenScraperAccount: {
        username: "RetroPlayer",
        password: "secret",
        connectionStatus: "verified",
      },
      libretroLookup: async () => ({}),
      tgdbLookup: tgdbSpy,
      screenScraperLookup: ssSpy,
    });

    expect(tgdbSpy).toHaveBeenCalledTimes(1);
    expect(ssSpy).toHaveBeenCalledTimes(1);
    expect(fullRes.usedSources).toContain("thegamesdb");
    expect(fullRes.usedSources).toContain("screenscraper");
    expect(fullRes.patch.screenshots?.filter(Boolean).length).toBeGreaterThanOrEqual(4);
  });

  it("builds deduplicated .dat enrichment candidates prioritizing owned/favorited games as full and missing entries as free-mass", async () => {
    const ownedChrono = makeBaseGame({
      id: "owned-chrono",
      availability: "available",
      favorite: true,
      crc32: "deadbeef",
      datGroupKey: "chrono trigger",
      officialName: "Chrono Trigger (USA)",
    });

    // Seed cache for a completely satisfied .dat title so it is excluded from candidates
    await seedEnricherCacheFromGames([
      makeBaseGame({
        id: "dat-complete",
        availability: "missing",
        crc32: "cafebabe",
        title: "Super Metroid",
        officialName: "Super Metroid (USA)",
        coverUrl: "https://example.com/sm-box.png",
        synopsis: "Samus em Zebes.",
        year: 1994,
        genre: "Action",
        developer: "Nintendo",
        publisher: "Nintendo",
        screenshots: [
          "https://example.com/t.png",
          "https://example.com/1.png",
          "https://example.com/2.png",
          "https://example.com/3.png",
          "https://example.com/4.png",
          "https://example.com/5.png",
          "https://example.com/6.png",
          "https://example.com/7.png",
          "https://example.com/8.png",
          "https://example.com/9.png",
        ],
      }),
    ]);

    const entries = [
      {
        name: "Chrono Trigger (USA)",
        baseTitle: "Chrono Trigger",
        description: "Chrono Trigger (USA)",
        romName: "Chrono Trigger (USA).sfc",
        crc32: "deadbeef",
        region: "USA",
        regions: ["USA"],
        releaseTypes: ["Retail" as const],
        groupKey: "chrono trigger",
        roms: [],
      },
      {
        name: "Super Metroid (USA)",
        baseTitle: "Super Metroid",
        description: "Super Metroid (USA)",
        romName: "Super Metroid (USA).sfc",
        crc32: "cafebabe",
        region: "USA",
        regions: ["USA"],
        releaseTypes: ["Retail" as const],
        groupKey: "super metroid",
        roms: [],
      },
      {
        name: "EarthBound (USA)",
        baseTitle: "EarthBound",
        description: "EarthBound (USA)",
        romName: "EarthBound (USA).sfc",
        crc32: "12345678",
        region: "USA",
        regions: ["USA"],
        releaseTypes: ["Retail" as const],
        groupKey: "earthbound",
        roms: [],
      },
      // Duplicate groupKey should be deduplicated
      {
        name: "EarthBound (Rev 1)",
        baseTitle: "EarthBound",
        description: "EarthBound (Rev 1)",
        romName: "EarthBound (Rev 1).sfc",
        crc32: "12345679",
        region: "USA",
        regions: ["USA"],
        releaseTypes: ["Retail" as const],
        groupKey: "earthbound",
        roms: [],
      },
    ];

    const cachedRecords = await getEnricherCacheEntriesBySystem("snes");
    const { candidates } = buildDatCatalogEnrichmentCandidates({
      systemId: "snes",
      datEntries: entries,
      cachedRecords,
      ownedGames: [ownedChrono],
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: false },
        screenscraper: { configured: false },
      },
      policy: "free-mass",
    });

    const titles = candidates.map((c) => c.game.title);
    expect(titles).toContain("Chrono Trigger");
    expect(titles).toContain("EarthBound");
    expect(titles).not.toContain("Super Metroid");
    expect(titles.filter((t) => t === "EarthBound")).toHaveLength(1);

    const chronoJob = candidates.find((c) => c.game.title === "Chrono Trigger")!;
    const earthboundJob = candidates.find((c) => c.game.title === "EarthBound")!;
    expect(chronoJob.priority).toBe(2);
    expect(chronoJob.policy).toBe("full");
    expect(earthboundJob.priority).toBe(3);
    expect(earthboundJob.policy).toBe("free-mass");

    // Persistence round-trip
    await savePersistedEnrichmentJobs(candidates);
    await savePersistedSystemQueueMeta({
      systemId: "snes",
      total: candidates.length,
      completed: 0,
      policy: "free-mass",
      paused: false,
      updatedAt: Date.now(),
    });
    expect((await listPersistedEnrichmentJobs()).filter((j) => j.systemId === "snes")).toHaveLength(
      candidates.length,
    );
    expect((await listPersistedSystemQueueMeta())[0]?.total).toBe(candidates.length);

    await removePersistedEnrichmentJob(chronoJob.jobKey);
    expect((await listPersistedEnrichmentJobs()).filter((j) => j.systemId === "snes")).toHaveLength(
      candidates.length - 1,
    );

    await clearPersistedEnrichmentJobsForSystem("snes");
    expect((await listPersistedEnrichmentJobs()).filter((j) => j.systemId === "snes")).toHaveLength(
      0,
    );
  });

  it("supports decoupled stages: ['fast'] vs ['quota'] and counts ownedMissing vs catalogMissing accurately", async () => {
    const game = makeBaseGame({
      id: "owned-1",
      availability: "available",
      title: "Terranigma",
      officialName: "Terranigma (Europe)",
      crc32: "aabbccdd",
    });

    const tgdbSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      source: "thegamesdb" as const,
      sourceId: "700",
      screenshots: [
        "https://cdn.thegamesdb.net/images/large/screenshots/700-1.jpg",
        "https://cdn.thegamesdb.net/images/large/screenshots/700-2.jpg",
      ],
    }));

    const fastRes = await enrichGameCascade(game, {
      stages: ["fast"],
      quotaPolicy: "full",
      sourcesStatus: {
        libretro: true,
        wikipedia: true,
        igdb: { configured: false },
        thegamesdb: { configured: true },
        screenscraper: { configured: false },
      },
      libretroLookup: async () => ({
        coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/terra-box.png",
        screenshots: ["https://raw.githubusercontent.com/libretro-thumbnails/terra-title.png"],
      }),
      wikipediaLookup: async () => ({
        wikipediaTitle: "Terranigma",
        synopsis: "RPG da Quintet.",
        year: 1995,
      }),
      tgdbLookup: tgdbSpy,
    });

    expect(tgdbSpy).not.toHaveBeenCalled();
    expect(fastRes.needsQuotaLane).toBe(true);
    expect(fastRes.patch.coverUrl).toContain("terra-box.png");

    // Stage 2: run only Quota stage -> runs TGDB without re-calling Libretro/Wikipedia
    const libretroSpy = vi.fn();
    const wikiSpy = vi.fn();
    const quotaRes = await enrichGameCascade(
      { ...game, ...fastRes.patch },
      {
        stages: ["quota"],
        quotaPolicy: "full",
        sourcesStatus: {
          libretro: true,
          wikipedia: true,
          igdb: { configured: false },
          thegamesdb: { configured: true },
          screenscraper: { configured: false },
        },
        libretroLookup: libretroSpy,
        wikipediaLookup: wikiSpy,
        tgdbLookup: tgdbSpy,
      },
    );

    expect(libretroSpy).not.toHaveBeenCalled();
    expect(wikiSpy).not.toHaveBeenCalled();
    expect(tgdbSpy).toHaveBeenCalledTimes(1);
    expect(quotaRes.usedSources).toContain("thegamesdb");
    expect(quotaRes.needsQuotaLane).toBe(false);

    // Count ownedMissing vs catalogMissing
    const completeOwned = makeBaseGame({
      id: "owned-complete",
      availability: "available",
      title: "Chrono Trigger",
      officialName: "Chrono Trigger (USA)",
      datGroupKey: "chrono trigger",
      coverUrl: "https://example.com/ct.png",
      mediaUrl: "https://example.com/ct-cart.png",
      synopsis: "Completo.",
      year: 1995,
      genre: "RPG",
      developer: "Square",
      publisher: "Square",
      crc32: "deadbeef",
      jeuid: "555",
      screenshots: [
        "https://example.com/t.png",
        "https://example.com/1.png",
        "https://example.com/2.png",
        "https://example.com/3.png",
        "https://example.com/4.png",
        "https://example.com/5.png",
        "https://example.com/6.png",
        "https://example.com/7.png",
        "https://example.com/8.png",
        "https://example.com/9.png",
      ],
    });
    const incompleteOwned = makeBaseGame({
      id: "owned-incomplete",
      availability: "available",
      title: "EarthBound",
      officialName: "EarthBound (USA)",
      datGroupKey: "earthbound",
    });

    const stats = countSystemMissingMediaStats({
      systemId: "snes",
      libraryGames: [completeOwned, incompleteOwned],
      datEntries: [
        {
          name: "Chrono Trigger (USA)",
          baseTitle: "Chrono Trigger",
          description: "Chrono Trigger (USA)",
          romName: "Chrono Trigger (USA).sfc",
          crc32: "deadbeef",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          groupKey: "chrono trigger",
          roms: [],
        },
        {
          name: "EarthBound (USA)",
          baseTitle: "EarthBound",
          description: "EarthBound (USA)",
          romName: "EarthBound (USA).sfc",
          crc32: "12345678",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          groupKey: "earthbound",
          roms: [],
        },
        {
          name: "Secret of Mana (USA)",
          baseTitle: "Secret of Mana",
          description: "Secret of Mana (USA)",
          romName: "Secret of Mana (USA).sfc",
          crc32: "99887766",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          groupKey: "secret of mana",
          roms: [],
        },
      ],
    });

    expect(stats).toEqual({ ownedMissing: 1, catalogMissing: 2 });
  });

  it("accumulates up to 10 screenshots across sources and stops without looping when only 4 exist", async () => {
    const game = makeBaseGame({
      id: "only-4-shots",
      availability: "missing",
      title: "ActRaiser",
      officialName: "ActRaiser (USA)",
      datGroupKey: "actraiser",
    });

    const libretroSpy = vi.fn(async () => ({
      coverUrl: "https://raw.githubusercontent.com/libretro-thumbnails/ar-box.png",
      screenshots: [
        "https://raw.githubusercontent.com/libretro-thumbnails/ar-title.png",
        "https://raw.githubusercontent.com/libretro-thumbnails/ar-snap.png",
      ],
    }));
    const wikiSpy = vi.fn(async () => ({
      wikipediaTitle: "ActRaiser",
      synopsis: "Clássico da Quintet.",
      year: 1990,
      genre: "Ação / Simulação",
      developer: "Quintet",
      publisher: "Enix",
    }));
    const igdbSpy = vi.fn(async () => ({
      ok: true,
      configured: true,
      source: "igdb" as const,
      sourceId: "777",
      screenshots: [
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/ar1.jpg",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/ar2.jpg",
      ],
    }));

    const sourcesStatus = {
      libretro: true as const,
      wikipedia: true as const,
      igdb: { configured: true },
      thegamesdb: { configured: false },
      screenscraper: { configured: false },
    };

    const first = await enrichGameCascade(game, {
      quotaPolicy: "free-mass",
      sourcesStatus,
      libretroLookup: libretroSpy,
      wikipediaLookup: wikiSpy,
      igdbLookup: igdbSpy,
    });

    expect(first.patch.screenshots?.filter(Boolean)).toHaveLength(4);
    expect(first.patch.attemptedSources).toEqual(
      expect.arrayContaining(["libretro", "wikipedia", "igdb"]),
    );

    // Repeat enrichment for the same game (still < 10 screenshots!) MUST NOT re-call any active source
    libretroSpy.mockClear();
    wikiSpy.mockClear();
    igdbSpy.mockClear();

    const second = await enrichGameCascade(
      { ...game, ...first.patch },
      {
        quotaPolicy: "free-mass",
        sourcesStatus,
        libretroLookup: libretroSpy,
        wikipediaLookup: wikiSpy,
        igdbLookup: igdbSpy,
      },
    );

    expect(second.fromCache).toBe(true);
    expect(libretroSpy).not.toHaveBeenCalled();
    expect(wikiSpy).not.toHaveBeenCalled();
    expect(igdbSpy).not.toHaveBeenCalled();

    // Neither buildDatCatalogEnrichmentCandidates nor countSystemMissingMediaStats keeps it pending
    const cachedRecords = await getEnricherCacheEntriesBySystem("snes");
    const { candidates } = buildDatCatalogEnrichmentCandidates({
      systemId: "snes",
      datEntries: [
        {
          name: "ActRaiser (USA)",
          baseTitle: "ActRaiser",
          description: "ActRaiser (USA)",
          romName: "ActRaiser (USA).sfc",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          groupKey: "actraiser",
          roms: [],
        },
      ],
      cachedRecords,
      ownedGames: [],
      sourcesStatus,
      policy: "free-mass",
    });
    expect(candidates).toHaveLength(0);

    const cacheKey = cachedRecords[0]!.cacheKey;
    const stats = countSystemMissingMediaStats({
      systemId: "snes",
      libraryGames: [],
      datEntries: [
        {
          name: "ActRaiser (USA)",
          baseTitle: "ActRaiser",
          description: "ActRaiser (USA)",
          romName: "ActRaiser (USA).sfc",
          region: "USA",
          regions: ["USA"],
          releaseTypes: ["Retail"],
          groupKey: "actraiser",
          roms: [],
        },
      ],
      cacheOverlayByKey: { [cacheKey]: first.patch },
      sourcesStatus,
    });
    expect(stats).toEqual({ ownedMissing: 0, catalogMissing: 0 });
  });
});

describe("Google Drive metadata sync sanitization & cache seeding", () => {
  beforeEach(async () => {
    await clearEnricherCache();
  });

  it("strips sensitive credentials from URLs before Drive sync and preserves enriched metadata across devices", async () => {
    const localGame = makeBaseGame({
      id: "g-sync-1",
      crc32: "1122aabb",
    });

    const cloudGameWithSecretLeakAttempt = makeBaseGame({
      id: "remote-id",
      crc32: "1122aabb",
      synopsis: "Sinopse completa da nuvem.",
      developer: "Square",
      publisher: "Square",
      players: "1",
      jeuid: "555",
      igdbId: "1450",
      enrichedSources: ["wikipedia", "igdb"],
      enrichedAt: "2026-12-04T05:00:00.000Z",
      coverUrl:
        "https://api.screenscraper.fr/img.jpg?devid=LEAK&devpassword=LEAK&ssid=U&sspassword=P&media=box",
      screenshots: [
        "https://example.com/menu.png?apikey=SECRET_KEY",
        "https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc1.jpg",
      ],
    });

    const sanitized = sanitizeGameForCloudSync(cloudGameWithSecretLeakAttempt);
    expect(sanitized.coverUrl).not.toContain("devid");
    expect(sanitized.coverUrl).not.toContain("sspassword");
    expect(sanitized.screenshots?.[0]).not.toContain("apikey");

    const merged = mergeCloudLibraryMetadata([localGame], [sanitized]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.synopsis).toBe("Sinopse completa da nuvem.");
    expect(merged[0]?.developer).toBe("Square");
    expect(merged[0]?.jeuid).toBe("555");
    expect(merged[0]?.igdbId).toBe("1450");

    const seeded = await seedEnricherCacheFromGames(merged);
    expect(seeded).toBe(1);
    const cached = await getEnricherCacheEntry("snes:crc:1122aabb");
    expect(cached?.payload.synopsis).toBe("Sinopse completa da nuvem.");
  });
});
