import templateMasterSystem from "@/assets/cover-templates/mastersystem.webp";
import templateSnes from "@/assets/templates/template-snes.png";
import { buildLibretroArtUrls } from "@/data/seed-art";
import type { Game } from "@/lib/library-core";

export interface CoverWindowRect {
  left: string;
  top: string;
  width: string;
  height: string;
}

export interface CoverTemplateConfig {
  /** Standard width / height aspect ratio of the console's box art mold. */
  aspectRatio: number;
  /** Optional PNG RGBA template overlay with a transparent cutout window. */
  templateUrl?: string | undefined;
  /** Exact transparent window bounds inside the template PNG. */
  windowRect?: CoverWindowRect | undefined;
  /** Optional background cover template rendered behind the game art (e.g. Master System white grid). */
  backgroundTemplateUrl?: string | undefined;
  /** Optional base fill color beneath backgroundTemplateUrl when cells have transparency. */
  backgroundColor?: string | undefined;
}

export type CoverAspectStatus = "match" | "mismatch";

const ASPECT_HORIZONTAL_SNES = 720 / 520;
const ASPECT_SQUARE = 1;
const ASPECT_LONGBOX = 480 / 800;
const ASPECT_BLURAY = 560 / 720;
const ASPECT_PSP = 460 / 780;
const ASPECT_PSVITA = 520 / 670;
const ASPECT_SWITCH = 480 / 780;
const ASPECT_STANDARD_PORTRAIT = 520 / 720;
const ASPECT_MASTERSYSTEM = 1700 / 2400;

