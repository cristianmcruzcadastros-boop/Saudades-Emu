import { beforeEach, describe, expect, it } from "vitest";

import { SYSTEMS } from "@/data/systems";
import {
  COMPLEMENTARY_SCRAPER_SOURCES,
  containsScreenScraperSecretParams,
  extractScreenScraperJeuData,
  getScreenScraperSystemId,
  isAllowedScreenScraperUrl,
  mapScreenScraperHttpError,
  parseScreenScraperUserResponse,
  SCREENSCRAPER_SYSTEM_IDS,
  SCREENSCRAPER_URLS,
  stripScreenScraperSecretParams,
  validateScreenScraperCredentialsInput,
} from "@/lib/screenscraper";
import {
  clearScreenScraperCache,
  lookupScreenScraperWithCacheAndQueue,
  ScreenScraperAbortError,
  ScreenScraperQueue,
} from "@/lib/screenscraper-cache";
import {
  clearVerifiedMediaTargetsForTest,
  handleScreenScraperApiRequest,
} from "@/lib/screenscraper.server";

describe("screenscraper helpers", () => {
  beforeEach(async () => {
    clearVerifiedMediaTargetsForTest();
    await clearScreenScraperCache();
  });

  it("maps every single console in SYSTEMS (all 57) to a valid ScreenScraper systemeid", () => {
    expect(SYSTEMS.length).toBe(57);
    for (const sys of SYSTEMS) {
      const id = getScreenScraperSystemId(sys.id);
      expect(id, `Missing ScreenScraper systemeid for ${sys.id}`).toBeTypeOf("number");
      expect(id).toBeGreaterThan(0);
    }
    expect(Object.keys(SCREENSCRAPER_SYSTEM_IDS).length).toBeGreaterThanOrEqual(SYSTEMS.length);
  });

  it("accepts only official HTTPS screenscraper.fr URLs and detects/strips secret query params", () => {
    expect(isAllowedScreenScraperUrl(SCREENSCRAPER_URLS.home)).toBe(true);
    expect(isAllowedScreenScraperUrl(SCREENSCRAPER_URLS.register)).toBe(true);
    expect(isAllowedScreenScraperUrl("https://api.screenscraper.fr/api2/ssuserInfos.php")).toBe(
      true,
    );
    expect(isAllowedScreenScraperUrl("http://www.screenscraper.fr")).toBe(false);
    expect(isAllowedScreenScraperUrl("https://screenscraper.fr.evil.com")).toBe(false);
    expect(isAllowedScreenScraperUrl("javascript:alert(1)")).toBe(false);

    const rawUrl =
      "https://neoclone.screenscraper.fr/api2/mediaJeu.php?devid=DEV1&devpassword=PASS1&ssid=USER1&sspassword=UPASS1&media=box-2D(us)";
    expect(containsScreenScraperSecretParams(rawUrl)).toBe(true);
    const cleaned = stripScreenScraperSecretParams(rawUrl);
    expect(containsScreenScraperSecretParams(cleaned)).toBe(false);
    expect(cleaned).not.toContain("DEV1");
    expect(cleaned).not.toContain("PASS1");
    expect(cleaned).not.toContain("USER1");
    expect(cleaned).not.toContain("UPASS1");
  });

  it("validates username and password input cleanly", () => {
    expect(validateScreenScraperCredentialsInput("", "secret").ok).toBe(false);
    expect(validateScreenScraperCredentialsInput("player1", "  ").ok).toBe(false);
    const res = validateScreenScraperCredentialsInput("  player1 ", "pass123");
    expect(res).toEqual({ ok: true, username: "player1", password: "pass123" });
  });

  it("parses valid ssuserInfos response and computes remaining daily quota", () => {
    const parsed = parseScreenScraperUserResponse(
      {
        header: { APIversion: "2.0", success: "true" },
        response: {
          ssuser: {
            id: "12345",
            nom: "CrisRetro",
            niveau: "1",
            requeststoday: "350",
            maxrequestsperday: "20000",
            maxthreads: "1",
          },
        },
      },
      "CrisRetro",
      "2026-11-26T18:00:00.000Z",
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("verified");
    expect(parsed.quota).toEqual({
      userId: "12345",
      username: "CrisRetro",
      level: "1",
      requestsToday: 350,
      maxRequestsPerDay: 20000,
      remainingRequestsToday: 19650,
      maxThreads: 1,
      checkedAt: "2026-11-26T18:00:00.000Z",
    });
  });

  it("detects explicit invalid login credentials and maps 401/403/429/430/431 HTTP codes", () => {
    const parsed = parseScreenScraperUserResponse(
      {
        header: {
          success: "false",
          error: "Erreur de login : Vérifiez votre identifiant et mot de passe.",
        },
      },
      "wronguser",
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe("invalid-credentials");
    expect(parsed.status).toBe("disconnected");

    expect(mapScreenScraperHttpError(401).reason).toBe("invalid-credentials");
    expect(mapScreenScraperHttpError(403, "Invalid devid").reason).toBe("dev-not-configured");
    expect(mapScreenScraperHttpError(404).reason).toBe("not-found");
    expect(mapScreenScraperHttpError(429).reason).toBe("rate-limit");
    expect(mapScreenScraperHttpError(430).reason).toBe("threads-exceeded");
    expect(mapScreenScraperHttpError(431).reason).toBe("api-closed");
  });

  it("returns GET /api/screenscraper/status with boolean only and no secrets", async () => {
    const reqUnconfigured = new Request("http://localhost/api/screenscraper/status");
    const resOff = await handleScreenScraperApiRequest(reqUnconfigured, {
      devId: "",
      devPassword: "",
    });
    expect(resOff.status).toBe(200);
    expect(await resOff.json()).toEqual({ configured: false });

    const reqConfigured = new Request("http://localhost/api/screenscraper/status");
    const resOn = await handleScreenScraperApiRequest(reqConfigured, {
      devId: "SECRET_ID",
      devPassword: "SECRET_PASSWORD",
    });
    const text = await resOn.text();
    expect(resOn.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ configured: true });
    expect(text).not.toContain("SECRET_ID");
    expect(text).not.toContain("SECRET_PASSWORD");
  });

  it("returns controlled dev-not-configured response on server when env vars are missing", async () => {
    const req = new Request("http://localhost/api/screenscraper", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "test-login", username: "CrisRetro", password: "secret" }),
    });

    const res = await handleScreenScraperApiRequest(req, { devId: "", devPassword: "" });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body["ok"]).toBe(false);
    expect(body["reason"]).toBe("dev-not-configured");
    expect(String(body["message"])).toContain("Libretro Thumbnails");
  });

  it("authenticates server-side without ever returning devid or devpassword in response", async () => {
    let calledUrl = "";
    const fakeFetch: typeof fetch = async (input) => {
      calledUrl = String(input);
      return new Response(
        JSON.stringify({
          header: { success: "true" },
          response: {
            ssuser: {
              id: "123",
              nom: "CrisRetro",
              niveau: "2",
              requeststoday: "10",
              maxrequestsperday: "20000",
              maxthreads: "2",
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const req = new Request("http://localhost/api/screenscraper", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "test-login", username: "CrisRetro", password: "secret" }),
    });

    const res = await handleScreenScraperApiRequest(req, {
      devId: "MY_SECRET_DEVID",
      devPassword: "MY_SECRET_DEVPASSWORD",
      softName: "SAUDADES_CUSTOM",
      fetchImpl: fakeFetch,
    });
    const text = await res.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;

    expect(calledUrl).toContain("devid=MY_SECRET_DEVID");
    expect(calledUrl).toContain("devpassword=MY_SECRET_DEVPASSWORD");
    expect(calledUrl).toContain("softname=SAUDADES_CUSTOM");
    expect(text).not.toContain("MY_SECRET_DEVID");
    expect(text).not.toContain("MY_SECRET_DEVPASSWORD");
    expect(parsed["ok"]).toBe(true);
    expect(parsed["status"]).toBe("verified");
  });

  it("prioritizes br -> us -> wor -> eu -> jp regions, PT-BR synopsis, up to 9 ss, and returns proxy URLs without secrets", async () => {
    let calledLookupUrl = "";
    const upstreamPayload = {
      header: { success: "true" },
      response: {
        jeu: {
          id: "9088",
          systeme: { id: "4", text: "Super Nintendo" },
          noms: [
            { region: "jp", text: "Chrono Trigger JP" },
            { region: "us", text: "Chrono Trigger" },
          ],
          synopsis: [
            { langue: "en", text: "English synopsis" },
            { langue: "pt", text: "Sinopse oficial em português!" },
          ],
          dates: [
            { region: "jp", text: "1995-03-11" },
            { region: "us", text: "1995-08-22" },
          ],
          genres: [
            {
              noms: [
                { langue: "en", text: "RPG" },
                { langue: "pt", text: "RPG" },
              ],
            },
          ],
          developpeur: { text: "Square" },
          editeur: { text: "Square" },
          joueurs: { text: "1-2" },
          medias: [
            {
              type: "box-2D",
              region: "jp",
              url: "https://neoclone.screenscraper.fr/api2/mediaJeu.php?devid=DEV_SEC&devpassword=PASS_SEC&ssid=USER_SEC&sspassword=UPASS_SEC&media=box-2D(jp)",
            },
            {
              type: "box-2D",
              region: "us",
              url: "https://neoclone.screenscraper.fr/api2/mediaJeu.php?devid=DEV_SEC&devpassword=PASS_SEC&ssid=USER_SEC&sspassword=UPASS_SEC&media=box-2D(us)",
            },
            {
              type: "support-2D",
              region: "us",
              url: "https://www.screenscraper.fr/medias/4/9088/support-2D(us).png?devid=DEV_SEC&devpassword=PASS_SEC",
            },
            {
              type: "sstitle",
              region: "us",
              url: "https://www.screenscraper.fr/medias/4/9088/sstitle(us).png?devid=DEV_SEC&devpassword=PASS_SEC",
            },
            {
              type: "ss",
              region: "wor",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(wor)-1.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "us",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(us)-2.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "eu",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(eu)-3.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-4.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-5.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-6.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-7.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-8.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-9.png?devid=DEV_SEC",
            },
            {
              type: "ss",
              region: "jp",
              url: "https://www.screenscraper.fr/medias/4/9088/ss(jp)-10.png?devid=DEV_SEC",
            },
          ],
        },
      },
    };

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("jeuInfos.php")) {
        calledLookupUrl = url;
        return new Response(JSON.stringify(upstreamPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    };

    const req = new Request("http://localhost/api/screenscraper", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "search-media",
        username: "USER_SEC",
        password: "UPASS_SEC",
        crc32: "2d206bf7",
        systemIdNumber: 4,
      }),
    });

    const res = await handleScreenScraperApiRequest(req, {
      devId: "DEV_SEC",
      devPassword: "PASS_SEC",
      fetchImpl: fakeFetch,
    });
    const rawResponseText = await res.text();
    const parsed = JSON.parse(rawResponseText) as Record<string, unknown>;

    expect(calledLookupUrl).toContain("systemeid=4");
    expect(calledLookupUrl).toContain("crc=2d206bf7");

    // Critical security guarantees: zero secret leakage and zero raw external screenscraper URLs in payload
    expect(rawResponseText).not.toContain("DEV_SEC");
    expect(rawResponseText).not.toContain("PASS_SEC");
    expect(rawResponseText).not.toContain("USER_SEC");
    expect(rawResponseText).not.toContain("UPASS_SEC");
    expect(rawResponseText).not.toContain("screenscraper.fr");
    expect(containsScreenScraperSecretParams(rawResponseText)).toBe(false);

    expect(parsed["ok"]).toBe(true);
    expect(parsed["title"]).toBe("Chrono Trigger");
    expect(parsed["synopsis"]).toBe("Sinopse oficial em português!");
    expect(parsed["year"]).toBe(1995);
    expect(parsed["genre"]).toBe("RPG");
    expect(parsed["developer"]).toBe("Square");
    expect(parsed["publisher"]).toBe("Square");
    expect(parsed["players"]).toBe("1-2");
    expect(String(parsed["coverUrl"])).toBe(
      "/api/screenscraper/media?systemeid=4&jeuid=9088&media=box-2D&region=us",
    );
    expect(String(parsed["mediaUrl"])).toBe(
      "/api/screenscraper/media?systemeid=4&jeuid=9088&media=support-2D&region=us",
    );

    const screenshots = parsed["screenshots"] as string[];
    // 1 sstitle + 9 ss gameplay max = 10 items
    expect(screenshots).toHaveLength(10);
    expect(screenshots[0]).toContain("media=sstitle");
    expect(screenshots[1]).toContain("media=ss&region=us");
    expect(screenshots[9]).toContain("idx=8");

    // Verify the media proxy endpoint serves image bytes cleanly and blocks bad inputs/redirects
    const proxyRes = await handleScreenScraperApiRequest(
      new Request(`http://localhost${String(parsed["coverUrl"])}`),
      { devId: "DEV_SEC", devPassword: "PASS_SEC", fetchImpl: fakeFetch },
    );
    expect(proxyRes.status).toBe(200);
    expect(proxyRes.headers.get("content-type")).toBe("image/png");
    expect(proxyRes.headers.get("cache-control")).toContain("max-age=604800");

    const invalidMediaRes = await handleScreenScraperApiRequest(
      new Request(
        "http://localhost/api/screenscraper/media?systemeid=99999&jeuid=9088&media=box-2D&region=us",
      ),
      { devId: "DEV_SEC", devPassword: "PASS_SEC", fetchImpl: fakeFetch },
    );
    expect(invalidMediaRes.status).toBe(400);
  });

  it("extracts raw jeu data cleanly via shared helper", () => {
    const extracted = extractScreenScraperJeuData({
      id: "42",
      noms: [{ region: "br", text: "Turma da Mônica no Castelo do Dragão" }],
      medias: [{ type: "box-2D", region: "br", url: "https://www.screenscraper.fr/medias/br.png" }],
    });
    expect(extracted.title).toBe("Turma da Mônica no Castelo do Dragão");
    expect(extracted.candidates[0]?.region).toBe("br");
  });

  it("enforces queue maxThreads=1, caches hits and negative 404 results, and aborts remaining tasks on 429", async () => {
    const queue = new ScreenScraperQueue({ maxThreads: 1, minIntervalMs: 0 });
    let activeCalls = 0;
    let peakConcurrency = 0;
    let searchCount = 0;

    const hitRes = await lookupScreenScraperWithCacheAndQueue({
      systemId: "snes",
      username: "player",
      password: "secret",
      crc32: "11223344",
      queue,
      searchFn: async () => {
        searchCount += 1;
        activeCalls += 1;
        peakConcurrency = Math.max(peakConcurrency, activeCalls);
        await new Promise((r) => setTimeout(r, 10));
        activeCalls -= 1;
        return {
          ok: true,
          configured: true,
          title: "Super Metroid",
          coverUrl: "/api/screenscraper/media?systemeid=4&jeuid=1&media=box-2D&region=us",
        };
      },
    });
    expect(hitRes.ok).toBe(true);
    expect(peakConcurrency).toBe(1);

    // Repeat lookup hits positive cache
    const cachedHit = await lookupScreenScraperWithCacheAndQueue({
      systemId: "snes",
      username: "player",
      password: "secret",
      crc32: "11223344",
      queue,
      searchFn: async () => {
        searchCount += 1;
        return { ok: true, configured: true };
      },
    });
    expect(cachedHit.title).toBe("Super Metroid");
    expect(searchCount).toBe(1);

    // Negative 404 lookup caches not-found so it does not hammer API again
    let missCalls = 0;
    const miss1 = await lookupScreenScraperWithCacheAndQueue({
      systemId: "nes",
      username: "player",
      password: "secret",
      crc32: "deadbeef",
      queue,
      searchFn: async () => {
        missCalls += 1;
        return { ok: false, configured: true, reason: "not-found", errorCode: 404 };
      },
    });
    const miss2 = await lookupScreenScraperWithCacheAndQueue({
      systemId: "nes",
      username: "player",
      password: "secret",
      crc32: "deadbeef",
      queue,
      searchFn: async () => {
        missCalls += 1;
        return { ok: false, configured: true, reason: "not-found", errorCode: 404 };
      },
    });
    expect(miss1.reason).toBe("not-found");
    expect(miss2.reason).toBe("not-found");
    expect(missCalls).toBe(1);

    // Rate-limit 429 aborts queued siblings immediately
    const batchQueue = new ScreenScraperQueue({ maxThreads: 1, minIntervalMs: 0 });
    const p1 = lookupScreenScraperWithCacheAndQueue({
      systemId: "gba",
      username: "player",
      password: "secret",
      crc32: "aaaa0001",
      queue: batchQueue,
      searchFn: async () => ({
        ok: false,
        configured: true,
        reason: "rate-limit",
        errorCode: 429,
        message: "Limite diário atingido (HTTP 429).",
      }),
    });
    const p2 = lookupScreenScraperWithCacheAndQueue({
      systemId: "gba",
      username: "player",
      password: "secret",
      crc32: "aaaa0002",
      queue: batchQueue,
      searchFn: async () => ({ ok: true, configured: true }),
    });

    const settled = await Promise.allSettled([p1, p2]);
    expect(settled[0]?.status).toBe("fulfilled");
    expect(settled[1]?.status).toBe("rejected");
    if (settled[1]?.status === "rejected") {
      expect(settled[1].reason).toBeInstanceOf(ScreenScraperAbortError);
    }
  });

  it("includes Libretro Thumbnails, TheGamesDB, and IGDB complementary source metadata", () => {
    const ids = COMPLEMENTARY_SCRAPER_SOURCES.map((s) => s.id);
    expect(ids).toEqual(["libretro", "thegamesdb", "igdb"]);
    expect(COMPLEMENTARY_SCRAPER_SOURCES[0]?.activeByDefault).toBe(true);
  });
});
