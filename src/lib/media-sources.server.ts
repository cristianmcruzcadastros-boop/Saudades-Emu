import {
  isScreenScraperServerConfigured,
  testScreenScraperLoginOnServer,
  type ScreenScraperServerDeps,
} from "@/lib/screenscraper.server";

export type MediaDiagnosticSourceId =
  "libretro" | "wikipedia" | "igdb" | "thegamesdb" | "screenscraper";

export interface MediaSourceTestResponse {
  ok: boolean;
  source: MediaDiagnosticSourceId;
  configured: boolean;
  statusCode?: number | undefined;
  latencyMs: number;
  message: string;
}

export interface MediaSourcesStatus {
  libretro: true;
  wikipedia: true;
  igdb: { configured: boolean };
  thegamesdb: { configured: boolean };
  screenscraper: { configured: boolean };
}

export interface MediaSourcesServerDeps {
  igdbClientId?: string | undefined;
  igdbClientSecret?: string | undefined;
  theGamesDbApiKey?: string | undefined;
  screenScraperDeps?: ScreenScraperServerDeps | undefined;
  fetchImpl?: typeof fetch | undefined;
  now?: (() => number) | undefined;
  minIgdbIntervalMs?: number | undefined;
}

export interface ExternalMediaSearchResult {
  ok: boolean;
  configured: boolean;
  source: "igdb" | "thegamesdb";
  sourceId?: string | undefined;
  title?: string | undefined;
  synopsis?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
  players?: string | undefined;
  coverUrl?: string | undefined;
  screenshots?: string[] | undefined;
  statusCode?: number | undefined;
  reason?: "not-configured" | "validation" | "not-found" | "rate-limit" | "server" | undefined;
  message?: string | undefined;
}

export const IGDB_PLATFORM_IDS: Record<string, number> = {
  channelf: 127,
  atari2600: 59,
  odyssey2: 88,
  intellivision: 67,
  colecovision: 68,
  vectrex: 70,
  atari5200: 66,
  nes: 18,
  sg1000: 84,
  mastersystem: 64,
  atari7800: 60,
  pcengine: 86,
  megadrive: 29,
  pcecd: 150,
  snes: 19,
  "neogeo-aes": 80,
  cdi: 117,
  segacd: 78,
  "3do": 50,
  jaguar: 62,
  neogeocd: 136,
  sega32x: 30,
  saturn: 32,
  ps1: 7,
  jaguarcd: 410,
  n64: 4,
  dreamcast: 23,
  ps2: 8,
  gamecube: 21,
  xbox: 11,
  "xbox-360": 12,
  ps3: 9,
  wii: 5,
  wiiu: 41,
  ps4: 48,
  gameandwatch: 307,
  gb: 33,
  lynx: 61,
  gamegear: 35,
  virtualboy: 87,
  gbc: 22,
  ngp: 119,
  wonderswan: 57,
  ngpc: 120,
  wsc: 123,
  gba: 24,
  pokemini: 166,
  ngage: 42,
  nds: 20,
  psp: 38,
  "3ds": 37,
  psvita: 46,
  switch: 130,
  arcade: 52,
};

export const TGDB_PLATFORM_IDS: Record<string, number> = {
  atari2600: 22,
  odyssey2: 4927,
  intellivision: 32,
  colecovision: 31,
  vectrex: 4939,
  atari5200: 26,
  nes: 7,
  sg1000: 4949,
  mastersystem: 35,
  atari7800: 27,
  pcengine: 34,
  megadrive: 36,
  pcecd: 4955,
  snes: 6,
  "neogeo-aes": 24,
  cdi: 4917,
  segacd: 21,
  "3do": 25,
  jaguar: 28,
  neogeocd: 4956,
  sega32x: 33,
  saturn: 17,
  ps1: 10,
  n64: 3,
  dreamcast: 16,
  ps2: 11,
  gamecube: 2,
  xbox: 14,
  "xbox-360": 15,
  ps3: 12,
  wii: 9,
  wiiu: 38,
  ps4: 4919,
  gb: 4,
  lynx: 4924,
  gamegear: 20,
  virtualboy: 4918,
  gbc: 41,
  ngp: 4922,
  wonderswan: 4925,
  ngpc: 4923,
  wsc: 4926,
  gba: 5,
  nds: 8,
  psp: 13,
  "3ds": 4912,
  psvita: 39,
  switch: 4971,
  arcade: 23,
};

