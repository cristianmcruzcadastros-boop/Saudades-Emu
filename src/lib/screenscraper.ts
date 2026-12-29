import { DEMO_EXTERNAL_SOURCE_MESSAGE, isDemoModeActive } from "@/lib/demo-mode";
import { getDesktopBridge } from "@/lib/desktop-bridge";

export const SCREENSCRAPER_URLS = {
  home: "https://www.screenscraper.fr",
  register: "https://www.screenscraper.fr/membreinscription.php",
  account: "https://www.screenscraper.fr",
  support: "https://www.screenscraper.fr",
} as const;

/**
 * Complete ScreenScraper `systemeid` mapping for all 57 systems in SAUDADES (`src/data/systems.ts`).
 */
export const SCREENSCRAPER_SYSTEM_IDS: Record<string, number> = {
  // Consoles de Mesa (36)
  channelf: 80,
  atari2600: 26,
  odyssey2: 104,
  intellivision: 115,
  colecovision: 48,
  vectrex: 102,
  atari5200: 40,
  nes: 3,
  sg1000: 109,
  scv: 67,
  mastersystem: 2,
  atari7800: 41,
  pcengine: 31,
  megadrive: 1,
  pcecd: 114,
  snes: 4,
  "neogeo-aes": 142,
  cdi: 133,
  segacd: 20,
  "3do": 29,
  jaguar: 27,
  neogeocd: 70,
  sega32x: 19,
  saturn: 22,
  ps1: 57,
  jaguarcd: 171,
  n64: 14,
  dreamcast: 23,
  ps2: 58,
  gamecube: 13,
  xbox: 32,
  "xbox-360": 33,
  ps3: 59,
  wii: 16,
  wiiu: 18,
  ps4: 60,

  // Portáteis (20)
  gameandwatch: 52,
  gamepocket: 182,
  gb: 9,
  lynx: 28,
  gamegear: 21,
  supervision: 207,
  virtualboy: 11,
  gbc: 10,
  ngp: 25,
  wonderswan: 45,
  ngpc: 82,
  wsc: 46,
  gba: 12,
  pokemini: 211,
  ngage: 30,
  nds: 15,
  psp: 61,
  "3ds": 17,
  psvita: 62,
  switch: 225,

  // Arcade (1)
  arcade: 75,
};

const KNOWN_SCREENSCRAPER_SYSTEM_ID_SET = new Set<number>(Object.values(SCREENSCRAPER_SYSTEM_IDS));

export function getScreenScraperSystemId(systemId: string): number | undefined {
  return SCREENSCRAPER_SYSTEM_IDS[systemId];
}

export function isKnownScreenScraperSystemId(systemeid: number): boolean {
  return Number.isInteger(systemeid) && KNOWN_SCREENSCRAPER_SYSTEM_ID_SET.has(systemeid);
}

export const SCREENSCRAPER_REGION_PRIORITY = ["br", "us", "wor", "eu", "jp", "ss"] as const;
export const SCREENSCRAPER_TITLE_REGION_PRIORITY = [
  "br",
  "pt",
  "us",
  "wor",
  "ss",
  "eu",
  "jp",
] as const;

export const SCREENSCRAPER_ALLOWED_MEDIA_TYPES = new Set([
  "box-2D",
  "box-3D",
  "flyer",
  "support-2D",
  "wheel-hd",
  "wheel",
  "sstitle",
  "ss",
]);

export const SCREENSCRAPER_COVER_TYPES = ["box-2D", "box-3D", "flyer"] as const;
export const SCREENSCRAPER_SUPPORT_TYPES = ["support-2D", "wheel-hd", "wheel"] as const;

export interface ComplementaryScraperSource {
  id: "libretro" | "thegamesdb" | "igdb";
  name: string;
  badge: string;
  activeByDefault: boolean;
  url: string;
  urlLabel: string;
  description: string;
}

