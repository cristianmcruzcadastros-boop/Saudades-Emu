import type { VerifiedSource } from "@/data/dat-sources";
import type { DatGameEntry, DatIndexes, DatVariantEntry, ReleaseType } from "@/lib/dat-parser";
import {
  cleanGameDisplayTitle,
  getDatEntryGroupKey,
  inferRegionAndRevision,
} from "@/lib/dat-parser";
import type { Game, GameDraft, GameSource, VariantRomRecord } from "@/lib/library-core";

export const FAST_CRC32_MAX_BYTES = 128 * 1024 * 1024; // 128 MB

/**
 * Container / compressed disc formats whose raw file CRC32 does not match the
 * uncompressed ROM/disc track CRC32 stored inside No-Intro / Redump .dat catalogs.
 */
const CONTAINER_OR_COMPRESSED_EXTENSIONS = new Set([
  "7z",
  "chd",
  "cso",
  "rvz",
  "gcz",
  "ciso",
  "wia",
  "wbfs",
  "pbp",
  "wux",
  "wud",
  "wua",
  "nsp",
  "xci",
  "nsz",
  "xcz",
  "vpk",
  "pkg",
  "cia",
  "3ds",
  "cci",
  "cxi",
  "god",
  "xiso",
]);

const DISC_DESCRIPTOR_EXTENSIONS = new Set(["cue", "gdi", "ccd", "mds", "m3u"]);
const DISC_TRACK_EXTENSIONS = new Set(["bin", "raw", "iso", "img", "wav", "ogg"]);

const IGNORED_NON_ROM_EXTENSIONS = new Set([
  "srm",
  "sav",
  "mcr",
  "mcd",
  "ps2",
  "state",
  "sta",
  "oops",
  "nv",
  "hi",
  "eep",
  "fla",
  "sra",
  "mpk",
  "brm",
  "txt",
  "nfo",
  "md",
  "pdf",
  "doc",
  "docx",
  "rtf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "ico",
  "xml",
  "dat",
  "db",
  "json",
  "ini",
  "cfg",
  "toml",
  "yaml",
  "yml",
  "log",
  "bak",
  "old",
  "tmp",
  "url",
  "lnk",
  "exe",
  "dll",
  "bat",
  "sh",
  "ps1",
  "ds_store",
]);

const SYSTEM_ROM_EXTENSIONS: Record<string, readonly string[]> = {
  channelf: ["bin", "chf", "rom", "zip", "7z"],
  atari2600: ["a26", "bin", "rom", "zip", "7z"],
  odyssey2: ["bin", "rom", "zip", "7z"],
  intellivision: ["int", "bin", "rom", "itv", "zip", "7z"],
  colecovision: ["col", "bin", "rom", "zip", "7z"],
  vectrex: ["vec", "bin", "rom", "gam", "zip", "7z"],
  atari5200: ["a52", "bin", "rom", "car", "zip", "7z"],
  nes: ["nes", "fds", "unf", "unif", "zip", "7z"],
  sg1000: ["sg", "bin", "rom", "sc", "zip", "7z"],
  scv: ["bin", "cart", "rom", "zip", "7z"],
  mastersystem: ["sms", "bin", "rom", "sg", "zip", "7z"],
  atari7800: ["a78", "bin", "cdf", "zip", "7z"],
  pcengine: ["pce", "sgx", "hes", "bin", "zip", "7z"],
  megadrive: ["md", "gen", "smd", "bin", "68k", "sgd", "zip", "7z"],
  pcecd: ["cue", "chd", "ccd", "toc", "m3u", "iso", "bin", "zip", "7z"],
  snes: ["sfc", "smc", "fig", "swc", "bs", "st", "zip", "7z"],
  "neogeo-aes": ["zip", "7z", "neo"],
  cdi: ["chd", "cue", "iso", "nrg", "bin", "zip", "7z"],
  segacd: ["cue", "chd", "iso", "m3u", "bin", "zip", "7z"],
  "3do": ["iso", "cue", "chd", "bin", "zip", "7z"],
  jaguar: ["j64", "jag", "rom", "abs", "cof", "bin", "zip", "7z"],
  neogeocd: ["cue", "chd", "iso", "bin", "zip", "7z"],
  sega32x: ["32x", "bin", "md", "smd", "zip", "7z"],
  saturn: ["cue", "chd", "iso", "mds", "ccd", "m3u", "bin", "zip", "7z"],
  ps1: ["cue", "chd", "pbp", "iso", "m3u", "ccd", "mds", "bin", "img", "zip", "7z"],
  jaguarcd: ["cue", "chd", "cdi", "nrg", "iso", "bin", "zip", "7z"],
  n64: ["z64", "n64", "v64", "ndd", "zip", "7z"],
  dreamcast: ["gdi", "chd", "cdi", "cue", "m3u", "iso", "bin", "raw", "zip", "7z"],
  ps2: ["iso", "chd", "cso", "gz", "bin", "mdf", "nrg", "img", "zip", "7z"],
  gamecube: ["iso", "rvz", "gcz", "ciso", "wia", "gcm", "dol", "elf", "m3u", "zip", "7z"],
  xbox: ["iso", "xiso", "cso", "cci", "zip", "7z"],
  "xbox-360": ["iso", "xex", "god", "zar", "zip", "7z"],
  ps3: ["iso", "pkg", "bin", "sfb", "zip", "7z"],
  wii: ["iso", "rvz", "wbfs", "gcz", "ciso", "wia", "wad", "dol", "elf", "m3u", "zip", "7z"],
  wiiu: ["wux", "wud", "wua", "rpx", "iso", "zip", "7z"],
  ps4: ["pkg", "zip", "7z"],
  gameandwatch: ["mgw", "zip", "7z"],
  gamepocket: ["bin", "rom", "zip", "7z"],
  gb: ["gb", "sgb", "rom", "zip", "7z"],
  lynx: ["lnx", "lyx", "o", "zip", "7z"],
  gamegear: ["gg", "sms", "bin", "zip", "7z"],
  supervision: ["sv", "bin", "rom", "zip", "7z"],
  virtualboy: ["vb", "vboy", "bin", "rom", "zip", "7z"],
  gbc: ["gbc", "gb", "sgb", "zip", "7z"],
  ngp: ["ngp", "ngc", "npc", "zip", "7z"],
  wonderswan: ["ws", "wsc", "pc2", "zip", "7z"],
  ngpc: ["ngc", "ngp", "npc", "zip", "7z"],
  wsc: ["wsc", "ws", "pc2", "zip", "7z"],
  gba: ["gba", "agb", "bin", "zip", "7z"],
  pokemini: ["min", "rom", "zip", "7z"],
  ngage: ["ngage", "sis", "symbian", "zip", "7z"],
  nds: ["nds", "dsi", "ids", "srl", "zip", "7z"],
  psp: ["iso", "cso", "chd", "pbp", "elf", "zip", "7z"],
  "3ds": ["3ds", "cci", "cia", "cxi", "app", "3dsx", "zip", "7z"],
  psvita: ["vpk", "pkg", "zip", "7z"],
  switch: ["nsp", "xci", "nsz", "xcz", "nro", "nso", "zip", "7z"],
  arcade: ["zip", "7z", "chd"],
};

