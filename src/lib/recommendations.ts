import { SYSTEMS, getSystem, type GameSystem } from "@/data/systems";
import { cleanGameDisplayTitle, type DatGameEntry } from "@/lib/dat-parser";
import {
  buildCollectionGames,
  hasRomFile,
  projectGameWithPreferredVariant,
  type Game,
  type LibraryFilter,
} from "@/lib/library-core";
import { buildEnricherCacheKey, type EnrichedMetadataPatch } from "@/lib/media-enricher";

export const DEFAULT_SEARCH_RESULT_LIMIT = 60;

export type SearchAvailabilityFilter = "all" | "available";

export interface GlobalIndexedGame {
  game: Game;
  system: GameSystem;
  isAvailable: boolean;
  hasFile: boolean;
  cleanTitle: string;
  normTitle: string;
  normOfficial: string;
  normGenre: string;
  normDeveloper: string;
  normPublisher: string;
  normSystemName: string;
  normSystemShort: string;
  yearText: string;
  keywords: string[];
}

export interface GlobalSearchIndex {
  items: GlobalIndexedGame[];
  systemsWithGames: { system: GameSystem; count: number; availableCount: number }[];
  genres: string[];
  totalAvailableCount: number;
  totalCatalogCount: number;
}

export interface GlobalSearchFilters {
  query?: string | undefined;
  availability?: SearchAvailabilityFilter | undefined;
  systemId?: string | undefined;
  genre?: string | undefined;
  limit?: number | undefined;
}

export interface GlobalSearchResult extends GlobalIndexedGame {
  score: number;
}

export interface GlobalSearchOutput {
  results: GlobalSearchResult[];
  totalMatches: number;
  hasMore: boolean;
}

export interface GenreAffinity {
  genre: string;
  normGenre: string;
  score: number;
}

export interface SystemAffinity {
  system: GameSystem;
  score: number;
}

export interface FranchiseAffinitySource {
  token: string;
  title: string;
  isFavorite: boolean;
  score: number;
}

export interface GamerProfile {
  hasHistory: boolean;
  playedCount: number;
  favoriteCount: number;
  topGenres: GenreAffinity[];
  genreScoreMap: Record<string, number>;
  topSystems: SystemAffinity[];
  systemScoreMap: Record<string, number>;
  preferredYear: number | null;
  preferredDecade: number | null;
  franchiseSources: FranchiseAffinitySource[];
  recentPlayedIds: Set<string>;
  summaryHeadline: string;
}

export interface RecommendedGame {
  item: GlobalIndexedGame;
  score: number;
  reason: string;
}

export interface RecommendationBundle {
  profile: GamerProfile;
  readyToPlay: RecommendedGame[];
  discoveries: RecommendedGame[];
  starterSuggestions: RecommendedGame[];
  isStarterFallback: boolean;
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "of",
  "in",
  "on",
  "to",
  "vs",
  "de",
  "do",
  "da",
  "dos",
  "das",
  "em",
  "no",
  "na",
  "edition",
  "version",
  "special",
  "deluxe",
  "complete",
  "ultimate",
  "collection",
  "anthology",
  "hd",
  "remake",
  "remastered",
  "part",
  "vol",
  "ii",
  "iii",
  "iv",
  "vi",
  "vii",
  "viii",
  "ix",
  "xii",
  "xiii",
  "world",
  "adventure",
  "adventures",
  "game",
  "games",
  "bros",
]);

