export interface DatRomEntry {
  name: string;
  size?: number | undefined;
  crc32?: string | undefined;
  md5?: string | undefined;
  sha1?: string | undefined;
}

export type ReleaseType = "Proto" | "Beta" | "Demo" | "Unl" | "Retail";

export interface DatVariantEntry {
  name: string;
  description: string;
  romName: string;
  size?: number | undefined;
  crc32?: string | undefined;
  md5?: string | undefined;
  sha1?: string | undefined;
  region: string;
  regions: string[];
  releaseTypes?: ReleaseType[] | undefined;
  revision?: string | undefined;
  year?: string | undefined;
  manufacturer?: string | undefined;
  cloneOf?: string | undefined;
  romOf?: string | undefined;
  sourceFile?: string | undefined;
  isClone?: boolean | undefined;
  isBios?: boolean | undefined;
  isDevice?: boolean | undefined;
  isMechanical?: boolean | undefined;
  isDemoOrBeta?: boolean | undefined;
  roms: DatRomEntry[];
}

export interface DatGameEntry extends DatVariantEntry {
  baseTitle: string;
  groupKey?: string | undefined;
  variants?: DatVariantEntry[] | undefined;
}

export interface DatHeader {
  name?: string | undefined;
  description?: string | undefined;
  version?: string | undefined;
  date?: string | undefined;
  author?: string | undefined;
}

export interface ParsedDatCatalog {
  header: DatHeader;
  entries: DatGameEntry[];
  format: "xml" | "clrmamepro";
}

export interface DatIndexVariantHit {
  entry: DatGameEntry;
  variant: DatVariantEntry;
}

export interface DatIndexes {
  bySha1: Map<string, DatGameEntry[]>;
  byCrc32: Map<string, DatGameEntry[]>;
  variantBySha1: Map<string, DatIndexVariantHit[]>;
  variantByCrc32: Map<string, DatIndexVariantHit[]>;
  byRomName: Map<string, DatGameEntry>;
  byNormalizedName: Map<string, DatGameEntry>;
}

const KNOWN_REGION_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(Brazil|Br|Pt-BR)\b/i, label: "Brazil" },
  { pattern: /\b(USA|U\.S\.A\.|United States)\b/i, label: "USA" },
  { pattern: /\bWorld\b/i, label: "World" },
  { pattern: /\b(Europe|Eur)\b/i, label: "Europe" },
  { pattern: /\b(Japan|Jpn)\b/i, label: "Japan" },
  { pattern: /\bAsia\b/i, label: "Asia" },
  { pattern: /\bKorea\b/i, label: "Korea" },
  {
    pattern:
      /\b(Other|Australia|Spain|France|Germany|Italy|Portugal|China|Taiwan|Canada|Latin America|Hong Kong|Russia|Sweden|Netherlands|Norway|Denmark|Finland|Poland|Greece|United Kingdom|UK|Scandinavia|Argentina|Mexico|New Zealand)\b/i,
    label: "Other",
  },
];

export function normalizeHexHash(
  raw: string | undefined,
  expectedLength?: number,
): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]+$/.test(cleaned)) return undefined;
  if (expectedLength && cleaned.length < expectedLength) {
    return cleaned.padStart(expectedLength, "0");
  }
  return cleaned;
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function cleanGameDisplayTitle(raw: string): string {
  const cleaned = raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || raw.trim();
}