export const COMPLEMENTARY_SCRAPER_SOURCES: ComplementaryScraperSource[] = [
  {
    id: "libretro",
    name: "Libretro Thumbnails",
    badge: "Ativo automático · Sem cadastro",
    activeByDefault: true,
    url: "https://github.com/libretro-thumbnails",
    urlLabel: "github.com/libretro-thumbnails",
    description:
      "Base aberta do RetroArch integrada por padrão no SAUDADES. Baixa capas 2D, telas de título e snaps oficiais automaticamente pelo nome validado no Dat-o-Matic/Redump.",
  },
  {
    id: "thegamesdb",
    name: "TheGamesDB",
    badge: "Opcional · Complementar",
    activeByDefault: false,
    url: "https://thegamesdb.net",
    urlLabel: "thegamesdb.net",
    description:
      "Fonte comunitária complementar usada para preencher sinopses e completar até 9 prints de gameplay quando o catálogo principal não possui todas as capturas.",
  },
  {
    id: "igdb",
    name: "IGDB / Twitch",
    badge: "Opcional · Complementar",
    activeByDefault: false,
    url: "https://www.igdb.com",
    urlLabel: "igdb.com",
    description:
      "Base moderna mantida pela Twitch usada de forma complementar em consoles 3D e portáteis para completar até 9 prints de gameplay e fichas técnicas.",
  },
];

export interface ScreenScraperQuotaInfo {
  userId?: string | undefined;
  username: string;
  level?: string | undefined;
  requestsToday: number;
  maxRequestsPerDay: number;
  remainingRequestsToday: number;
  maxThreads: number;
  checkedAt: string;
}

export type ScreenScraperConnectionStatus = "disconnected" | "verified" | "saved-unverified";

export interface ScreenScraperAccountState {
  username: string;
  password: string;
  connectionStatus: ScreenScraperConnectionStatus;
  statusNote?: string | undefined;
  quota?: ScreenScraperQuotaInfo | null | undefined;
  connectedAt?: string | undefined;
}

export const DEFAULT_SCREENSCRAPER_ACCOUNT: ScreenScraperAccountState = {
  username: "",
  password: "",
  connectionStatus: "disconnected",
  quota: null,
};

export type ScreenScraperErrorReason =
  | "validation"
  | "invalid-credentials"
  | "dev-not-configured"
  | "not-found"
  | "rate-limit"
  | "threads-exceeded"
  | "api-closed"
  | "server";

export interface ScreenScraperTestResult {
  ok: boolean;
  status: ScreenScraperConnectionStatus;
  quota: ScreenScraperQuotaInfo | null;
  message: string;
  reason?: ScreenScraperErrorReason | undefined;
  errorCode?: number | undefined;
}

export interface ScreenScraperStatusResult {
  configured: boolean;
}

export interface ScreenScraperClientMediaResult {
  ok: boolean;
  configured: boolean;
  reason?: ScreenScraperErrorReason | undefined;
  errorCode?: number | undefined;
  message?: string | undefined;
  jeuid?: string | undefined;
  systemIdNumber?: number | undefined;
  title?: string | undefined;
  synopsis?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
  players?: string | undefined;
  coverUrl?: string | undefined;
  mediaUrl?: string | undefined;
  /** Menu (sstitle) first, followed by up to 9 gameplay screenshots (ss). */
  screenshots?: string[] | undefined;
}

export interface ScreenScraperMediaCandidate {
  slot: "cover" | "media" | "sstitle" | "ss";
  mediaType: string;
  region: string;
  idx: number;
  format?: string | undefined;
  upstreamUrl: string;
}

export interface ExtractedScreenScraperJeu {
  jeuid: string;
  systemIdNumber?: number | undefined;
  title?: string | undefined;
  synopsis?: string | undefined;
  year?: number | undefined;
  genre?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
  players?: string | undefined;
  candidates: ScreenScraperMediaCandidate[];
}

export function isAllowedScreenScraperUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "screenscraper.fr" || host.endsWith(".screenscraper.fr");
  } catch {
    return false;
  }
}