const FALLBACK_ROM_EXTENSIONS = ["zip", "7z", "iso", "chd", "bin", "cue", "rom"];

export function getFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function getAllowedRomExtensions(systemId: string): string[] {
  const list = SYSTEM_ROM_EXTENSIONS[systemId] ?? FALLBACK_ROM_EXTENSIONS;
  return [...list];
}

export function isIgnoredNonRomFile(fileName: string, systemId?: string): boolean {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).toLowerCase();
  if (!base || base.startsWith(".")) return true;
  if (/\.state\d*$/i.test(base) || /\.state\.auto$/i.test(base)) return true;
  if (/\.(srm|sav|mcr|mcd)\.bak$/i.test(base)) return true;

  const ext = getFileExtension(base);
  if (!ext) return true;
  // Note: "md" is Mega Drive ROM extension; only treat ".md" as ignored doc outside megadrive/sega32x
  if (ext === "md") {
    if (systemId === "megadrive" || systemId === "sega32x") {
      return /^readme\.md$/i.test(base) || /^changelog\.md$/i.test(base);
    }
    return true;
  }
  return IGNORED_NON_ROM_EXTENSIONS.has(ext);
}

export function isCompatibleRomFileName(fileName: string, systemId: string): boolean {
  if (isIgnoredNonRomFile(fileName, systemId)) return false;
  const ext = getFileExtension(fileName);
  if (!ext) return false;
  return getAllowedRomExtensions(systemId).includes(ext);
}

export function isContainerOrCompressedRom(fileName: string): boolean {
  return CONTAINER_OR_COMPRESSED_EXTENSIONS.has(getFileExtension(fileName));
}

export function isDiscDescriptorFile(fileName: string): boolean {
  return DISC_DESCRIPTOR_EXTENSIONS.has(getFileExtension(fileName));
}