export function normalizeSearchText(value: string | undefined | null): string {
  if (!value) return "";
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitleKeywords(title: string): string[] {
  const norm = normalizeSearchText(cleanGameDisplayTitle(title))
    .replace(/[^a-z0-9\s]+/g, " ")
    .trim();
  if (!norm) return [];
  const words = norm.split(/\s+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    if (w.length < 3 || /^\d+$/.test(w) || STOPWORDS.has(w)) continue;
    if (!seen.has(w)) {
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

function extractGenreTokens(genre: string | undefined): string[] {
  const norm = normalizeSearchText(genre);
  if (!norm) return [];
  const parts = norm
    .split(/[/,&]+|\bde\b/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const out = new Set<string>([norm, ...parts]);
  return [...out];
}

function applyCacheOverlayToGame(
  game: Game,
  cacheOverlayByKey?: Record<string, EnrichedMetadataPatch>,
): Game {
  if (!cacheOverlayByKey) return game;
  const cacheKey = buildEnricherCacheKey({
    systemId: game.systemId,
    crc32: game.crc32,
    sha1: game.sha1,
    datGroupKey: game.datGroupKey,
    officialName: game.officialName,
    title: game.title,
  });
  const ov = cacheOverlayByKey[cacheKey];
  if (!ov) return game;

  const mergedShots =
    game.screenshots && game.screenshots.some(Boolean)
      ? game.screenshots
      : ov.screenshots && ov.screenshots.some(Boolean)
        ? ov.screenshots
        : game.screenshots;

  return {
    ...game,
    coverUrl: game.coverUrl || ov.coverUrl,
    mediaUrl: game.mediaUrl || ov.mediaUrl,
    screenshots: mergedShots,
    synopsis: game.synopsis || ov.synopsis,
    year: game.year ?? ov.year,
    genre: game.genre || ov.genre,
    developer: game.developer || ov.developer,
    publisher: game.publisher || ov.publisher,
    players: game.players || ov.players,
    jeuid: game.jeuid || ov.jeuid,
    igdbId: game.igdbId || ov.igdbId,
    tgdbId: game.tgdbId || ov.tgdbId,
    wikipediaTitle: game.wikipediaTitle || ov.wikipediaTitle,
  };
}

export interface BuildGlobalSearchIndexInput {
  games: readonly Game[];
  systems?: readonly GameSystem[] | undefined;
  datCatalogsBySystem?: Record<string, readonly DatGameEntry[]> | undefined;
  cacheOverlayByKey?: Record<string, EnrichedMetadataPatch> | undefined;
  use1G1R?: boolean | undefined;
  preferredVariants?: Record<string, string> | undefined;
}

export function buildGlobalSearchIndex(input: BuildGlobalSearchIndexInput): GlobalSearchIndex {
  const systemsList = input.systems ?? SYSTEMS;
  const systemMap = new Map<string, GameSystem>();
  for (const s of systemsList) systemMap.set(s.id, s);

  const gamesBySystem = new Map<string, Game[]>();
  for (const g of input.games) {
    if (g.availability === "missing") continue;
    const arr = gamesBySystem.get(g.systemId);
    if (arr) arr.push(g);
    else gamesBySystem.set(g.systemId, [g]);
  }

  const items: GlobalIndexedGame[] = [];
  const genreDisplayMap = new Map<string, string>();
  const systemCounts = new Map<
    string,
    { system: GameSystem; count: number; availableCount: number }
  >();

  let totalAvailableCount = 0;
  let totalCatalogCount = 0;

  for (const sys of systemsList) {
    const sysGames = gamesBySystem.get(sys.id) ?? [];
    const datEntries = input.datCatalogsBySystem?.[sys.id] ?? [];

    let combinedForSystem: Game[];
    if (datEntries.length > 0) {
      combinedForSystem = buildCollectionGames(sysGames, sys.id, datEntries, {
        use1G1R: input.use1G1R,
        preferredVariants: input.preferredVariants,
      }).items;
    } else {
      combinedForSystem = sysGames.map((g) =>
        projectGameWithPreferredVariant(g, sys.id, [], {
          use1G1R: input.use1G1R,
          preferredVariants: input.preferredVariants,
        }),
      );
    }

    if (combinedForSystem.length === 0) continue;

    let sysAvailableCount = 0;
    for (const rawGame of combinedForSystem) {
      const game = applyCacheOverlayToGame(rawGame, input.cacheOverlayByKey);
      const isAvailable = game.availability !== "missing" && !game.id.startsWith("dat-missing-");
      const hasFile = isAvailable && hasRomFile(game);
      if (isAvailable) {
        sysAvailableCount += 1;
        totalAvailableCount += 1;
      } else {
        totalCatalogCount += 1;
      }

      const cleanTitle = cleanGameDisplayTitle(game.title || game.officialName || "") || game.title;
      const genreLabel = game.genre?.trim();
      if (genreLabel) {
        const normG = normalizeSearchText(genreLabel);
        if (normG && !genreDisplayMap.has(normG)) {
          genreDisplayMap.set(normG, genreLabel);
        }
      }

      items.push({
        game,
        system: sys,
        isAvailable,
        hasFile,
        cleanTitle,
        normTitle: normalizeSearchText(cleanTitle),
        normOfficial: normalizeSearchText(game.officialName),
        normGenre: normalizeSearchText(genreLabel),
        normDeveloper: normalizeSearchText(game.developer),
        normPublisher: normalizeSearchText(game.publisher),
        normSystemName: normalizeSearchText(sys.name),
        normSystemShort: normalizeSearchText(sys.short),
        yearText: game.year ? String(game.year) : "",
        keywords: extractTitleKeywords(cleanTitle),
      });
    }

    systemCounts.set(sys.id, {
      system: sys,
      count: combinedForSystem.length,
      availableCount: sysAvailableCount,
    });
  }

  const systemsWithGames = [...systemCounts.values()].sort((a, b) =>
    a.system.name.localeCompare(b.system.name, "pt-BR"),
  );
  const genres = [...genreDisplayMap.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));

  return {
    items,
    systemsWithGames,
    genres,
    totalAvailableCount,
    totalCatalogCount,
  };
}

function scoreSearchMatch(
  entry: GlobalIndexedGame,
  normQuery: string,
  queryTokens: string[],
): number {
  if (!normQuery) return 10;

  let score = 0;
  const title = entry.normTitle;

  if (title === normQuery) {
    score = 1200;
  } else if (title.startsWith(normQuery)) {
    score = 920;
  } else if (title.includes(` ${normQuery}`)) {
    score = 780;
  } else if (title.includes(normQuery)) {
    score = 640;
  } else if (entry.normOfficial && entry.normOfficial.includes(normQuery)) {
    score = 520;
  } else if (
    queryTokens.length > 1 &&
    queryTokens.every(
      (t) =>
        title.includes(t) ||
        entry.normOfficial.includes(t) ||
        entry.normGenre.includes(t) ||
        entry.normSystemName.includes(t) ||
        entry.normSystemShort.includes(t) ||
        entry.normDeveloper.includes(t) ||
        entry.yearText === t,
    )
  ) {
    score = 480;
  } else if (entry.normGenre.includes(normQuery)) {
    score = 360;
  } else if (entry.normDeveloper.includes(normQuery) || entry.normPublisher.includes(normQuery)) {
    score = 320;
  } else if (
    entry.normSystemName.includes(normQuery) ||
    entry.normSystemShort.includes(normQuery)
  ) {
    score = 260;
  } else if (entry.yearText && entry.yearText === normQuery) {
    score = 240;
  } else {
    return 0;
  }

  if (entry.hasFile) score += 45;
  else if (entry.isAvailable) score += 25;
  if (entry.game.favorite) score += 15;
  if (entry.game.coverUrl) score += 6;
  return score;
}

export function searchGlobalGames(
  index: GlobalSearchIndex,
  filters: GlobalSearchFilters = {},
): GlobalSearchOutput {
  const availability = filters.availability ?? "all";
  const systemId = filters.systemId && filters.systemId !== "all" ? filters.systemId : undefined;
  const normGenreFilter =
    filters.genre && filters.genre !== "all" ? normalizeSearchText(filters.genre) : "";
  const normQuery = normalizeSearchText(filters.query);
  const queryTokens = normQuery ? normQuery.split(" ").filter(Boolean) : [];
  const limit = Math.max(1, filters.limit ?? DEFAULT_SEARCH_RESULT_LIMIT);

  const matched: GlobalSearchResult[] = [];

  for (const entry of index.items) {
    if (availability === "available" && !entry.isAvailable) continue;
    if (systemId && entry.system.id !== systemId) continue;
    if (normGenreFilter && entry.normGenre !== normGenreFilter) continue;

    const score = scoreSearchMatch(entry, normQuery, queryTokens);
    if (score <= 0) continue;

    matched.push({ ...entry, score });
  }

  matched.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isAvailable !== b.isAvailable) return a.isAvailable ? -1 : 1;
    if (a.hasFile !== b.hasFile) return a.hasFile ? -1 : 1;
    const titleCmp = a.cleanTitle.localeCompare(b.cleanTitle, "pt-BR");
    if (titleCmp !== 0) return titleCmp;
    return a.system.name.localeCompare(b.system.name, "pt-BR");
  });

  const totalMatches = matched.length;
  const results = matched.slice(0, limit);
  return {
    results,
    totalMatches,
    hasMore: totalMatches > results.length,
  };
}

export interface AnalyzeGamerProfileOptions {
  favoriteSystemIds?: readonly string[] | undefined;
  recentSystemIds?: readonly string[] | undefined;
  nowMs?: number | undefined;
  recentPlayedLimit?: number | undefined;
}

export function analyzeGamerProfile(
  games: readonly Game[],
  opts: AnalyzeGamerProfileOptions = {},
): GamerProfile {
  const nowMs = opts.nowMs ?? Date.now();
  const favSystems = opts.favoriteSystemIds ?? [];
  const recentSystems = opts.recentSystemIds ?? [];
  const recentLimit = Math.max(1, opts.recentPlayedLimit ?? 12);

  const genreDisplay = new Map<string, string>();
  const genreScoreMap: Record<string, number> = {};
  const systemScoreMap: Record<string, number> = {};
  const franchiseMap = new Map<string, FranchiseAffinitySource>();

  let playedCount = 0;
  let favoriteCount = 0;
  let weightedYearSum = 0;
  let weightedYearWeight = 0;
  const decadeWeights = new Map<number, number>();

  const playedWithDates: { id: string; lastPlayedMs: number }[] = [];

  const addGenreScore = (label: string, amount: number) => {
    const cleanLabel = label.trim();
    const norm = normalizeSearchText(cleanLabel);
    if (!norm) return;
    if (!genreDisplay.has(norm)) genreDisplay.set(norm, cleanLabel);
    genreScoreMap[norm] = (genreScoreMap[norm] ?? 0) + amount;
  };

  for (const g of games) {
    if (g.availability === "missing") continue;
    const isFav = Boolean(g.favorite);
    const plays = Math.max(0, g.plays || 0);

    if (plays > 0) playedCount += 1;
    if (isFav) favoriteCount += 1;

    if (g.lastPlayed) {
      const parsed = Date.parse(g.lastPlayed);
      playedWithDates.push({ id: g.id, lastPlayedMs: Number.isFinite(parsed) ? parsed : 0 });
    } else if (plays > 0) {
      playedWithDates.push({ id: g.id, lastPlayedMs: 0 });
    }

    let recencyBoost = 0;
    if (g.lastPlayed) {
      const ts = Date.parse(g.lastPlayed);
      if (Number.isFinite(ts)) {
        const ageDays = Math.max(0, (nowMs - ts) / (1000 * 60 * 60 * 24));
        if (ageDays <= 7) recencyBoost = 3;
        else if (ageDays <= 30) recencyBoost = 1.6;
        else recencyBoost = 0.6;
      }
    }

    const activeWeight = (isFav ? 5 : 0) + Math.min(plays, 12) * 1.6 + recencyBoost;

    if (activeWeight > 0) {
      systemScoreMap[g.systemId] = (systemScoreMap[g.systemId] ?? 0) + activeWeight;

      if (g.genre?.trim()) {
        const rawGenre = g.genre.trim();
        addGenreScore(rawGenre, activeWeight);
        for (const sub of extractGenreTokens(rawGenre)) {
          const normRaw = normalizeSearchText(rawGenre);
          if (sub !== normRaw) {
            genreScoreMap[sub] = (genreScoreMap[sub] ?? 0) + activeWeight * 0.45;
          }
        }
      }

      if (g.year && g.year >= 1970 && g.year <= 2030) {
        weightedYearSum += g.year * activeWeight;
        weightedYearWeight += activeWeight;
        const decade = Math.floor(g.year / 10) * 10;
        decadeWeights.set(decade, (decadeWeights.get(decade) ?? 0) + activeWeight);
      }

      const displayTitle = cleanGameDisplayTitle(g.title || g.officialName || "") || g.title;
      for (const token of extractTitleKeywords(displayTitle)) {
        const cur = franchiseMap.get(token);
        if (!cur || activeWeight > cur.score) {
          franchiseMap.set(token, {
            token,
            title: displayTitle,
            isFavorite: isFav,
            score: activeWeight,
          });
        }
      }
    } else if (hasRomFile(g)) {
      // Gentle background signal from user's linked ROM collection
      systemScoreMap[g.systemId] = (systemScoreMap[g.systemId] ?? 0) + 0.35;
      if (g.genre?.trim()) {
        addGenreScore(g.genre, 0.35);
      }
    }
  }

  for (const sysId of favSystems) {
    systemScoreMap[sysId] = (systemScoreMap[sysId] ?? 0) + 6;
  }
  recentSystems.forEach((sysId, idx) => {
    const bonus = Math.max(0.5, 2.5 - idx * 0.25);
    systemScoreMap[sysId] = (systemScoreMap[sysId] ?? 0) + bonus;
  });

  playedWithDates.sort((a, b) => b.lastPlayedMs - a.lastPlayedMs);
  const recentPlayedIds = new Set(playedWithDates.slice(0, recentLimit).map((x) => x.id));

  const hasHistory = playedCount > 0 || favoriteCount > 0 || favSystems.length > 0;

  const topGenres: GenreAffinity[] = [...genreDisplay.entries()]
    .map(([normGenre, genre]) => ({
      genre,
      normGenre,
      score: genreScoreMap[normGenre] ?? 0,
    }))
    .filter((x) => x.score >= 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const topSystems: SystemAffinity[] = Object.entries(systemScoreMap)
    .map(([sysId, score]) => {
      const sys = getSystem(sysId);
      return sys ? { system: sys, score } : null;
    })
    .filter((x): x is SystemAffinity => x !== null && x.score >= 1.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const preferredYear =
    weightedYearWeight > 0 ? Math.round(weightedYearSum / weightedYearWeight) : null;

  let preferredDecade: number | null = null;
  let bestDecadeWeight = 0;
  for (const [decade, weight] of decadeWeights.entries()) {
    if (weight > bestDecadeWeight) {
      bestDecadeWeight = weight;
      preferredDecade = decade;
    }
  }

  const franchiseSources = [...franchiseMap.values()].sort((a, b) => b.score - a.score);

  let summaryHeadline = "Explore clássicos para montar seu perfil de jogador";
  if (hasHistory) {
    const genrePart = topGenres
      .slice(0, 2)
      .map((g) => g.genre)
      .join(", ");
    const sysPart = topSystems
      .slice(0, 2)
      .map((s) => s.system.short)
      .join(", ");
    if (genrePart && sysPart) {
      summaryHeadline = `Seu perfil: ${genrePart} · ${sysPart}`;
    } else if (genrePart) {
      summaryHeadline = `Seu perfil: ${genrePart}`;
    } else if (sysPart) {
      summaryHeadline = `Seus consoles em alta: ${sysPart}`;
    } else {
      summaryHeadline = "Recomendações ajustadas ao seu histórico e favoritos";
    }
  }

  return {
    hasHistory,
    playedCount,
    favoriteCount,
    topGenres,
    genreScoreMap,
    topSystems,
    systemScoreMap,
    preferredYear,
    preferredDecade,
    franchiseSources,
    recentPlayedIds,
    summaryHeadline,
  };
}

function formatDecadeLabel(decade: number): string {
  const short = decade % 100;
  return `anos ${short === 0 ? "2000" : String(short).padStart(2, "0")}`;
}

function scoreCandidateForProfile(
  entry: GlobalIndexedGame,
  profile: GamerProfile,
  favoriteSystemIds: ReadonlySet<string>,
): { score: number; reason: string } {
  const g = entry.game;

  // Genre affinity
  let genreScore = 0;
  let matchedGenreLabel: string | undefined;
  if (g.genre?.trim()) {
    const exactNorm = entry.normGenre;
    const exactVal = profile.genreScoreMap[exactNorm] ?? 0;
    if (exactVal > 0) {
      genreScore = Math.min(18, exactVal * 1.4);
      matchedGenreLabel = g.genre.trim();
    } else {
      for (const tok of extractGenreTokens(g.genre)) {
        const tokVal = profile.genreScoreMap[tok] ?? 0;
        if (tokVal > genreScore) {
          genreScore = Math.min(14, tokVal * 1.1);
          matchedGenreLabel = g.genre.trim();
        }
      }
    }
  }

  // Franchise / keyword affinity
  let keywordScore = 0;
  let matchedFranchise: FranchiseAffinitySource | undefined;
  for (const src of profile.franchiseSources) {
    if (entry.keywords.includes(src.token)) {
      const val = Math.min(20, 6 + src.score * 0.9);
      if (val > keywordScore) {
        keywordScore = val;
        matchedFranchise = src;
      }
    }
  }

  // System affinity
  const rawSysScore = profile.systemScoreMap[entry.system.id] ?? 0;
  const systemScore = Math.min(14, rawSysScore * 0.95);
  const isFavSystem = favoriteSystemIds.has(entry.system.id);

  // Era / Year proximity
  let eraScore = 0;
  if (g.year && profile.preferredYear) {
    const diff = Math.abs(g.year - profile.preferredYear);
    if (diff <= 2) eraScore = 5.5;
    else if (diff <= 5) eraScore = 3.5;
    else if (diff <= 9) eraScore = 1.5;
  }

  const totalSignal = genreScore + keywordScore + systemScore + eraScore;
  if (totalSignal <= 0) {
    return { score: 0, reason: "" };
  }

  // Prefer unplayed or lightly played games and owned ROM files
  const unplayedBonus = g.plays === 0 ? 3.5 : g.plays === 1 ? 1 : -Math.min(6, g.plays);
  const fileBonus = entry.hasFile ? 3.2 : 0;
  const artBonus = g.coverUrl ? 1.0 : 0;
  const totalScore = totalSignal + unplayedBonus + fileBonus + artBonus;

  let reason: string;
  if (matchedFranchise && keywordScore >= 8) {
    reason = matchedFranchise.isFavorite
      ? `Parecido com seu favorito ${matchedFranchise.title}`
      : `Parecido com ${matchedFranchise.title}`;
  } else if (matchedGenreLabel && systemScore >= 5 && g.year) {
    reason = `No seu estilo de ${entry.system.short} (${g.year})`;
  } else if (matchedGenreLabel && genreScore >= systemScore * 0.85) {
    reason = `Porque você joga muito ${matchedGenreLabel}`;
  } else if (isFavSystem) {
    reason = `Do seu console favorito (${entry.system.short})`;
  } else if (systemScore >= 4) {
    reason = g.year
      ? `No seu estilo de ${entry.system.short} (${g.year})`
      : `Em alta nos seus consoles (${entry.system.short})`;
  } else if (profile.preferredDecade && eraScore >= 3.5) {
    reason = `Clássico dos ${formatDecadeLabel(profile.preferredDecade)}`;
  } else {
    reason = `Combina com seu perfil em ${entry.system.short}`;
  }

  return { score: totalScore, reason };
}

function selectWithSystemDiversity(
  candidates: RecommendedGame[],
  limit: number,
  maxPerSystem = 2,
): RecommendedGame[] {
  const picked: RecommendedGame[] = [];
  const overflow: RecommendedGame[] = [];
  const perSystemCount = new Map<string, number>();

  for (const cand of candidates) {
    const sysId = cand.item.system.id;
    const count = perSystemCount.get(sysId) ?? 0;
    if (count < maxPerSystem) {
      picked.push(cand);
      perSystemCount.set(sysId, count + 1);
      if (picked.length >= limit) return picked;
    } else {
      overflow.push(cand);
    }
  }

  for (const cand of overflow) {
    picked.push(cand);
    if (picked.length >= limit) break;
  }
  return picked;
}

function buildStarterSuggestions(index: GlobalSearchIndex, limit: number): RecommendedGame[] {
  const preferredSystemsOrder = [
    "snes",
    "ps1",
    "megadrive",
    "n64",
    "gba",
    "ps2",
    "arcade",
    "nes",
    "dreamcast",
    "psp",
  ];
  const orderBonus = new Map<string, number>();
  preferredSystemsOrder.forEach((id, idx) => {
    orderBonus.set(id, preferredSystemsOrder.length - idx);
  });

  const pool = index.items
    .filter((entry) => entry.isAvailable)
    .map((entry) => {
      const g = entry.game;
      const sysScore = orderBonus.get(entry.system.id) ?? 0;
      const score =
        sysScore * 2 +
        (entry.hasFile ? 12 : 0) +
        (g.coverUrl ? 5 : 0) +
        (g.genre ? 2 : 0) +
        (g.year ? 1 : 0);
      const reason = g.genre
        ? `Clássico de ${entry.system.short} · ${g.genre}`
        : g.year
          ? `Clássico de ${entry.system.short} (${g.year})`
          : `Destaque de ${entry.system.short}`;
      return { item: entry, score, reason };
    })
    .sort(
      (a, b) => b.score - a.score || a.item.cleanTitle.localeCompare(b.item.cleanTitle, "pt-BR"),
    );

  return selectWithSystemDiversity(pool, limit, 1);
}

export interface BuildRecommendationsOptions {
  favoriteSystemIds?: readonly string[] | undefined;
  recentSystemIds?: readonly string[] | undefined;
  nowMs?: number | undefined;
  limitPerSection?: number | undefined;
}

export function buildPersonalizedRecommendations(
  index: GlobalSearchIndex,
  opts: BuildRecommendationsOptions = {},
): RecommendationBundle {
  const limitPerSection = Math.max(1, opts.limitPerSection ?? 8);
  const availableGames = index.items.filter((e) => e.isAvailable).map((e) => e.game);

  const profile = analyzeGamerProfile(availableGames, {
    favoriteSystemIds: opts.favoriteSystemIds,
    recentSystemIds: opts.recentSystemIds,
    nowMs: opts.nowMs,
  });

  if (!profile.hasHistory) {
    return {
      profile,
      readyToPlay: [],
      discoveries: [],
      starterSuggestions: buildStarterSuggestions(index, Math.max(limitPerSection, 10)),
      isStarterFallback: true,
    };
  }

  const favSystemSet = new Set(opts.favoriteSystemIds ?? []);
  const readyCandidates: RecommendedGame[] = [];
  const discoveryCandidates: RecommendedGame[] = [];

  for (const entry of index.items) {
    const g = entry.game;
    if (profile.recentPlayedIds.has(g.id)) continue;

    const { score, reason } = scoreCandidateForProfile(entry, profile, favSystemSet);
    if (score <= 0) continue;

    if (entry.isAvailable) {
      // Do not re-recommend games the user already beat/played heavily unless nothing else exists
      const playsPenalty = g.plays > 2 ? g.plays * 2.5 : 0;
      const adjusted = score - playsPenalty;
      if (adjusted > 0) {
        readyCandidates.push({ item: entry, score: adjusted, reason });
      }
    } else {
      discoveryCandidates.push({
        item: entry,
        score: score + 2.5,
        reason,
      });
    }
  }

  readyCandidates.sort(
    (a, b) => b.score - a.score || a.item.cleanTitle.localeCompare(b.item.cleanTitle, "pt-BR"),
  );

  const readyToPlay = selectWithSystemDiversity(readyCandidates, limitPerSection, 2);
  const pickedIds = new Set(readyToPlay.map((r) => r.item.game.id));

  // If no .dat catalogs are loaded yet (or very few discovery hits), allow unplayed non-recent collection gems as discoveries
  if (discoveryCandidates.length < limitPerSection) {
    for (const cand of readyCandidates) {
      if (pickedIds.has(cand.item.game.id)) continue;
      if (cand.item.game.plays > 0) continue;
      discoveryCandidates.push(cand);
    }
  }

  discoveryCandidates.sort(
    (a, b) => b.score - a.score || a.item.cleanTitle.localeCompare(b.item.cleanTitle, "pt-BR"),
  );

  const discoveries = selectWithSystemDiversity(
    discoveryCandidates.filter((c) => !pickedIds.has(c.item.game.id)),
    limitPerSection,
    2,
  );

  const isStarterFallback = readyToPlay.length === 0 && discoveries.length === 0;
  return {
    profile,
    readyToPlay,
    discoveries,
    starterSuggestions: isStarterFallback ? buildStarterSuggestions(index, limitPerSection) : [],
    isStarterFallback,
  };
}

export interface DeepLinkResolutionInput {
  targetGameId: string | undefined;
  currentFilter: LibraryFilter;
  currentList: readonly Game[];
  collectionGames: readonly Game[];
}

export interface DeepLinkResolutionResult {
  status: "idle" | "resolved" | "switch-filter" | "pending";
  index?: number | undefined;
  nextFilter?: LibraryFilter | undefined;
}

export function resolveDeepLinkTarget(input: DeepLinkResolutionInput): DeepLinkResolutionResult {
  const id = input.targetGameId?.trim();
  if (!id) return { status: "idle" };

  const inCurrentIdx = input.currentList.findIndex((g) => g.id === id);
  if (inCurrentIdx >= 0) {
    return { status: "resolved", index: inCurrentIdx };
  }

  const inCollection = input.collectionGames.find((g) => g.id === id);
  if (inCollection) {
    const isMissingEntry =
      inCollection.availability === "missing" || inCollection.id.startsWith("dat-missing-");
    const preferredFilter: LibraryFilter = isMissingEntry ? "collection" : "available";
    if (input.currentFilter !== preferredFilter) {
      return { status: "switch-filter", nextFilter: preferredFilter };
    }
    if (input.currentFilter !== "collection") {
      return { status: "switch-filter", nextFilter: "collection" };
    }
  } else if (id.startsWith("dat-missing-") && input.currentFilter !== "collection") {
    return { status: "switch-filter", nextFilter: "collection" };
  }

  return { status: "pending" };
}