export function containsScreenScraperSecretParams(value: string): boolean {
  return /(?:^|[?&\s"'])(devid|devpassword|ssid|sspassword)=/i.test(value);
}

export function stripScreenScraperSecretParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete("devid");
    parsed.searchParams.delete("devpassword");
    parsed.searchParams.delete("ssid");
    parsed.searchParams.delete("sspassword");
    return parsed.toString();
  } catch {
    return rawUrl.replace(/(devid|devpassword|ssid|sspassword)=[^&\s"']*/gi, "$1=[REDACTED]");
  }
}

export function buildScreenScraperMediaProxyPath(params: {
  systemeid: number;
  jeuid: string;
  media: string;
  region: string;
  idx?: number | undefined;
}): string {
  const search = new URLSearchParams({
    systemeid: String(params.systemeid),
    jeuid: params.jeuid,
    media: params.media,
    region: params.region || "wor",
  });
  if (typeof params.idx === "number" && params.idx > 0) {
    search.set("idx", String(params.idx));
  }
  return `/api/screenscraper/media?${search.toString()}`;
}

export function validateScreenScraperCredentialsInput(
  username: string,
  password: string,
): { ok: true; username: string; password: string } | { ok: false; message: string } {
  const cleanUser = username.trim();
  const cleanPass = password;
  if (!cleanUser) {
    return { ok: false, message: "Informe o nome de usuário criado no ScreenScraper." };
  }
  if (!cleanPass.trim()) {
    return { ok: false, message: "Informe a senha da sua conta do ScreenScraper." };
  }
  return { ok: true, username: cleanUser, password: cleanPass };
}

function toInt(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value === "string") {
    const n = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(n)) return Math.max(0, n);
  }
  return fallback;
}

function getRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function getNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\r\n/g, "\n")
    .trim();
}

function regionRank(region: string | undefined, priority: readonly string[]): number {
  if (!region) return priority.length + 1;
  const lower = region.trim().toLowerCase();
  const idx = priority.indexOf(lower);
  return idx >= 0 ? idx : priority.length;
}

export function isFatalScreenScraperReason(reason?: ScreenScraperErrorReason): boolean {
  return (
    reason === "dev-not-configured" ||
    reason === "invalid-credentials" ||
    reason === "rate-limit" ||
    reason === "threads-exceeded" ||
    reason === "api-closed"
  );
}

export function mapScreenScraperHttpError(
  status: number,
  rawBody = "",
): { reason: ScreenScraperErrorReason; message: string; errorCode?: number | undefined } {
  const lower = rawBody.toLowerCase();
  if (status === 401 || status === 403) {
    if (
      lower.includes("devid") ||
      lower.includes("devpassword") ||
      lower.includes("développeur") ||
      lower.includes("developer")
    ) {
      return {
        reason: "dev-not-configured",
        errorCode: status,
        message:
          "Credenciais de desenvolvedor do ScreenScraper inválidas ou ausentes no servidor. O Libretro Thumbnails continua ativo.",
      };
    }
    return {
      reason: "invalid-credentials",
      errorCode: status,
      message: "Usuário ou senha incorretos ou recusados pelo ScreenScraper.",
    };
  }
  if (status === 404) {
    return {
      reason: "not-found",
      errorCode: 404,
      message: "Jogo não localizado no ScreenScraper pelos dados informados.",
    };
  }
  if (status === 429) {
    return {
      reason: "rate-limit",
      errorCode: 429,
      message:
        "Limite de requisições ou cota diária do ScreenScraper atingido (HTTP 429). Aguarde antes de novas consultas.",
    };
  }
  if (status === 430) {
    return {
      reason: "threads-exceeded",
      errorCode: 430,
      message:
        "Limite de threads simultâneas excedido na conta do ScreenScraper (HTTP 430). Reduza a concorrência ou aguarde.",
    };
  }
  if (status === 431) {
    return {
      reason: "api-closed",
      errorCode: 431,
      message:
        "API do ScreenScraper temporariamente fechada para manutenção ou sobrecarga (HTTP 431). Tente mais tarde.",
    };
  }
  return {
    reason: "server",
    errorCode: status || undefined,
    message: status
      ? `ScreenScraper respondeu HTTP ${status}.`
      : "Não foi possível conectar ao serviço oficial do ScreenScraper.",
  };
}

