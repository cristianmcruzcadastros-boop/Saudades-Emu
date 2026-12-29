import type {
  DatGameEntry,
  DatIndexes,
  DatIndexVariantHit,
  DatVariantEntry,
} from "@/lib/dat-parser";

export interface RomHashCandidate {
  crc32: string;
  sha1: string;
  size: number;
  entryName?: string | undefined;
  headerlessCrc32?: string | undefined;
  headerlessSha1?: string | undefined;
  headerlessSize?: number | undefined;
}

export interface RomHashOutput {
  primary: RomHashCandidate;
  entries: RomHashCandidate[];
}

export type DatHashMatchResult =
  | {
      matched: true;
      entry: DatGameEntry;
      matchedVariant: DatVariantEntry;
      crc32: string;
      sha1: string;
      matchedBy: "sha1" | "crc32" | "fbneo-zip";
    }
  | {
      matched: false;
      crc32: string;
      sha1: string;
    };

// Precomputed standard IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export class Crc32Hasher {
  private crc = 0xffffffff;

  update(chunk: Uint8Array): this {
    let c = this.crc;
    for (let i = 0; i < chunk.length; i += 1) {
      c = CRC32_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
    }
    this.crc = c;
    return this;
  }

  digestHex(): string {
    return ((this.crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
  }
}

export function crc32Bytes(data: Uint8Array): string {
  return new Crc32Hasher().update(data).digestHex();
}

export async function sha1Bytes(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API indisponível neste ambiente para cálculo SHA-1.");
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await subtle.digest("SHA-1", copy.buffer);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export function hasInesHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length > 16 &&
    bytes[0] === 0x4e && // 'N'
    bytes[1] === 0x45 && // 'E'
    bytes[2] === 0x53 && // 'S'
    bytes[3] === 0x1a
  );
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Descompressão deflate-raw indisponível neste navegador.");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  void writer.write(copy).then(() => writer.close());
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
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

export interface ExtractedZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Lightweight browser-safe ZIP reader supporting Stored (method 0) and Deflate (method 8)
 * using Central Directory headers (fallback to Local File Headers).
 */
export async function extractZipEntries(zipBytes: Uint8Array): Promise<ExtractedZipEntry[]> {
  const entries: ExtractedZipEntry[] = [];
  const decoder = new TextDecoder();

  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = readU16LE(zipBytes, eocdOffset + 10);
    const cdOffset = readU32LE(zipBytes, eocdOffset + 16);
    let pos = cdOffset;

    for (let i = 0; i < totalEntries && pos + 46 <= eocdOffset; i += 1) {
      if (
        zipBytes[pos] !== 0x50 ||
        zipBytes[pos + 1] !== 0x4b ||
        zipBytes[pos + 2] !== 0x01 ||
        zipBytes[pos + 3] !== 0x02
      ) {
        break;
      }
      const method = readU16LE(zipBytes, pos + 10);
      const compSize = readU32LE(zipBytes, pos + 20);
      const nameLen = readU16LE(zipBytes, pos + 28);
      const extraLen = readU16LE(zipBytes, pos + 30);
      const commentLen = readU16LE(zipBytes, pos + 32);
      const localOffset = readU32LE(zipBytes, pos + 42);
      const name = decoder.decode(zipBytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith("/") || localOffset + 30 > zipBytes.length) continue;
      if (
        zipBytes[localOffset] !== 0x50 ||
        zipBytes[localOffset + 1] !== 0x4b ||
        zipBytes[localOffset + 2] !== 0x03 ||
        zipBytes[localOffset + 3] !== 0x04
      ) {
        continue;
      }
      const lNameLen = readU16LE(zipBytes, localOffset + 26);
      const lExtraLen = readU16LE(zipBytes, localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const compSlice = zipBytes.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        entries.push({ name, data: compSlice });
      } else if (method === 8) {
        try {
          const inflated = await inflateRawBytes(compSlice);
          entries.push({ name, data: inflated });
        } catch {
          // Skip unreadable compressed entry gracefully.
        }
      }
    }
    return entries;
  }

  return entries;
}

async function hashSingleBuffer(
  bytes: Uint8Array,
  systemId?: string,
  entryName?: string,
): Promise<RomHashCandidate> {
  const crc32 = crc32Bytes(bytes);
  const sha1 = await sha1Bytes(bytes);

  if (systemId === "nes" && hasInesHeader(bytes)) {
    const headerless = bytes.subarray(16);
    return {
      crc32,
      sha1,
      size: bytes.length,
      entryName,
      headerlessCrc32: crc32Bytes(headerless),
      headerlessSha1: await sha1Bytes(headerless),
      headerlessSize: headerless.length,
    };
  }

  return { crc32, sha1, size: bytes.length, entryName };
}