export const COVER_TEMPLATES: Record<string, CoverTemplateConfig> = {
  // Horizontais 720/520 (~1.38)
  snes: {
    aspectRatio: ASPECT_HORIZONTAL_SNES,
    templateUrl: templateSnes,
    windowRect: { left: "0.97%", top: "4.81%", width: "82.22%", height: "73.27%" },
  },
  n64: { aspectRatio: ASPECT_HORIZONTAL_SNES },
  virtualboy: { aspectRatio: ASPECT_HORIZONTAL_SNES },

  // Quadradas 1/1
  ps1: { aspectRatio: ASPECT_SQUARE },
  dreamcast: { aspectRatio: ASPECT_SQUARE },
  cdi: { aspectRatio: ASPECT_SQUARE },
  neogeocd: { aspectRatio: ASPECT_SQUARE },
  pcengine: { aspectRatio: ASPECT_SQUARE },
  pcecd: { aspectRatio: ASPECT_SQUARE },
  gb: { aspectRatio: ASPECT_SQUARE },
  gbc: { aspectRatio: ASPECT_SQUARE },
  gba: { aspectRatio: ASPECT_SQUARE },
  gameandwatch: { aspectRatio: ASPECT_SQUARE },
  pokemini: { aspectRatio: ASPECT_SQUARE },
  ngp: { aspectRatio: ASPECT_SQUARE },
  ngpc: { aspectRatio: ASPECT_SQUARE },
  wonderswan: { aspectRatio: ASPECT_SQUARE },
  wsc: { aspectRatio: ASPECT_SQUARE },
  nds: { aspectRatio: ASPECT_SQUARE },
  "3ds": { aspectRatio: ASPECT_SQUARE },

  // Longbox 480/800 (0.60)
  saturn: { aspectRatio: ASPECT_LONGBOX },
  segacd: { aspectRatio: ASPECT_LONGBOX },
  "3do": { aspectRatio: ASPECT_LONGBOX },

  // Blu-ray 560/720 (~0.78)
  ps3: { aspectRatio: ASPECT_BLURAY },
  ps4: { aspectRatio: ASPECT_BLURAY },

  // PSP 460/780 (~0.59)
  psp: { aspectRatio: ASPECT_PSP },

  // PS Vita 520/670 (~0.78)
  psvita: { aspectRatio: ASPECT_PSVITA },

  // Switch 480/780 (~0.62)
  switch: { aspectRatio: ASPECT_SWITCH },

  // Clássicos, DVD & Arcade 520/720 (~0.72)
  channelf: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  atari2600: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  odyssey2: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  intellivision: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  colecovision: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  vectrex: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  atari5200: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  nes: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  sg1000: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  scv: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  mastersystem: {
    aspectRatio: ASPECT_MASTERSYSTEM,
    backgroundTemplateUrl: templateMasterSystem,
    backgroundColor: "#ffffff",
  },
  atari7800: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  megadrive: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  "neogeo-aes": { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  jaguar: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  sega32x: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  jaguarcd: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  ps2: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  gamecube: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  xbox: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  "xbox-360": { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  wii: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  wiiu: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  gamepocket: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  lynx: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  gamegear: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  supervision: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  ngage: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
  arcade: { aspectRatio: ASPECT_STANDARD_PORTRAIT },
};

export function getCoverTemplate(systemId: string): CoverTemplateConfig {
  return COVER_TEMPLATES[systemId] ?? { aspectRatio: ASPECT_STANDARD_PORTRAIT };
}

/**
 * Checks whether an image's natural aspect ratio matches the console's standard
 * cover ratio within the given relative tolerance (default ±18%).
 */
export function isAspectRatioCompatible(
  naturalWidth: number,
  naturalHeight: number,
  targetAspectRatio: number,
  tolerance = 0.18,
): boolean {
  if (naturalWidth <= 0 || naturalHeight <= 0 || targetAspectRatio <= 0) return false;
  const actual = naturalWidth / naturalHeight;
  return Math.abs(actual - targetAspectRatio) / targetAspectRatio <= tolerance;
}

/**
 * Computes fixed uniform pixel dimensions for a console cover mold in the
 * vertical shelf so every game in the same console renders at identical size.
 */
export function computeCoverBoxSize(
  aspectRatio: number,
  active: boolean,
  bounds?: { maxWidth?: number | undefined; maxHeight?: number | undefined },
): { width: number; height: number } {
  const maxW = bounds?.maxWidth ?? (active ? 260 : 184);
  const maxH = bounds?.maxHeight ?? (active ? 196 : 136);
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 520 / 720;
  if (maxW / maxH > safeRatio) {
    const height = Math.round(maxH);
    const width = Math.round(height * safeRatio);
    return { width, height };
  }
  const width = Math.round(maxW);
  const height = Math.round(width / safeRatio);
  return { width, height };
}

export const failedCoverImageUrls = new Set<string>();
export const coverAspectStatusCache = new Map<string, CoverAspectStatus>();
export const wikiCoverImageCache = new Map<string, string | null>();
const wikiCoverInFlight = new Map<string, Promise<string | null>>();

export function clearCoverTileCaches(): void {
  failedCoverImageUrls.clear();
  coverAspectStatusCache.clear();
  wikiCoverImageCache.clear();
  wikiCoverInFlight.clear();
}

export function resolveGameBoxArtUrl(game: Game, systemId: string): string | undefined {
  if (game.coverUrl?.trim()) return game.coverUrl.trim();
  const lookupName =
    game.officialName || game.preferredVariantName || game.verifiedVariantName || game.title;
  if (!lookupName) return undefined;
  return buildLibretroArtUrls(systemId, lookupName).coverUrl;
}

export function buildWikipediaSummaryCandidates(cleanTitle: string): string[] {
  const base = cleanTitle.trim();
  if (!base) return [];

  const fixedArticle = base
    .replace(/^(.+?),\s+(The|A|An)(?=\s+-|\s*$)/i, "$2 $1")
    .replace(/\s+-\s+/g, ": ")
    .replace(/\s+/g, " ")
    .trim();

  const candidates = new Set<string>();
  const primary = (fixedArticle || base).replace(/\s+/g, "_");
  candidates.add(primary);
  candidates.add(`${primary}_(video_game)`);
  if (fixedArticle !== base) {
    candidates.add(base.replace(/\s+/g, "_"));
  }
  return [...candidates];
}

export async function fetchWikipediaImageForTitle(
  cleanTitle: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const cacheKey = cleanTitle.trim().toLowerCase();
  if (!cacheKey) return null;
  if (wikiCoverImageCache.has(cacheKey)) {
    return wikiCoverImageCache.get(cacheKey) ?? null;
  }
  if (typeof fetch !== "function") {
    return null;
  }
  const existing = wikiCoverInFlight.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const candidates = buildWikipediaSummaryCandidates(cleanTitle);
    for (const candidate of candidates) {
      if (signal?.aborted) return null;
      try {
        const res = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(candidate)}?origin=*`,
          {
            headers: { Accept: "application/json" },
            ...(signal ? { signal } : {}),
          },
        );
        if (!res.ok) continue;
        const data = (await res.json()) as {
          type?: string;
          thumbnail?: { source?: string };
          originalimage?: { source?: string };
        };
        if (data.type === "disambiguation") continue;
        const imgUrl = data.thumbnail?.source || data.originalimage?.source;
        if (imgUrl && !failedCoverImageUrls.has(imgUrl)) {
          wikiCoverImageCache.set(cacheKey, imgUrl);
          return imgUrl;
        }
      } catch {
        if (signal?.aborted) return null;
      }
    }
    wikiCoverImageCache.set(cacheKey, null);
    return null;
  })().finally(() => {
    wikiCoverInFlight.delete(cacheKey);
  });

  wikiCoverInFlight.set(cacheKey, task);
  return task;
}

export function buildFallbackScreenCandidates(
  game: Game,
  systemId: string,
  primaryUrl: string | undefined,
): string[] {
  const lookupName =
    game.officialName || game.preferredVariantName || game.verifiedVariantName || game.title;
  const libretro = lookupName ? buildLibretroArtUrls(systemId, lookupName) : {};
  const list: string[] = [];
  const seen = new Set<string>();
  if (primaryUrl) seen.add(primaryUrl);

  const pushUnique = (url: string | undefined) => {
    const trimmed = url?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    list.push(trimmed);
  };

  pushUnique(libretro.screenshots?.[0]);
  pushUnique(libretro.screenshots?.[1]);
  if (game.screenshots) {
    for (const s of game.screenshots) {
      pushUnique(s);
    }
  }
  return list;
}