interface CachedIgdbToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedIgdbToken: CachedIgdbToken | null = null;
let igdbPendingChain: Promise<void> = Promise.resolve();
let igdbLastRequestAt = 0;

export function clearExternalSourcesServerStateForTest(): void {
  cachedIgdbToken = null;
  igdbPendingChain = Promise.resolve();
  igdbLastRequestAt = 0;
}

function getIgdbCredentials(
  deps?: MediaSourcesServerDeps,
): { clientId: string; clientSecret: string } | null {
  const clientId = (deps?.igdbClientId ?? process.env["IGDB_CLIENT_ID"] ?? "").trim();
  const clientSecret = (deps?.igdbClientSecret ?? process.env["IGDB_CLIENT_SECRET"] ?? "").trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function getTheGamesDbApiKey(deps?: MediaSourcesServerDeps): string | null {
  const key = (deps?.theGamesDbApiKey ?? process.env["THEGAMESDB_API_KEY"] ?? "").trim();
  return key || null;
}

export function getMediaSourcesStatus(deps?: MediaSourcesServerDeps): MediaSourcesStatus {
  return {
    libretro: true,
    wikipedia: true,
    igdb: { configured: getIgdbCredentials(deps) !== null },
    thegamesdb: { configured: getTheGamesDbApiKey(deps) !== null },
    screenscraper: { configured: isScreenScraperServerConfigured(deps?.screenScraperDeps) },
  };
}

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function asString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed || undefined;
}