export function parseScreenScraperUserResponse(
  raw: unknown,
  fallbackUsername: string,
  nowIso = new Date().toISOString(),
): ScreenScraperTestResult {
  const root = getRecord(raw);
  if (!root) {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message: "Resposta inesperada da API do ScreenScraper.",
    };
  }

  const header = getRecord(root["header"]);
  const headerError = typeof header?.["error"] === "string" ? header["error"].trim() : "";
  const headerSuccess =
    header?.["success"] === true ||
    header?.["success"] === "true" ||
    header?.["success"] === 1 ||
    header?.["success"] === "1";

  if (headerError) {
    const lower = headerError.toLowerCase();
    if (
      lower.includes("devid") ||
      lower.includes("devpassword") ||
      lower.includes("développeur") ||
      lower.includes("developer")
    ) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "dev-not-configured",
        message:
          "A integração de desenvolvedor do servidor (ScreenScraper) ainda não foi configurada ou é inválida. O Libretro Thumbnails segue ativo normalmente.",
      };
    }
    if (lower.includes("thread")) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "threads-exceeded",
        errorCode: 430,
        message:
          "Limite de threads simultâneas da conta atingido no ScreenScraper. Aguarde a liberação das conexões.",
      };
    }
    if (lower.includes("quota") || lower.includes("requests") || lower.includes("requête")) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "rate-limit",
        errorCode: 429,
        message: "Cota diária de requisições do ScreenScraper esgotada hoje.",
      };
    }
    if (
      lower.includes("fermé") ||
      lower.includes("closed") ||
      lower.includes("surcharge") ||
      lower.includes("maintenance")
    ) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "api-closed",
        errorCode: 431,
        message: "A API do ScreenScraper está temporariamente fechada para usuários gratuitos.",
      };
    }
    if (
      lower.includes("login") ||
      lower.includes("password") ||
      lower.includes("mot de passe") ||
      lower.includes("identifiant") ||
      lower.includes("user") ||
      lower.includes("membre")
    ) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "invalid-credentials",
        errorCode: 403,
        message: "Usuário ou senha inválidos no ScreenScraper. Verifique seus dados no site.",
      };
    }
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message: `ScreenScraper retornou: ${headerError}`,
    };
  }

  const responseObj = getRecord(root["response"]);
  const ssuser = getRecord(responseObj?.["ssuser"]);
  if (!ssuser && !headerSuccess) {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message: "O ScreenScraper não retornou os dados da conta (ssuserInfos).",
    };
  }

  if (!ssuser) {
    return {
      ok: true,
      status: "verified",
      quota: {
        username: fallbackUsername,
        requestsToday: 0,
        maxRequestsPerDay: 20000,
        remainingRequestsToday: 20000,
        maxThreads: 1,
        checkedAt: nowIso,
      },
      message: `Conectado como ${fallbackUsername} na API oficial do ScreenScraper.`,
    };
  }

  const username =
    (typeof ssuser["nom"] === "string" && ssuser["nom"].trim()) ||
    (typeof ssuser["id"] === "string" && ssuser["id"].trim()) ||
    fallbackUsername;
  const userId = getNonEmptyString(ssuser["id"]);
  const level = getNonEmptyString(ssuser["niveau"]);
  const requestsToday = toInt(ssuser["requeststoday"], 0);
  const maxRequestsPerDay = Math.max(1, toInt(ssuser["maxrequestsperday"], 20000));
  const maxThreads = Math.max(1, toInt(ssuser["maxthreads"], 1));
  const remainingRequestsToday = Math.max(0, maxRequestsPerDay - requestsToday);

  return {
    ok: true,
    status: "verified",
    quota: {
      userId,
      username,
      level,
      requestsToday,
      maxRequestsPerDay,
      remainingRequestsToday,
      maxThreads,
      checkedAt: nowIso,
    },
    message: `Conectado como ${username}. Cota restante hoje: ${remainingRequestsToday.toLocaleString("pt-BR")} / ${maxRequestsPerDay.toLocaleString("pt-BR")}.`,
  };
}

