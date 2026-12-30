import type { VerifiedSource } from "@/data/dat-sources";
import {
  apply1G1R,
  cleanGameDisplayTitle,
  getDatEntryGroupKey,
  inferRegionAndRevision,
  promoteVariantOnDatEntry,
  type DatGameEntry,
  type DatVariantEntry,
  type ReleaseType,
} from "@/lib/dat-parser";
import {
  appendSpeedrunRunToData,
  incrementSpeedrunAttempt,
  mergeGameSpeedrunData,
  resetSpeedrunCategoryAttempts,
  sanitizeGameSpeedrunData,
  type GameSpeedrunData,
  type SpeedrunRunRecord,
} from "@/lib/speedrun";

export { cleanGameDisplayTitle };

export type GameSource = "local" | "drive" | "both";
export type SaveSyncStatus = "synced" | "pending-upload" | "conflict" | "local-only";
export type SaveConflictPolicy = "ask" | "auto-newest" | "keep-current";
export type VerificationStatus = "verified" | "unverified-or-hack";
export type GameAvailability = "available" | "missing";
export type LibraryFilter = "available" | "collection" | "favorites" | "hacks";
export type AchievementDifficulty = "facil" | "media" | "dificil";
export type AchievementCategory = "progressao" | "exploracao" | "habilidade" | "colecao";
export type AchievementSourceOrigin = "ai" | "custom";

export interface GameAchievement {
  id: string;
  title: string;
  description: string;
  difficulty: AchievementDifficulty;
  category?: AchievementCategory | undefined;
  completed: boolean;
  completedAt?: number | undefined;
  source?: AchievementSourceOrigin | undefined;
}

export interface GameAchievementSource {
  url: string;
  title?: string | undefined;
}

export interface VariantRomRecord {
  variantName: string;
  localRomPath?: string | undefined;
  romPath?: string | undefined;
  driveFileId?: string | undefined;
  romFileName?: string | undefined;
  romUrl?: string | undefined;
  fileSize?: number | undefined;
  source?: GameSource | undefined;
  crc32?: string | undefined;
  sha1?: string | undefined;
  verificationStatus?: VerificationStatus | undefined;
}

export interface Game {
  id: string;
  systemId: string;
  title: string;
  year?: number | undefined;
  genre?: string | undefined;
  synopsis?: string | undefined;
  developer?: string | undefined;
  publisher?: string | undefined;
  players?: string | undefined;
  /** Public catalog IDs and enrichment provenance (never credentials). */
  jeuid?: string | undefined;
  igdbId?: string | undefined;
  tgdbId?: string | undefined;
  wikipediaTitle?: string | undefined;
  enrichedSources?: string[] | undefined;
  attemptedSources?: string[] | undefined;
  enrichedAt?: string | undefined;
  coverUrl?: string | undefined;
  /** Photo of the physical media: box + cartridge or box + disc. */
  mediaUrl?: string | undefined;
  /** Fixed slots in SCREENSHOT_SLOTS order; "" marks an empty slot. */
  screenshots?: string[] | undefined;
  /** Optional local ROM/ISO file path or remote download URL for cache. */
  romPath?: string | undefined;
  romUrl?: string | undefined;
  romSizeBytes?: number | undefined;
  /** Hybrid PC Local + Google Drive fields. */
  source?: GameSource | undefined;
  romFileName?: string | undefined;
  localRomPath?: string | undefined;
  driveFileId?: string | undefined;
  driveMd5?: string | undefined;
  fileSize?: number | undefined;
  saveSyncStatus?: SaveSyncStatus | undefined;
  /** Dat-o-Matic / Redump / FBNeo verification metadata. */
  verificationStatus?: VerificationStatus | undefined;
  verifiedSource?: VerifiedSource | undefined;
  officialName?: string | undefined;
  region?: string | undefined;
  regions?: string[] | undefined;
  releaseTypes?: ReleaseType[] | undefined;
  crc32?: string | undefined;
  sha1?: string | undefined;
  isHack?: boolean | undefined;
  availability?: GameAvailability | undefined;
  /** 1G1R multi-variant tracking. */
  datGroupKey?: string | undefined;
  preferredVariantName?: string | undefined;
  verifiedVariantName?: string | undefined;
  variantRoms?: Record<string, VariantRomRecord> | undefined;
  favorite: boolean;
  plays: number;
  playTimeSeconds?: number | undefined;
  lastPlayed?: string | undefined;
  addedAt: string;
  achievements?: GameAchievement[] | undefined;
  achievementSources?: GameAchievementSource[] | undefined;
  speedrun?: GameSpeedrunData | undefined;
}

export type GameDraft = Pick<
  Game,
  | "title"
  | "year"
  | "genre"
  | "synopsis"
  | "developer"
  | "publisher"
  | "players"
  | "jeuid"
  | "igdbId"
  | "tgdbId"
  | "wikipediaTitle"
  | "enrichedSources"
  | "attemptedSources"
  | "enrichedAt"
  | "coverUrl"
  | "mediaUrl"
  | "screenshots"
  | "romPath"
  | "romUrl"
  | "romSizeBytes"
  | "source"
  | "romFileName"
  | "localRomPath"
  | "driveFileId"
  | "driveMd5"
  | "fileSize"
  | "saveSyncStatus"
  | "verificationStatus"
  | "verifiedSource"
  | "officialName"
  | "region"
  | "regions"
  | "releaseTypes"
  | "crc32"
  | "sha1"
  | "isHack"
  | "availability"
  | "datGroupKey"
  | "preferredVariantName"
  | "verifiedVariantName"
  | "variantRoms"
>;

/** Gallery order on the console page: title screen first, then up to nine gameplay shots (10 total). */
export const MAX_SCREENSHOT_SLOTS = 10;
export const MAX_GAMEPLAY_SCREENSHOTS = 9;

export const SCREENSHOT_SLOTS = [
  "Menu",
  "Gameplay 1",
  "Gameplay 2",
  "Gameplay 3",
  "Gameplay 4",
  "Gameplay 5",
  "Gameplay 6",
  "Gameplay 7",
  "Gameplay 8",
  "Gameplay 9",
] as const;

/** Keeps each image in its slot (empty slots stay ""), always 10 long; undefined when all are empty. */
export function cleanScreenshots(
  list: readonly (string | null | undefined)[] | undefined,
): string[] | undefined {
  const slots = SCREENSHOT_SLOTS.map((_, i) => list?.[i]?.trim() ?? "");
  return slots.some(Boolean) ? slots : undefined;
}

/** Slot indexes that actually have an image, in gallery order. */
export function filledSlots(screenshots: readonly string[] | undefined): number[] {
  return SCREENSHOT_SLOTS.flatMap((_, i) => (screenshots?.[i] ? [i] : []));
}

export function recordPlay(games: Game[], id: string, at: string): Game[] {
  return games.map((g) => (g.id === id ? { ...g, plays: g.plays + 1, lastPlayed: at } : g));
}

export function addGamePlayTime(game: Game, deltaSeconds: number): Game {
  if (typeof deltaSeconds !== "number" || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return game;
  }
  const base =
    typeof game.playTimeSeconds === "number" &&
    Number.isFinite(game.playTimeSeconds) &&
    game.playTimeSeconds > 0
      ? game.playTimeSeconds
      : 0;
  return {
    ...game,
    playTimeSeconds: base + deltaSeconds,
  };
}

export function addPlayTimeToGames(games: Game[], id: string, deltaSeconds: number): Game[] {
  if (typeof deltaSeconds !== "number" || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return games;
  }
  return games.map((g) => (g.id === id ? addGamePlayTime(g, deltaSeconds) : g));
}