export function sanitizeSearchQueryText(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/["\\;\n\r\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function normalizeMatchText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreTitleSimilarity(query: string, candidate: string): number {
  const q = normalizeMatchText(query);
  const c = normalizeMatchText(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.startsWith(q) || q.startsWith(c)) return 85;
  const qWords = new Set(q.split(" ").filter(Boolean));
  const cWords = new Set(c.split(" ").filter(Boolean));
  let overlap = 0;
  for (const w of qWords) {
    if (cWords.has(w)) overlap += 1;
  }
  const union = new Set([...qWords, ...cWords]).size || 1;
  return Math.round((overlap / union) * 80);
}

function scheduleIgdbRateLimit<T>(
  task: () => Promise<T>,
  deps?: MediaSourcesServerDeps,
): Promise<T> {
  const nowFn = deps?.now ?? Date.now;
  const minInterval = Math.max(0, deps?.minIgdbIntervalMs ?? 340);

  const run = async (): Promise<T> => {
    const waitMs = Math.max(0, igdbLastRequestAt + minInterval - nowFn());
    if (waitMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    }
    igdbLastRequestAt = nowFn();
    return task();
  };

  const next = igdbPendingChain.then(run, run);
  igdbPendingChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function getIgdbAccessToken(
  creds: { clientId: string; clientSecret: string },
  deps?: MediaSourcesServerDeps,
  forceRefresh = false,
): Promise<{ token: string | null; statusCode?: number | undefined }> {
  const nowFn = deps?.now ?? Date.now;
  const cacheKey = `${creds.clientId}:${creds.clientSecret.slice(0, 6)}`;
  if (
    !forceRefresh &&
    cachedIgdbToken &&
    cachedIgdbToken.cacheKey === cacheKey &&
    cachedIgdbToken.expiresAtMs > nowFn()
  ) {
    return { token: cachedIgdbToken.accessToken };
  }

  const fetcher = deps?.fetchImpl ?? fetch;
  const tokenUrl = new URL("https://id.twitch.tv/oauth2/token");
  tokenUrl.searchParams.set("client_id", creds.clientId);
  tokenUrl.searchParams.set("client_secret", creds.clientSecret);
  tokenUrl.searchParams.set("grant_type", "client_credentials");

  const res = await fetcher(tokenUrl.toString(), {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return { token: null, statusCode: res.status };
  const payload = asRecord(await res.json().catch(() => null));
  const accessToken = asString(payload?.["access_token"]);
  const expiresIn = typeof payload?.["expires_in"] === "number" ? payload["expires_in"] : 3600;
  if (!accessToken) return { token: null, statusCode: res.status };

  cachedIgdbToken = {
    cacheKey,
    accessToken,
    expiresAtMs: nowFn() + Math.max(60, expiresIn - 60) * 1000,
  };
  return { token: accessToken };
}

export async function searchIgdbOnServer(
  input: { title: string; systemId?: string | undefined },
  deps?: MediaSourcesServerDeps,
): Promise<ExternalMediaSearchResult> {
  const creds = getIgdbCredentials(deps);
  if (!creds) {
    return {
      ok: false,
      configured: false,
      source: "igdb",
      reason: "not-configured",
      message: "IGDB_CLIENT_ID e IGDB_CLIENT_SECRET não configurados no servidor.",
    };
  }

  const cleanTitle = sanitizeSearchQueryText(input.title);
  if (!cleanTitle) {
    return {
      ok: false,
      configured: true,
      source: "igdb",
      reason: "validation",
      message: "Título do jogo inválido para busca no IGDB.",
    };
  }

  const platformId = input.systemId ? IGDB_PLATFORM_IDS[input.systemId] : undefined;
  const fetcher = deps?.fetchImpl ?? fetch;

  const queryIgdb = async (token: string, usePlatform: boolean): Promise<Response> => {
    const whereClause = usePlatform && platformId ? `where platforms = (${platformId});` : "";
    const apicalypse = [
      `search "${cleanTitle}";`,
      "fields id,name,summary,first_release_date,genres.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,cover.image_id,screenshots.image_id,platforms;",
      whereClause,
      "limit 8;",
    ]
      .filter(Boolean)
      .join(" ");

    return scheduleIgdbRateLimit(
      () =>
        fetcher("https://api.igdb.com/v4/games", {
          method: "POST",
          headers: {
            "Client-ID": creds.clientId,
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "Content-Type": "text/plain; charset=utf-8",
          },
          body: apicalypse,
        }),
      deps,
    );
  };

  try {
    const tokenRes = await getIgdbAccessToken(creds, deps, false);
    let token = tokenRes.token;
    if (!token) {
      return {
        ok: false,
        configured: true,
        source: "igdb",
        statusCode: tokenRes.statusCode,
        reason: "server",
        message: tokenRes.statusCode
          ? `Não foi possível obter token OAuth da Twitch para o IGDB (HTTP ${tokenRes.statusCode}).`
          : "Não foi possível obter token OAuth da Twitch para consultar o IGDB.",
      };
    }

    let res = await queryIgdb(token, Boolean(platformId));
    if (res.status === 401) {
      const refreshed = await getIgdbAccessToken(creds, deps, true);
      token = refreshed.token;
      if (token) {
        res = await queryIgdb(token, Boolean(platformId));
      }
    }

    if (res.status === 429) {
      return {
        ok: false,
        configured: true,
        source: "igdb",
        statusCode: 429,
        reason: "rate-limit",
        message: "Limite temporário de requisições no IGDB atingido (HTTP 429).",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        source: "igdb",
        statusCode: res.status,
        reason: "server",
        message: `IGDB respondeu HTTP ${res.status}.`,
      };
    }

    let rawList: unknown = await res.json().catch(() => []);
    let usedUnfilteredFallback = false;

    if ((!Array.isArray(rawList) || rawList.length === 0) && platformId && token) {
      const fallbackRes = await queryIgdb(token, false);
      if (fallbackRes.ok) {
        rawList = await fallbackRes.json().catch(() => []);
        usedUnfilteredFallback = true;
      }
    }

    if (!Array.isArray(rawList) || rawList.length === 0) {
      return {
        ok: false,
        configured: true,
        source: "igdb",
        statusCode: 200,
        reason: "not-found",
        message: "Jogo não encontrado no IGDB.",
      };
    }

    const scoreCandidate = (item: Record<string, unknown>): number => {
      const base = scoreTitleSimilarity(cleanTitle, asString(item["name"]) ?? "");
      const platforms = Array.isArray(item["platforms"]) ? item["platforms"] : [];
      const matchesPlatform =
        platformId && platforms.some((p) => Number(p) === platformId) ? 12 : 0;
      const hasShots = Array.isArray(item["screenshots"]) && item["screenshots"].length > 0 ? 5 : 0;
      const hasCover = asRecord(item["cover"])?.["image_id"] ? 3 : 0;
      return base + matchesPlatform + hasShots + hasCover;
    };

    const ranked = rawList
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

    const best = ranked[0];
    const bestTitleSim = best ? scoreTitleSimilarity(cleanTitle, asString(best["name"]) ?? "") : 0;
    if (!best || (usedUnfilteredFallback && bestTitleSim < 60)) {
      return {
        ok: false,
        configured: true,
        source: "igdb",
        statusCode: 200,
        reason: "not-found",
        message: "Jogo não encontrado no IGDB.",
      };
    }

    const coverObj = asRecord(best["cover"]);
    const coverImageId = asString(coverObj?.["image_id"]);
    const coverUrl = coverImageId
      ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${encodeURIComponent(coverImageId)}.jpg`
      : undefined;

    const rawShots = Array.isArray(best["screenshots"]) ? best["screenshots"] : [];
    const screenshots: string[] = [];
    for (const rawShot of rawShots) {
      const sObj = asRecord(rawShot);
      const imageId = asString(sObj?.["image_id"]);
      if (imageId) {
        const shotUrl = `https://images.igdb.com/igdb/image/upload/t_screenshot_big/${encodeURIComponent(imageId)}.jpg`;
        if (!screenshots.includes(shotUrl)) {
          screenshots.push(shotUrl);
        }
      }
      if (screenshots.length >= 9) break;
    }

    let year: number | undefined;
    const firstRelease = best["first_release_date"];
    if (typeof firstRelease === "number" && Number.isFinite(firstRelease)) {
      const y = new Date(firstRelease * 1000).getUTCFullYear();
      if (y >= 1970 && y <= 2035) year = y;
    }

    const rawGenres = Array.isArray(best["genres"]) ? best["genres"] : [];
    const genres = rawGenres
      .map((g) => asString(asRecord(g)?.["name"]))
      .filter((g): g is string => Boolean(g))
      .slice(0, 2);
    const genre = genres.length > 0 ? genres.join(" / ") : undefined;

    let developer: string | undefined;
    let publisher: string | undefined;
    const rawCompanies = Array.isArray(best["involved_companies"])
      ? best["involved_companies"]
      : [];
    for (const item of rawCompanies) {
      const rec = asRecord(item);
      if (!rec) continue;
      const compName = asString(asRecord(rec["company"])?.["name"]);
      if (!compName) continue;
      if (rec["developer"] === true && !developer) developer = compName;
      if (rec["publisher"] === true && !publisher) publisher = compName;
    }

    const rawId = best["id"];
    const sourceId =
      typeof rawId === "number" || typeof rawId === "string" ? String(rawId) : undefined;

    return {
      ok: true,
      configured: true,
      source: "igdb",
      statusCode: 200,
      sourceId,
      title: asString(best["name"]),
      synopsis: asString(best["summary"]),
      year,
      genre,
      developer,
      publisher,
      coverUrl,
      screenshots: screenshots.length > 0 ? screenshots : undefined,
    };
  } catch {
    return {
      ok: false,
      configured: true,
      source: "igdb",
      reason: "server",
      message: "Falha ao consultar o catálogo do IGDB.",
    };
  }
}

export async function searchTheGamesDbOnServer(
  input: { title: string; systemId?: string | undefined },
  deps?: MediaSourcesServerDeps,
): Promise<ExternalMediaSearchResult> {
  const apiKey = getTheGamesDbApiKey(deps);
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      source: "thegamesdb",
      reason: "not-configured",
      message: "THEGAMESDB_API_KEY não configurada no servidor.",
    };
  }

  const cleanTitle = sanitizeSearchQueryText(input.title);
  if (!cleanTitle) {
    return {
      ok: false,
      configured: true,
      source: "thegamesdb",
      reason: "validation",
      message: "Título do jogo inválido para busca no TheGamesDB.",
    };
  }

  const fetcher = deps?.fetchImpl ?? fetch;
  const platformId = input.systemId ? TGDB_PLATFORM_IDS[input.systemId] : undefined;

  const queryTgdbByName = async (usePlatform: boolean): Promise<Response> => {
    const url = new URL("https://api.thegamesdb.net/v1.1/Games/ByGameName");
    url.searchParams.set("apikey", apiKey);
    url.searchParams.set("name", cleanTitle);
    url.searchParams.set("fields", "developers,players,publishers,genres,overview,platform");
    url.searchParams.set("include", "boxart,platform");
    if (usePlatform && platformId) {
      url.searchParams.set("filter[platform]", String(platformId));
    }
    return fetcher(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  };

  try {
    const res = await queryTgdbByName(Boolean(platformId));

    if (res.status === 429) {
      return {
        ok: false,
        configured: true,
        source: "thegamesdb",
        statusCode: 429,
        reason: "rate-limit",
        message: "Limite mensal/diário de requisições no TheGamesDB atingido (HTTP 429).",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        source: "thegamesdb",
        statusCode: res.status,
        reason: "server",
        message: `TheGamesDB respondeu HTTP ${res.status}.`,
      };
    }

    let root = asRecord(await res.json().catch(() => null));
    let data = asRecord(root?.["data"]);
    let gamesRaw = Array.isArray(data?.["games"]) ? data["games"] : [];
    let games = gamesRaw
      .map((g) => asRecord(g))
      .filter((g): g is Record<string, unknown> => Boolean(g));
    let usedUnfilteredFallback = false;

    if (games.length === 0 && platformId) {
      const fallbackRes = await queryTgdbByName(false);
      if (fallbackRes.ok) {
        root = asRecord(await fallbackRes.json().catch(() => null));
        data = asRecord(root?.["data"]);
        gamesRaw = Array.isArray(data?.["games"]) ? data["games"] : [];
        games = gamesRaw
          .map((g) => asRecord(g))
          .filter((g): g is Record<string, unknown> => Boolean(g));
        usedUnfilteredFallback = true;
      }
    }

    if (games.length === 0) {
      return {
        ok: false,
        configured: true,
        source: "thegamesdb",
        statusCode: 200,
        reason: "not-found",
        message: "Jogo não encontrado no TheGamesDB.",
      };
    }

    games.sort((a, b) => {
      const sa = scoreTitleSimilarity(cleanTitle, asString(a["game_title"]) ?? "");
      const sb = scoreTitleSimilarity(cleanTitle, asString(b["game_title"]) ?? "");
      if (sb !== sa) return sb - sa;
      const pa = platformId && Number(a["platform"]) === platformId ? 1 : 0;
      const pb = platformId && Number(b["platform"]) === platformId ? 1 : 0;
      return pb - pa;
    });

    const best = games[0]!;
    const bestTitleSim = scoreTitleSimilarity(cleanTitle, asString(best["game_title"]) ?? "");
    if (usedUnfilteredFallback && bestTitleSim < 60) {
      return {
        ok: false,
        configured: true,
        source: "thegamesdb",
        statusCode: 200,
        reason: "not-found",
        message: "Jogo não encontrado no TheGamesDB.",
      };
    }

    const gameIdNum = best["id"];
    const gameIdStr =
      typeof gameIdNum === "number" || typeof gameIdNum === "string"
        ? String(gameIdNum)
        : undefined;

    let year: number | undefined;
    const relDate = asString(best["release_date"]);
    const yMatch = relDate?.match(/(19\d\d|20\d\d)/);
    if (yMatch?.[1]) {
      const parsed = Number.parseInt(yMatch[1], 10);
      if (parsed >= 1970 && parsed <= 2035) year = parsed;
    }

    const playersRaw = best["players"];
    const players =
      typeof playersRaw === "number" && playersRaw > 0 ? String(playersRaw) : asString(playersRaw);

    const include = asRecord(root?.["include"]);
    const boxart = asRecord(include?.["boxart"]);
    const baseUrlObj = asRecord(boxart?.["base_url"]);
    const pickBaseUrl = (obj: Record<string, unknown> | null, fallback: string) =>
      asString(obj?.["large"]) ??
      asString(obj?.["medium"]) ??
      asString(obj?.["original"]) ??
      fallback;

    const baseImgUrl = pickBaseUrl(baseUrlObj, "https://cdn.thegamesdb.net/images/medium/");
    const boxartData = asRecord(boxart?.["data"]);
    const gameImagesRaw =
      gameIdStr && Array.isArray(boxartData?.[gameIdStr])
        ? (boxartData[gameIdStr] as unknown[])
        : [];

    let coverUrl: string | undefined;
    const screenshots: string[] = [];
    const appendImageCandidate = (imgRaw: unknown, base: string) => {
      const img = asRecord(imgRaw);
      if (!img) return;
      const filename = asString(img["filename"]);
      const type = asString(img["type"])?.toLowerCase();
      const side = asString(img["side"])?.toLowerCase();
      if (!filename) return;
      const cleanPath = filename.replace(/^\/+/, "");
      const fullUrl = `${base.replace(/\/+$/, "")}/${cleanPath}`;
      if (type === "boxart" && (side === "front" || !side) && !coverUrl) {
        coverUrl = fullUrl;
      } else if (
        type === "screenshot" &&
        screenshots.length < 9 &&
        !screenshots.includes(fullUrl)
      ) {
        screenshots.push(fullUrl);
      }
    };

    for (const imgRaw of gameImagesRaw) {
      appendImageCandidate(imgRaw, baseImgUrl);
    }

    // TGDB ByGameName often omits screenshots inside include.boxart; query /v1/Games/Images when needed.
    if (gameIdStr && (!coverUrl || screenshots.length < 9)) {
      try {
        const imgUrl = new URL("https://api.thegamesdb.net/v1/Games/Images");
        imgUrl.searchParams.set("apikey", apiKey);
        imgUrl.searchParams.set("games_id", gameIdStr);
        const imgRes = await fetcher(imgUrl.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
        });
        if (imgRes.ok) {
          const imgRoot = asRecord(await imgRes.json().catch(() => null));
          const imgData = asRecord(imgRoot?.["data"]);
          const imgBase = pickBaseUrl(asRecord(imgData?.["base_url"]), baseImgUrl);
          const imagesMap = asRecord(imgData?.["images"]);
          const extraList = Array.isArray(imagesMap?.[gameIdStr])
            ? (imagesMap[gameIdStr] as unknown[])
            : [];
          for (const extra of extraList) {
            appendImageCandidate(extra, imgBase);
          }
        }
      } catch {
        // Supplemental /v1/Games/Images call is best-effort.
      }
    }

    const resolveNamedList = (rawVal: unknown, lookupKey: string): string | undefined => {
      if (typeof rawVal === "string" && rawVal.trim()) return rawVal.trim();
      if (!Array.isArray(rawVal) || rawVal.length === 0) return undefined;
      const lookupSection = asRecord(include?.[lookupKey]);
      const lookupData = asRecord(lookupSection?.["data"]) ?? lookupSection;
      const names: string[] = [];
      for (const item of rawVal) {
        if (typeof item === "string" && item.trim()) {
          names.push(item.trim());
        } else if (typeof item === "number" && lookupData) {
          const entry = asRecord(lookupData[String(item)]);
          const name = asString(entry?.["name"]);
          if (name) names.push(name);
        }
      }
      return names.length > 0 ? names.slice(0, 2).join(" / ") : undefined;
    };

    const genre = resolveNamedList(best["genres"], "genres");
    const developer = resolveNamedList(best["developers"], "developers");
    const publisher = resolveNamedList(best["publishers"], "publishers");

    return {
      ok: true,
      configured: true,
      source: "thegamesdb",
      statusCode: 200,
      sourceId: gameIdStr,
      title: asString(best["game_title"]),
      synopsis: asString(best["overview"]),
      year,
      genre,
      developer,
      publisher,
      players,
      coverUrl,
      screenshots: screenshots.length > 0 ? screenshots : undefined,
    };
  } catch {
    return {
      ok: false,
      configured: true,
      source: "thegamesdb",
      reason: "server",
      message: "Falha ao consultar o catálogo do TheGamesDB.",
    };
  }
}

