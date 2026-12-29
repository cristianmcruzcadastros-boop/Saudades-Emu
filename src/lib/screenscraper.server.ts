import {
  buildScreenScraperMediaProxyPath,
  extractScreenScraperJeuData,
  isAllowedScreenScraperUrl,
  isKnownScreenScraperSystemId,
  mapScreenScraperHttpError,
  parseScreenScraperUserResponse,
  SCREENSCRAPER_ALLOWED_MEDIA_TYPES,
  stripScreenScraperSecretParams,
  validateScreenScraperCredentialsInput,
  type ScreenScraperClientMediaResult,
  type ScreenScraperErrorReason,
  type ScreenScraperTestResult,
} from "@/lib/screenscraper";

export interface ScreenScraperServerDeps {
  devId?: string | undefined;
  devPassword?: string | undefined;
  softName?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

export type ScreenScraperMediaResult = ScreenScraperClientMediaResult;

const MAX_VERIFIED_MEDIA_CACHE = 4000;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const verifiedMediaTargets = new Map<string, string>();

function rememberVerifiedMediaTarget(cacheKey: string, upstreamUrl: string): void {
  if (!isAllowedScreenScraperUrl(upstreamUrl)) return;
  const stripped = stripScreenScraperSecretParams(upstreamUrl);
  if (!isAllowedScreenScraperUrl(stripped)) return;
  if (verifiedMediaTargets.size >= MAX_VERIFIED_MEDIA_CACHE) {
    const oldestKey = verifiedMediaTargets.keys().next().value;
    if (oldestKey !== undefined) {
      verifiedMediaTargets.delete(oldestKey);
    }
  }
  verifiedMediaTargets.set(cacheKey, stripped);
}

export function clearVerifiedMediaTargetsForTest(): void {
  verifiedMediaTargets.clear();
}

function getServerDevCredentials(deps?: ScreenScraperServerDeps): {
  devId: string;
  devPassword: string;
  softName: string;
} | null {
  const devId = (deps?.devId ?? process.env["SCREENSCRAPER_DEVID"] ?? "").trim();
  const devPassword = (deps?.devPassword ?? process.env["SCREENSCRAPER_DEVPASSWORD"] ?? "").trim();
  const softName =
    (deps?.softName ?? process.env["SCREENSCRAPER_SOFTNAME"] ?? "SAUDADES").trim() || "SAUDADES";
  if (!devId || !devPassword) return null;
  return { devId, devPassword, softName };
}

export function isScreenScraperServerConfigured(deps?: ScreenScraperServerDeps): boolean {
  return getServerDevCredentials(deps) !== null;
}

function devNotConfiguredResult(): ScreenScraperTestResult {
  return {
    ok: false,
    status: "disconnected",
    quota: null,
    reason: "dev-not-configured",
    message:
      "A integração de desenvolvedor do servidor (ScreenScraper) ainda não foi configurada. O Libretro Thumbnails segue ativo normalmente para capas e telas.",
  };
}

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function sanitizeHexParam(value: string | undefined, expectedLength?: number): string | undefined {
  if (!value) return undefined;
  const clean = value.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean)) return undefined;
  if (expectedLength && clean.length !== expectedLength) return undefined;
  return clean;
}

function classifyHeaderErrorMessage(rawError: string): {
  reason: ScreenScraperErrorReason;
  errorCode?: number | undefined;
  message: string;
} {
  const lower = rawError.toLowerCase();
  if (
    lower.includes("devid") ||
    lower.includes("devpassword") ||
    lower.includes("développeur") ||
    lower.includes("developer")
  ) {
    return {
      reason: "dev-not-configured",
      message:
        "A integração de desenvolvedor do servidor (ScreenScraper) não está configurada ou é inválida.",
    };
  }
  if (lower.includes("thread")) {
    return {
      reason: "threads-exceeded",
      errorCode: 430,
      message: "Limite de threads simultâneas excedido no ScreenScraper (HTTP 430).",
    };
  }
  if (lower.includes("quota") || lower.includes("requête") || lower.includes("request")) {
    return {
      reason: "rate-limit",
      errorCode: 429,
      message: "Cota diária de requisições do ScreenScraper esgotada (HTTP 429).",
    };
  }
  if (
    lower.includes("fermé") ||
    lower.includes("closed") ||
    lower.includes("surcharge") ||
    lower.includes("maintenance")
  ) {
    return {
      reason: "api-closed",
      errorCode: 431,
      message: "API do ScreenScraper temporariamente fechada ou em manutenção (HTTP 431).",
    };
  }
  if (
    lower.includes("login") ||
    lower.includes("password") ||
    lower.includes("mot de passe") ||
    lower.includes("identifiant") ||
    lower.includes("membre")
  ) {
    return {
      reason: "invalid-credentials",
      errorCode: 403,
      message: "Credenciais do ScreenScraper recusadas.",
    };
  }
  return {
    reason: "not-found",
    message: "Jogo não localizado no ScreenScraper pelos dados informados.",
  };
}