export function parseDiscDescriptorReferences(fileName: string, content: string): string[] {
  const ext = getFileExtension(fileName);
  const refs: string[] = [];
  const pushRef = (raw: string | undefined) => {
    const cleaned = raw?.trim().replace(/^["']|["']$/g, "");
    if (!cleaned) return;
    const base = cleaned.split(/[\\/]/).pop()?.trim();
    if (base) refs.push(base);
  };

  if (ext === "cue" || ext === "ccd") {
    const fileLineRe = /^\s*FILE\s+(?:"([^"]+)"|'([^']+)'|(\S+))/gim;
    let m: RegExpExecArray | null;
    while ((m = fileLineRe.exec(content)) !== null) {
      pushRef(m[1] ?? m[2] ?? m[3]);
    }
  } else if (ext === "gdi") {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const quoted = /"([^"]+)"/.exec(trimmed);
      if (quoted?.[1]) {
        pushRef(quoted[1]);
        continue;
      }
      const parts = trimmed.split(/\s+/);
      // GDI track lines: <trackNo> <lba> <type> <sectorSize> <filename> <offset>
      if (parts.length >= 5 && /^\d+$/.test(parts[0]!)) {
        pushRef(parts[4]);
      }
    }
  } else if (ext === "m3u") {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      pushRef(trimmed);
    }
  }

  return [...new Set(refs)];
}

export interface ScannedRawFile {
  path: string;
  name: string;
  sizeBytes: number;
  referencedTrackFiles?: string[] | undefined;
}

function normalizeTrackStem(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, "");
  return withoutExt
    .replace(/\s*\(Track\s*\d+(?:\s*of\s*\d+)?\)\s*$/i, "")
    .replace(/\s*\[Track\s*\d+(?:\s*of\s*\d+)?\]\s*$/i, "")
    .replace(/\s*[-–_.]+\s*Track\s*\d+\s*$/i, "")
    .replace(/\s*\((?:Audio|Data)\)\s*$/i, "")
    .trim()
    .toLowerCase();
}

/**
 * Filters raw directory files to valid extensions for `systemId` and deduplicates
 * multi-track disc helper files (.bin/.raw/.iso/.img/.wav) whenever a matching
 * .cue / .gdi / .ccd / .mds / .m3u descriptor exists in the folder.
 */
export function filterAndDeduplicateScannedFiles<T extends ScannedRawFile>(
  files: readonly T[],
  systemId: string,
  alwaysKeepPath?: string,
): T[] {
  const compatible = files.filter((f) => isCompatibleRomFileName(f.name, systemId));

  const descriptors = compatible.filter((f) => isDiscDescriptorFile(f.name));
  if (descriptors.length === 0) return compatible;

  const descriptorStems = new Set<string>();
  const referencedLowerNames = new Set<string>();
  const gdiStems = new Set<string>();

  for (const desc of descriptors) {
    const ext = getFileExtension(desc.name);
    const stem = desc.name
      .replace(/\.[^.]+$/, "")
      .trim()
      .toLowerCase();
    if (stem) descriptorStems.add(stem);
    if (ext === "gdi" && stem) gdiStems.add(stem);
    if (desc.referencedTrackFiles) {
      for (const ref of desc.referencedTrackFiles) {
        referencedLowerNames.add(ref.toLowerCase());
      }
    }
  }

  return compatible.filter((file) => {
    if (alwaysKeepPath && file.path === alwaysKeepPath) return true;

    const ext = getFileExtension(file.name);
    const lowerName = file.name.toLowerCase();
    const rawStem = file.name
      .replace(/\.[^.]+$/, "")
      .trim()
      .toLowerCase();

    // If both .gdi and .cue exist for the same Dreamcast game stem, keep .gdi only.
    if (ext === "cue" && gdiStems.has(rawStem)) {
      return false;
    }

    if (!DISC_TRACK_EXTENSIONS.has(ext)) {
      return true;
    }

    if (referencedLowerNames.has(lowerName)) {
      return false;
    }

    const cleanedTrackStem = normalizeTrackStem(file.name);
    if (descriptorStems.has(rawStem) || descriptorStems.has(cleanedTrackStem)) {
      return false;
    }

    // Generic multi-track filenames like track01.bin / track02.raw when a .cue/.gdi is present
    if (/^track[\s_-]*\d+$/i.test(rawStem)) {
      return false;
    }

    return true;
  });
}