export function formatPlayTime(seconds?: number, plays?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return plays && plays > 0 ? "0 min" : "Ainda não jogado";
  }
  if (seconds < 60) {
    return "< 1 min";
  }
  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}min`;
}

export function toggleFavorite(games: Game[], id: string): Game[] {
  return games.map((g) => (g.id === id ? { ...g, favorite: !g.favorite } : g));
}

export function countBySystem(games: Game[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of games) out[g.systemId] = (out[g.systemId] ?? 0) + 1;
  return out;
}

/** Alphabetical list for a system; favorites-only when requested. */
export function gamesForSystem(games: Game[], systemId: string, onlyFavorites = false): Game[] {
  return games
    .filter((g) => g.systemId === systemId && (!onlyFavorites || g.favorite))
    .sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
}

export function hasRomFile(
  game: Pick<Game, "localRomPath" | "romPath" | "driveFileId" | "romUrl" | "availability">,
): boolean {
  if (game.availability === "missing") return false;
  return Boolean(game.localRomPath || game.romPath || game.driveFileId || game.romUrl);
}

export function hasLocalRomCopy(game: Pick<Game, "localRomPath" | "romPath">): boolean {
  return Boolean(game.localRomPath || game.romPath);
}

export function isCloudOnlyGame(
  game: Pick<Game, "localRomPath" | "romPath" | "driveFileId" | "availability">,
): boolean {
  if (game.availability === "missing") return false;
  return Boolean(game.driveFileId && !game.localRomPath && !game.romPath);
}

/** True when a path points to a real host PC filesystem location (Windows drive, UNC, or POSIX root). */
export function isPcFilesystemPath(filePath: string | undefined | null): boolean {
  if (!filePath || typeof filePath !== "string") return false;
  const trimmed = filePath.trim();
  if (!trimmed) return false;
  return /^([A-Za-z]:[\\/]|\\\\|\/)/.test(trimmed);
}

/** True when the game has a local ROM/ISO path indexed on the user's PC (no duplication in browser). */
export function isPcLocalIndexedGame(
  game: Pick<Game, "localRomPath" | "romPath" | "availability">,
): boolean {
  if (game.availability === "missing") return false;
  return isPcFilesystemPath(game.localRomPath) || isPcFilesystemPath(game.romPath);
}

/**
 * Removes local cache references from a game (and its variantRoms entries),
 * preserving its Google Drive link so it remains playable on demand.
 */
export function detachLocalCachedRom(games: readonly Game[], gameId: string): Game[] {
  return games.map((g) => {
    if (g.id !== gameId) return g;
    const nextVariants = g.variantRoms
      ? Object.fromEntries(
          Object.entries(g.variantRoms).map(([k, rec]) => {
            const nextSource: GameSource | undefined = rec.driveFileId ? "drive" : undefined;
            return [
              k,
              {
                ...rec,
                localRomPath: undefined,
                romPath: undefined,
                source: nextSource,
              },
            ];
          }),
        )
      : undefined;
    const nextSource: GameSource | undefined = g.driveFileId ? "drive" : undefined;
    return {
      ...g,
      localRomPath: undefined,
      romPath: undefined,
      source: nextSource,
      availability: g.driveFileId || g.romUrl ? "available" : g.availability,
      variantRoms: nextVariants,
    };
  });
}

export function isGameHack(game: Pick<Game, "isHack" | "verificationStatus">): boolean {
  if (game.isHack === true) return true;
  if (game.isHack === false) return false;
  return game.verificationStatus === "unverified-or-hack";
}

export interface CollectionBuildOptions {
  use1G1R?: boolean | undefined;
  preferredVariants?: Record<string, string> | undefined;
  resolveArt?:
    | ((officialName: string) => {
        coverUrl?: string | undefined;
        screenshots?: string[] | undefined;
      })
    | undefined;
}

export interface CollectionStats {
  totalOfficial: number;
  verifiedCount: number;
  availableCount: number;
}

function normalizeDatMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

export function preferredVariantStorageKey(systemId: string, groupKey: string): string {
  return `${systemId}::${groupKey}`;
}

function resolvePreferredVariantName(
  systemId: string,
  entry: DatGameEntry,
  preferredVariants?: Record<string, string>,
): string | undefined {
  if (!preferredVariants) return undefined;
  const gKey = getDatEntryGroupKey(entry);
  const direct = preferredVariants[preferredVariantStorageKey(systemId, gKey)];
  if (direct) return direct;
  const titleKey = `title:${normalizeDatMatchText(entry.baseTitle || entry.name)}`;
  return preferredVariants[preferredVariantStorageKey(systemId, titleKey)];
}

function prepareCatalogEntriesForView(
  datEntries: readonly DatGameEntry[],
  systemId: string,
  opts?: CollectionBuildOptions,
  ownedTokens?: Set<string>,
): DatGameEntry[] {
  if (datEntries.length === 0) return [];
  const use1G1R = opts?.use1G1R !== false;

  if (!use1G1R) {
    // Expand pre-grouped variants when the user explicitly disables 1G1R.
    const expanded: DatGameEntry[] = [];
    for (const entry of datEntries) {
      if (entry.variants && entry.variants.length > 0) {
        for (const v of entry.variants) {
          expanded.push({
            ...v,
            baseTitle: entry.baseTitle,
            groupKey: entry.groupKey,
          });
        }
      } else {
        expanded.push(entry);
      }
    }
    return expanded;
  }

  const alreadyGrouped = datEntries.every(
    (e) => Array.isArray(e.variants) && e.variants.length > 0,
  );
  const baseGrouped = alreadyGrouped ? [...datEntries] : apply1G1R(datEntries, ownedTokens);

  if (!opts?.preferredVariants || Object.keys(opts.preferredVariants).length === 0) {
    return baseGrouped;
  }

  return baseGrouped.map((entry) => {
    const chosen = resolvePreferredVariantName(systemId, entry, opts.preferredVariants);
    return chosen ? promoteVariantOnDatEntry(entry, chosen) : entry;
  });
}

function entryOrVariantMatchesOwned(
  entry: DatGameEntry,
  ownedSha1s: Set<string>,
  ownedCrcs: Set<string>,
  ownedOfficialNames: Set<string>,
  ownedBaseTitles: Set<string>,
): boolean {
  const candidates: DatVariantEntry[] =
    entry.variants && entry.variants.length > 0 ? entry.variants : [entry];

  for (const v of candidates) {
    if (v.sha1 && ownedSha1s.has(v.sha1)) return true;
    if (v.crc32 && ownedCrcs.has(v.crc32)) return true;
    if (
      v.roms.some((r) => (r.sha1 && ownedSha1s.has(r.sha1)) || (r.crc32 && ownedCrcs.has(r.crc32)))
    ) {
      return true;
    }
    if (ownedOfficialNames.has(v.name.toLowerCase())) return true;
  }

  if (ownedBaseTitles.has(normalizeDatMatchText(entry.baseTitle || entry.name))) return true;
  return false;
}

function findMatchingDatEntryForGame(
  game: Game,
  datEntries: readonly DatGameEntry[],
): DatGameEntry | undefined {
  if (datEntries.length === 0) return undefined;
  const gSha1 = game.sha1?.toLowerCase();
  const gCrc = game.crc32?.toLowerCase();
  const gGroup = game.datGroupKey;
  const gOfficial = game.officialName?.toLowerCase();
  const gBase = normalizeDatMatchText(game.officialName || game.title);

  for (const entry of datEntries) {
    if (gGroup && getDatEntryGroupKey(entry) === gGroup) return entry;
    const variants: DatVariantEntry[] =
      entry.variants && entry.variants.length > 0 ? entry.variants : [entry];
    for (const v of variants) {
      if (gSha1 && (v.sha1 === gSha1 || v.roms.some((r) => r.sha1 === gSha1))) return entry;
      if (gCrc && (v.crc32 === gCrc || v.roms.some((r) => r.crc32 === gCrc))) return entry;
      if (gOfficial && v.name.toLowerCase() === gOfficial) return entry;
    }
  }

  if (!gBase) return undefined;
  return datEntries.find((entry) => normalizeDatMatchText(entry.baseTitle || entry.name) === gBase);
}

export function projectGameWithPreferredVariant(
  game: Game,
  systemId: string,
  datEntries: readonly DatGameEntry[],
  opts?: CollectionBuildOptions,
): Game {
  const cleanTitle = cleanGameDisplayTitle(game.title);
  const rawHadTags = cleanTitle !== game.title;
  const fallbackOfficialName = game.officialName || (rawHadTags ? game.title : undefined);

  const matchedEntry =
    datEntries.length > 0 ? findMatchingDatEntryForGame(game, datEntries) : undefined;

  if (!matchedEntry) {
    return rawHadTags ? { ...game, title: cleanTitle, officialName: fallbackOfficialName } : game;
  }

  const chosenName =
    resolvePreferredVariantName(systemId, matchedEntry, opts?.preferredVariants) ??
    game.preferredVariantName;

  if (!chosenName) {
    const entryCleanTitle = cleanGameDisplayTitle(
      matchedEntry.baseTitle || matchedEntry.description || matchedEntry.name,
    );
    return rawHadTags || entryCleanTitle !== game.title
      ? {
          ...game,
          title: entryCleanTitle || cleanTitle,
          officialName: fallbackOfficialName ?? matchedEntry.name,
          datGroupKey: game.datGroupKey ?? getDatEntryGroupKey(matchedEntry),
        }
      : game;
  }

  const variants: DatVariantEntry[] =
    matchedEntry.variants && matchedEntry.variants.length > 0
      ? matchedEntry.variants
      : [matchedEntry];
  const variant = variants.find((v) => v.name.toLowerCase() === chosenName.toLowerCase());
  if (!variant) {
    return rawHadTags ? { ...game, title: cleanTitle, officialName: fallbackOfficialName } : game;
  }

  const art = opts?.resolveArt?.(variant.name);
  const linkedRom = game.variantRoms?.[variant.name];
  const projectedCleanTitle = cleanGameDisplayTitle(
    matchedEntry.baseTitle || variant.description || variant.name,
  );

  return {
    ...game,
    title: projectedCleanTitle,
    officialName: variant.name,
    preferredVariantName: variant.name,
    datGroupKey: getDatEntryGroupKey(matchedEntry),
    region: variant.region !== "Unknown" ? variant.region : game.region,
    regions: variant.regions.length > 0 ? [...variant.regions] : game.regions,
    releaseTypes: variant.releaseTypes ? [...variant.releaseTypes] : game.releaseTypes,
    crc32: linkedRom?.crc32 ?? variant.crc32 ?? game.crc32,
    sha1: linkedRom?.sha1 ?? variant.sha1 ?? game.sha1,
    coverUrl: game.coverUrl || art?.coverUrl,
    screenshots: mergeScreenshotSlots(game.screenshots, art?.screenshots),
  };
}

export function buildCollectionGames(
  games: readonly Game[],
  systemId: string,
  datEntries: readonly DatGameEntry[],
  opts?: CollectionBuildOptions,
): { items: Game[]; stats: CollectionStats } {
  const rawSysGames = games.filter((g) => g.systemId === systemId && g.availability !== "missing");

  const ownedTokens = new Set<string>();
  const ownedCrcs = new Set<string>();
  const ownedSha1s = new Set<string>();
  const ownedOfficialNames = new Set<string>();
  const ownedBaseTitles = new Set<string>();

  for (const g of rawSysGames) {
    if (g.crc32) {
      ownedCrcs.add(g.crc32.toLowerCase());
      ownedTokens.add(g.crc32.toLowerCase());
    }
    if (g.sha1) {
      ownedSha1s.add(g.sha1.toLowerCase());
      ownedTokens.add(g.sha1.toLowerCase());
    }
    if (g.officialName) {
      ownedOfficialNames.add(g.officialName.toLowerCase());
      ownedTokens.add(
        g.officialName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim(),
      );
    }
    if (g.variantRoms) {
      for (const vr of Object.values(g.variantRoms)) {
        if (vr.crc32) ownedCrcs.add(vr.crc32.toLowerCase());
        if (vr.sha1) ownedSha1s.add(vr.sha1.toLowerCase());
        ownedOfficialNames.add(vr.variantName.toLowerCase());
      }
    }
    const base = normalizeDatMatchText(g.officialName || g.title);
    if (base) ownedBaseTitles.add(base);
  }

  const catalogEntries = prepareCatalogEntriesForView(datEntries, systemId, opts, ownedTokens);
  const sysGames = rawSysGames.map((g) =>
    projectGameWithPreferredVariant(g, systemId, catalogEntries, opts),
  );

  const missingItems: Game[] = [];
  const usedVirtualIds = new Set<string>();

  for (let i = 0; i < catalogEntries.length; i += 1) {
    const entry = catalogEntries[i]!;
    if (
      entryOrVariantMatchesOwned(entry, ownedSha1s, ownedCrcs, ownedOfficialNames, ownedBaseTitles)
    ) {
      continue;
    }

    const hashKey = entry.crc32 || entry.sha1 || String(i);
    let virtualId = `dat-missing-${systemId}-${hashKey}`;
    if (usedVirtualIds.has(virtualId)) {
      virtualId = `${virtualId}-${i}`;
    }
    usedVirtualIds.add(virtualId);

    const art = opts?.resolveArt?.(entry.name);
    const parsedYear = entry.year && /^\d{4}$/.test(entry.year) ? Number(entry.year) : undefined;
    const cleanTitle = cleanGameDisplayTitle(entry.baseTitle || entry.description || entry.name);

    missingItems.push({
      id: virtualId,
      systemId,
      title: cleanTitle,
      officialName: entry.name,
      datGroupKey: getDatEntryGroupKey(entry),
      preferredVariantName: entry.name,
      region: entry.region !== "Unknown" ? entry.region : undefined,
      regions: entry.regions.length > 0 ? [...entry.regions] : undefined,
      releaseTypes: entry.releaseTypes ? [...entry.releaseTypes] : undefined,
      crc32: entry.crc32,
      sha1: entry.sha1,
      year: parsedYear,
      coverUrl: art?.coverUrl,
      screenshots: art?.screenshots,
      availability: "missing",
      favorite: false,
      plays: 0,
      addedAt: "",
    });
  }

  const items = [...sysGames, ...missingItems].sort((a, b) =>
    a.title.localeCompare(b.title, "pt-BR"),
  );

  const verifiedCount = sysGames.filter((g) => g.verificationStatus === "verified").length;
  const availableCount = sysGames.length;
  const totalOfficial =
    catalogEntries.length > 0 ? Math.max(catalogEntries.length, verifiedCount) : availableCount;

  return {
    items,
    stats: { totalOfficial, verifiedCount, availableCount },
  };
}

export function filterSystemGames(
  games: readonly Game[],
  systemId: string,
  filter: LibraryFilter,
  datEntries: readonly DatGameEntry[] = [],
  opts?: CollectionBuildOptions,
): { items: Game[]; stats: CollectionStats } {
  const rawSysGames = games.filter((g) => g.systemId === systemId && g.availability !== "missing");
  const verifiedCount = rawSysGames.filter((g) => g.verificationStatus === "verified").length;
  const availableCount = rawSysGames.length;

  if (filter === "collection") {
    return buildCollectionGames(games, systemId, datEntries, opts);
  }

  const use1G1R = opts?.use1G1R !== false;
  const catalogCount =
    datEntries.length === 0
      ? 0
      : !use1G1R
        ? datEntries.reduce((acc, e) => acc + (e.variants?.length || 1), 0)
        : datEntries.every((e) => Array.isArray(e.variants) && e.variants.length > 0)
          ? datEntries.length
          : apply1G1R(datEntries).length;

  const stats: CollectionStats = {
    totalOfficial: catalogCount > 0 ? Math.max(catalogCount, verifiedCount) : availableCount,
    verifiedCount,
    availableCount,
  };

  const sysGames = rawSysGames.map((g) =>
    projectGameWithPreferredVariant(g, systemId, datEntries, opts),
  );

  let filtered: Game[];
  if (filter === "favorites") {
    filtered = sysGames.filter((g) => g.favorite);
  } else if (filter === "hacks") {
    filtered = sysGames.filter((g) => isGameHack(g));
  } else {
    // "available" (default): ready-to-play games / sample demos, excluding missing .dat catalog items
    filtered = sysGames;
  }

  return {
    items: [...filtered].sort((a, b) => a.title.localeCompare(b.title, "pt-BR")),
    stats,
  };
}

export function searchGames(games: readonly Game[], query: string): Game[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...games];
  return games.filter(
    (g) =>
      g.title.toLowerCase().includes(trimmed) ||
      (g.officialName?.toLowerCase().includes(trimmed) ?? false) ||
      (g.preferredVariantName?.toLowerCase().includes(trimmed) ?? false) ||
      (g.verifiedVariantName?.toLowerCase().includes(trimmed) ?? false) ||
      (g.romFileName?.toLowerCase().includes(trimmed) ?? false) ||
      (g.region?.toLowerCase().includes(trimmed) ?? false) ||
      (g.regions?.some((r) => r.toLowerCase().includes(trimmed)) ?? false) ||
      (g.genre?.toLowerCase().includes(trimmed) ?? false) ||
      (g.crc32?.toLowerCase().includes(trimmed) ?? false) ||
      (g.sha1?.toLowerCase().includes(trimmed) ?? false),
  );
}

export type RegionReleaseFilterId =
  "all" | "USA" | "Europe" | "Japan" | "Brazil" | "World" | "Proto" | "Beta/Demo" | "Unl/Outros";

export const REGION_RELEASE_FILTERS: readonly { id: RegionReleaseFilterId; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "USA", label: "USA" },
  { id: "Europe", label: "Europe" },
  { id: "Japan", label: "Japan" },
  { id: "Brazil", label: "Brazil" },
  { id: "World", label: "World" },
  { id: "Proto", label: "Proto" },
  { id: "Beta/Demo", label: "Beta/Demo" },
  { id: "Unl/Outros", label: "Unl/Outros" },
];

const CORE_REGIONS = new Set(["USA", "Europe", "Japan", "Brazil", "World"]);

type FilterableItem =
  | Pick<Game, "title" | "officialName" | "romFileName" | "region" | "regions" | "releaseTypes">
  | Pick<DatGameEntry, "name" | "description" | "region" | "regions" | "releaseTypes">;

export function resolveRegionsAndReleaseTypes(item: FilterableItem): {
  regions: string[];
  releaseTypes: ReleaseType[];
} {
  const label =
    "title" in item
      ? item.officialName || item.title || item.romFileName || ""
      : item.description || item.name || "";
  const inferred = inferRegionAndRevision(label);

  let regions: string[];
  if (item.regions && item.regions.length > 0) {
    regions = item.regions;
  } else if (inferred.regions.length > 0) {
    regions = inferred.regions;
  } else if (item.region && item.region !== "Unknown") {
    regions = item.region
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    regions = [];
  }

  const releaseTypes =
    item.releaseTypes && item.releaseTypes.length > 0 ? item.releaseTypes : inferred.releaseTypes;

  return { regions, releaseTypes };
}

export function matchesRegionReleaseFilter(
  item: FilterableItem,
  filterId: RegionReleaseFilterId,
): boolean {
  if (filterId === "all") return true;
  const { regions, releaseTypes } = resolveRegionsAndReleaseTypes(item);

  switch (filterId) {
    case "USA":
    case "Europe":
    case "Japan":
    case "Brazil":
    case "World":
      return regions.includes(filterId);
    case "Proto":
      return releaseTypes.includes("Proto");
    case "Beta/Demo":
      return releaseTypes.includes("Beta") || releaseTypes.includes("Demo");
    case "Unl/Outros":
      return (
        releaseTypes.includes("Unl") ||
        regions.length === 0 ||
        regions.some((r) => !CORE_REGIONS.has(r))
      );
  }
}

export function countByRegionReleaseFilter(
  items: readonly FilterableItem[],
): Record<RegionReleaseFilterId, number> {
  const counts: Record<RegionReleaseFilterId, number> = {
    all: items.length,
    USA: 0,
    Europe: 0,
    Japan: 0,
    Brazil: 0,
    World: 0,
    Proto: 0,
    "Beta/Demo": 0,
    "Unl/Outros": 0,
  };

  for (const item of items) {
    const { regions, releaseTypes } = resolveRegionsAndReleaseTypes(item);
    if (regions.includes("USA")) counts.USA += 1;
    if (regions.includes("Europe")) counts.Europe += 1;
    if (regions.includes("Japan")) counts.Japan += 1;
    if (regions.includes("Brazil")) counts.Brazil += 1;
    if (regions.includes("World")) counts.World += 1;
    if (releaseTypes.includes("Proto")) counts.Proto += 1;
    if (releaseTypes.includes("Beta") || releaseTypes.includes("Demo")) counts["Beta/Demo"] += 1;
    if (
      releaseTypes.includes("Unl") ||
      regions.length === 0 ||
      regions.some((r) => !CORE_REGIONS.has(r))
    ) {
      counts["Unl/Outros"] += 1;
    }
  }

  return counts;
}

export function filterGamesByRegionOrType(
  games: readonly Game[],
  filterId: RegionReleaseFilterId,
): Game[] {
  if (filterId === "all") return [...games];
  return games.filter((g) => matchesRegionReleaseFilter(g, filterId));
}

export interface CombinedGameFilterOptions extends CollectionBuildOptions {
  tab: LibraryFilter;
  regionFilter?: RegionReleaseFilterId | undefined;
  searchQuery?: string | undefined;
  datEntries?: readonly DatGameEntry[] | undefined;
}

export function filterGamesCombined(
  games: readonly Game[],
  systemId: string,
  opts: CombinedGameFilterOptions,
): {
  items: Game[];
  stats: CollectionStats;
  regionCounts: Record<RegionReleaseFilterId, number>;
} {
  const { items: byTab, stats } = filterSystemGames(
    games,
    systemId,
    opts.tab,
    opts.datEntries ?? [],
    {
      use1G1R: opts.use1G1R,
      preferredVariants: opts.preferredVariants,
      resolveArt: opts.resolveArt,
    },
  );
  const regionCounts = countByRegionReleaseFilter(byTab);
  const byRegion = filterGamesByRegionOrType(byTab, opts.regionFilter ?? "all");
  const items = searchGames(byRegion, opts.searchQuery ?? "");
  return { items, stats, regionCounts };
}

export type DatImportRegionKey = "USA" | "Europe" | "Japan" | "Brazil" | "World" | "Other";
export type DatImportReleaseTypeKey = "Retail" | "Proto" | "Beta/Demo" | "Unl";

export interface DatImportFilterSelection {
  regions: DatImportRegionKey[];
  releaseTypes: DatImportReleaseTypeKey[];
  arcadeOnlyParents?: boolean | undefined;
  arcadeHideBiosAndDevices?: boolean | undefined;
}

export const DAT_IMPORT_REGION_KEYS: readonly DatImportRegionKey[] = [
  "USA",
  "Europe",
  "Japan",
  "Brazil",
  "World",
  "Other",
];

export const DAT_IMPORT_RELEASE_TYPE_KEYS: readonly DatImportReleaseTypeKey[] = [
  "Retail",
  "Proto",
  "Beta/Demo",
  "Unl",
];

export const DEFAULT_DAT_IMPORT_SELECTION: DatImportFilterSelection = {
  regions: [...DAT_IMPORT_REGION_KEYS],
  releaseTypes: [...DAT_IMPORT_RELEASE_TYPE_KEYS],
  arcadeOnlyParents: false,
  arcadeHideBiosAndDevices: false,
};

export interface DatImportSummaryCounts {
  total: number;
  buckets: Record<RegionReleaseFilterId, number>;
  importRegions: Record<DatImportRegionKey, number>;
  importReleaseTypes: Record<DatImportReleaseTypeKey, number>;
  arcade: {
    parents: number;
    clones: number;
    biosOrDevices: number;
    hasArcadeFlags: boolean;
  };
}

function entryImportRegionKeys(entry: DatGameEntry): DatImportRegionKey[] {
  const { regions } = resolveRegionsAndReleaseTypes(entry);
  if (regions.length === 0) return ["Other"];
  const out = new Set<DatImportRegionKey>();
  for (const r of regions) {
    if (r === "USA" || r === "Europe" || r === "Japan" || r === "Brazil" || r === "World") {
      out.add(r);
    } else {
      out.add("Other");
    }
  }
  return [...out];
}

function entryImportReleaseTypeKeys(entry: DatGameEntry): DatImportReleaseTypeKey[] {
  const { releaseTypes } = resolveRegionsAndReleaseTypes(entry);
  const out = new Set<DatImportReleaseTypeKey>();
  for (const t of releaseTypes) {
    if (t === "Beta" || t === "Demo") out.add("Beta/Demo");
    else if (t === "Proto") out.add("Proto");
    else if (t === "Unl") out.add("Unl");
    else out.add("Retail");
  }
  return out.size > 0 ? [...out] : ["Retail"];
}

export function summarizeDatForImportFilter(
  entries: readonly DatGameEntry[],
): DatImportSummaryCounts {
  const buckets = countByRegionReleaseFilter(entries);
  const importRegions: Record<DatImportRegionKey, number> = {
    USA: 0,
    Europe: 0,
    Japan: 0,
    Brazil: 0,
    World: 0,
    Other: 0,
  };
  const importReleaseTypes: Record<DatImportReleaseTypeKey, number> = {
    Retail: 0,
    Proto: 0,
    "Beta/Demo": 0,
    Unl: 0,
  };
  const arcade = {
    parents: 0,
    clones: 0,
    biosOrDevices: 0,
    hasArcadeFlags: false,
  };

  for (const entry of entries) {
    for (const r of entryImportRegionKeys(entry)) {
      importRegions[r] += 1;
    }
    for (const t of entryImportReleaseTypeKeys(entry)) {
      importReleaseTypes[t] += 1;
    }

    const isClone = Boolean(entry.isClone ?? entry.cloneOf);
    const isBiosOrDev = Boolean(entry.isBios || entry.isDevice || entry.isMechanical);
    if (isClone) arcade.clones += 1;
    else arcade.parents += 1;
    if (isBiosOrDev) arcade.biosOrDevices += 1;
    if (isClone || isBiosOrDev) arcade.hasArcadeFlags = true;
  }

  return {
    total: entries.length,
    buckets,
    importRegions,
    importReleaseTypes,
    arcade,
  };
}

export function filterDatEntriesForImport(
  entries: readonly DatGameEntry[],
  selection: DatImportFilterSelection,
): DatGameEntry[] {
  const regionSet = new Set(selection.regions);
  const typeSet = new Set(selection.releaseTypes);
  if (regionSet.size === 0 || typeSet.size === 0) return [];

  const onlyParents = Boolean(selection.arcadeOnlyParents);
  const hideBios = Boolean(selection.arcadeHideBiosAndDevices);

  return entries.filter((entry) => {
    if (onlyParents && (entry.isClone || entry.cloneOf)) return false;
    if (hideBios && (entry.isBios || entry.isDevice || entry.isMechanical)) return false;
    const rKeys = entryImportRegionKeys(entry);
    const tKeys = entryImportReleaseTypeKeys(entry);
    return rKeys.some((r) => regionSet.has(r)) && tKeys.some((t) => typeSet.has(t));
  });
}

export function fileBaseName(filePath: string | undefined): string {
  if (!filePath) return "";
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function cleanDraft(draft: GameDraft): GameDraft {
  const title = draft.title.trim();
  if (!title) throw new Error("O jogo precisa de um nome.");
  const year = draft.year && Number.isFinite(draft.year) ? Math.round(draft.year) : undefined;
  const localRomPath = draft.localRomPath?.trim() || draft.romPath?.trim() || undefined;
  const romFileName =
    draft.romFileName?.trim() ||
    (localRomPath ? fileBaseName(localRomPath) : undefined) ||
    undefined;
  const rawSize = draft.fileSize ?? draft.romSizeBytes;
  const fileSize =
    rawSize !== undefined && Number.isFinite(rawSize)
      ? Math.max(0, Math.round(rawSize))
      : undefined;
  const driveFileId = draft.driveFileId?.trim() || undefined;
  const source: GameSource | undefined =
    draft.source ??
    (localRomPath && driveFileId
      ? "both"
      : driveFileId
        ? "drive"
        : localRomPath
          ? "local"
          : undefined);

  return {
    title,
    year,
    genre: draft.genre?.trim() || undefined,
    synopsis: draft.synopsis?.trim() || undefined,
    developer: draft.developer?.trim() || undefined,
    publisher: draft.publisher?.trim() || undefined,
    players: draft.players?.trim() || undefined,
    jeuid: draft.jeuid?.trim() || undefined,
    igdbId: draft.igdbId?.trim() || undefined,
    tgdbId: draft.tgdbId?.trim() || undefined,
    wikipediaTitle: draft.wikipediaTitle?.trim() || undefined,
    enrichedSources:
      draft.enrichedSources && draft.enrichedSources.length > 0
        ? [...new Set(draft.enrichedSources.map((s) => s.trim()).filter(Boolean))]
        : undefined,
    attemptedSources:
      draft.attemptedSources && draft.attemptedSources.length > 0
        ? [...new Set(draft.attemptedSources.map((s) => s.trim()).filter(Boolean))]
        : undefined,
    enrichedAt: draft.enrichedAt?.trim() || undefined,
    coverUrl: draft.coverUrl?.trim() || undefined,
    mediaUrl: draft.mediaUrl?.trim() || undefined,
    screenshots: cleanScreenshots(draft.screenshots),
    romPath: draft.romPath?.trim() || localRomPath,
    romUrl: draft.romUrl?.trim() || undefined,
    romSizeBytes: fileSize,
    source,
    romFileName,
    localRomPath,
    driveFileId,
    driveMd5: draft.driveMd5?.trim().toLowerCase() || undefined,
    fileSize,
    saveSyncStatus: draft.saveSyncStatus,
    verificationStatus: draft.verificationStatus,
    verifiedSource: draft.verifiedSource,
    officialName: draft.officialName?.trim() || undefined,
    region: draft.region?.trim() || undefined,
    regions:
      draft.regions && draft.regions.length > 0
        ? [...new Set(draft.regions.map((r) => r.trim()).filter(Boolean))]
        : undefined,
    releaseTypes:
      draft.releaseTypes && draft.releaseTypes.length > 0 ? [...draft.releaseTypes] : undefined,
    crc32: draft.crc32?.trim().toLowerCase() || undefined,
    sha1: draft.sha1?.trim().toLowerCase() || undefined,
    isHack: draft.isHack,
    availability:
      draft.availability ?? (localRomPath || driveFileId || draft.romUrl ? "available" : undefined),
    datGroupKey: draft.datGroupKey,
    preferredVariantName: draft.preferredVariantName,
    verifiedVariantName: draft.verifiedVariantName,
    variantRoms: draft.variantRoms,
  };
}

/**
 * Gives sample games saved before images existed their cover and screenshots.
 * Only fills fields that were never set (or still point at a retired image
 * host given in `stalePrefix`), so the user's own images stay.
 */
export function addSeedArt(games: Game[], seeds: Game[], stalePrefix?: string): Game[] {
  const byId = new Map(seeds.map((s) => [s.id, s]));
  const stale = (v: string | undefined) => Boolean(stalePrefix && v?.startsWith(stalePrefix));
  return games.map((g) => {
    const seed = byId.get(g.id);
    if (!seed) return g;
    const oldShots = g.screenshots?.some((u) => stale(u));
    return {
      ...g,
      coverUrl: g.coverUrl && !stale(g.coverUrl) ? g.coverUrl : seed.coverUrl,
      mediaUrl: g.mediaUrl && !stale(g.mediaUrl) ? g.mediaUrl : seed.mediaUrl,
      screenshots: g.screenshots && !oldShots ? g.screenshots : seed.screenshots,
    };
  });
}

/**
 * Deduplicates games by `id` while merging user stats, art, and ROM/Drive metadata
 * so duplicate keys can never enter React lists or localStorage.
 */
export function dedupeGamesById(games: readonly Game[]): Game[] {
  const byId = new Map<string, number>();
  const out: Game[] = [];

  for (const g of games) {
    const existingIdx = byId.get(g.id);
    if (existingIdx === undefined) {
      byId.set(g.id, out.length);
      out.push(g);
      continue;
    }

    const a = out[existingIdx]!;
    const localRomPath = a.localRomPath ?? g.localRomPath;
    const romPath = a.romPath ?? g.romPath ?? localRomPath;
    const driveFileId = a.driveFileId ?? g.driveFileId;
    const source: GameSource | undefined =
      localRomPath && driveFileId
        ? "both"
        : driveFileId
          ? "drive"
          : localRomPath
            ? "local"
            : (a.source ?? g.source);
    const lastPlayed =
      a.lastPlayed && g.lastPlayed
        ? a.lastPlayed >= g.lastPlayed
          ? a.lastPlayed
          : g.lastPlayed
        : (a.lastPlayed ?? g.lastPlayed);

    out[existingIdx] = {
      ...a,
      year: a.year ?? g.year,
      genre: a.genre ?? g.genre,
      coverUrl: a.coverUrl ?? g.coverUrl,
      mediaUrl: a.mediaUrl ?? g.mediaUrl,
      screenshots: a.screenshots ?? g.screenshots,
      romPath,
      localRomPath,
      romFileName: a.romFileName ?? g.romFileName,
      driveFileId,
      driveMd5: a.driveMd5 ?? g.driveMd5,
      romUrl: a.romUrl ?? g.romUrl,
      fileSize: a.fileSize ?? g.fileSize,
      romSizeBytes: a.romSizeBytes ?? g.romSizeBytes,
      source,
      saveSyncStatus: a.saveSyncStatus ?? g.saveSyncStatus,
      verificationStatus: a.verificationStatus ?? g.verificationStatus,
      verifiedSource: a.verifiedSource ?? g.verifiedSource,
      officialName: a.officialName ?? g.officialName,
      region: a.region ?? g.region,
      regions: a.regions ?? g.regions,
      releaseTypes: a.releaseTypes ?? g.releaseTypes,
      crc32: a.crc32 ?? g.crc32,
      sha1: a.sha1 ?? g.sha1,
      isHack: a.isHack ?? g.isHack,
      availability: a.availability ?? g.availability,
      enrichedSources:
        a.enrichedSources || g.enrichedSources
          ? [...new Set([...(a.enrichedSources ?? []), ...(g.enrichedSources ?? [])])]
          : undefined,
      attemptedSources:
        a.attemptedSources || g.attemptedSources
          ? [...new Set([...(a.attemptedSources ?? []), ...(g.attemptedSources ?? [])])]
          : undefined,
      favorite: a.favorite || g.favorite,
      plays: Math.max(a.plays, g.plays),
      playTimeSeconds: (() => {
        const best = Math.max(a.playTimeSeconds ?? 0, g.playTimeSeconds ?? 0);
        return best > 0 ? best : undefined;
      })(),
      speedrun: mergeGameSpeedrunData(a.speedrun, g.speedrun),
      lastPlayed,
    };
  }

  return out;
}

/**
 * Adds sample games for consoles that never received them (e.g. newly added
 * consoles), without touching consoles already seeded — so samples the user
 * deleted never come back.
 */
export function addMissingSeeds(
  games: Game[],
  seeds: Game[],
  seededSystems: string[],
): { games: Game[]; seededSystems: string[] } {
  const done = new Set(seededSystems);
  const existingIds = new Set(games.map((g) => g.id));
  const fresh = seeds.filter((s) => !done.has(s.systemId) && !existingIds.has(s.id));
  for (const s of seeds) done.add(s.systemId);
  const nextGames = dedupeGamesById(fresh.length ? [...games, ...fresh] : games);
  return { games: nextGames, seededSystems: [...done] };
}

export interface DriveRomEntry {
  systemId: string;
  driveFileId: string;
  fileName: string;
  sizeBytes: number;
  md5Checksum?: string | undefined;
  modifiedTime?: string | undefined;
}

export function titleFromRomFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, "");
  const withoutTags = withoutExt
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return withoutTags || withoutExt.trim() || fileName;
}

function normalizeMatchKey(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function saveFileNameForGame(game: Pick<Game, "id" | "title" | "romFileName">): string {
  const base = game.romFileName
    ? game.romFileName.replace(/\.[^.]+$/, "")
    : game.title
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "") || game.id;
  return `${base}.sav`;
}

export function saveStateFileNameForGame(game: Pick<Game, "id" | "title" | "romFileName">): string {
  return saveFileNameForGame(game).replace(/\.sav$/i, ".state");
}

/**
 * Migrates legacy `neogeo` entries to `neogeo-aes` and moves legacy `neogeo-mvs`
 * user entries into the unified `arcade` platform.
 */
export function migrateLegacySystems(
  games: readonly Game[],
  seededSystems: readonly string[],
): { games: Game[]; seededSystems: string[] } {
  const nextGames: Game[] = [];
  const existingKeys = new Set(
    games
      .filter((g) => g.systemId !== "neogeo" && g.systemId !== "neogeo-mvs")
      .map((g) => `${g.systemId}::${normalizeMatchKey(g.romFileName || g.title)}`),
  );
  let sawLegacyNeoGeoSeed = false;

  for (const g of games) {
    if (g.systemId === "neogeo") {
      const isSeed = g.id.startsWith("seed-neogeo-");
      if (isSeed) sawLegacyNeoGeoSeed = true;
      const aesId = isSeed ? g.id.replace("seed-neogeo-", "seed-neogeo-aes-") : g.id;
      const key = normalizeMatchKey(g.romFileName || g.title);
      if (!nextGames.some((x) => x.id === aesId)) {
        nextGames.push({ ...g, id: aesId, systemId: "neogeo-aes" });
        existingKeys.add(`neogeo-aes::${key}`);
      }
      continue;
    }

    if (g.systemId === "neogeo-mvs") {
      const isSeed = g.id.startsWith("seed-neogeo-mvs-");
      const hasRom = Boolean(g.localRomPath || g.romPath || g.driveFileId || g.romUrl);
      const hasProgress = g.favorite || g.plays > 0;
      if (isSeed && !hasRom && !hasProgress) {
        // Retire old unplayed MVS sample entries in favor of unified Arcade seeds.
        continue;
      }
      const key = normalizeMatchKey(g.romFileName || g.title);
      if (!existingKeys.has(`arcade::${key}`)) {
        nextGames.push({
          ...g,
          id: isSeed ? `migrated-${g.id}` : g.id,
          systemId: "arcade",
        });
        existingKeys.add(`arcade::${key}`);
      }
      continue;
    }

    nextGames.push(g);
  }

  const nextSeeded = new Set(seededSystems);
  if (nextSeeded.has("neogeo") || sawLegacyNeoGeoSeed) {
    nextSeeded.delete("neogeo");
    nextSeeded.add("neogeo-aes");
  }
  nextSeeded.delete("neogeo-mvs");

  return { games: dedupeGamesById(nextGames), seededSystems: [...nextSeeded] };
}

/**
 * Mirrors a ROM attached to a shared-folder console (e.g. Neo Geo AES <-> MVS)
 * into its sibling variants without overwriting per-variant favorite/plays/saves.
 */
export function syncSharedRomWithSiblings(
  games: readonly Game[],
  sourceGame: Game,
  siblingSystemIds: readonly string[],
): Game[] {
  if (siblingSystemIds.length === 0) return [...games];
  const hasRom = Boolean(
    sourceGame.localRomPath || sourceGame.romPath || sourceGame.driveFileId || sourceGame.romUrl,
  );
  if (!hasRom) return [...games];

  const next = games.map((g) => ({ ...g }));
  const srcFile =
    sourceGame.romFileName || fileBaseName(sourceGame.localRomPath ?? sourceGame.romPath);
  const srcFileKey = srcFile ? normalizeMatchKey(srcFile) : "";
  const srcTitleKey = normalizeMatchKey(sourceGame.title);

  for (const sibId of siblingSystemIds) {
    const matchIdx = next.findIndex((g) => {
      if (g.systemId !== sibId) return false;
      if (sourceGame.driveFileId && g.driveFileId === sourceGame.driveFileId) return true;
      const sibFile = g.romFileName || fileBaseName(g.localRomPath ?? g.romPath);
      if (srcFileKey && sibFile && normalizeMatchKey(sibFile) === srcFileKey) return true;
      if (srcTitleKey && normalizeMatchKey(g.title) === srcTitleKey) return true;
      return false;
    });

    if (matchIdx >= 0) {
      const existing = next[matchIdx]!;
      const localPath = sourceGame.localRomPath ?? existing.localRomPath;
      const romPath = sourceGame.romPath ?? existing.romPath ?? localPath;
      const driveId = sourceGame.driveFileId ?? existing.driveFileId;
      const nextSource: GameSource | undefined =
        localPath && driveId ? "both" : driveId ? "drive" : localPath ? "local" : existing.source;

      next[matchIdx] = {
        ...existing,
        romPath,
        localRomPath: localPath,
        romFileName: sourceGame.romFileName ?? existing.romFileName,
        driveFileId: driveId,
        romUrl: sourceGame.romUrl ?? existing.romUrl,
        fileSize: sourceGame.fileSize ?? existing.fileSize,
        romSizeBytes: sourceGame.romSizeBytes ?? existing.romSizeBytes,
        source: nextSource,
      };
    } else {
      next.push({
        id: `${sourceGame.id}-${sibId}`,
        systemId: sibId,
        title: sourceGame.title,
        year: sourceGame.year,
        genre: sourceGame.genre,
        coverUrl: sourceGame.coverUrl,
        mediaUrl: sourceGame.mediaUrl,
        screenshots: sourceGame.screenshots,
        romPath: sourceGame.romPath,
        localRomPath: sourceGame.localRomPath,
        romFileName: sourceGame.romFileName,
        driveFileId: sourceGame.driveFileId,
        romUrl: sourceGame.romUrl,
        fileSize: sourceGame.fileSize,
        romSizeBytes: sourceGame.romSizeBytes,
        source: sourceGame.source,
        region: sourceGame.region,
        regions: sourceGame.regions,
        releaseTypes: sourceGame.releaseTypes,
        favorite: false,
        plays: 0,
        addedAt: sourceGame.addedAt,
      });
    }
  }

  return dedupeGamesById(next);
}

export interface DriveMergeOptions {
  isCompatibleFile?: ((fileName: string, systemId: string) => boolean) | undefined;
  datEntriesBySystem?: Record<string, readonly DatGameEntry[]> | undefined;
  resolveArt?:
    | ((
        systemId: string,
        officialName: string,
      ) => {
        coverUrl?: string | undefined;
        screenshots?: string[] | undefined;
      })
    | undefined;
}

function findMatchingDatEntryForDriveFile(
  entryTitle: string,
  entryRegions: readonly string[],
  datEntries: readonly DatGameEntry[] | undefined,
): { entry: DatGameEntry; variant: DatVariantEntry } | null {
  if (!datEntries || datEntries.length === 0) return null;
  const targetKey = normalizeDatMatchText(entryTitle);
  if (!targetKey) return null;

  let fallback: { entry: DatGameEntry; variant: DatVariantEntry } | null = null;
  for (const datEntry of datEntries) {
    const entryBaseKey = normalizeDatMatchText(
      datEntry.baseTitle || datEntry.description || datEntry.name,
    );
    if (entryBaseKey !== targetKey) continue;

    const variants =
      datEntry.variants && datEntry.variants.length > 0 ? datEntry.variants : [datEntry];
    for (const v of variants) {
      if (entryRegions.length > 0 && v.regions.some((r) => entryRegions.includes(r))) {
        return { entry: datEntry, variant: v };
      }
      if (!fallback) {
        fallback = { entry: datEntry, variant: v };
      }
    }
  }
  return fallback;
}

/**
 * Merges ROM/ISO files indexed in Google Drive (/SAUDADES/roms/<folderId>/) into the
 * library using metadata only (zero auto-download of ROM binaries).
 */
export function mergeDriveRomsIntoLibrary(
  games: Game[],
  driveRoms: readonly DriveRomEntry[],
  nowIso: string,
  createId: (entry: DriveRomEntry, idx: number) => string = (entry) =>
    `drive-${entry.systemId}-${entry.driveFileId}`,
  resolveSystemIdsForFolder: (folderId: string) => readonly string[] = (folderId) => [folderId],
  opts?: DriveMergeOptions,
): { games: Game[]; addedCount: number; updatedCount: number } {
  const next = games.map((g) => ({ ...g }));
  let addedCount = 0;
  let updatedCount = 0;

  driveRoms.forEach((entry, idx) => {
    const targetSystems = resolveSystemIdsForFolder(entry.systemId);
    const systemsToMerge = targetSystems.length > 0 ? targetSystems : [entry.systemId];
    const entryFileKey = normalizeMatchKey(entry.fileName);
    const entryTitle = cleanGameDisplayTitle(titleFromRomFileName(entry.fileName));
    const entryTitleKey = normalizeMatchKey(entryTitle);
    const inferred = inferRegionAndRevision(entry.fileName);
    const entryRegion = inferred.regions.length > 0 ? inferred.regions.join(", ") : undefined;
    const md5Lower = entry.md5Checksum?.trim().toLowerCase() || undefined;

    for (const targetSystemId of systemsToMerge) {
      if (opts?.isCompatibleFile && !opts.isCompatibleFile(entry.fileName, targetSystemId)) {
        continue;
      }

      const datMatch = findMatchingDatEntryForDriveFile(
        entryTitle,
        inferred.regions,
        opts?.datEntriesBySystem?.[targetSystemId],
      );
      const matchedVariant = datMatch?.variant;
      const officialName = matchedVariant?.name;
      const datGroupKey = datMatch ? getDatEntryGroupKey(datMatch.entry) : undefined;
      const parsedYear =
        matchedVariant?.year && /^\d{4}$/.test(matchedVariant.year)
          ? Number(matchedVariant.year)
          : undefined;
      const art =
        opts?.resolveArt && officialName
          ? opts.resolveArt(targetSystemId, officialName)
          : opts?.resolveArt
            ? opts.resolveArt(targetSystemId, entryTitle)
            : undefined;

      const scopedEntry: DriveRomEntry = { ...entry, systemId: targetSystemId };
      const existingIdx = next.findIndex((g) => {
        if (g.systemId !== targetSystemId) return false;
        if (g.driveFileId && g.driveFileId === entry.driveFileId) return true;
        const knownFile = g.romFileName || fileBaseName(g.localRomPath ?? g.romPath);
        if (knownFile && normalizeMatchKey(knownFile) === entryFileKey) return true;
        const gTitleKey = normalizeMatchKey(cleanGameDisplayTitle(g.officialName || g.title));
        if (entryTitleKey && gTitleKey === entryTitleKey) {
          if (
            inferred.regions.length > 0 &&
            g.regions &&
            g.regions.length > 0 &&
            !g.regions.some((r) => inferred.regions.includes(r))
          ) {
            return false;
          }
          return true;
        }
        return false;
      });

      if (existingIdx >= 0) {
        const existing = next[existingIdx]!;
        const hasLocal = Boolean(existing.localRomPath || existing.romPath);
        const nextSource: GameSource = hasLocal ? "both" : "drive";
        const changed =
          existing.driveFileId !== entry.driveFileId ||
          existing.source !== nextSource ||
          existing.availability !== "available" ||
          (md5Lower !== undefined && existing.driveMd5 !== md5Lower) ||
          !existing.romFileName ||
          !existing.fileSize ||
          (!existing.officialName && Boolean(officialName)) ||
          (!existing.coverUrl && Boolean(art?.coverUrl));

        if (changed) {
          next[existingIdx] = {
            ...existing,
            source: nextSource,
            availability: "available",
            driveFileId: entry.driveFileId,
            driveMd5: existing.driveMd5 ?? md5Lower,
            romFileName: existing.romFileName ?? entry.fileName,
            fileSize: existing.fileSize ?? entry.sizeBytes,
            romSizeBytes: existing.romSizeBytes ?? entry.sizeBytes,
            officialName: existing.officialName ?? officialName,
            datGroupKey: existing.datGroupKey ?? datGroupKey,
            region:
              existing.region ??
              (matchedVariant && matchedVariant.region !== "Unknown"
                ? matchedVariant.region
                : entryRegion),
            regions:
              existing.regions ??
              (matchedVariant && matchedVariant.regions.length > 0
                ? [...matchedVariant.regions]
                : inferred.regions.length > 0
                  ? [...inferred.regions]
                  : undefined),
            releaseTypes:
              existing.releaseTypes ??
              (matchedVariant?.releaseTypes
                ? [...matchedVariant.releaseTypes]
                : inferred.releaseTypes.length > 0
                  ? [...inferred.releaseTypes]
                  : undefined),
            year: existing.year ?? parsedYear,
            coverUrl: existing.coverUrl || art?.coverUrl,
            screenshots: existing.screenshots?.some(Boolean)
              ? existing.screenshots
              : art?.screenshots,
          };
          updatedCount += 1;
        }
        continue;
      }

      next.push({
        id: createId(scopedEntry, idx),
        systemId: targetSystemId,
        title: entryTitle,
        officialName,
        datGroupKey,
        region:
          matchedVariant && matchedVariant.region !== "Unknown"
            ? matchedVariant.region
            : entryRegion,
        regions:
          matchedVariant && matchedVariant.regions.length > 0
            ? [...matchedVariant.regions]
            : inferred.regions.length > 0
              ? [...inferred.regions]
              : undefined,
        releaseTypes: matchedVariant?.releaseTypes
          ? [...matchedVariant.releaseTypes]
          : inferred.releaseTypes.length > 0
            ? [...inferred.releaseTypes]
            : undefined,
        year: parsedYear,
        coverUrl: art?.coverUrl,
        screenshots: art?.screenshots,
        source: "drive",
        availability: "available",
        romFileName: entry.fileName,
        driveFileId: entry.driveFileId,
        driveMd5: md5Lower,
        fileSize: entry.sizeBytes,
        romSizeBytes: entry.sizeBytes,
        saveSyncStatus: "synced",
        favorite: false,
        plays: 0,
        addedAt: entry.modifiedTime ?? nowIso,
      });
      addedCount += 1;
    }
  });

  return { games: next, addedCount, updatedCount };
}

function stripUrlSecretParams(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^data:/i.test(trimmed)) return undefined;
  if (!/(devid|devpassword|ssid|sspassword|apikey|client_secret|access_token)=/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed, "https://saudades.local");
    u.searchParams.delete("devid");
    u.searchParams.delete("devpassword");
    u.searchParams.delete("ssid");
    u.searchParams.delete("sspassword");
    u.searchParams.delete("apikey");
    u.searchParams.delete("client_secret");
    u.searchParams.delete("access_token");
    return trimmed.startsWith("/") ? `${u.pathname}${u.search}` : u.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function normalizeAchievementDifficulty(raw: unknown): AchievementDifficulty {
  if (raw === "facil" || raw === "media" || raw === "dificil") return raw;
  return "media";
}

function normalizeAchievementCategory(raw: unknown): AchievementCategory | undefined {
  if (raw === "progressao" || raw === "exploracao" || raw === "habilidade" || raw === "colecao") {
    return raw;
  }
  return undefined;
}

export function sanitizeAchievement(raw: unknown): GameAchievement | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj["id"] === "string" ? obj["id"].trim() : "";
  const title = typeof obj["title"] === "string" ? obj["title"].trim().slice(0, 140) : "";
  const description =
    typeof obj["description"] === "string" ? obj["description"].trim().slice(0, 400) : "";
  if (!id || !title) return null;
  const completed = Boolean(obj["completed"]);
  const rawCompletedAt = obj["completedAt"];
  const completedAt =
    completed &&
    typeof rawCompletedAt === "number" &&
    Number.isFinite(rawCompletedAt) &&
    rawCompletedAt > 0
      ? rawCompletedAt
      : undefined;
  const category = normalizeAchievementCategory(obj["category"]);
  const rawSource = obj["source"];
  const source: AchievementSourceOrigin | undefined =
    rawSource === "ai" || rawSource === "custom" ? rawSource : undefined;

  return {
    id,
    title,
    description,
    difficulty: normalizeAchievementDifficulty(obj["difficulty"]),
    ...(category ? { category } : {}),
    completed,
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(source ? { source } : {}),
  };
}

export function sanitizeAchievements(
  achievements: readonly GameAchievement[] | null | undefined,
): GameAchievement[] | undefined {
  if (!Array.isArray(achievements) || achievements.length === 0) return undefined;
  const clean: GameAchievement[] = [];
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  for (const item of achievements) {
    const sanitized = sanitizeAchievement(item);
    if (!sanitized) continue;
    const titleKey = sanitized.title.toLowerCase();
    if (seenIds.has(sanitized.id) || seenTitles.has(titleKey)) continue;
    seenIds.add(sanitized.id);
    seenTitles.add(titleKey);
    clean.push(sanitized);
  }
  return clean.length > 0 ? clean : undefined;
}

export function sanitizeAchievementSources(
  sources: readonly GameAchievementSource[] | null | undefined,
): GameAchievementSource[] | undefined {
  if (!Array.isArray(sources) || sources.length === 0) return undefined;
  const clean: GameAchievementSource[] = [];
  const seen = new Set<string>();
  for (const item of sources) {
    if (!item || typeof item !== "object") continue;
    const safeUrl = sanitizeHttpUrl(item.url);
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 140) : undefined;
    clean.push({
      url: safeUrl,
      ...(title ? { title } : {}),
    });
  }
  return clean.length > 0 ? clean : undefined;
}

export function mergeAchievementSources(
  primary: readonly GameAchievementSource[] | undefined,
  secondary: readonly GameAchievementSource[] | undefined,
): GameAchievementSource[] | undefined {
  return sanitizeAchievementSources([...(primary ?? []), ...(secondary ?? [])]);
}

export function mergeGameAchievements(
  local: readonly GameAchievement[] | undefined,
  cloud: readonly GameAchievement[] | undefined,
): GameAchievement[] | undefined {
  const cleanLocal = sanitizeAchievements(local) ?? [];
  const cleanCloud = sanitizeAchievements(cloud) ?? [];
  if (cleanLocal.length === 0 && cleanCloud.length === 0) return undefined;
  if (cleanLocal.length === 0) return cleanCloud;
  if (cleanCloud.length === 0) return cleanLocal;

  const merged = cleanLocal.map((item) => ({ ...item }));
  for (const c of cleanCloud) {
    const cTitle = c.title.toLowerCase();
    const idx = merged.findIndex((l) => l.id === c.id || l.title.toLowerCase() === cTitle);
    if (idx >= 0) {
      const l = merged[idx]!;
      const completed = Boolean(l.completed || c.completed);
      let completedAt: number | undefined;
      if (completed) {
        if (l.completedAt && c.completedAt) {
          completedAt = Math.min(l.completedAt, c.completedAt);
        } else {
          completedAt = l.completedAt ?? c.completedAt;
        }
      }
      merged[idx] = {
        ...c,
        ...l,
        completed,
        ...(completedAt !== undefined ? { completedAt } : { completedAt: undefined }),
      };
    } else {
      merged.push({ ...c });
    }
  }
  return sanitizeAchievements(merged);
}

export function toggleGameAchievement(
  game: Game,
  achievementId: string,
  completedAt: number = Date.now(),
): Game {
  const list = game.achievements;
  if (!list || list.length === 0) return game;
  let changed = false;
  const next = list.map((item) => {
    if (item.id !== achievementId) return item;
    changed = true;
    const nextCompleted = !item.completed;
    return {
      ...item,
      completed: nextCompleted,
      completedAt: nextCompleted ? completedAt : undefined,
    };
  });
  return changed ? { ...game, achievements: next } : game;
}

export function appendGameAchievements(
  game: Game,
  incoming: readonly GameAchievement[],
  sources?: readonly GameAchievementSource[],
): Game {
  const existing = sanitizeAchievements(game.achievements) ?? [];
  const existingIds = new Set(existing.map((item) => item.id));
  const existingTitles = new Set(existing.map((item) => item.title.trim().toLowerCase()));
  const additions: GameAchievement[] = [];

  for (const raw of incoming) {
    const clean = sanitizeAchievement(raw);
    if (!clean) continue;
    const key = clean.title.toLowerCase();
    if (existingIds.has(clean.id) || existingTitles.has(key)) continue;
    existingIds.add(clean.id);
    existingTitles.add(key);
    additions.push(clean);
  }

  const nextAchievements = [...existing, ...additions];
  const nextSources = mergeAchievementSources(game.achievementSources, sources);
  return {
    ...game,
    achievements: nextAchievements.length > 0 ? nextAchievements : undefined,
    achievementSources: nextSources,
  };
}

export function replaceGameAchievements(
  game: Game,
  incoming: readonly GameAchievement[],
  sources?: readonly GameAchievementSource[],
): Game {
  const nextAchievements = sanitizeAchievements(incoming);
  const nextSources = sanitizeAchievementSources(sources);
  return {
    ...game,
    achievements: nextAchievements,
    achievementSources: nextSources,
  };
}

export function removeGameAchievement(game: Game, achievementId: string): Game {
  const list = game.achievements;
  if (!list || list.length === 0) return game;
  const filtered = list.filter((item) => item.id !== achievementId);
  if (filtered.length === list.length) return game;
  return {
    ...game,
    achievements: filtered.length > 0 ? filtered : undefined,
    achievementSources: filtered.length > 0 ? game.achievementSources : undefined,
  };
}

export function clearGameAchievements(game: Game): Game {
  return {
    ...game,
    achievements: undefined,
    achievementSources: undefined,
  };
}

export function toggleAchievementInGames(
  games: readonly Game[],
  gameId: string,
  achievementId: string,
  completedAt: number = Date.now(),
): Game[] {
  return games.map((g) =>
    g.id === gameId ? toggleGameAchievement(g, achievementId, completedAt) : g,
  );
}

export function appendAchievementsToGames(
  games: readonly Game[],
  gameId: string,
  incoming: readonly GameAchievement[],
  sources?: readonly GameAchievementSource[],
): Game[] {
  return games.map((g) => (g.id === gameId ? appendGameAchievements(g, incoming, sources) : g));
}

export function replaceAchievementsInGames(
  games: readonly Game[],
  gameId: string,
  incoming: readonly GameAchievement[],
  sources?: readonly GameAchievementSource[],
): Game[] {
  return games.map((g) => (g.id === gameId ? replaceGameAchievements(g, incoming, sources) : g));
}

export function removeAchievementFromGames(
  games: readonly Game[],
  gameId: string,
  achievementId: string,
): Game[] {
  return games.map((g) => (g.id === gameId ? removeGameAchievement(g, achievementId) : g));
}

export function clearAchievementsInGames(games: readonly Game[], gameId: string): Game[] {
  return games.map((g) => (g.id === gameId ? clearGameAchievements(g) : g));
}

export function setGameSpeedrunInGames(
  games: readonly Game[],
  gameId: string,
  speedrun: GameSpeedrunData | undefined,
): Game[] {
  const clean = sanitizeGameSpeedrunData(speedrun);
  return games.map((g) => (g.id === gameId ? { ...g, speedrun: clean } : g));
}

export function incrementSpeedrunAttemptInGames(
  games: readonly Game[],
  gameId: string,
  categoryId: string,
): Game[] {
  return games.map((g) =>
    g.id === gameId ? { ...g, speedrun: incrementSpeedrunAttempt(g.speedrun, categoryId) } : g,
  );
}

export function resetSpeedrunAttemptsInGames(
  games: readonly Game[],
  gameId: string,
  categoryId: string,
): Game[] {
  return games.map((g) =>
    g.id === gameId ? { ...g, speedrun: resetSpeedrunCategoryAttempts(g.speedrun, categoryId) } : g,
  );
}

export function recordSpeedrunRunInGames(
  games: readonly Game[],
  gameId: string,
  run: SpeedrunRunRecord,
): Game[] {
  return games.map((g) =>
    g.id === gameId ? { ...g, speedrun: appendSpeedrunRunToData(g.speedrun, run) } : g,
  );
}

export function sanitizeGameForCloudSync(game: Game): Game {
  const safeShots = cleanScreenshots(game.screenshots?.map((s) => stripUrlSecretParams(s) ?? ""));
  const resolvedRomFileName =
    game.romFileName?.trim() || fileBaseName(game.localRomPath ?? game.romPath) || undefined;
  const sanitizedVariantRoms = game.variantRoms
    ? Object.fromEntries(
        Object.entries(game.variantRoms).map(([variantKey, rec]) => {
          const recFileName =
            rec.romFileName?.trim() || fileBaseName(rec.localRomPath ?? rec.romPath) || undefined;
          const nextRec: VariantRomRecord = {
            ...rec,
            localRomPath: undefined,
            romPath: undefined,
            romFileName: recFileName,
            source: rec.driveFileId ? "drive" : rec.romUrl ? rec.source : undefined,
          };
          return [variantKey, nextRec];
        }),
      )
    : undefined;

  const cleanPlayTime =
    typeof game.playTimeSeconds === "number" &&
    Number.isFinite(game.playTimeSeconds) &&
    game.playTimeSeconds > 0
      ? game.playTimeSeconds
      : undefined;
  const cleanAchievements = sanitizeAchievements(game.achievements);
  const cleanAchievementSources = sanitizeAchievementSources(game.achievementSources);
  const cleanSpeedrun = sanitizeGameSpeedrunData(game.speedrun);

  return {
    ...game,
    romPath: undefined,
    localRomPath: undefined,
    romFileName: resolvedRomFileName,
    source: game.driveFileId ? "drive" : game.romUrl ? game.source : undefined,
    coverUrl: stripUrlSecretParams(game.coverUrl),
    mediaUrl: stripUrlSecretParams(game.mediaUrl),
    screenshots: safeShots,
    playTimeSeconds: cleanPlayTime,
    achievements: cleanAchievements,
    achievementSources: cleanAchievementSources,
    speedrun: cleanSpeedrun,
    ...(sanitizedVariantRoms ? { variantRoms: sanitizedVariantRoms } : {}),
  };
}

function mergeScreenshotSlots(
  primary: readonly string[] | undefined,
  secondary: readonly string[] | undefined,
): string[] | undefined {
  if (!primary && !secondary) return undefined;
  const merged = SCREENSHOT_SLOTS.map(
    (_, idx) =>
      stripUrlSecretParams(primary?.[idx]) || stripUrlSecretParams(secondary?.[idx]) || "",
  );
  return cleanScreenshots(merged);
}

export function sanitizeSeededSystemsForCloudSync(
  seededSystems: readonly string[] | null | undefined,
): string[] {
  if (!Array.isArray(seededSystems)) return [];
  const seen = new Set<string>();
  for (const raw of seededSystems) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed === "neogeo") seen.add("neogeo-aes");
    else if (trimmed !== "neogeo-mvs") seen.add(trimmed);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function mergeSeededSystems(
  local: readonly string[] | null | undefined,
  cloud: readonly string[] | null | undefined,
): string[] {
  return sanitizeSeededSystemsForCloudSync([...(local ?? []), ...(cloud ?? [])]);
}

export function sanitizePreferredVariantsForCloudSync(
  preferredVariants: Record<string, string> | null | undefined,
): Record<string, string> {
  if (
    !preferredVariants ||
    typeof preferredVariants !== "object" ||
    Array.isArray(preferredVariants)
  ) {
    return {};
  }
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(preferredVariants)) {
    if (typeof key !== "string" || typeof val !== "string") continue;
    const k = key.trim();
    const v = val.trim();
    if (!k || !v) continue;
    clean[k] = v;
  }
  return clean;
}

export function mergePreferredVariants(
  local: Record<string, string> | null | undefined,
  cloud: Record<string, string> | null | undefined,
): Record<string, string> {
  return {
    ...sanitizePreferredVariantsForCloudSync(cloud),
    ...sanitizePreferredVariantsForCloudSync(local),
  };
}

export interface CloudLibraryMergeOptions {
  cloudSeededSystems?: readonly string[] | undefined;
}

/**
 * Merges cloud library.json metadata with local games while preserving local ROM
 * paths, play stats, and local-only entries, and avoiding resurrection of deleted
 * sample games on systems already seeded in the cloud library.
 */
export function mergeCloudLibraryMetadata(
  localGames: Game[],
  cloudGames: readonly Game[],
  opts?: CloudLibraryMergeOptions,
): Game[] {
  const normalizedCloud = migrateLegacySystems(cloudGames, []).games.map(sanitizeGameForCloudSync);
  const cloudSeededSet = new Set(sanitizeSeededSystemsForCloudSync(opts?.cloudSeededSystems));
  const cloudIds = new Set(normalizedCloud.map((c) => c.id));

  const result = localGames
    .filter((local) => {
      if (cloudSeededSet.size === 0) return true;
      const isUntouchedSample =
        local.id.startsWith("seed-") &&
        !local.localRomPath &&
        !local.romPath &&
        !local.driveFileId &&
        !local.romUrl &&
        !local.favorite &&
        local.plays === 0 &&
        !(local.playTimeSeconds && local.playTimeSeconds > 0) &&
        !(local.achievements && local.achievements.length > 0) &&
        !local.speedrun;
      if (isUntouchedSample && cloudSeededSet.has(local.systemId) && !cloudIds.has(local.id)) {
        return false;
      }
      return true;
    })
    .map((g) => ({ ...g }));

  for (const cloud of normalizedCloud) {
    const cloudFile = cloud.romFileName || fileBaseName(cloud.localRomPath ?? cloud.romPath);
    const matchIdx = result.findIndex((local) => {
      if (local.id === cloud.id) return true;
      if (local.systemId !== cloud.systemId) return false;
      if (local.driveFileId && cloud.driveFileId && local.driveFileId === cloud.driveFileId) {
        return true;
      }
      if (cloudFile) {
        const localFile = local.romFileName || fileBaseName(local.localRomPath ?? local.romPath);
        if (localFile && normalizeMatchKey(localFile) === normalizeMatchKey(cloudFile)) {
          return true;
        }
      }
      if (local.crc32 && cloud.crc32 && local.crc32.toLowerCase() === cloud.crc32.toLowerCase()) {
        return true;
      }
      return false;
    });

    if (matchIdx >= 0) {
      const local = result[matchIdx]!;
      const hasLocal = Boolean(local.localRomPath || local.romPath);
      const hasDrive = Boolean(local.driveFileId || cloud.driveFileId);
      const latestPlayed =
        local.lastPlayed && cloud.lastPlayed
          ? local.lastPlayed >= cloud.lastPlayed
            ? local.lastPlayed
            : cloud.lastPlayed
          : (local.lastPlayed ?? cloud.lastPlayed);
      const latestEnrichedAt =
        local.enrichedAt && cloud.enrichedAt
          ? local.enrichedAt >= cloud.enrichedAt
            ? local.enrichedAt
            : cloud.enrichedAt
          : (local.enrichedAt ?? cloud.enrichedAt);
      const mergedSources = [
        ...new Set([...(local.enrichedSources ?? []), ...(cloud.enrichedSources ?? [])]),
      ];
      const mergedAttempted = [
        ...new Set([...(local.attemptedSources ?? []), ...(cloud.attemptedSources ?? [])]),
      ];
      const mergedPlayTime = Math.max(
        typeof local.playTimeSeconds === "number" && Number.isFinite(local.playTimeSeconds)
          ? local.playTimeSeconds
          : 0,
        typeof cloud.playTimeSeconds === "number" && Number.isFinite(cloud.playTimeSeconds)
          ? cloud.playTimeSeconds
          : 0,
      );

      result[matchIdx] = {
        ...local,
        favorite: local.favorite || cloud.favorite,
        plays: Math.max(local.plays, cloud.plays),
        playTimeSeconds: mergedPlayTime > 0 ? mergedPlayTime : undefined,
        lastPlayed: latestPlayed,
        coverUrl: local.coverUrl || cloud.coverUrl,
        mediaUrl: local.mediaUrl || cloud.mediaUrl,
        screenshots: mergeScreenshotSlots(local.screenshots, cloud.screenshots),
        year: local.year ?? cloud.year,
        genre: local.genre || cloud.genre,
        synopsis: local.synopsis || cloud.synopsis,
        developer: local.developer || cloud.developer,
        publisher: local.publisher || cloud.publisher,
        players: local.players || cloud.players,
        jeuid: local.jeuid || cloud.jeuid,
        igdbId: local.igdbId || cloud.igdbId,
        tgdbId: local.tgdbId || cloud.tgdbId,
        wikipediaTitle: local.wikipediaTitle || cloud.wikipediaTitle,
        enrichedSources: mergedSources.length > 0 ? mergedSources : undefined,
        attemptedSources: mergedAttempted.length > 0 ? mergedAttempted : undefined,
        enrichedAt: latestEnrichedAt,
        driveFileId: local.driveFileId ?? cloud.driveFileId,
        driveMd5: local.driveMd5 ?? cloud.driveMd5,
        romFileName: local.romFileName ?? cloud.romFileName,
        fileSize: local.fileSize ?? cloud.fileSize,
        romSizeBytes: local.romSizeBytes ?? cloud.romSizeBytes,
        verificationStatus: local.verificationStatus ?? cloud.verificationStatus,
        verifiedSource: local.verifiedSource ?? cloud.verifiedSource,
        officialName: local.officialName ?? cloud.officialName,
        region: local.region ?? cloud.region,
        regions: local.regions ?? cloud.regions,
        releaseTypes: local.releaseTypes ?? cloud.releaseTypes,
        crc32: local.crc32 ?? cloud.crc32,
        sha1: local.sha1 ?? cloud.sha1,
        isHack: local.isHack ?? cloud.isHack,
        datGroupKey: local.datGroupKey ?? cloud.datGroupKey,
        preferredVariantName: local.preferredVariantName ?? cloud.preferredVariantName,
        verifiedVariantName: local.verifiedVariantName ?? cloud.verifiedVariantName,
        variantRoms:
          local.variantRoms || cloud.variantRoms
            ? { ...(cloud.variantRoms ?? {}), ...(local.variantRoms ?? {}) }
            : undefined,
        achievements: mergeGameAchievements(local.achievements, cloud.achievements),
        achievementSources: mergeAchievementSources(
          local.achievementSources,
          cloud.achievementSources,
        ),
        speedrun: mergeGameSpeedrunData(local.speedrun, cloud.speedrun),
        source: hasLocal && hasDrive ? "both" : hasDrive ? "drive" : (local.source ?? "local"),
      };
    } else {
      const hasDrive = Boolean(cloud.driveFileId);
      result.push({
        ...cloud,
        localRomPath: undefined,
        romPath: undefined,
        source: hasDrive ? "drive" : (cloud.source ?? "drive"),
        saveSyncStatus: cloud.saveSyncStatus ?? "synced",
      });
    }
  }

  return dedupeGamesById(result);
}

export function applyHashVerificationPatch(
  game: Game,
  match:
    | {
        matched: true;
        entry: DatGameEntry;
        matchedVariant?: DatVariantEntry | undefined;
        crc32: string;
        sha1: string;
      }
    | { matched: false; crc32: string; sha1: string },
  source: VerifiedSource,
  artResolver?: (officialName: string) => {
    coverUrl?: string | undefined;
    screenshots?: string[] | undefined;
  },
): Partial<Game> {
  if (match.matched) {
    const matchedVariant = match.matchedVariant ?? match.entry;
    const art = artResolver?.(matchedVariant.name);
    const hasShots = Boolean(game.screenshots?.some(Boolean));
    const parsedYear =
      matchedVariant.year && /^\d{4}$/.test(matchedVariant.year)
        ? Number(matchedVariant.year)
        : match.entry.year && /^\d{4}$/.test(match.entry.year)
          ? Number(match.entry.year)
          : undefined;
    const variantRecord: VariantRomRecord = {
      variantName: matchedVariant.name,
      localRomPath: game.localRomPath,
      romPath: game.romPath,
      driveFileId: game.driveFileId,
      romFileName: game.romFileName,
      romUrl: game.romUrl,
      fileSize: game.fileSize ?? game.romSizeBytes,
      source: game.source,
      crc32: match.crc32,
      sha1: match.sha1,
      verificationStatus: "verified",
    };

    const cleanedTitle = cleanGameDisplayTitle(game.title);
    return {
      ...(cleanedTitle !== game.title ? { title: cleanedTitle } : {}),
      verificationStatus: "verified",
      verifiedSource: source,
      officialName: matchedVariant.name,
      verifiedVariantName: matchedVariant.name,
      datGroupKey: getDatEntryGroupKey(match.entry),
      region: matchedVariant.region !== "Unknown" ? matchedVariant.region : undefined,
      regions: matchedVariant.regions.length > 0 ? [...matchedVariant.regions] : undefined,
      releaseTypes: matchedVariant.releaseTypes ? [...matchedVariant.releaseTypes] : undefined,
      crc32: match.crc32,
      sha1: match.sha1,
      availability: "available",
      year: game.year ?? parsedYear,
      coverUrl: game.coverUrl || art?.coverUrl,
      screenshots: hasShots ? game.screenshots : art?.screenshots,
      variantRoms: {
        ...(game.variantRoms ?? {}),
        [matchedVariant.name]: variantRecord,
      },
    };
  }

  return {
    verificationStatus: "unverified-or-hack",
    verifiedSource: undefined,
    officialName: undefined,
    verifiedVariantName: undefined,
    crc32: match.crc32,
    sha1: match.sha1,
    availability: "available",
  };
}

export interface ResolvedVariantItem {
  variant: DatVariantEntry;
  isPrincipal: boolean;
  status: "verified" | "available" | "missing";
  linkedRom?: VariantRomRecord | undefined;
}

export function resolveGameVariantsWithStatus(
  game: Game,
  allGamesInSystem: readonly Game[],
  datEntries: readonly DatGameEntry[],
  preferredVariants?: Record<string, string>,
): {
  datEntry: DatGameEntry | null;
  groupKey: string | null;
  principalVariantName: string | null;
  variants: ResolvedVariantItem[];
} {
  const datEntry = findMatchingDatEntryForGame(game, datEntries) ?? null;
  if (!datEntry) {
    return { datEntry: null, groupKey: null, principalVariantName: null, variants: [] };
  }

  const groupKey = getDatEntryGroupKey(datEntry);
  const rawVariants: DatVariantEntry[] =
    datEntry.variants && datEntry.variants.length > 0 ? datEntry.variants : [datEntry];

  const preferredName =
    resolvePreferredVariantName(game.systemId, datEntry, preferredVariants) ??
    game.preferredVariantName ??
    datEntry.name;

  const principalVariantName =
    rawVariants.find((v) => v.name.toLowerCase() === preferredName.toLowerCase())?.name ??
    rawVariants[0]?.name ??
    datEntry.name;

  const ownedByVariant = new Map<string, VariantRomRecord>();

  const registerFromGame = (g: Game) => {
    if (g.availability === "missing") return;
    if (g.variantRoms) {
      for (const rec of Object.values(g.variantRoms)) {
        ownedByVariant.set(rec.variantName.toLowerCase(), rec);
      }
    }
    if (!hasRomFile(g)) return;

    const gSha1 = g.sha1?.toLowerCase();
    const gCrc = g.crc32?.toLowerCase();
    const gVerifiedName = (g.verifiedVariantName || g.officialName || "").toLowerCase();

    for (const v of rawVariants) {
      const vLower = v.name.toLowerCase();
      const hashMatches =
        (gSha1 && (v.sha1 === gSha1 || v.roms.some((r) => r.sha1 === gSha1))) ||
        (gCrc && (v.crc32 === gCrc || v.roms.some((r) => r.crc32 === gCrc)));
      const nameMatches = gVerifiedName && gVerifiedName === vLower;
      if (hashMatches || nameMatches) {
        if (!ownedByVariant.has(vLower)) {
          ownedByVariant.set(vLower, {
            variantName: v.name,
            localRomPath: g.localRomPath,
            romPath: g.romPath,
            driveFileId: g.driveFileId,
            romFileName: g.romFileName,
            romUrl: g.romUrl,
            fileSize: g.fileSize ?? g.romSizeBytes,
            source: g.source,
            crc32: g.crc32 ?? v.crc32,
            sha1: g.sha1 ?? v.sha1,
            verificationStatus: g.verificationStatus,
          });
        }
      }
    }
  };

  registerFromGame(game);
  for (const sysGame of allGamesInSystem) {
    if (sysGame.id !== game.id && sysGame.systemId === game.systemId) {
      registerFromGame(sysGame);
    }
  }

  const variants: ResolvedVariantItem[] = rawVariants.map((variant) => {
    const linked = ownedByVariant.get(variant.name.toLowerCase());
    const hasLinkedFile = Boolean(
      linked && (linked.localRomPath || linked.romPath || linked.driveFileId || linked.romUrl),
    );
    const status: "verified" | "available" | "missing" = hasLinkedFile
      ? linked?.verificationStatus === "verified"
        ? "verified"
        : "available"
      : "missing";

    return {
      variant,
      isPrincipal: variant.name.toLowerCase() === principalVariantName.toLowerCase(),
      status,
      linkedRom: linked,
    };
  });

  return { datEntry, groupKey, principalVariantName, variants };
}

export function buildLaunchGameForVariant(
  baseGame: Game,
  variant: DatVariantEntry,
  linkedRom?: VariantRomRecord,
  art?: { coverUrl?: string | undefined; screenshots?: string[] | undefined },
): Game {
  const romPath = linkedRom?.romPath ?? linkedRom?.localRomPath;
  const localRomPath = linkedRom?.localRomPath ?? linkedRom?.romPath;
  const driveFileId = linkedRom?.driveFileId;
  const romUrl = linkedRom?.romUrl;
  const hasFile = Boolean(localRomPath || romPath || driveFileId || romUrl);

  return {
    ...baseGame,
    title: cleanGameDisplayTitle(variant.description || variant.name),
    officialName: variant.name,
    region: variant.region !== "Unknown" ? variant.region : baseGame.region,
    regions: variant.regions.length > 0 ? [...variant.regions] : baseGame.regions,
    releaseTypes: variant.releaseTypes ? [...variant.releaseTypes] : baseGame.releaseTypes,
    crc32: linkedRom?.crc32 ?? variant.crc32 ?? baseGame.crc32,
    sha1: linkedRom?.sha1 ?? variant.sha1 ?? baseGame.sha1,
    romPath,
    localRomPath,
    romFileName: linkedRom?.romFileName ?? variant.romName ?? baseGame.romFileName,
    driveFileId,
    romUrl,
    fileSize: linkedRom?.fileSize ?? variant.size ?? baseGame.fileSize,
    romSizeBytes: linkedRom?.fileSize ?? variant.size ?? baseGame.romSizeBytes,
    source: linkedRom?.source,
    availability: hasFile ? "available" : "missing",
    coverUrl: art?.coverUrl ?? baseGame.coverUrl,
    screenshots: art?.screenshots ?? baseGame.screenshots,
  };
}

export interface SaveVersionInfo {
  location: "local" | "drive";
  fileName: string;
  modifiedTime: string;
  sizeBytes: number;
}

export interface SaveComparisonResult {
  status: "none" | "in-sync" | "only-local" | "only-drive" | "newer-on-drive" | "newer-on-local";
  newerLocation: "local" | "drive" | null;
  local: SaveVersionInfo | null;
  drive: SaveVersionInfo | null;
  requiresPrompt: boolean;
  recommendedAction:
    "update-with-newest" | "keep-current" | "upload-local" | "download-drive" | "none";
}

/**
 * Pure comparison between a PC local save and its Google Drive counterpart.
 * Triggers a prompt (when policy === "ask") whenever both saves exist and one
 * is meaningfully newer than the other beyond `toleranceMs`.
 */
export function compareSaveVersions(
  local: SaveVersionInfo | null,
  drive: SaveVersionInfo | null,
  policy: SaveConflictPolicy,
  toleranceMs = 2000,
): SaveComparisonResult {
  if (!local && !drive) {
    return {
      status: "none",
      newerLocation: null,
      local: null,
      drive: null,
      requiresPrompt: false,
      recommendedAction: "none",
    };
  }

  if (local && !drive) {
    return {
      status: "only-local",
      newerLocation: "local",
      local,
      drive: null,
      requiresPrompt: false,
      recommendedAction: "upload-local",
    };
  }

  if (!local && drive) {
    return {
      status: "only-drive",
      newerLocation: "drive",
      local: null,
      drive,
      requiresPrompt: false,
      recommendedAction: "download-drive",
    };
  }

  const localMs = Date.parse(local!.modifiedTime);
  const driveMs = Date.parse(drive!.modifiedTime);
  const diff = (Number.isFinite(driveMs) ? driveMs : 0) - (Number.isFinite(localMs) ? localMs : 0);

  if (Math.abs(diff) <= toleranceMs) {
    return {
      status: "in-sync",
      newerLocation: null,
      local,
      drive,
      requiresPrompt: false,
      recommendedAction: "none",
    };
  }

  const newerLocation: "local" | "drive" = diff > 0 ? "drive" : "local";
  const status = newerLocation === "drive" ? "newer-on-drive" : "newer-on-local";

  if (policy === "ask") {
    return {
      status,
      newerLocation,
      local,
      drive,
      requiresPrompt: true,
      recommendedAction: "none",
    };
  }

  return {
    status,
    newerLocation,
    local,
    drive,
    requiresPrompt: false,
    recommendedAction: policy === "auto-newest" ? "update-with-newest" : "keep-current",
  };
}

export interface ScannedRomBatchMutation {
  targetGameId?: string | undefined;
  patch?: Partial<Game> | undefined;
  draft: GameDraft;
  isPrimaryClicked?: boolean | undefined;
}

export function applyScannedRomBatchToLibrary(
  games: readonly Game[],
  systemId: string,
  mutations: readonly ScannedRomBatchMutation[],
  nowIso: string,
  createId: () => string = () => crypto.randomUUID(),
  siblingSystemIds: readonly string[] = [],
): {
  games: Game[];
  updatedCount: number;
  addedCount: number;
  primaryGame?: Game | undefined;
} {
  let next = games.map((g) => ({ ...g }));
  const touchedIds = new Set<string>();
  const changedGames: Game[] = [];
  let updatedCount = 0;
  let addedCount = 0;
  let primaryGame: Game | undefined;

  for (const mut of mutations) {
    const clean = cleanDraft(mut.draft);
    let idx = mut.targetGameId ? next.findIndex((g) => g.id === mut.targetGameId) : -1;

    if (idx < 0 && clean.datGroupKey) {
      idx = next.findIndex(
        (g) =>
          g.systemId === systemId &&
          g.availability !== "missing" &&
          g.datGroupKey === clean.datGroupKey,
      );
    }
    if (idx < 0 && clean.localRomPath) {
      const targetPathLower = clean.localRomPath.toLowerCase();
      idx = next.findIndex(
        (g) =>
          g.systemId === systemId &&
          g.availability !== "missing" &&
          (g.localRomPath ?? g.romPath)?.toLowerCase() === targetPathLower,
      );
    }

    if (idx >= 0) {
      const existing = next[idx]!;
      const alreadyTouchedInBatch = touchedIds.has(existing.id);

      let updated: Game;
      if (alreadyTouchedInBatch && !mut.isPrimaryClicked) {
        // Merge extra regional variant ROM into the existing game's variantRoms without overwriting the primary file.
        updated = {
          ...existing,
          variantRoms: {
            ...(existing.variantRoms ?? {}),
            ...(mut.patch?.variantRoms ?? clean.variantRoms ?? {}),
          },
        };
      } else {
        const mergedVariantRoms = {
          ...(existing.variantRoms ?? {}),
          ...(mut.patch?.variantRoms ?? clean.variantRoms ?? {}),
        };
        updated = {
          ...existing,
          ...mut.patch,
          variantRoms:
            Object.keys(mergedVariantRoms).length > 0 ? mergedVariantRoms : existing.variantRoms,
        };
        if (!alreadyTouchedInBatch) {
          updatedCount += 1;
        }
      }

      touchedIds.add(existing.id);
      next[idx] = updated;
      changedGames.push(updated);
      if (mut.isPrimaryClicked) primaryGame = updated;
    } else {
      const created: Game = {
        ...clean,
        ...(mut.patch ?? {}),
        id: createId(),
        systemId,
        favorite: false,
        plays: 0,
        addedAt: nowIso,
      };
      touchedIds.add(created.id);
      next.push(created);
      changedGames.push(created);
      addedCount += 1;
      if (mut.isPrimaryClicked || !primaryGame) primaryGame = created;
    }
  }

  if (siblingSystemIds.length > 0) {
    for (const g of changedGames) {
      next = syncSharedRomWithSiblings(next, g, siblingSystemIds);
    }
  }

  return {
    games: dedupeGamesById(next),
    updatedCount,
    addedCount,
    primaryGame,
  };
}