export async function testScreenScraperLoginOnServer(
  input: { username: string; password: string },
  deps?: ScreenScraperServerDeps,
): Promise<ScreenScraperTestResult> {
  const valid = validateScreenScraperCredentialsInput(input.username, input.password);
  if (!valid.ok) {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "validation",
      message: valid.message,
    };
  }

  const dev = getServerDevCredentials(deps);
  if (!dev) {
    return devNotConfiguredResult();
  }

  const search = new URLSearchParams({
    devid: dev.devId,
    devpassword: dev.devPassword,
    softname: dev.softName,
    output: "json",
    ssid: valid.username,
    sspassword: valid.password,
  });

  const fetcher = deps?.fetchImpl ?? fetch;
  try {
    const res = await fetcher(
      `https://api.screenscraper.fr/api2/ssuserInfos.php?${search.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": `${dev.softName}-Frontend/1.0` },
      },
    );
    const rawText = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }

    if (json && res.ok) {
      return parseScreenScraperUserResponse(json, valid.username);
    }

    if (
      res.status === 401 ||
      res.status === 403 ||
      res.status === 429 ||
      res.status === 430 ||
      res.status === 431
    ) {
      const mapped = mapScreenScraperHttpError(res.status, rawText);
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: mapped.reason,
        errorCode: mapped.errorCode,
        message: mapped.message,
      };
    }

    if (json) {
      return parseScreenScraperUserResponse(json, valid.username);
    }

    const mapped = mapScreenScraperHttpError(res.status, rawText);
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: mapped.reason,
      errorCode: mapped.errorCode,
      message: mapped.message,
    };
  } catch {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message: "Não foi possível conectar ao serviço oficial do ScreenScraper.",
    };
  }
}

export async function searchScreenScraperMediaOnServer(
  input: {
    username: string;
    password: string;
    crc32?: string | undefined;
    sha1?: string | undefined;
    md5?: string | undefined;
    romName?: string | undefined;
    systemIdNumber?: number | undefined;
  },
  deps?: ScreenScraperServerDeps,
): Promise<ScreenScraperMediaResult> {
  const valid = validateScreenScraperCredentialsInput(input.username, input.password);
  if (!valid.ok) {
    return {
      ok: false,
      configured: true,
      reason: "validation",
      message: valid.message,
    };
  }

  const dev = getServerDevCredentials(deps);
  if (!dev) {
    return {
      ok: false,
      configured: false,
      reason: "dev-not-configured",
      message:
        "A integração de desenvolvedor do servidor (ScreenScraper) ainda não foi configurada. O Libretro Thumbnails continua funcionando normalmente.",
    };
  }

  const search = new URLSearchParams({
    devid: dev.devId,
    devpassword: dev.devPassword,
    softname: dev.softName,
    output: "json",
    ssid: valid.username,
    sspassword: valid.password,
  });

  const cleanCrc = sanitizeHexParam(input.crc32, 8);
  const cleanSha1 = sanitizeHexParam(input.sha1, 40);
  const cleanMd5 = sanitizeHexParam(input.md5, 32);
  const cleanRomName = input.romName?.trim().slice(0, 260);

  if (cleanCrc) search.set("crc", cleanCrc);
  if (cleanSha1) search.set("sha1", cleanSha1);
  if (cleanMd5) search.set("md5", cleanMd5);
  if (cleanRomName) search.set("romnom", cleanRomName);
  if (
    typeof input.systemIdNumber === "number" &&
    Number.isInteger(input.systemIdNumber) &&
    input.systemIdNumber > 0
  ) {
    search.set("systemeid", String(input.systemIdNumber));
  }

  const fetcher = deps?.fetchImpl ?? fetch;
  try {
    const res = await fetcher(
      `https://api.screenscraper.fr/api2/jeuInfos.php?${search.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": `${dev.softName}-Frontend/1.0` },
      },
    );
    const rawText = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }

    if (
      res.status === 401 ||
      res.status === 403 ||
      res.status === 429 ||
      res.status === 430 ||
      res.status === 431
    ) {
      const mapped = mapScreenScraperHttpError(res.status, rawText);
      return {
        ok: false,
        configured: mapped.reason !== "dev-not-configured",
        reason: mapped.reason,
        errorCode: mapped.errorCode,
        message: mapped.message,
      };
    }

    const root = asRecord(json);
    const header = asRecord(root?.["header"]);
    const headerError = typeof header?.["error"] === "string" ? header["error"].trim() : "";
    const response = asRecord(root?.["response"]);
    const jeu = asRecord(response?.["jeu"]);

    if (!jeu) {
      if (headerError) {
        const classified = classifyHeaderErrorMessage(headerError);
        return {
          ok: false,
          configured: classified.reason !== "dev-not-configured",
          reason: classified.reason,
          errorCode: classified.errorCode ?? (res.status || undefined),
          message: classified.message,
        };
      }
      const mapped = mapScreenScraperHttpError(res.status === 200 ? 404 : res.status, rawText);
      return {
        ok: false,
        configured: true,
        reason: mapped.reason,
        errorCode: mapped.errorCode,
        message: mapped.message,
      };
    }

    const extracted = extractScreenScraperJeuData(jeu, input.systemIdNumber);
    const effectiveSystemId =
      extracted.systemIdNumber ??
      (typeof input.systemIdNumber === "number" && input.systemIdNumber > 0
        ? input.systemIdNumber
        : undefined);

    let coverUrl: string | undefined;
    let mediaUrl: string | undefined;
    let titleShotUrl = "";
    const gameplayUrls: string[] = [];

    if (effectiveSystemId && /^\d+$/.test(extracted.jeuid)) {
      for (const candidate of extracted.candidates) {
        const cacheKey = `${effectiveSystemId}:${extracted.jeuid}:${candidate.mediaType}:${candidate.region}:${candidate.idx}`;
        rememberVerifiedMediaTarget(cacheKey, candidate.upstreamUrl);

        const proxyUrl = buildScreenScraperMediaProxyPath({
          systemeid: effectiveSystemId,
          jeuid: extracted.jeuid,
          media: candidate.mediaType,
          region: candidate.region,
          idx: candidate.idx,
        });

        if (candidate.slot === "cover" && !coverUrl) {
          coverUrl = proxyUrl;
        } else if (candidate.slot === "media" && !mediaUrl) {
          mediaUrl = proxyUrl;
        } else if (candidate.slot === "sstitle" && !titleShotUrl) {
          titleShotUrl = proxyUrl;
        } else if (candidate.slot === "ss" && gameplayUrls.length < 9) {
          gameplayUrls.push(proxyUrl);
        }
      }
    }

    // Preserve fixed slot alignment: index 0 = Menu (sstitle), indices 1..9 = Gameplay 1..9 (ss).
    const screenshots: string[] = [];
    if (titleShotUrl || gameplayUrls.length > 0) {
      screenshots.push(titleShotUrl, ...gameplayUrls.slice(0, 9));
      while (screenshots.length > 0 && !screenshots[screenshots.length - 1]) {
        screenshots.pop();
      }
    }

    return {
      ok: true,
      configured: true,
      jeuid: extracted.jeuid || undefined,
      systemIdNumber: effectiveSystemId,
      title: extracted.title,
      synopsis: extracted.synopsis,
      year: extracted.year,
      genre: extracted.genre,
      developer: extracted.developer,
      publisher: extracted.publisher,
      players: extracted.players,
      coverUrl,
      mediaUrl,
      screenshots: screenshots.length > 0 ? screenshots : undefined,
    };
  } catch {
    return {
      ok: false,
      configured: true,
      reason: "server",
      message: "Falha ao consultar mídia no ScreenScraper.",
    };
  }
}