export async function testMediaSourceOnServer(
  input: {
    source: MediaDiagnosticSourceId;
    username?: string | undefined;
    password?: string | undefined;
  },
  deps?: MediaSourcesServerDeps,
): Promise<MediaSourceTestResponse> {
  const fetcher = deps?.fetchImpl ?? fetch;
  const startedAt = (deps?.now ?? Date.now)();
  const elapsed = () => Math.max(1, (deps?.now ?? Date.now)() - startedAt);

  if (input.source === "libretro") {
    try {
      const probeUrl =
        "https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Super_Nintendo_Entertainment_System/master/Named_Boxarts/Super%20Mario%20World%20(USA).png";
      const res = await fetcher(probeUrl, { method: "HEAD" });
      return {
        ok: res.ok,
        source: "libretro",
        configured: true,
        statusCode: res.status,
        latencyMs: elapsed(),
        message: res.ok
          ? `Libretro Thumbnails respondeu HTTP ${res.status} OK (Super Mario World).`
          : `Libretro Thumbnails respondeu HTTP ${res.status}.`,
      };
    } catch {
      return {
        ok: false,
        source: "libretro",
        configured: true,
        latencyMs: elapsed(),
        message: "Falha de rede ao consultar Libretro Thumbnails.",
      };
    }
  }

  if (input.source === "wikipedia") {
    try {
      const res = await fetcher(
        "https://pt.wikipedia.org/api/rest_v1/page/summary/Super_Mario_World",
        { method: "GET", headers: { Accept: "application/json" } },
      );
      return {
        ok: res.ok,
        source: "wikipedia",
        configured: true,
        statusCode: res.status,
        latencyMs: elapsed(),
        message: res.ok
          ? `Wikipedia REST API respondeu HTTP ${res.status} OK (Super Mario World).`
          : `Wikipedia REST API respondeu HTTP ${res.status}.`,
      };
    } catch {
      return {
        ok: false,
        source: "wikipedia",
        configured: true,
        latencyMs: elapsed(),
        message: "Falha de rede ao consultar Wikipedia / Wikidata.",
      };
    }
  }

  if (input.source === "igdb") {
    const res = await searchIgdbOnServer({ title: "Super Mario World", systemId: "snes" }, deps);
    const shotCount = res.screenshots?.length ?? 0;
    return {
      ok: res.ok,
      source: "igdb",
      configured: res.configured,
      statusCode: res.statusCode,
      latencyMs: elapsed(),
      message: res.ok
        ? `IGDB OK: "${res.title ?? "Super Mario World"}" encontrado (${res.coverUrl ? "capa + " : ""}${shotCount} prints).`
        : res.message || "Falha ao testar IGDB.",
    };
  }

  if (input.source === "thegamesdb") {
    const res = await searchTheGamesDbOnServer(
      { title: "Super Mario World", systemId: "snes" },
      deps,
    );
    const shotCount = res.screenshots?.length ?? 0;
    return {
      ok: res.ok,
      source: "thegamesdb",
      configured: res.configured,
      statusCode: res.statusCode,
      latencyMs: elapsed(),
      message: res.ok
        ? `TheGamesDB OK: "${res.title ?? "Super Mario World"}" encontrado (${res.coverUrl ? "capa + " : ""}${shotCount} prints).`
        : res.message || "Falha ao testar TheGamesDB.",
    };
  }

  const ssConfigured = isScreenScraperServerConfigured(deps?.screenScraperDeps);
  if (!ssConfigured) {
    return {
      ok: false,
      source: "screenscraper",
      configured: false,
      latencyMs: elapsed(),
      message:
        "Variáveis SCREENSCRAPER_DEVID e SCREENSCRAPER_DEVPASSWORD não configuradas no servidor.",
    };
  }

  const username = input.username?.trim() ?? "";
  const password = input.password ?? "";
  if (username && password.trim()) {
    const loginRes = await testScreenScraperLoginOnServer(
      { username, password },
      deps?.screenScraperDeps ?? { fetchImpl: fetcher },
    );
    return {
      ok: loginRes.ok,
      source: "screenscraper",
      configured: true,
      statusCode: loginRes.errorCode ?? (loginRes.ok ? 200 : undefined),
      latencyMs: elapsed(),
      message: loginRes.message,
    };
  }

  return {
    ok: true,
    source: "screenscraper",
    configured: true,
    latencyMs: elapsed(),
    message:
      "Chaves de desenvolvedor configuradas no servidor. Conecte sua conta gratuita do ScreenScraper para validar ssuserInfos.",
  };
}