function pickLocalizedText(
  items: unknown,
  langPriority: readonly string[],
  langKey: "langue" | "region",
): string | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  let bestText: string | undefined;
  let bestRank = Number.POSITIVE_INFINITY;

  for (const rawItem of items) {
    const item = getRecord(rawItem);
    if (!item) continue;
    const text = getNonEmptyString(item["text"]);
    if (!text) continue;
    const tag = getNonEmptyString(item[langKey])?.toLowerCase();
    const rank = regionRank(tag, langPriority);
    if (rank < bestRank) {
      bestRank = rank;
      bestText = decodeBasicHtmlEntities(text);
    }
  }
  return bestText;
}

function extractGenre(genresRaw: unknown): string | undefined {
  if (!Array.isArray(genresRaw) || genresRaw.length === 0) return undefined;
  const langPriority = ["pt", "br", "en", "es", "fr"];
  const picked: string[] = [];

  for (const rawGenre of genresRaw) {
    const genreObj = getRecord(rawGenre);
    if (!genreObj) continue;
    const nom = pickLocalizedText(genreObj["noms"], langPriority, "langue");
    if (nom && !picked.includes(nom)) {
      picked.push(nom);
      if (picked.length >= 2) break;
    }
  }
  return picked.length > 0 ? picked.join(" / ") : undefined;
}

function extractYear(datesRaw: unknown): number | undefined {
  if (!Array.isArray(datesRaw) || datesRaw.length === 0) return undefined;
  const sorted = [...datesRaw]
    .map((item) => getRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .sort((a, b) => {
      const ra = getNonEmptyString(a["region"]);
      const rb = getNonEmptyString(b["region"]);
      return (
        regionRank(ra, SCREENSCRAPER_REGION_PRIORITY) -
        regionRank(rb, SCREENSCRAPER_REGION_PRIORITY)
      );
    });

  for (const item of sorted) {
    const text = getNonEmptyString(item["text"]);
    if (!text) continue;
    const match = text.match(/(19\d\d|20\d\d)/);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed >= 1970 && parsed <= 2035) return parsed;
    }
  }
  return undefined;
}