function isZipBytes(bytes: Uint8Array, fileName: string): boolean {
  if (fileName.toLowerCase().endsWith(".zip")) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export async function hashRomBytes(
  bytes: Uint8Array,
  fileName: string,
  systemId?: string,
): Promise<RomHashOutput> {
  if (isZipBytes(bytes, fileName)) {
    const inner = await extractZipEntries(bytes);
    if (inner.length > 0) {
      const candidates: RomHashCandidate[] = [];
      for (const item of inner) {
        candidates.push(await hashSingleBuffer(item.data, systemId, item.name));
      }
      return {
        primary: candidates[0]!,
        entries: candidates,
      };
    }
  }

  const single = await hashSingleBuffer(bytes, systemId, fileName);
  return {
    primary: single,
    entries: [single],
  };
}

function pickBestVariantHitBySize(
  hits: DatIndexVariantHit[],
  targetSize: number,
): DatIndexVariantHit | undefined {
  if (hits.length === 0) return undefined;
  const exactSize = hits.find(
    ({ variant }) =>
      variant.size === targetSize ||
      variant.roms.some((r) => r.size !== undefined && r.size === targetSize),
  );
  return exactSize ?? hits[0];
}

function pickBestCandidateBySize(
  list: DatGameEntry[],
  targetSize: number,
): DatGameEntry | undefined {
  if (list.length === 0) return undefined;
  const exactSize = list.find(
    (entry) =>
      entry.size === targetSize ||
      entry.roms.some((r) => r.size !== undefined && r.size === targetSize),
  );
  return exactSize ?? list[0];
}

export function matchRomHashAgainstDat(
  hashOutput: RomHashOutput,
  indexes: DatIndexes,
  romFileName?: string,
): DatHashMatchResult {
  const candidates = hashOutput.entries.length > 0 ? hashOutput.entries : [hashOutput.primary];
  const displayCrc = hashOutput.primary.headerlessCrc32 ?? hashOutput.primary.crc32;
  const displaySha1 = hashOutput.primary.headerlessSha1 ?? hashOutput.primary.sha1;

  // 1. Exact SHA-1 match across all grouped variants (prefers headerless for NES if present)
  for (const c of candidates) {
    const shaOptions = [c.headerlessSha1, c.sha1].filter((x): x is string => Boolean(x));
    const sizeTarget = c.headerlessSize ?? c.size;
    for (const sha of shaOptions) {
      const variantHits = indexes.variantBySha1?.get(sha);
      if (variantHits && variantHits.length > 0) {
        const picked = pickBestVariantHitBySize(variantHits, sizeTarget) ?? variantHits[0]!;
        return {
          matched: true,
          entry: picked.entry,
          matchedVariant: picked.variant,
          crc32: c.headerlessCrc32 ?? c.crc32,
          sha1: sha,
          matchedBy: "sha1",
        };
      }
      const hits = indexes.bySha1.get(sha);
      if (hits && hits.length > 0) {
        const picked = pickBestCandidateBySize(hits, sizeTarget) ?? hits[0]!;
        return {
          matched: true,
          entry: picked,
          matchedVariant: picked,
          crc32: c.headerlessCrc32 ?? c.crc32,
          sha1: sha,
          matchedBy: "sha1",
        };
      }
    }
  }

  // 2. Exact CRC32 match across all grouped variants
  const crcVotes = new Map<string, { hit: DatIndexVariantHit; votes: number }>();
  for (const c of candidates) {
    const crcOptions = [c.headerlessCrc32, c.crc32].filter((x): x is string => Boolean(x));
    const sizeTarget = c.headerlessSize ?? c.size;
    for (const crc of crcOptions) {
      const variantHits = indexes.variantByCrc32?.get(crc);
      const fallbackHits = indexes.byCrc32.get(crc);
      const hits: DatIndexVariantHit[] =
        variantHits && variantHits.length > 0
          ? variantHits
          : (fallbackHits ?? []).map((entry) => ({ entry, variant: entry }));

      if (hits.length === 0) continue;

      if (candidates.length === 1) {
        const picked = pickBestVariantHitBySize(hits, sizeTarget) ?? hits[0]!;
        return {
          matched: true,
          entry: picked.entry,
          matchedVariant: picked.variant,
          crc32: crc,
          sha1: c.headerlessSha1 ?? c.sha1,
          matchedBy: "crc32",
        };
      }

      // Multi-file zip (e.g. Neo Geo FBNeo romset)
      for (const hit of hits) {
        const key = `${hit.entry.name}::${hit.variant.name}`;
        const prev = crcVotes.get(key);
        if (prev) prev.votes += 1;
        else crcVotes.set(key, { hit, votes: 1 });
      }
    }
  }

  if (crcVotes.size > 0) {
    const baseZipName = romFileName?.replace(/\.zip$/i, "").toLowerCase();
    let bestHit: DatIndexVariantHit | null = null;
    let bestScore = -1;
    for (const { hit, votes } of crcVotes.values()) {
      const setBoost = baseZipName && hit.variant.name.toLowerCase() === baseZipName ? 1000 : 0;
      const score = votes * 10 + setBoost;
      if (score > bestScore) {
        bestScore = score;
        bestHit = hit;
      }
    }
    if (bestHit) {
      return {
        matched: true,
        entry: bestHit.entry,
        matchedVariant: bestHit.variant,
        crc32: displayCrc,
        sha1: displaySha1,
        matchedBy: "fbneo-zip",
      };
    }
  }

  return {
    matched: false,
    crc32: displayCrc,
    sha1: displaySha1,
  };
}