export async function handleMediaSourcesApiRequest(
  request: Request,
  deps?: MediaSourcesServerDeps,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/api/sources/status") {
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ ok: false, message: "Método não permitido." }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return new Response(JSON.stringify(getMediaSourcesStatus(deps)), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, message: "Método não permitido." }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(await request.json());
  } catch {
    body = null;
  }

  if (!body) {
    return new Response(JSON.stringify({ ok: false, message: "Corpo JSON inválido." }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  if (url.pathname === "/api/sources/test") {
    const rawSource = asString(body["source"]);
    const allowed: MediaDiagnosticSourceId[] = [
      "libretro",
      "wikipedia",
      "igdb",
      "thegamesdb",
      "screenscraper",
    ];
    if (!rawSource || !allowed.includes(rawSource as MediaDiagnosticSourceId)) {
      return new Response(
        JSON.stringify({ ok: false, message: "Fonte inválida para diagnóstico." }),
        {
          status: 400,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      );
    }
    const result = await testMediaSourceOnServer(
      {
        source: rawSource as MediaDiagnosticSourceId,
        username: asString(body["username"]),
        password: typeof body["password"] === "string" ? body["password"] : undefined,
      },
      deps,
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  const title = asString(body["title"]) ?? "";
  const systemId = asString(body["systemId"]);

  if (url.pathname === "/api/igdb/search") {
    const result = await searchIgdbOnServer({ title, systemId }, deps);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  if (url.pathname === "/api/thegamesdb/search") {
    const result = await searchTheGamesDbOnServer({ title, systemId }, deps);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  return new Response(JSON.stringify({ ok: false, message: "Rota não encontrada." }), {
    status: 404,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