export interface ZipCdEntryMeta {
  entryName: string;
  crc32: string;
  uncompressedSize: number;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

/**
 * Parses End of Central Directory + Central Directory bytes of a ZIP archive
 * to extract per-entry CRC32 checksums in O(entries) without decompressing.
 */
export function extractZipCentralDirectoryCrc32sFromTail(
  tailBytes: Uint8Array,
  tailStartOffset: number,
  readSlice: (start: number, end: number) => Uint8Array | Promise<Uint8Array>,
): Promise<ZipCdEntryMeta[]> | ZipCdEntryMeta[] {
  let eocdOffset = -1;
  for (let i = tailBytes.length - 22; i >= 0; i -= 1) {
    if (
      tailBytes[i] === 0x50 &&
      tailBytes[i + 1] === 0x4b &&
      tailBytes[i + 2] === 0x05 &&
      tailBytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const totalEntries = readU16LE(tailBytes, eocdOffset + 10);
  const cdSize = readU32LE(tailBytes, eocdOffset + 12);
  const cdOffset = readU32LE(tailBytes, eocdOffset + 16);

  // Skip ZIP64 sentinel values or invalid offsets
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff || cdSize === 0) {
    return [];
  }

  const parseCd = (cdBuf: Uint8Array): ZipCdEntryMeta[] => {
    const decoder = new TextDecoder();
    const out: ZipCdEntryMeta[] = [];
    let pos = 0;
    for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i += 1) {
      if (
        cdBuf[pos] !== 0x50 ||
        cdBuf[pos + 1] !== 0x4b ||
        cdBuf[pos + 2] !== 0x01 ||
        cdBuf[pos + 3] !== 0x02
      ) {
        break;
      }
      const crcVal = readU32LE(cdBuf, pos + 16);
      const uncompressedSize = readU32LE(cdBuf, pos + 24);
      const nameLen = readU16LE(cdBuf, pos + 28);
      const extraLen = readU16LE(cdBuf, pos + 30);
      const commentLen = readU16LE(cdBuf, pos + 32);
      const entryName = decoder.decode(cdBuf.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;
      if (!entryName || entryName.endsWith("/")) continue;
      out.push({
        entryName,
        crc32: crcVal.toString(16).padStart(8, "0").toLowerCase(),
        uncompressedSize,
      });
    }
    return out;
  };

  if (cdOffset >= tailStartOffset && cdOffset + cdSize <= tailStartOffset + tailBytes.length) {
    const relStart = cdOffset - tailStartOffset;
    return parseCd(tailBytes.subarray(relStart, relStart + cdSize));
  }

  const sliceResult = readSlice(cdOffset, cdOffset + cdSize);
  if (sliceResult instanceof Promise) {
    return sliceResult.then(parseCd);
  }
  return parseCd(sliceResult);
}

export interface ScannedFileWithHash extends ScannedRawFile {
  crc32s: string[];
  headerlessCrc32?: string | undefined;
}

export interface RomQuickCrcResult {
  crc32s: string[];
  headerlessCrc32?: string | undefined;
  skippedReason?: "large-file" | "container" | undefined;
}

export interface ScannedCatalogMatchItem {
  kind: "catalog";
  file: ScannedFileWithHash;
  displayTitle: string;
  officialName: string;
  matchedBy: "crc32" | "title-region" | "library";
  verified: boolean;
  crc32?: string | undefined;
  datEntry?: DatGameEntry | undefined;
  matchedVariant?: DatVariantEntry | undefined;
  existingGameId?: string | undefined;
  region?: string | undefined;
  regions?: string[] | undefined;
  releaseTypes?: ReleaseType[] | undefined;
  year?: number | undefined;
}

export interface ScannedUncatalogedItem {
  kind: "uncataloged";
  file: ScannedFileWithHash;
  displayTitle: string;
  crc32?: string | undefined;
  isLikelyHack: boolean;
  existingGameId?: string | undefined;
  region?: string | undefined;
  regions?: string[] | undefined;
  releaseTypes?: ReleaseType[] | undefined;
}

export type ScannedMatchItem = ScannedCatalogMatchItem | ScannedUncatalogedItem;

export interface FolderScanMatchSummary {
  clickedTargetFileMatch: ScannedMatchItem | null;
  recognized: ScannedCatalogMatchItem[];
  uncataloged: ScannedUncatalogedItem[];
  totalCompatible: number;
}

const HACK_OR_MOD_PATTERNS =
  /\b(hack|homebrew|mod|traducao|tradução|traduzido|pt-?br|t-?br|t\+|translated|fanmade|redux|romhack)\b|\[(?:T[+-]|h\d*|f\d*|Hack)\]/i;

export function isLikelyHackFileName(fileName: string): boolean {
  const stem = fileName.replace(/\.[^.]+$/, "");
  return HACK_OR_MOD_PATTERNS.test(stem);
}

function normalizeTitleMatchKey(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(?:disc|disk|cd|dvd|side|part)\s*\d+\b/gi, " ")
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeFullStemKey(value: string): string {
  return value
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

function pickBestVariantByTitleAndRegion(entry: DatGameEntry, fileName: string): DatVariantEntry {
  const variants = entry.variants && entry.variants.length > 0 ? entry.variants : [entry];
  if (variants.length === 1) return variants[0]!;

  const stem = fileName.replace(/\.[^.]+$/, "");
  const fullStemKey = normalizeFullStemKey(stem);
  const fileMeta = inferRegionAndRevision(stem);
  const fileIsRetail = !fileMeta.isDemoOrBeta;

  let best = variants[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;

  variants.forEach((v, idx) => {
    let score = 0;
    if (normalizeFullStemKey(v.name) === fullStemKey) {
      score += 1000;
    }

    if (fileMeta.regions.length > 0 && v.regions.length > 0) {
      let overlap = 0;
      for (const r of fileMeta.regions) {
        if (v.regions.includes(r)) overlap += 1;
      }
      if (overlap > 0) score += overlap * 200;
      else score -= 60;
    }

    const variantIsRetail = !v.isDemoOrBeta;
    if (fileIsRetail === variantIsRetail) score += 150;
    else score -= 300;

    if (fileMeta.revision && v.revision) {
      if (fileMeta.revision.toLowerCase() === v.revision.toLowerCase()) score += 80;
    }

    // Slight tiebreaker to preserve 1G1R principal variant order
    score -= idx * 0.01;

    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  });

  return best;
}

function matchFileByCrc32AgainstDat(
  file: ScannedFileWithHash,
  indexes: DatIndexes,
): { entry: DatGameEntry; variant: DatVariantEntry; crc32: string } | null {
  const allCrcs = [file.headerlessCrc32, ...file.crc32s]
    .filter((c): c is string => Boolean(c))
    .map((c) => c.toLowerCase());

  if (allCrcs.length === 0) return null;

  const votes = new Map<
    string,
    { entry: DatGameEntry; variant: DatVariantEntry; crc32: string; votes: number }
  >();

  for (const crc of allCrcs) {
    const variantHits = indexes.variantByCrc32?.get(crc);
    const fallbackHits = indexes.byCrc32.get(crc);
    const hits =
      variantHits && variantHits.length > 0
        ? variantHits
        : (fallbackHits ?? []).map((entry) => ({ entry, variant: entry }));

    if (hits.length === 0) continue;

    if (allCrcs.length === 1) {
      const exactSize = hits.find(
        (h) =>
          h.variant.size === file.sizeBytes ||
          h.variant.roms.some((r) => r.size === file.sizeBytes),
      );
      const picked = exactSize ?? hits[0]!;
      return { entry: picked.entry, variant: picked.variant, crc32: crc };
    }

    for (const hit of hits) {
      const key = `${hit.entry.name}::${hit.variant.name}`;
      const prev = votes.get(key);
      if (prev) prev.votes += 1;
      else votes.set(key, { entry: hit.entry, variant: hit.variant, crc32: crc, votes: 1 });
    }
  }

  if (votes.size === 0) return null;

  const stemLower = file.name.replace(/\.[^.]+$/, "").toLowerCase();
  let winner: {
    entry: DatGameEntry;
    variant: DatVariantEntry;
    crc32: string;
    score: number;
  } | null = null;

  for (const item of votes.values()) {
    const nameBoost = item.variant.name.toLowerCase() === stemLower ? 1000 : 0;
    const score = item.votes * 10 + nameBoost;
    if (!winner || score > winner.score) {
      winner = { entry: item.entry, variant: item.variant, crc32: item.crc32, score };
    }
  }

  return winner ? { entry: winner.entry, variant: winner.variant, crc32: winner.crc32 } : null;
}

function buildDatTitleLookup(datEntries: readonly DatGameEntry[]): Map<string, DatGameEntry[]> {
  const byTitle = new Map<string, DatGameEntry[]>();
  for (const entry of datEntries) {
    const keys = new Set<string>();
    const k1 = normalizeTitleMatchKey(entry.baseTitle || entry.description || entry.name);
    if (k1) keys.add(k1);
    const k2 = normalizeTitleMatchKey(entry.name);
    if (k2) keys.add(k2);
    for (const k of keys) {
      const arr = byTitle.get(k);
      if (arr) arr.push(entry);
      else byTitle.set(k, [entry]);
    }
  }
  return byTitle;
}

function findExistingGameForMatch(
  existingGames: readonly Game[],
  params: {
    datEntry?: DatGameEntry | undefined;
    variantName?: string | undefined;
    crc32?: string | undefined;
    titleKey?: string | undefined;
    fileName?: string | undefined;
  },
): Game | undefined {
  const groupKey = params.datEntry ? getDatEntryGroupKey(params.datEntry) : undefined;
  const crcLower = params.crc32?.toLowerCase();
  const officialLower = params.variantName?.toLowerCase();
  const fileLower = params.fileName?.toLowerCase();

  for (const g of existingGames) {
    if (g.availability === "missing") continue;
    if (groupKey && g.datGroupKey === groupKey) return g;
    if (crcLower && g.crc32?.toLowerCase() === crcLower) return g;
    if (officialLower && g.officialName?.toLowerCase() === officialLower) return g;
    if (fileLower && g.romFileName?.toLowerCase() === fileLower) return g;
  }

  if (!params.titleKey) return undefined;
  return existingGames.find(
    (g) =>
      g.availability !== "missing" &&
      normalizeTitleMatchKey(g.officialName || g.title) === params.titleKey,
  );
}

/**
 * Pure 2-level matcher:
 * - Level 1: For <= 128 MB files (or ZIP Central Directory CRC32), match CRC32 against .dat (including 1G1R variants[])
 *   and mark verified.
 * - Level 2: For > 128 MB files (or compressed container formats like .7z/.chd/.rvz without hack tags),
 *   match rapidly by normalized clean title + region.
 * - Also checks current system library games, and classifies unmatched files as uncataloged (hacks/homebrews/extras).
 */
export function matchScannedFilesToLibraryAndDat(params: {
  files: readonly ScannedFileWithHash[];
  systemId: string;
  libraryGames: readonly Game[];
  datEntries: readonly DatGameEntry[];
  datIndexes: DatIndexes | null;
  clickedGame?: Game | null | undefined;
  clickedFilePath?: string | undefined;
}): FolderScanMatchSummary {
  const { files, systemId, libraryGames, datEntries, datIndexes, clickedGame, clickedFilePath } =
    params;

  const sysGames = libraryGames.filter(
    (g) => g.systemId === systemId && g.availability !== "missing",
  );
  const byTitle = datEntries.length > 0 ? buildDatTitleLookup(datEntries) : new Map();

  let clickedTargetFileMatch: ScannedMatchItem | null = null;
  const recognized: ScannedCatalogMatchItem[] = [];
  const uncataloged: ScannedUncatalogedItem[] = [];

  for (const file of files) {
    const stem = file.name.replace(/\.[^.]+$/, "");
    const meta = inferRegionAndRevision(stem);
    const titleKey = normalizeTitleMatchKey(meta.baseTitle || stem);
    const hackByName = isLikelyHackFileName(file.name);
    const isContainer = isContainerOrCompressedRom(file.name);
    const isLarge = file.sizeBytes > FAST_CRC32_MAX_BYTES;
    const primaryCrc = file.headerlessCrc32 ?? file.crc32s[0];

    let matchedItem: ScannedMatchItem | null = null;

    // Level 1: CRC32 match against .dat (covers <= 128 MB raw ROMs and any ZIP with CD CRC32)
    if (datIndexes && (file.crc32s.length > 0 || file.headerlessCrc32)) {
      const crcMatch = matchFileByCrc32AgainstDat(file, datIndexes);
      if (crcMatch) {
        const existing = findExistingGameForMatch(sysGames, {
          datEntry: crcMatch.entry,
          variantName: crcMatch.variant.name,
          crc32: crcMatch.crc32,
          titleKey,
          fileName: file.name,
        });
        const parsedYear =
          crcMatch.variant.year && /^\d{4}$/.test(crcMatch.variant.year)
            ? Number(crcMatch.variant.year)
            : crcMatch.entry.year && /^\d{4}$/.test(crcMatch.entry.year)
              ? Number(crcMatch.entry.year)
              : undefined;

        matchedItem = {
          kind: "catalog",
          file,
          displayTitle: cleanGameDisplayTitle(
            crcMatch.entry.baseTitle || crcMatch.variant.description || crcMatch.variant.name,
          ),
          officialName: crcMatch.variant.name,
          matchedBy: "crc32",
          verified: true,
          crc32: crcMatch.crc32,
          datEntry: crcMatch.entry,
          matchedVariant: crcMatch.variant,
          existingGameId: existing?.id,
          region: crcMatch.variant.region !== "Unknown" ? crcMatch.variant.region : undefined,
          regions: crcMatch.variant.regions.length > 0 ? [...crcMatch.variant.regions] : undefined,
          releaseTypes: crcMatch.variant.releaseTypes
            ? [...crcMatch.variant.releaseTypes]
            : undefined,
          year: parsedYear,
        };
      }
    }

    // Level 2: Fast normalized title + region match for large ISOs (> 128 MB) or compressed containers (.7z/.chd/.rvz)
    if (!matchedItem && datEntries.length > 0 && !hackByName && (isLarge || isContainer)) {
      const candidates: DatGameEntry[] | undefined = titleKey ? byTitle.get(titleKey) : undefined;
      if (candidates && candidates.length > 0) {
        const entry = candidates[0]!;
        const variant = pickBestVariantByTitleAndRegion(entry, file.name);
        const existing = findExistingGameForMatch(sysGames, {
          datEntry: entry,
          variantName: variant.name,
          titleKey,
          fileName: file.name,
        });
        const parsedYear =
          variant.year && /^\d{4}$/.test(variant.year)
            ? Number(variant.year)
            : entry.year && /^\d{4}$/.test(entry.year)
              ? Number(entry.year)
              : undefined;

        matchedItem = {
          kind: "catalog",
          file,
          displayTitle: cleanGameDisplayTitle(
            entry.baseTitle || variant.description || variant.name,
          ),
          officialName: variant.name,
          matchedBy: "title-region",
          verified: false,
          crc32: primaryCrc,
          datEntry: entry,
          matchedVariant: variant,
          existingGameId: existing?.id,
          region: variant.region !== "Unknown" ? variant.region : undefined,
          regions: variant.regions.length > 0 ? [...variant.regions] : undefined,
          releaseTypes: variant.releaseTypes ? [...variant.releaseTypes] : undefined,
          year: parsedYear,
        };
      }
    }

    // Existing library match (when no .dat loaded, or matching an existing seed/manual game by title/CRC)
    if (!matchedItem && !hackByName && (datEntries.length === 0 || isLarge || isContainer)) {
      const existing = findExistingGameForMatch(sysGames, {
        crc32: primaryCrc,
        titleKey,
        fileName: file.name,
      });
      if (existing) {
        matchedItem = {
          kind: "catalog",
          file,
          displayTitle: cleanGameDisplayTitle(existing.title),
          officialName: existing.officialName ?? stem,
          matchedBy: "library",
          verified: existing.verificationStatus === "verified",
          crc32: primaryCrc,
          existingGameId: existing.id,
          region: meta.region !== "Unknown" ? meta.region : existing.region,
          regions: meta.regions.length > 0 ? meta.regions : existing.regions,
          releaseTypes: meta.releaseTypes.length > 0 ? meta.releaseTypes : existing.releaseTypes,
          year: existing.year,
        };
      }
    }

    if (!matchedItem) {
      matchedItem = {
        kind: "uncataloged",
        file,
        displayTitle: cleanGameDisplayTitle(meta.baseTitle || stem),
        crc32: primaryCrc,
        isLikelyHack: hackByName || (datEntries.length > 0 && !isLarge && !isContainer),
        region: meta.region !== "Unknown" ? meta.region : undefined,
        regions: meta.regions.length > 0 ? meta.regions : undefined,
        releaseTypes: meta.releaseTypes.length > 0 ? meta.releaseTypes : undefined,
      };
    }

    if (clickedFilePath && file.path === clickedFilePath) {
      clickedTargetFileMatch = matchedItem;
      continue;
    }

    if (matchedItem.kind === "catalog") {
      recognized.push(matchedItem);
    } else {
      uncataloged.push(matchedItem);
    }
  }

  // In Web folder-scan mode (no explicit clickedFilePath yet), identify if one scanned file belongs to clickedGame
  if (!clickedFilePath && clickedGame) {
    const targetGroupKey = clickedGame.datGroupKey;
    const targetOfficialLower = clickedGame.officialName?.toLowerCase();
    const targetTitleKey = normalizeTitleMatchKey(clickedGame.officialName || clickedGame.title);

    const findMatchIndex = (items: readonly ScannedMatchItem[]) =>
      items.findIndex((item) => {
        if (item.kind === "catalog") {
          if (item.existingGameId && item.existingGameId === clickedGame.id) return true;
          if (
            targetGroupKey &&
            item.datEntry &&
            getDatEntryGroupKey(item.datEntry) === targetGroupKey
          ) {
            return true;
          }
          if (targetOfficialLower && item.officialName.toLowerCase() === targetOfficialLower) {
            return true;
          }
        }
        return Boolean(
          targetTitleKey && normalizeTitleMatchKey(item.displayTitle) === targetTitleKey,
        );
      });

    const recIdx = findMatchIndex(recognized);
    if (recIdx >= 0) {
      clickedTargetFileMatch = recognized.splice(recIdx, 1)[0]!;
    } else {
      const uncIdx = findMatchIndex(uncataloged);
      if (uncIdx >= 0) {
        clickedTargetFileMatch = uncataloged.splice(uncIdx, 1)[0]!;
      }
    }
  }

  recognized.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle, "pt-BR"));
  uncataloged.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle, "pt-BR"));