export async function proxyScreenScraperMediaOnServer(
  requestUrl: URL,
  deps?: ScreenScraperServerDeps,
): Promise<Response> {
  const dev = getServerDevCredentials(deps);
  if (!dev) {
    return new Response("ScreenScraper developer credentials not configured.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const rawSystemId = requestUrl.searchParams.get("systemeid")?.trim() ?? "";
  const rawJeuId = requestUrl.searchParams.get("jeuid")?.trim() ?? "";
  const rawMedia = requestUrl.searchParams.get("media")?.trim() ?? "";
  const rawRegion = (requestUrl.searchParams.get("region")?.trim() || "wor").toLowerCase();
  const rawIdx = requestUrl.searchParams.get("idx")?.trim() || "0";

  if (!/^\d{1,5}$/.test(rawSystemId)) {
    return new Response("Invalid systemeid.", { status: 400 });
  }
  const systemeid = Number.parseInt(rawSystemId, 10);
  if (!isKnownScreenScraperSystemId(systemeid)) {
    return new Response("Unsupported systemeid.", { status: 400 });
  }

  if (!/^\d{1,12}$/.test(rawJeuId)) {
    return new Response("Invalid jeuid.", { status: 400 });
  }
  if (!SCREENSCRAPER_ALLOWED_MEDIA_TYPES.has(rawMedia)) {
    return new Response("Unsupported media type.", { status: 400 });
  }
  if (!/^[a-z]{2,4}$/.test(rawRegion)) {
    return new Response("Invalid region.", { status: 400 });
  }
  if (!/^[0-9]$/.test(rawIdx)) {
    return new Response("Invalid index.", { status: 400 });
  }

  const cacheKey = `${systemeid}:${rawJeuId}:${rawMedia}:${rawRegion}:${rawIdx}`;
  const rememberedStrippedUrl = verifiedMediaTargets.get(cacheKey);

  let targetUrl: URL;
  if (rememberedStrippedUrl && isAllowedScreenScraperUrl(rememberedStrippedUrl)) {
    targetUrl = new URL(rememberedStrippedUrl);
    if (targetUrl.pathname.toLowerCase().includes("/api2/")) {
      targetUrl.searchParams.set("devid", dev.devId);
      targetUrl.searchParams.set("devpassword", dev.devPassword);
      targetUrl.searchParams.set("softname", dev.softName);
    }
  } else {
    targetUrl = new URL("https://api.screenscraper.fr/api2/mediaJeu.php");
    targetUrl.searchParams.set("devid", dev.devId);
    targetUrl.searchParams.set("devpassword", dev.devPassword);
    targetUrl.searchParams.set("softname", dev.softName);
    targetUrl.searchParams.set("systemeid", String(systemeid));
    targetUrl.searchParams.set("jeuid", rawJeuId);
    targetUrl.searchParams.set(
      "media",
      rawMedia === "ss" && rawRegion === "wor" ? "ss" : `${rawMedia}(${rawRegion})`,
    );
  }

  const fetcher = deps?.fetchImpl ?? fetch;
  try {
    let currentUrl = targetUrl;
    let upstreamRes: Response | null = null;

    for (let hop = 0; hop < 4; hop += 1) {
      if (!isAllowedScreenScraperUrl(currentUrl.toString())) {
        return new Response("Blocked non-official redirect target.", { status: 502 });
      }
      const res = await fetcher(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "image/*,*/*;q=0.8",
          "User-Agent": `${dev.softName}-Frontend/1.0`,
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          return new Response("Upstream redirect missing location.", { status: 502 });
        }
        const nextUrl = new URL(location, currentUrl);
        if (!isAllowedScreenScraperUrl(nextUrl.toString())) {
          return new Response("Blocked untrusted redirect host.", { status: 502 });
        }
        currentUrl = nextUrl;
        continue;
      }
      upstreamRes = res;
      break;
    }

    if (!upstreamRes) {
      return new Response("Too many redirects from ScreenScraper.", { status: 502 });
    }
    if (!upstreamRes.ok) {
      return new Response(`Media unavailable (${upstreamRes.status}).`, {
        status: upstreamRes.status === 404 ? 404 : 502,
      });
    }

    const contentType = upstreamRes.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!contentType.toLowerCase().startsWith("image/")) {
      return new Response("Upstream response is not an image.", { status: 404 });
    }

    const contentLengthHeader = upstreamRes.headers.get("content-length");
    if (contentLengthHeader) {
      const len = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(len) && len > MAX_MEDIA_BYTES) {
        return new Response("Media exceeds maximum allowed size.", { status: 413 });
      }
    }

    const buf = await upstreamRes.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_MEDIA_BYTES) {
      return new Response("Invalid media payload size.", { status: 502 });
    }

    return new Response(buf, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=604800, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("Failed to fetch ScreenScraper media.", { status: 502 });
  }
}