export function extractScreenScraperJeuData(
  jeu: Record<string, unknown>,
  fallbackSystemId?: number,
): ExtractedScreenScraperJeu {
  const jeuid = getNonEmptyString(jeu["id"]) ?? "";
  const systemObj = getRecord(jeu["systeme"]);
  const systemIdRaw = toInt(systemObj?.["id"], fallbackSystemId ?? 0);
  const systemIdNumber = systemIdRaw > 0 ? systemIdRaw : fallbackSystemId;

  const title = pickLocalizedText(jeu["noms"], SCREENSCRAPER_TITLE_REGION_PRIORITY, "region");
  const synopsis = pickLocalizedText(jeu["synopsis"], ["pt", "pt-br", "br", "en", "es"], "langue");
  const year = extractYear(jeu["dates"]);
  const genre = extractGenre(jeu["genres"]);
  const devObj = getRecord(jeu["developpeur"]);
  const pubObj = getRecord(jeu["editeur"]);
  const playersObj = getRecord(jeu["joueurs"]);

  const developer = getNonEmptyString(devObj?.["text"]) ?? getNonEmptyString(jeu["developpeur"]);
  const publisher = getNonEmptyString(pubObj?.["text"]) ?? getNonEmptyString(jeu["editeur"]);
  const players = getNonEmptyString(playersObj?.["text"]) ?? getNonEmptyString(jeu["joueurs"]);

  const rawMedias = Array.isArray(jeu["medias"]) ? jeu["medias"] : [];
  const validMedias = rawMedias
    .map((m) => getRecord(m))
    .filter((m): m is Record<string, unknown> => {
      if (!m) return false;
      const type = getNonEmptyString(m["type"]);
      const url = getNonEmptyString(m["url"]);
      return Boolean(
        type &&
        SCREENSCRAPER_ALLOWED_MEDIA_TYPES.has(type) &&
        url &&
        isAllowedScreenScraperUrl(url),
      );
    });

  const pickBestForTypes = (
    types: readonly string[],
    slot: "cover" | "media" | "sstitle",
  ): ScreenScraperMediaCandidate | undefined => {
    for (const mediaType of types) {
      const matching = validMedias
        .filter((m) => m["type"] === mediaType)
        .sort((a, b) => {
          const ra = getNonEmptyString(a["region"]);
          const rb = getNonEmptyString(b["region"]);
          return (
            regionRank(ra, SCREENSCRAPER_REGION_PRIORITY) -
            regionRank(rb, SCREENSCRAPER_REGION_PRIORITY)
          );
        });
      const chosen = matching[0];
      if (chosen) {
        return {
          slot,
          mediaType,
          region: getNonEmptyString(chosen["region"])?.toLowerCase() ?? "wor",
          idx: 0,
          format: getNonEmptyString(chosen["format"])?.toLowerCase(),
          upstreamUrl: String(chosen["url"]),
        };
      }
    }
    return undefined;
  };

  const candidates: ScreenScraperMediaCandidate[] = [];
  const cover = pickBestForTypes(SCREENSCRAPER_COVER_TYPES, "cover");
  if (cover) candidates.push(cover);

  const support = pickBestForTypes(SCREENSCRAPER_SUPPORT_TYPES, "media");
  if (support) candidates.push(support);

  const sstitle = pickBestForTypes(["sstitle"], "sstitle");
  if (sstitle) candidates.push(sstitle);

  const gameplayMatches = validMedias
    .filter((m) => m["type"] === "ss")
    .sort((a, b) => {
      const ra = getNonEmptyString(a["region"]);
      const rb = getNonEmptyString(b["region"]);
      return (
        regionRank(ra, SCREENSCRAPER_REGION_PRIORITY) -
        regionRank(rb, SCREENSCRAPER_REGION_PRIORITY)
      );
    });

  const seenUrls = new Set<string>();
  let ssIdx = 0;
  for (const item of gameplayMatches) {
    const rawUrl = String(item["url"]);
    const stripped = stripScreenScraperSecretParams(rawUrl);
    if (seenUrls.has(stripped)) continue;
    seenUrls.add(stripped);
    candidates.push({
      slot: "ss",
      mediaType: "ss",
      region: getNonEmptyString(item["region"])?.toLowerCase() ?? "wor",
      idx: ssIdx,
      format: getNonEmptyString(item["format"])?.toLowerCase(),
      upstreamUrl: rawUrl,
    });
    ssIdx += 1;
    if (ssIdx >= 9) break;
  }

  return {
    jeuid,
    systemIdNumber,
    title,
    synopsis,
    year,
    genre,
    developer,
    publisher,
    players,
    candidates,
  };
}