export function inferRegionAndRevision(name: string): {
  region: string;
  regions: string[];
  releaseTypes: ReleaseType[];
  revision?: string | undefined;
  isDemoOrBeta: boolean;
  baseTitle: string;
} {
  const parens: string[] = [];
  const parenRe = /\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = parenRe.exec(name)) !== null) {
    if (m[1]) parens.push(m[1].trim());
  }

  const regions: string[] = [];
  const releaseTypes: ReleaseType[] = [];
  const pushRegion = (label: string) => {
    if (!regions.includes(label)) regions.push(label);
  };
  const pushReleaseType = (t: ReleaseType) => {
    if (!releaseTypes.includes(t)) releaseTypes.push(t);
  };

  let revision: string | undefined;
  let hasPtLang = false;

  for (const tag of parens) {
    const parts = tag
      .split(/[,+/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      for (const { pattern, label } of KNOWN_REGION_PATTERNS) {
        if (pattern.test(part)) {
          pushRegion(label);
        }
      }
    }
    if (/\bPt\b/i.test(tag)) hasPtLang = true;

    if (/^(Rev\s*[A-Z0-9.]+|v\d+(?:\.\d+)*|Alt(?:\s*\d+)?)$/i.test(tag)) {
      revision = tag;
    } else if (/\b(Rev\s*[A-Z0-9.]+|v\d+\.\d+)\b/i.test(tag) && !revision) {
      const revMatch = /\b(Rev\s*[A-Z0-9.]+|v\d+\.\d+)\b/i.exec(tag);
      if (revMatch?.[1]) revision = revMatch[1];
    }

    if (/\bProto(?:\b|\d)/i.test(tag)) {
      pushReleaseType("Proto");
    }
    if (/\bBeta(?:\b|\d)/i.test(tag)) {
      pushReleaseType("Beta");
    }
    if (/\b(Demo|Sample|Kiosk|Preview|Promo)(?:\b|\d)/i.test(tag)) {
      pushReleaseType("Demo");
    }
    if (/\b(Unl|Aftermarket|Pirate)\b/i.test(tag)) {
      pushReleaseType("Unl");
    }
  }

  if (regions.length === 0 && hasPtLang) {
    pushRegion("Brazil");
  }

  if (releaseTypes.length === 0) {
    releaseTypes.push("Retail");
  }

  const isDemoOrBeta = releaseTypes.some((t) => t !== "Retail");
  const region = regions.length > 0 ? regions.join(", ") : "Unknown";
  const baseTitle = cleanGameDisplayTitle(name);

  return { region, regions, releaseTypes, revision, isDemoOrBeta, baseTitle };
}

function unescapeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)));
}

function readXmlTagText(block: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = re.exec(block);
  if (!match?.[1]) return undefined;
  const cleaned = unescapeXml(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
  return cleaned || undefined;
}

function parseXmlAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrStr)) !== null) {
    const key = m[1]?.toLowerCase();
    const val = m[2] ?? m[3] ?? "";
    if (key) attrs[key] = unescapeXml(val);
  }
  return attrs;
}

function inferArcadeFlags(params: {
  name: string;
  description: string;
  cloneOfAttr?: string | undefined;
  romOfAttr?: string | undefined;
  sourceFile?: string | undefined;
  isBiosAttr?: string | undefined;
  isDeviceAttr?: string | undefined;
  isMechanicalAttr?: string | undefined;
  runnableAttr?: string | undefined;
}) {
  const {
    name,
    description,
    cloneOfAttr,
    romOfAttr,
    sourceFile,
    isBiosAttr,
    isDeviceAttr,
    isMechanicalAttr,
    runnableAttr,
  } = params;

  const isClone = Boolean(cloneOfAttr);
  const romOf = romOfAttr || undefined;
  const romOfLower = romOf?.toLowerCase();
  const cloneOf = cloneOfAttr || (romOfLower && romOfLower !== "neogeo" ? romOf : undefined);
  const isBios =
    isBiosAttr?.toLowerCase() === "yes" ||
    runnableAttr?.toLowerCase() === "no" ||
    /\[BIOS\]/i.test(description) ||
    /\[BIOS\]/i.test(name) ||
    name.toLowerCase() === "neogeo";
  const isDevice = isDeviceAttr?.toLowerCase() === "yes";
  const isMechanical = isMechanicalAttr?.toLowerCase() === "yes";

  return {
    cloneOf,
    romOf,
    sourceFile: sourceFile || undefined,
    isClone,
    isBios,
    isDevice,
    isMechanical,
  };
}