export async function handleScreenScraperApiRequest(
  request: Request,
  deps?: ScreenScraperServerDeps,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/api/screenscraper/status") {
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ ok: false, message: "Método não permitido." }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return new Response(
      JSON.stringify({
        configured: isScreenScraperServerConfigured(deps),
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      },
    );
  }

  if (url.pathname === "/api/screenscraper/media") {
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    return proxyScreenScraperMediaOnServer(url, deps);
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, message: "Método não permitido." }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await request.json();
    body = asRecord(parsed);
  } catch {
    body = null;
  }

  if (!body) {
    return new Response(JSON.stringify({ ok: false, message: "Corpo JSON inválido." }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  const action = body["action"];
  const username = typeof body["username"] === "string" ? body["username"] : "";
  const password = typeof body["password"] === "string" ? body["password"] : "";

  if (action === "search-media") {
    const result = await searchScreenScraperMediaOnServer(
      {
        username,
        password,
        crc32: typeof body["crc32"] === "string" ? body["crc32"] : undefined,
        sha1: typeof body["sha1"] === "string" ? body["sha1"] : undefined,
        md5: typeof body["md5"] === "string" ? body["md5"] : undefined,
        romName: typeof body["romName"] === "string" ? body["romName"] : undefined,
        systemIdNumber:
          typeof body["systemIdNumber"] === "number" ? body["systemIdNumber"] : undefined,
      },
      deps,
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  const result = await testScreenScraperLoginOnServer({ username, password }, deps);
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