export async function getScreenScraperStatus(): Promise<ScreenScraperStatusResult> {
  if (isDemoModeActive()) {
    return { configured: false };
  }
  const bridge = getDesktopBridge();
  if (bridge.isElectron && bridge.getScreenScraperStatus) {
    try {
      const res = await bridge.getScreenScraperStatus();
      return { configured: Boolean(res?.configured) };
    } catch {
      return { configured: false };
    }
  }

  try {
    const res = await fetch("/api/screenscraper/status", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { configured: false };
    const payload = (await res.json()) as { configured?: unknown } | null;
    return { configured: payload?.configured === true };
  } catch {
    return { configured: false };
  }
}

export async function testScreenScraperCredentials(params: {
  username: string;
  password: string;
}): Promise<ScreenScraperTestResult> {
  if (isDemoModeActive()) {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "dev-not-configured",
      message: DEMO_EXTERNAL_SOURCE_MESSAGE,
    };
  }
  const valid = validateScreenScraperCredentialsInput(params.username, params.password);
  if (!valid.ok) {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "validation",
      message: valid.message,
    };
  }

  const bridge = getDesktopBridge();
  if (bridge.isElectron && bridge.testScreenScraperLogin) {
    try {
      const ipcRes = await bridge.testScreenScraperLogin({
        username: valid.username,
        password: valid.password,
      });
      if (ipcRes.configured === false || ipcRes.reason === "dev-not-configured") {
        return {
          ok: false,
          status: "disconnected",
          quota: null,
          reason: "dev-not-configured",
          message:
            "A integração de desenvolvedor do ScreenScraper ainda não foi configurada neste ambiente. O Libretro Thumbnails continua funcionando normalmente.",
        };
      }
      if (ipcRes.json) {
        return parseScreenScraperUserResponse(ipcRes.json, valid.username);
      }
      if (
        ipcRes.statusCode === 401 ||
        ipcRes.statusCode === 403 ||
        ipcRes.statusCode === 429 ||
        ipcRes.statusCode === 430 ||
        ipcRes.statusCode === 431
      ) {
        const mapped = mapScreenScraperHttpError(ipcRes.statusCode, ipcRes.rawText ?? "");
        return {
          ok: false,
          status: "disconnected",
          quota: null,
          reason: mapped.reason,
          errorCode: mapped.errorCode,
          message: mapped.message,
        };
      }
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "server",
        message: ipcRes.error || `Falha ao consultar ScreenScraper (HTTP ${ipcRes.statusCode}).`,
      };
    } catch (err) {
      return {
        ok: false,
        status: "disconnected",
        quota: null,
        reason: "server",
        message: err instanceof Error ? err.message : "Erro ao consultar ScreenScraper no Desktop.",
      };
    }
  }

  // Browser path: authenticate via SAUDADES server route (/api/screenscraper) so dev credentials stay strictly on the server.
  try {
    const res = await fetch("/api/screenscraper", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        action: "test-login",
        username: valid.username,
        password: valid.password,
      }),
    });

    const payload = (await res.json()) as Partial<ScreenScraperTestResult> | null;
    if (payload && typeof payload.ok === "boolean" && typeof payload.message === "string") {
      return {
        ok: payload.ok,
        status: payload.status ?? (payload.ok ? "verified" : "disconnected"),
        quota: payload.quota ?? null,
        reason: payload.reason,
        errorCode: payload.errorCode,
        message: payload.message,
      };
    }

    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message: `Resposta inválida do servidor SAUDADES (HTTP ${res.status}).`,
    };
  } catch {
    return {
      ok: false,
      status: "disconnected",
      quota: null,
      reason: "server",
      message:
        "Não foi possível conectar ao servidor do SAUDADES para validar o ScreenScraper. O Libretro Thumbnails continua funcionando normalmente.",
    };
  }
}

export async function searchScreenScraperMedia(params: {
  username: string;
  password: string;
  crc32?: string | undefined;
  sha1?: string | undefined;
  md5?: string | undefined;
  romName?: string | undefined;
  systemIdNumber?: number | undefined;
}): Promise<ScreenScraperClientMediaResult> {
  const valid = validateScreenScraperCredentialsInput(params.username, params.password);
  if (!valid.ok) {
    return { ok: false, configured: true, reason: "validation", message: valid.message };
  }

  const bridge = getDesktopBridge();
  if (bridge.isElectron && bridge.searchScreenScraperMedia) {
    return bridge.searchScreenScraperMedia({
      username: valid.username,
      password: valid.password,
      crc32: params.crc32,
      sha1: params.sha1,
      md5: params.md5,
      romName: params.romName,
      systemIdNumber: params.systemIdNumber,
    });
  }

  try {
    const res = await fetch("/api/screenscraper", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        action: "search-media",
        username: valid.username,
        password: valid.password,
        crc32: params.crc32,
        sha1: params.sha1,
        md5: params.md5,
        romName: params.romName,
        systemIdNumber: params.systemIdNumber,
      }),
    });
    const payload = (await res.json()) as ScreenScraperClientMediaResult;
    return payload;
  } catch {
    return {
      ok: false,
      configured: true,
      reason: "server",
      message: "Falha ao buscar mídia no ScreenScraper pelo servidor.",
    };
  }
}