function parseXmlDat(raw: string): ParsedDatCatalog {
  const header: DatHeader = {};
  const headerMatch = /<header\b[^>]*>([\s\S]*?)<\/header>/i.exec(raw);
  if (headerMatch?.[1]) {
    const h = headerMatch[1];
    header.name = readXmlTagText(h, "name");
    header.description = readXmlTagText(h, "description");
    header.version = readXmlTagText(h, "version");
    header.date = readXmlTagText(h, "date");
    header.author = readXmlTagText(h, "author");
  }

  const entries: DatGameEntry[] = [];
  const gameRe = /<(game|machine)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const romRe = /<rom\b([^>]*?)(?:\/>|>[\s\S]*?<\/rom>)/gi;

  let gm: RegExpExecArray | null;
  while ((gm = gameRe.exec(raw)) !== null) {
    const gameAttrs = parseXmlAttributes(gm[2] ?? "");
    const body = gm[3] ?? "";
    const description = readXmlTagText(body, "description") ?? gameAttrs["name"] ?? "";
    const name = gameAttrs["name"] || description;
    if (!name) continue;

    const year = readXmlTagText(body, "year");
    const manufacturer = readXmlTagText(body, "manufacturer");
    const arcadeFlags = inferArcadeFlags({
      name,
      description,
      cloneOfAttr: gameAttrs["cloneof"],
      romOfAttr: gameAttrs["romof"],
      sourceFile: gameAttrs["sourcefile"],
      isBiosAttr: gameAttrs["isbios"],
      isDeviceAttr: gameAttrs["isdevice"],
      isMechanicalAttr: gameAttrs["ismechanical"],
      runnableAttr: gameAttrs["runnable"],
    });

    const roms: DatRomEntry[] = [];
    romRe.lastIndex = 0;
    let rm: RegExpExecArray | null;
    while ((rm = romRe.exec(body)) !== null) {
      const ra = parseXmlAttributes(rm[1] ?? "");
      const sizeNum = ra["size"] ? Number(ra["size"]) : undefined;
      roms.push({
        name: ra["name"] || `${name}.rom`,
        size: sizeNum !== undefined && Number.isFinite(sizeNum) ? sizeNum : undefined,
        crc32: normalizeHexHash(ra["crc"], 8),
        md5: normalizeHexHash(ra["md5"], 32),
        sha1: normalizeHexHash(ra["sha1"], 40),
      });
    }

    const primaryRom = roms[0];
    const meta = inferRegionAndRevision(description || name);
    entries.push({
      name,
      description: description || name,
      baseTitle: meta.baseTitle,
      romName: primaryRom?.name ?? `${name}.rom`,
      size: primaryRom?.size,
      crc32: primaryRom?.crc32,
      md5: primaryRom?.md5,
      sha1: primaryRom?.sha1,
      region: meta.region,
      regions: meta.regions,
      releaseTypes: meta.releaseTypes,
      revision: meta.revision,
      year,
      manufacturer,
      ...arcadeFlags,
      isDemoOrBeta: meta.isDemoOrBeta,
      roms,
    });
  }

  return { header, entries, format: "xml" };
}