  return {
    clickedTargetFileMatch,
    recognized,
    uncataloged,
    totalCompatible: files.length,
  };
}

export interface BatchRomLinkInput {
  item: ScannedMatchItem;
  /** Optional explicit game target (e.g. the clicked game even if its file CRC/name differs). */
  overrideTargetGame?: Game | undefined;
}

export function buildBatchGamePatchOrDraft(params: {
  item: ScannedMatchItem;
  overrideTargetGame?: Game | undefined;
  verifiedSource: VerifiedSource;
  artResolver?: (officialName: string) => {
    coverUrl?: string | undefined;
    screenshots?: string[] | undefined;
  };
}): {
  targetGameId?: string | undefined;
  patch?: Partial<Game> | undefined;
  draft: GameDraft;
} {
  const { item, overrideTargetGame, verifiedSource, artResolver } = params;
  const file = item.file;
  const target = overrideTargetGame;

  if (item.kind === "catalog") {
    const art = artResolver?.(item.officialName);
    const variantName = item.matchedVariant?.name ?? item.officialName;
    const datGroupKey = item.datEntry ? getDatEntryGroupKey(item.datEntry) : target?.datGroupKey;
    const source: GameSource = target?.driveFileId ? "both" : "local";

    const variantRecord: VariantRomRecord = {
      variantName,
      localRomPath: file.path,
      romPath: file.path,
      driveFileId: target?.driveFileId,
      romFileName: file.name,
      fileSize: file.sizeBytes,
      source,
      crc32: item.crc32,
      verificationStatus: item.verified ? "verified" : target?.verificationStatus,
    };

    const targetId =
      target && target.availability !== "missing" && !target.id.startsWith("dat-missing-")
        ? target.id
        : item.existingGameId;

    const patch: Partial<Game> = {
      title: target ? cleanGameDisplayTitle(target.title || item.displayTitle) : item.displayTitle,
      officialName: variantName,
      preferredVariantName: variantName,
      datGroupKey,
      romPath: file.path,
      localRomPath: file.path,
      romFileName: file.name,
      romSizeBytes: file.sizeBytes,
      fileSize: file.sizeBytes,
      source,
      availability: "available",
      crc32: item.crc32 ?? target?.crc32,
      region: item.region ?? target?.region,
      regions: item.regions ?? target?.regions,
      releaseTypes: item.releaseTypes ?? target?.releaseTypes,
      year: target?.year ?? item.year,
      coverUrl: target?.coverUrl || art?.coverUrl,
      screenshots: target?.screenshots?.some(Boolean) ? target.screenshots : art?.screenshots,
      ...(item.verified
        ? {
            verificationStatus: "verified" as const,
            verifiedSource,
            verifiedVariantName: variantName,
            isHack: false,
          }
        : {}),
      variantRoms: {
        ...(target?.variantRoms ?? {}),
        [variantName]: variantRecord,
      },
    };

    const draft: GameDraft = {
      title: patch.title ?? item.displayTitle,
      officialName: variantName,
      preferredVariantName: variantName,
      datGroupKey,
      romPath: file.path,
      localRomPath: file.path,
      romFileName: file.name,
      romSizeBytes: file.sizeBytes,
      fileSize: file.sizeBytes,
      source: "local",
      availability: "available",
      crc32: item.crc32,
      region: item.region ?? target?.region,
      regions: item.regions ?? target?.regions,
      releaseTypes: item.releaseTypes ?? target?.releaseTypes,
      year: target?.year ?? item.year,
      coverUrl: target?.coverUrl || art?.coverUrl,
      screenshots: target?.screenshots?.some(Boolean) ? target.screenshots : art?.screenshots,
      verificationStatus: item.verified ? "verified" : undefined,
      verifiedSource: item.verified ? verifiedSource : undefined,
      verifiedVariantName: item.verified ? variantName : undefined,
      isHack: item.verified ? false : undefined,
      variantRoms: {
        [variantName]: variantRecord,
      },
    };

    return { targetGameId: targetId, patch, draft };
  }

  // Uncataloged (hacks / homebrews / extras)
  const source: GameSource = target?.driveFileId ? "both" : "local";
  const targetId =
    target && target.availability !== "missing" && !target.id.startsWith("dat-missing-")
      ? target.id
      : item.existingGameId;
  const title = target
    ? cleanGameDisplayTitle(target.title || item.displayTitle)
    : item.displayTitle;

  const patch: Partial<Game> = {
    title,
    romPath: file.path,
    localRomPath: file.path,
    romFileName: file.name,
    romSizeBytes: file.sizeBytes,
    fileSize: file.sizeBytes,
    source,
    availability: "available",
    crc32: item.crc32 ?? target?.crc32,
    region: item.region ?? target?.region,
    regions: item.regions ?? target?.regions,
    releaseTypes: item.releaseTypes ?? target?.releaseTypes,
    verificationStatus: "unverified-or-hack",
    isHack: item.isLikelyHack ? true : target?.isHack,
  };

  const draft: GameDraft = {
    title,
    officialName: target?.officialName,
    preferredVariantName: target?.preferredVariantName,
    datGroupKey: target?.datGroupKey,
    romPath: file.path,
    localRomPath: file.path,
    romFileName: file.name,
    romSizeBytes: file.sizeBytes,
    fileSize: file.sizeBytes,
    source: "local",
    availability: "available",
    crc32: item.crc32,
    region: item.region ?? target?.region,
    regions: item.regions ?? target?.regions,
    releaseTypes: item.releaseTypes ?? target?.releaseTypes,
    year: target?.year,
    genre: target?.genre,
    coverUrl: target?.coverUrl,
    screenshots: target?.screenshots,
    verificationStatus: "unverified-or-hack",
    isHack: item.isLikelyHack ? true : undefined,
  };

  return { targetGameId: targetId, patch, draft };
}