function readClrField(block: string, key: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${key}\\s+(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s()]+))`, "im");
  const m = re.exec(block);
  const val = m?.[1] ?? m?.[2];
  return val ? val.replace(/\\"/g, '"').trim() : undefined;
}

function extractParenBlocks(source: string, keyword: string): string[] {
  const blocks: string[] = [];
  const re = new RegExp(`(?:^|\\s)${keyword}\\s*\\(`, "gim");
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const start = source.indexOf("(", m.index);
    if (start < 0) continue;
    let depth = 1;
    let i = start + 1;
    let inQuote = false;
    while (i < source.length && depth > 0) {
      const ch = source[i]!;
      if (ch === '"' && source[i - 1] !== "\\") {
        inQuote = !inQuote;
      } else if (!inQuote) {
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
      }
      i += 1;
    }
    if (depth === 0) {
      blocks.push(source.slice(start + 1, i - 1));
      re.lastIndex = i;
    }
  }
  return blocks;
}

function parseClrMameProDat(raw: string): ParsedDatCatalog {
  const header: DatHeader = {};
  const headerBlocks = extractParenBlocks(raw, "clrmamepro");
  if (headerBlocks[0]) {
    const h = headerBlocks[0];
    header.name = readClrField(h, "name");
    header.description = readClrField(h, "description");
    header.version = readClrField(h, "version");
    header.author = readClrField(h, "author");
  }

  const entries: DatGameEntry[] = [];
  const gameBlocks = [...extractParenBlocks(raw, "game"), ...extractParenBlocks(raw, "machine")];

  for (const body of gameBlocks) {
    const name = readClrField(body, "name");
    const description = readClrField(body, "description") ?? name;
    const gameName = name || description;
    if (!gameName) continue;

    const year = readClrField(body, "year");
    const manufacturer = readClrField(body, "manufacturer");
    const arcadeFlags = inferArcadeFlags({
      name: gameName,
      description: description || gameName,
      cloneOfAttr: readClrField(body, "cloneof"),
      romOfAttr: readClrField(body, "romof"),
      sourceFile: readClrField(body, "sourcefile"),
      isBiosAttr: readClrField(body, "isbios"),
      isDeviceAttr: readClrField(body, "isdevice"),
      isMechanicalAttr: readClrField(body, "ismechanical"),
      runnableAttr: readClrField(body, "runnable"),
    });

    const romBlocks = extractParenBlocks(body, "rom");
    const roms: DatRomEntry[] = romBlocks.map((rb) => {
      const sizeStr = readClrField(rb, "size");
      const sizeNum = sizeStr ? Number(sizeStr) : undefined;
      return {
        name: readClrField(rb, "name") ?? `${gameName}.rom`,
        size: sizeNum !== undefined && Number.isFinite(sizeNum) ? sizeNum : undefined,
        crc32: normalizeHexHash(readClrField(rb, "crc"), 8),
        md5: normalizeHexHash(readClrField(rb, "md5"), 32),
        sha1: normalizeHexHash(readClrField(rb, "sha1"), 40),
      };
    });

    const primaryRom = roms[0];
    const meta = inferRegionAndRevision(description || gameName);
    entries.push({
      name: gameName,
      description: description || gameName,
      baseTitle: meta.baseTitle,
      romName: primaryRom?.name ?? `${gameName}.rom`,
      size: primaryRom?.size,
      crc32: primaryRom?.crc32,
      md5: primaryRom?.md5,
      sha1: primaryRom?.sha1,
      region: meta.region,
      regions: meta.regions,
      releaseTypes: meta.releaseTypes,
      revision: meta.revision,
      year,
      manufacturer,
      ...arcadeFlags,
      isDemoOrBeta: meta.isDemoOrBeta,
      roms,
    });
  }

  return { header, entries, format: "clrmamepro" };
}

export function parseDatContent(raw: string): ParsedDatCatalog {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("<") || /<(?:datafile|game|machine)\b/i.test(trimmed.slice(0, 2048))) {
    return parseXmlDat(raw);
  }
  return parseClrMameProDat(raw);
}

const REGION_PRIORITY: Record<string, number> = {
  Brazil: 100,
  USA: 90,
  World: 85,
  Europe: 80,
  Other: 60,
  Japan: 50,
  Asia: 45,
  Korea: 40,
};

function scoreEntryFor1G1R(
  entry: DatVariantEntry & { baseTitle?: string | undefined },
  preferredTitlesOrHashes?: Set<string>,
): number {
  let score = 0;

  if (preferredTitlesOrHashes) {
    if (
      (entry.sha1 && preferredTitlesOrHashes.has(entry.sha1)) ||
      (entry.crc32 && preferredTitlesOrHashes.has(entry.crc32)) ||
      preferredTitlesOrHashes.has(normalizeMatchText(entry.name))
    ) {
      score += 50000;
    }
  }

  // Official final retail builds always rank above Proto/Beta/Demo/Unl.
  if (!entry.isDemoOrBeta) {
    score += 10000;
  } else {
    const types = entry.releaseTypes ?? [];
    if (types.includes("Beta")) score += 300;
    else if (types.includes("Demo")) score += 200;
    else if (types.includes("Proto")) score += 100;
  }

  // Standard region priority; exclusives of any region still win their own group.
  let bestRegion = 10;
  for (const reg of entry.regions) {
    const pts = REGION_PRIORITY[reg] ?? 20;
    if (pts > bestRegion) bestRegion = pts;
  }
  if (/\bPt\b/i.test(entry.name) && bestRegion < 95) {
    bestRegion = 95;
  }
  score += bestRegion * 10;

  // Prefer non-clone parent sets in Arcade DATs when tied.
  if (!entry.isClone && !entry.cloneOf) {
    score += 15;
  }

  // Prefer newer revisions (Rev 2 > Rev 1 > Rev A > unrevised, v1.02 > v1.01).
  if (entry.revision) {
    const verMatch = /v(\d+)(?:\.(\d+))?/i.exec(entry.revision);
    const revNum = /\d+/.exec(entry.revision)?.[0];
    const letter = /Rev\s*([A-Z])/i.exec(entry.revision)?.[1];
    if (verMatch?.[1]) {
      const major = Number(verMatch[1]);
      const minor = verMatch[2] ? Number(verMatch[2]) : 0;
      score += Math.min(80, major * 10 + minor);
    } else if (revNum) {
      score += Math.min(80, 10 + Number(revNum));
    } else if (letter) {
      score += Math.min(80, 10 + (letter.toUpperCase().charCodeAt(0) - 64));
    } else {
      score += 5;
    }
  }

  return score;
}

export function toDatVariantEntry(entry: DatVariantEntry | DatGameEntry): DatVariantEntry {
  return {
    name: entry.name,
    description: entry.description,
    romName: entry.romName,
    size: entry.size,
    crc32: entry.crc32,
    md5: entry.md5,
    sha1: entry.sha1,
    region: entry.region,
    regions: [...entry.regions],
    releaseTypes: entry.releaseTypes ? [...entry.releaseTypes] : undefined,
    revision: entry.revision,
    year: entry.year,
    manufacturer: entry.manufacturer,
    cloneOf: entry.cloneOf,
    romOf: entry.romOf,
    sourceFile: entry.sourceFile,
    isClone: entry.isClone,
    isBios: entry.isBios,
    isDevice: entry.isDevice,
    isMechanical: entry.isMechanical,
    isDemoOrBeta: entry.isDemoOrBeta,
    roms: entry.roms.map((r) => ({ ...r })),
  };
}

export function getDatEntryGroupKey(
  entry: Pick<DatGameEntry, "groupKey" | "cloneOf" | "baseTitle" | "name">,
): string {
  if (entry.groupKey) return entry.groupKey;
  if (entry.cloneOf) return `clone:${normalizeMatchText(entry.cloneOf)}`;
  return `title:${normalizeMatchText(entry.baseTitle || entry.name)}`;
}

export function promoteVariantOnDatEntry(entry: DatGameEntry, variantName: string): DatGameEntry {
  const variants = entry.variants;
  if (!variants || variants.length === 0) return entry;
  const targetLower = variantName.trim().toLowerCase();
  const match = variants.find((v) => v.name.toLowerCase() === targetLower);
  if (!match) return entry;

  return {
    ...toDatVariantEntry(match),
    baseTitle: cleanGameDisplayTitle(entry.baseTitle || match.description || match.name),
    groupKey: entry.groupKey,
    variants,
  };
}

/**
 * Collapses multiple regional/revision releases (and clones) of the same game into a single
 * representative entry (1 Game, 1 ROM), electing 1 default principal version while preserving
 * all variants inside `variants[]`.
 */
export function apply1G1R(
  entries: readonly DatGameEntry[],
  preferredTitlesOrHashes?: Set<string>,
): DatGameEntry[] {
  // Flatten any pre-grouped entries so repeated apply1G1R calls remain idempotent.
  const flat: DatGameEntry[] = [];
  for (const entry of entries) {
    if (entry.variants && entry.variants.length > 0) {
      for (const v of entry.variants) {
        const meta = inferRegionAndRevision(v.description || v.name);
        flat.push({
          ...toDatVariantEntry(v),
          baseTitle: entry.baseTitle || meta.baseTitle,
        });
      }
    } else {
      flat.push(entry);
    }
  }

  // Track which parent entry names are referenced by cloneOf so parents and clones share a key.
  const referencedParents = new Set<string>();
  const entryByName = new Map<string, DatGameEntry>();
  for (const entry of flat) {
    const key = entry.name.toLowerCase();
    if (!entryByName.has(key)) entryByName.set(key, entry);
    if (entry.cloneOf) referencedParents.add(entry.cloneOf.toLowerCase());
  }

  const resolveKey = (entry: DatGameEntry): string => {
    if (entry.cloneOf) {
      let curName = entry.cloneOf.toLowerCase();
      for (let hop = 0; hop < 3; hop += 1) {
        const parent = entryByName.get(curName);
        if (!parent?.cloneOf) break;
        curName = parent.cloneOf.toLowerCase();
      }
      return `clone:${normalizeMatchText(curName)}`;
    }
    if (referencedParents.has(entry.name.toLowerCase())) {
      return `clone:${normalizeMatchText(entry.name)}`;
    }
    const base =
      entry.baseTitle || inferRegionAndRevision(entry.description || entry.name).baseTitle;
    return `title:${normalizeMatchText(base || entry.name)}`;
  };

  interface GroupBucket {
    order: number;
    groupKey: string;
    items: { entry: DatGameEntry; score: number; order: number }[];
  }

  const groups = new Map<string, GroupBucket>();

  flat.forEach((entry, idx) => {
    const groupKey = resolveKey(entry);
    const score = scoreEntryFor1G1R(entry, preferredTitlesOrHashes);
    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = { order: idx, groupKey, items: [] };
      groups.set(groupKey, bucket);
    }
    bucket.items.push({ entry, score, order: idx });
  });

  const orderedBuckets = [...groups.values()].sort((a, b) => a.order - b.order);

  return orderedBuckets.map((bucket) => {
    const sorted = [...bucket.items].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.order - b.order;
    });

    const winner = sorted[0]!.entry;
    const seenVariantKeys = new Set<string>();
    const variants: DatVariantEntry[] = [];

    for (const item of sorted) {
      const v = toDatVariantEntry(item.entry);
      const dedupeKey = `${v.name.toLowerCase()}::${v.crc32 ?? ""}::${v.sha1 ?? ""}`;
      if (seenVariantKeys.has(dedupeKey)) continue;
      seenVariantKeys.add(dedupeKey);
      variants.push(v);
    }

    const baseTitle = cleanGameDisplayTitle(winner.baseTitle || winner.description || winner.name);

    return {
      ...toDatVariantEntry(winner),
      baseTitle,
      groupKey: bucket.groupKey,
      variants,
    };
  });
}

export function buildDatIndexes(entries: readonly DatGameEntry[]): DatIndexes {
  const bySha1 = new Map<string, DatGameEntry[]>();
  const byCrc32 = new Map<string, DatGameEntry[]>();
  const variantBySha1 = new Map<string, DatIndexVariantHit[]>();
  const variantByCrc32 = new Map<string, DatIndexVariantHit[]>();
  const byRomName = new Map<string, DatGameEntry>();
  const byNormalizedName = new Map<string, DatGameEntry>();

  const indexRomSource = (entry: DatGameEntry, variant: DatVariantEntry) => {
    const normName = normalizeMatchText(variant.name);
    if (normName && !byNormalizedName.has(normName)) {
      byNormalizedName.set(normName, entry);
    }

    const roms =
      variant.roms.length > 0
        ? variant.roms
        : [
            {
              name: variant.romName,
              size: variant.size,
              crc32: variant.crc32,
              md5: variant.md5,
              sha1: variant.sha1,
            },
          ];

    for (const rom of roms) {
      if (rom.name) {
        const lowerRom = rom.name.toLowerCase();
        if (!byRomName.has(lowerRom)) byRomName.set(lowerRom, entry);
      }
      if (rom.sha1) {
        const arr = bySha1.get(rom.sha1);
        if (arr) {
          if (!arr.includes(entry)) arr.push(entry);
        } else {
          bySha1.set(rom.sha1, [entry]);
        }

        const vArr = variantBySha1.get(rom.sha1);
        if (vArr) {
          if (!vArr.some((h) => h.entry === entry && h.variant.name === variant.name)) {
            vArr.push({ entry, variant });
          }
        } else {
          variantBySha1.set(rom.sha1, [{ entry, variant }]);
        }
      }
      if (rom.crc32) {
        const arr = byCrc32.get(rom.crc32);
        if (arr) {
          if (!arr.includes(entry)) arr.push(entry);
        } else {
          byCrc32.set(rom.crc32, [entry]);
        }

        const vArr = variantByCrc32.get(rom.crc32);
        if (vArr) {
          if (!vArr.some((h) => h.entry === entry && h.variant.name === variant.name)) {
            vArr.push({ entry, variant });
          }
        } else {
          variantByCrc32.set(rom.crc32, [{ entry, variant }]);
        }
      }
    }
  };

  for (const entry of entries) {
    indexRomSource(entry, entry);
    if (entry.variants && entry.variants.length > 0) {
      for (const variant of entry.variants) {
        indexRomSource(entry, variant);
      }
    }
  }

  return {
    bySha1,
    byCrc32,
    variantBySha1,
    variantByCrc32,
    byRomName,
    byNormalizedName,
  };
}
