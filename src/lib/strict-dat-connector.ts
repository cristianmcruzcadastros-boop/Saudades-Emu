import { Unzip, UnzipInflate, UnzipPassThrough, inflateSync } from "fflate";

import type { VerifiedSource } from "@/data/dat-sources";
import type { DatGameEntry, DatIndexes, DatVariantEntry } from "@/lib/dat-parser";
import {
  cleanGameDisplayTitle,
  getDatEntryGroupKey,
  inferRegionAndRevision,
} from "@/lib/dat-parser";
import type {
  Game,
  GameDraft,
  GameSource,
  ScannedRomBatchMutation,
  VariantRomRecord,
} from "@/lib/library-core";
import {
  getFileExtension,
  isCompatibleRomFileName,
  isContainerOrCompressedRom,
  isIgnoredNonRomFile,
} from "@/lib/rom-folder-scan";
import {
  Crc32Hasher,
  crc32Bytes,
  hasInesHeader,
  matchRomHashAgainstDat,
  sha1Bytes,
} from "@/lib/rom-hasher";

export const MAX_ARCHIVE_ENTRIES = 15_000;
export const MAX_ENTRY_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB
export const MAX_LIGHTWEIGHT_ZIP_BYTES = 512 * 1024 * 1024; // 512 MB
export const MAX_TOTAL_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const MAX_HEADER_STRIP_CHECK_BYTES = 32 * 1024 * 1024; // 32 MB
export const MAX_LOOSE_HASH_BYTES = 256 * 1024 * 1024; // 256 MB
export const MAX_COMPRESSION_RATIO = 250;

function isArcadeRomsetSystem(systemId: string): boolean {
  return (
    systemId === "arcade" ||
    systemId === "neogeo-aes" ||
    systemId === "fbneo" ||
    systemId === "mame" ||
    systemId === "neogeo"
  );
}

export interface ByteSource {
  name: string;
  size: number;
  slice: (start: number, end: number) => Promise<Uint8Array>;
}

export function byteSourceFromUint8Array(name: string, bytes: Uint8Array): ByteSource {
  return {
    name,
    size: bytes.byteLength,
    async slice(start: number, end: number) {
      const s = Math.max(0, Math.min(bytes.byteLength, start));
      const e = Math.max(s, Math.min(bytes.byteLength, end));
      return bytes.subarray(s, e);
    },
  };
}

export function byteSourceFromArrayBuffer(name: string, buffer: ArrayBuffer): ByteSource {
  return byteSourceFromUint8Array(name, new Uint8Array(buffer));
}

export async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== "undefined") {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error("Falha ao ler arquivo Blob como ArrayBuffer."));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("Erro ao ler arquivo Blob."));
      reader.readAsArrayBuffer(blob);
    });
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

export function byteSourceFromBlob(blob: Blob, name: string): ByteSource {
  return {
    name,
    size: blob.size,
    async slice(start: number, end: number) {
      const s = Math.max(0, Math.min(blob.size, start));
      const e = Math.max(s, Math.min(blob.size, end));
      return readBlobAsUint8Array(blob.slice(s, e));
    },
  };
}

export function isUnsafeArchivePath(rawPath: string): boolean {
  if (!rawPath || rawPath.includes("\0")) return true;
  const normalized = rawPath.replace(/\\/g, "/").trim();
  if (!normalized) return true;
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return true;
  const segments = normalized.split("/");
  return segments.some((seg) => seg === "..");
}

export function sanitizeArchiveLeafName(rawPath: string): string | null {
  if (isUnsafeArchivePath(rawPath)) return null;
  const normalized = rawPath.replace(/\\/g, "/");
  const last = normalized.split("/").filter(Boolean).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return null;
  return cleaned;
}

export function isZipBombMetadata(compressedSize: number, uncompressedSize: number): boolean {
  if (!Number.isFinite(uncompressedSize) || uncompressedSize < 0) return true;
  if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) return true;
  if (uncompressedSize > 10 * 1024 * 1024) {
    const safeComp = Math.max(1, compressedSize);
    if (uncompressedSize / safeComp > MAX_COMPRESSION_RATIO) {
      return true;
    }
  }
  return false;
}

export function hasFdsHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length > 16 &&
    bytes[0] === 0x46 && // 'F'
    bytes[1] === 0x44 && // 'D'
    bytes[2] === 0x53 && // 'S'
    bytes[3] === 0x1a
  );
}

export function hasSnesCopierHeader(fileName: string, bytes: Uint8Array): boolean {
  const ext = getFileExtension(fileName);
  if (ext !== "sfc" && ext !== "smc" && ext !== "swc" && ext !== "fig") return false;
  return bytes.length > 512 && bytes.length % 1024 === 512;
}

function isHeaderStrippableExtension(fileName: string, systemId: string): boolean {
  const ext = getFileExtension(fileName);
  if (systemId === "nes") {
    return ext === "nes" || ext === "fds";
  }
  if (systemId === "snes") {
    return ext === "sfc" || ext === "smc" || ext === "swc" || ext === "fig";
  }
  return false;
}

export function normalizeExactDatName(value: string): string {
  return value
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function doesCatalogHaveHashes(datEntries: readonly DatGameEntry[]): boolean {
  for (const entry of datEntries) {
    if (entry.crc32 || entry.sha1) return true;
    if (entry.roms.some((r) => Boolean(r.crc32 || r.sha1))) return true;
    if (
      entry.variants?.some(
        (v) => Boolean(v.crc32 || v.sha1) || v.roms.some((r) => Boolean(r.crc32 || r.sha1)),
      )
    ) {
      return true;
    }
  }
  return false;
}

export interface HeaderAwareHashes {
  crc32: string;
  sha1: string;
  size: number;
  headerlessCrc32?: string | undefined;
  headerlessSha1?: string | undefined;
  headerlessSize?: number | undefined;
}

export async function computeHeaderAwareHashes(
  bytes: Uint8Array,
  fileName: string,
  systemId: string,
): Promise<HeaderAwareHashes> {
  const crc32 = crc32Bytes(bytes);
  const sha1 = await sha1Bytes(bytes);

  if (systemId === "nes" && (hasInesHeader(bytes) || hasFdsHeader(bytes))) {
    const stripped = bytes.subarray(16);
    return {
      crc32,
      sha1,
      size: bytes.length,
      headerlessCrc32: crc32Bytes(stripped),
      headerlessSha1: await sha1Bytes(stripped),
      headerlessSize: stripped.length,
    };
  }

  if (systemId === "snes" && hasSnesCopierHeader(fileName, bytes)) {
    const stripped = bytes.subarray(512);
    return {
      crc32,
      sha1,
      size: bytes.length,
      headerlessCrc32: crc32Bytes(stripped),
      headerlessSha1: await sha1Bytes(stripped),
      headerlessSize: stripped.length,
    };
  }

  return { crc32, sha1, size: bytes.length };
}

export interface StrictDatMatchHit {
  matched: true;
  matchedBy: "sha1" | "crc32" | "fbneo-zip" | "normalized-name";
  verified: boolean;
  entry: DatGameEntry;
  variant: DatVariantEntry;
  crc32?: string | undefined;
  sha1?: string | undefined;
}

export type StrictDatMatchResult =
  | StrictDatMatchHit
  | {
      matched: false;
      reason: "ignored-file" | "not-in-dat";
    };

function pickVariantHitBySize(
  hits: readonly { entry: DatGameEntry; variant: DatVariantEntry }[],
  targetSize: number,
  fileName: string,
): { entry: DatGameEntry; variant: DatVariantEntry } {
  if (hits.length === 1) return hits[0]!;
  const stemNorm = normalizeExactDatName(fileName);
  const exactName = hits.find((h) => normalizeExactDatName(h.variant.name) === stemNorm);
  if (exactName) return exactName;
  const exactSize = hits.find(
    (h) =>
      h.variant.size === targetSize ||
      h.variant.roms.some((r) => r.size !== undefined && r.size === targetSize),
  );
  return exactSize ?? hits[0]!;
}

function matchByCrc32OrSha1(params: {
  fileName: string;
  sizeBytes: number;
  datIndexes: DatIndexes;
  hashes?: HeaderAwareHashes | undefined;
  precomputedCrc32?: string | undefined;
}): StrictDatMatchHit | null {
  const { fileName, sizeBytes, datIndexes, hashes, precomputedCrc32 } = params;

  if (hashes) {
    const shaCandidates: { sha: string; size: number; crc: string }[] = [];
    if (hashes.headerlessSha1 && hashes.headerlessSize !== undefined && hashes.headerlessCrc32) {
      shaCandidates.push({
        sha: hashes.headerlessSha1,
        size: hashes.headerlessSize,
        crc: hashes.headerlessCrc32,
      });
    }
    shaCandidates.push({ sha: hashes.sha1, size: hashes.size, crc: hashes.crc32 });

    for (const c of shaCandidates) {
      const vHits = datIndexes.variantBySha1.get(c.sha);
      if (vHits && vHits.length > 0) {
        const picked = pickVariantHitBySize(vHits, c.size, fileName);
        return {
          matched: true,
          matchedBy: "sha1",
          verified: true,
          entry: picked.entry,
          variant: picked.variant,
          crc32: c.crc,
          sha1: c.sha,
        };
      }
      const hits = datIndexes.bySha1.get(c.sha);
      if (hits && hits.length > 0) {
        const mapped = hits.map((entry) => ({ entry, variant: entry }));
        const picked = pickVariantHitBySize(mapped, c.size, fileName);
        return {
          matched: true,
          matchedBy: "sha1",
          verified: true,
          entry: picked.entry,
          variant: picked.variant,
          crc32: c.crc,
          sha1: c.sha,
        };
      }
    }
  }

  const crcCandidates: { crc: string; size: number; sha?: string | undefined }[] = [];
  if (hashes?.headerlessCrc32) {
    crcCandidates.push({
      crc: hashes.headerlessCrc32.toLowerCase(),
      size: hashes.headerlessSize ?? sizeBytes,
      sha: hashes.headerlessSha1,
    });
  }
  if (hashes?.crc32) {
    crcCandidates.push({
      crc: hashes.crc32.toLowerCase(),
      size: hashes.size,
      sha: hashes.sha1,
    });
  } else if (precomputedCrc32) {
    crcCandidates.push({
      crc: precomputedCrc32.toLowerCase(),
      size: sizeBytes,
    });
  }

  for (const c of crcCandidates) {
    if (!c.crc) continue;
    const vHits = datIndexes.variantByCrc32.get(c.crc);
    if (vHits && vHits.length > 0) {
      const picked = pickVariantHitBySize(vHits, c.size, fileName);
      return {
        matched: true,
        matchedBy: "crc32",
        verified: true,
        entry: picked.entry,
        variant: picked.variant,
        crc32: c.crc,
        sha1: c.sha,
      };
    }
    const hits = datIndexes.byCrc32.get(c.crc);
    if (hits && hits.length > 0) {
      const mapped = hits.map((entry) => ({ entry, variant: entry }));
      const picked = pickVariantHitBySize(mapped, c.size, fileName);
      return {
        matched: true,
        matchedBy: "crc32",
        verified: true,
        entry: picked.entry,
        variant: picked.variant,
        crc32: c.crc,
        sha1: c.sha,
      };
    }
  }

  return null;
}

function matchByExactNormalizedDatName(
  fileName: string,
  datIndexes: DatIndexes,
): StrictDatMatchHit | null {
  const norm = normalizeExactDatName(fileName);
  const lowerFull = fileName.toLowerCase();

  let entry = norm ? datIndexes.byNormalizedName.get(norm) : undefined;
  if (!entry) {
    entry = datIndexes.byRomName.get(lowerFull);
  }
  if (!entry) return null;

  const variants = entry.variants && entry.variants.length > 0 ? entry.variants : [entry];
  const matchedVariant =
    variants.find(
      (v) =>
        normalizeExactDatName(v.name) === norm ||
        v.romName.toLowerCase() === lowerFull ||
        v.roms.some((r) => r.name.toLowerCase() === lowerFull),
    ) ?? entry;

  return {
    matched: true,
    matchedBy: "normalized-name",
    verified: false,
    entry,
    variant: matchedVariant,
  };
}

export async function matchCandidateStrictAgainstDat(params: {
  fileName: string;
  sizeBytes: number;
  systemId: string;
  datIndexes: DatIndexes;
  catalogHasHashes: boolean;
  bytes?: Uint8Array | undefined;
  precomputedCrc32?: string | undefined;
}): Promise<StrictDatMatchResult> {
  const { fileName, sizeBytes, systemId, datIndexes, catalogHasHashes, bytes, precomputedCrc32 } =
    params;

  if (isIgnoredNonRomFile(fileName, systemId) || !isCompatibleRomFileName(fileName, systemId)) {
    return { matched: false, reason: "ignored-file" };
  }

  if (catalogHasHashes) {
    let hashes: HeaderAwareHashes | undefined;
    if (bytes && bytes.byteLength <= MAX_LOOSE_HASH_BYTES) {
      hashes = await computeHeaderAwareHashes(bytes, fileName, systemId);
    }

    const hashHit = matchByCrc32OrSha1({
      fileName,
      sizeBytes,
      datIndexes,
      hashes,
      precomputedCrc32,
    });
    if (hashHit) return hashHit;

    // For compressed disc containers (.chd/.cso/.rvz/etc.) or large > 256 MB disc ISOs
    // whose raw file CRC cannot match Redump uncompressed track CRCs, allow exact normalized name.
    if (
      isContainerOrCompressedRom(fileName) ||
      (sizeBytes > MAX_LOOSE_HASH_BYTES && !bytes?.byteLength)
    ) {
      const nameHit = matchByExactNormalizedDatName(fileName, datIndexes);
      if (nameHit) return nameHit;
    }

    return { matched: false, reason: "not-in-dat" };
  }

  const exactHit = matchByExactNormalizedDatName(fileName, datIndexes);
  return exactHit ?? { matched: false, reason: "not-in-dat" };
}

export interface ConnectedRomMatchItem {
  id: string;
  fileName: string;
  originPath: string;
  sizeBytes: number;
  officialName: string;
  displayTitle: string;
  datEntry: DatGameEntry;
  matchedVariant: DatVariantEntry;
  matchedBy: StrictDatMatchHit["matchedBy"];
  verified: boolean;
  crc32?: string | undefined;
  sha1?: string | undefined;
  bytes?: Uint8Array | undefined;
  sourceFileIndex?: number | undefined;
  zipEntryName?: string | undefined;
}

export interface ConnectorProgressSnapshot {
  filesRead: number;
  matchedCount: number;
  ignoredCount: number;
  currentFileName: string;
}

export interface StrictDatConnectionResult {
  matched: ConnectedRomMatchItem[];
  filesRead: number;
  ignoredCount: number;
  rarIgnoredCount: number;
  ignoredNames: string[];
  abortedReason?: string | undefined;
}

interface ZipCdEntry {
  entryName: string;
  leafName: string;
  method: number;
  flags: number;
  crc32: string;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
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

async function readZipCentralDirectory(source: ByteSource): Promise<ZipCdEntry[] | null> {
  if (source.size < 22) return null;
  const tailStart = Math.max(0, source.size - 65557);
  const tailBytes = await source.slice(tailStart, source.size);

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
  if (eocdOffset < 0) return null;

  const totalEntries = readU16LE(tailBytes, eocdOffset + 10);
  const cdSize = readU32LE(tailBytes, eocdOffset + 12);
  const cdOffset = readU32LE(tailBytes, eocdOffset + 16);

  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0 ||
    totalEntries > MAX_ARCHIVE_ENTRIES ||
    cdSize > 64 * 1024 * 1024
  ) {
    return null;
  }

  const cdBuf =
    cdOffset >= tailStart && cdOffset + cdSize <= tailStart + tailBytes.length
      ? tailBytes.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize)
      : await source.slice(cdOffset, cdOffset + cdSize);

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const entries: ZipCdEntry[] = [];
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
    const flags = readU16LE(cdBuf, pos + 8);
    const method = readU16LE(cdBuf, pos + 10);
    const crcVal = readU32LE(cdBuf, pos + 16);
    const compressedSize = readU32LE(cdBuf, pos + 20);
    const uncompressedSize = readU32LE(cdBuf, pos + 24);
    const nameLen = readU16LE(cdBuf, pos + 28);
    const extraLen = readU16LE(cdBuf, pos + 30);
    const commentLen = readU16LE(cdBuf, pos + 32);
    const localOffset = readU32LE(cdBuf, pos + 42);
    const entryName = decoder.decode(cdBuf.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (!entryName || entryName.endsWith("/")) continue;
    const leafName = sanitizeArchiveLeafName(entryName) ?? entryName;
    entries.push({
      entryName,
      leafName,
      method,
      flags,
      crc32: crcVal.toString(16).padStart(8, "0").toLowerCase(),
      compressedSize,
      uncompressedSize,
      localOffset,
    });
  }

  return entries;
}

export async function extractZipEntryByLocalHeader(
  source: ByteSource,
  entry: Pick<ZipCdEntry, "method" | "compressedSize" | "uncompressedSize" | "localOffset">,
  maxBytes = MAX_ENTRY_UNCOMPRESSED_BYTES,
): Promise<Uint8Array> {
  if (entry.uncompressedSize > maxBytes) {
    throw new Error("Entrada excede o limite de segurança de descompressão.");
  }
  const lfh = await source.slice(entry.localOffset, entry.localOffset + 30);
  if (lfh.length < 30 || lfh[0] !== 0x50 || lfh[1] !== 0x4b || lfh[2] !== 0x03 || lfh[3] !== 0x04) {
    throw new Error("Cabeçalho local ZIP inválido.");
  }
  const lNameLen = readU16LE(lfh, 26);
  const lExtraLen = readU16LE(lfh, 28);
  const dataStart = entry.localOffset + 30 + lNameLen + lExtraLen;
  const compBytes = await source.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    if (compBytes.byteLength > maxBytes) {
      throw new Error("Entrada armazenada excede o limite de segurança.");
    }
    return compBytes;
  }

  if (entry.method === 8) {
    const out =
      entry.uncompressedSize > 0
        ? inflateSync(compBytes, { out: new Uint8Array(entry.uncompressedSize) })
        : inflateSync(compBytes);
    if (out.byteLength > maxBytes) {
      throw new Error("Entrada descomprimida excede o limite de segurança (Zip Bomb).");
    }
    return out;
  }

  throw new Error(`Método de compressão ZIP não suportado (${entry.method}).`);
}

/**
 * Extracts a single named entry from a ZIP ByteSource safely (used for on-demand FileSystemFileHandle playback).
 */
export async function extractSingleZipEntryFromByteSource(
  source: ByteSource,
  targetEntryName: string,
): Promise<Uint8Array> {
  const cd = await readZipCentralDirectory(source);
  if (cd) {
    const found = cd.find((e) => e.entryName === targetEntryName);
    if (found) {
      return extractZipEntryByLocalHeader(source, found);
    }
  }

  // Streaming fallback
  const fullBytes = await source.slice(0, source.size);
  return await new Promise<Uint8Array>((resolve, reject) => {
    let settled = false;
    const chunks: Uint8Array[] = [];
    let total = 0;
    const unzipper = new Unzip((file) => {
      if (file.name !== targetEntryName) return;
      if (isUnsafeArchivePath(file.name)) {
        settled = true;
        reject(new Error("Caminho de entrada ZIP inseguro."));
        return;
      }
      file.ondata = (err, data, final) => {
        if (settled) return;
        if (err) {
          settled = true;
          reject(err);
          return;
        }
        total += data.byteLength;
        if (total > MAX_ENTRY_UNCOMPRESSED_BYTES) {
          file.terminate();
          settled = true;
          reject(new Error("Entrada excede limite máximo de descompressão."));
          return;
        }
        chunks.push(data);
        if (final) {
          const out = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            out.set(c, off);
            off += c.byteLength;
          }
          settled = true;
          resolve(out);
        }
      };
      file.start();
    });
    unzipper.register(UnzipPassThrough);
    unzipper.register(UnzipInflate);
    unzipper.push(fullBytes, true);
    if (!settled) {
      reject(new Error("Entrada não encontrada no arquivo ZIP."));
    }
  });
}

interface InternalProcessingContext {
  systemId: string;
  datEntries: readonly DatGameEntry[];
  datIndexes: DatIndexes;
  catalogHasHashes: boolean;
  shouldExtractMatchedBytes: boolean;
  isCancelled: () => boolean;
  seenGameVariantKeys: Set<string>;
  matched: ConnectedRomMatchItem[];
  ignoredNames: string[];
  state: {
    filesRead: number;
    ignoredCount: number;
    rarIgnoredCount: number;
    totalExtractedBytes: number;
    abortedReason?: string | undefined;
  };
  onProgress?: ((snap: ConnectorProgressSnapshot) => void) | undefined;
}

function recordIgnored(ctx: InternalProcessingContext, label: string) {
  ctx.state.ignoredCount += 1;
  if (ctx.ignoredNames.length < 150) {
    ctx.ignoredNames.push(label);
  }
}

function recordRarIgnored(ctx: InternalProcessingContext, leafName: string) {
  ctx.state.rarIgnoredCount += 1;
  recordIgnored(ctx, `${leafName} (.rar não suportado — descompacte na pasta)`);
}

function emitProgress(ctx: InternalProcessingContext, currentFileName: string) {
  ctx.onProgress?.({
    filesRead: ctx.state.filesRead,
    matchedCount: ctx.matched.length,
    ignoredCount: ctx.state.ignoredCount,
    currentFileName,
  });
}

function registerMatchedItem(
  ctx: InternalProcessingContext,
  hit: StrictDatMatchHit,
  meta: {
    fileName: string;
    originPath: string;
    sizeBytes: number;
    bytes?: Uint8Array | undefined;
    sourceFileIndex?: number | undefined;
    zipEntryName?: string | undefined;
  },
): boolean {
  const groupKey = getDatEntryGroupKey(hit.entry);
  const dedupeKey = `${groupKey}::${hit.variant.name.toLowerCase()}`;
  if (ctx.seenGameVariantKeys.has(dedupeKey)) {
    return false;
  }
  ctx.seenGameVariantKeys.add(dedupeKey);

  ctx.matched.push({
    id: `${dedupeKey}::${ctx.matched.length}`,
    fileName: meta.fileName,
    originPath: meta.originPath,
    sizeBytes: meta.sizeBytes,
    officialName: hit.variant.name,
    displayTitle: cleanGameDisplayTitle(
      hit.entry.baseTitle || hit.variant.description || hit.variant.name,
    ),
    datEntry: hit.entry,
    matchedVariant: hit.variant,
    matchedBy: hit.matchedBy,
    verified: hit.verified,
    crc32: hit.crc32,
    sha1: hit.sha1,
    bytes: meta.bytes,
    sourceFileIndex: meta.sourceFileIndex,
    zipEntryName: meta.zipEntryName,
  });
  return true;
}

async function processZipByteSource(
  ctx: InternalProcessingContext,
  source: ByteSource,
  originPrefix: string,
  sourceFileIndex?: number,
  canUseHandleDirectly = false,
): Promise<void> {
  if (ctx.isCancelled()) return;

  if (source.size > MAX_LIGHTWEIGHT_ZIP_BYTES) {
    ctx.state.filesRead += 1;
    recordIgnored(
      ctx,
      `${source.name} (.zip acima de 512 MB — descompacte pacotes grandes na pasta)`,
    );
    emitProgress(ctx, source.name);
    return;
  }

  const cd = await readZipCentralDirectory(source);
  if (cd) {
    // Check Path Traversal and Zip Bomb safety on every entry before matching
    for (const entry of cd) {
      if (isUnsafeArchivePath(entry.entryName)) {
        ctx.state.filesRead += 1;
        recordIgnored(ctx, `${entry.entryName} (caminho inseguro bloqueado)`);
        return;
      }
      if (isZipBombMetadata(entry.compressedSize, entry.uncompressedSize)) {
        ctx.state.filesRead += 1;
        recordIgnored(ctx, `${entry.leafName} (bloqueado: proteção Zip Bomb)`);
        return;
      }
    }

    // Arcade / Neo Geo / FBNeo / MAME: match individual game .zip directly against the Arcade .dat
    // without requiring extraction of internal chip ROMs.
    if (isArcadeRomsetSystem(ctx.systemId) && cd.length > 0) {
      ctx.state.filesRead += 1;
      emitProgress(ctx, source.name);

      let matchedHit: StrictDatMatchHit | null = null;
      if (ctx.catalogHasHashes) {
        const fakeOutput = {
          primary: {
            crc32: cd[0]!.crc32,
            sha1: "",
            size: cd[0]!.uncompressedSize,
            entryName: cd[0]!.leafName,
          },
          entries: cd.map((e) => ({
            crc32: e.crc32,
            sha1: "",
            size: e.uncompressedSize,
            entryName: e.leafName,
          })),
        };
        const match = matchRomHashAgainstDat(fakeOutput, ctx.datIndexes, source.name);
        if (match.matched) {
          matchedHit = {
            matched: true,
            matchedBy: match.matchedBy,
            verified: true,
            entry: match.entry,
            variant: match.matchedVariant,
            crc32: match.crc32,
            sha1: match.sha1,
          };
        }
      } else {
        matchedHit = matchByExactNormalizedDatName(source.name, ctx.datIndexes);
      }

      if (matchedHit) {
        let zipBytes: Uint8Array | undefined;
        if (ctx.shouldExtractMatchedBytes && !canUseHandleDirectly) {
          if (ctx.state.totalExtractedBytes + source.size > MAX_TOTAL_EXTRACTED_BYTES) {
            ctx.state.abortedReason = "Limite máximo de tamanho extraído atingido.";
            return;
          }
          zipBytes = await source.slice(0, source.size);
          ctx.state.totalExtractedBytes += zipBytes.byteLength;
        }
        registerMatchedItem(ctx, matchedHit, {
          fileName: source.name,
          originPath: originPrefix,
          sizeBytes: source.size,
          bytes: zipBytes,
          sourceFileIndex: canUseHandleDirectly ? sourceFileIndex : undefined,
        });
      } else {
        recordIgnored(ctx, source.name);
      }
      emitProgress(ctx, source.name);
      return;
    }

    for (let i = 0; i < cd.length; i += 1) {
      if (ctx.isCancelled()) return;
      const entry = cd[i]!;
      ctx.state.filesRead += 1;

      if ((entry.flags & 1) !== 0) {
        recordIgnored(ctx, `${entry.leafName} (criptografado)`);
        continue;
      }

      const ext = getFileExtension(entry.leafName);
      if (ext === "rar") {
        recordRarIgnored(ctx, entry.leafName);
        continue;
      }

      if (
        ext === "zip" ||
        isIgnoredNonRomFile(entry.leafName, ctx.systemId) ||
        !isCompatibleRomFileName(entry.leafName, ctx.systemId)
      ) {
        recordIgnored(ctx, entry.leafName);
        if (i % 20 === 0) emitProgress(ctx, entry.leafName);
        continue;
      }

      let directMatch: StrictDatMatchHit | null = null;
      let extractedBytes: Uint8Array | undefined;

      if (ctx.catalogHasHashes) {
        directMatch = matchByCrc32OrSha1({
          fileName: entry.leafName,
          sizeBytes: entry.uncompressedSize,
          datIndexes: ctx.datIndexes,
          precomputedCrc32: entry.crc32,
        });

        // For .nes (16-byte iNES) and .sfc/.smc (512-byte copier header), check headerless hash if raw CD CRC32 missed
        if (
          !directMatch &&
          isHeaderStrippableExtension(entry.leafName, ctx.systemId) &&
          entry.uncompressedSize <= MAX_HEADER_STRIP_CHECK_BYTES
        ) {
          try {
            const candidateBytes = await extractZipEntryByLocalHeader(
              source,
              entry,
              MAX_HEADER_STRIP_CHECK_BYTES,
            );
            const strictRes = await matchCandidateStrictAgainstDat({
              fileName: entry.leafName,
              sizeBytes: candidateBytes.byteLength,
              systemId: ctx.systemId,
              datIndexes: ctx.datIndexes,
              catalogHasHashes: true,
              bytes: candidateBytes,
            });
            if (strictRes.matched) {
              directMatch = strictRes;
              extractedBytes = candidateBytes;
            }
          } catch {
            // Skip unreadable compressed entry
          }
        }
      } else {
        directMatch = matchByExactNormalizedDatName(entry.leafName, ctx.datIndexes);
      }

      if (!directMatch) {
        recordIgnored(ctx, entry.leafName);
        if (i % 15 === 0) emitProgress(ctx, entry.leafName);
        continue;
      }

      // Matched! Either keep on-demand handle reference (if folder handle) or extract bytes selectively.
      if (canUseHandleDirectly && sourceFileIndex !== undefined && !ctx.shouldExtractMatchedBytes) {
        registerMatchedItem(ctx, directMatch, {
          fileName: entry.leafName,
          originPath: `${originPrefix}#${entry.entryName}`,
          sizeBytes: entry.uncompressedSize,
          sourceFileIndex,
          zipEntryName: entry.entryName,
        });
      } else {
        try {
          const finalBytes =
            extractedBytes ??
            (await extractZipEntryByLocalHeader(source, entry, MAX_ENTRY_UNCOMPRESSED_BYTES));
          if (ctx.state.totalExtractedBytes + finalBytes.byteLength > MAX_TOTAL_EXTRACTED_BYTES) {
            ctx.state.abortedReason = "Limite máximo de tamanho extraído atingido.";
            return;
          }
          ctx.state.totalExtractedBytes += finalBytes.byteLength;
          registerMatchedItem(ctx, directMatch, {
            fileName: entry.leafName,
            originPath: `${originPrefix}#${entry.entryName}`,
            sizeBytes: finalBytes.byteLength,
            bytes: finalBytes,
          });
        } catch {
          recordIgnored(ctx, entry.leafName);
        }
      }

      emitProgress(ctx, entry.leafName);
    }
    return;
  }

  // Fallback for ZIPs without standard EOCD / ZIP64: streaming fflate Unzip inspecting only compatible ROM entries
  const fullBytes = await source.slice(0, source.size);
  const pendingDecompressions: { name: string; data: Uint8Array }[] = [];
  let entryCount = 0;

  await new Promise<void>((resolve) => {
    const unzipper = new Unzip((file) => {
      if (ctx.isCancelled()) return;
      entryCount += 1;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        ctx.state.abortedReason = "Arquivo ZIP excede o limite de entradas permitidas.";
        return;
      }
      if (file.name.endsWith("/")) return;
      ctx.state.filesRead += 1;

      if (isUnsafeArchivePath(file.name)) {
        recordIgnored(ctx, `${file.name} (caminho inseguro bloqueado)`);
        return;
      }

      const leafName = sanitizeArchiveLeafName(file.name);
      if (!leafName) {
        recordIgnored(ctx, file.name);
        return;
      }

      const declaredOrig = file.originalSize ?? 0;
      const declaredComp = file.size ?? 0;
      if (declaredOrig > 0 && isZipBombMetadata(declaredComp, declaredOrig)) {
        recordIgnored(ctx, `${leafName} (bloqueado: proteção Zip Bomb)`);
        return;
      }

      const ext = getFileExtension(leafName);
      if (ext === "rar") {
        recordRarIgnored(ctx, leafName);
        return;
      }
      const isRom =
        ext !== "zip" &&
        !isIgnoredNonRomFile(leafName, ctx.systemId) &&
        isCompatibleRomFileName(leafName, ctx.systemId);
      if (!isRom) {
        recordIgnored(ctx, leafName);
        return;
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      let aborted = false;

      file.ondata = (err, chunk, final) => {
        if (aborted || ctx.isCancelled()) return;
        if (err) {
          aborted = true;
          recordIgnored(ctx, leafName);
          return;
        }
        total += chunk.byteLength;
        if (total > MAX_ENTRY_UNCOMPRESSED_BYTES) {
          aborted = true;
          file.terminate();
          recordIgnored(ctx, `${leafName} (bloqueado: proteção Zip Bomb)`);
          return;
        }
        chunks.push(chunk);
        if (final) {
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          pendingDecompressions.push({ name: file.name, data: merged });
        }
      };
      file.start();
    });
    unzipper.register(UnzipPassThrough);
    unzipper.register(UnzipInflate);
    unzipper.push(fullBytes, true);
    resolve();
  });

  for (const item of pendingDecompressions) {
    if (ctx.isCancelled()) return;
    const leafName = sanitizeArchiveLeafName(item.name);
    if (!leafName) continue;

    const strictRes = await matchCandidateStrictAgainstDat({
      fileName: leafName,
      sizeBytes: item.data.byteLength,
      systemId: ctx.systemId,
      datIndexes: ctx.datIndexes,
      catalogHasHashes: ctx.catalogHasHashes,
      bytes: item.data,
    });
    if (!strictRes.matched) {
      recordIgnored(ctx, leafName);
      continue;
    }
    if (ctx.state.totalExtractedBytes + item.data.byteLength > MAX_TOTAL_EXTRACTED_BYTES) {
      ctx.state.abortedReason = "Limite máximo de tamanho extraído atingido.";
      return;
    }
    ctx.state.totalExtractedBytes += item.data.byteLength;
    registerMatchedItem(ctx, strictRes, {
      fileName: leafName,
      originPath: `${originPrefix}#${item.name}`,
      sizeBytes: item.data.byteLength,
      bytes: item.data,
    });
    emitProgress(ctx, leafName);
  }
}

async function computeStreamedCrc32AndHead(
  source: ByteSource,
  systemId: string,
): Promise<{ crc32: string; headerlessCrc32?: string | undefined }> {
  const CHUNK_SIZE = 4 * 1024 * 1024;
  const fullHasher = new Crc32Hasher();
  const strippedHasher = new Crc32Hasher();
  const isNes = systemId === "nes";
  const isSnes = systemId === "snes";
  let stripOffset = 0;
  let inspectedHead = false;
  let headBuf = new Uint8Array(0);

  for (let offset = 0; offset < source.size; offset += CHUNK_SIZE) {
    const chunk = await source.slice(offset, Math.min(source.size, offset + CHUNK_SIZE));
    fullHasher.update(chunk);

    if (!inspectedHead && (isNes || isSnes)) {
      const merged = new Uint8Array(headBuf.length + chunk.length);
      merged.set(headBuf);
      merged.set(chunk, headBuf.length);
      headBuf = merged;

      if (isNes && headBuf.length >= 16) {
        inspectedHead = true;
        if (hasInesHeader(headBuf) || hasFdsHeader(headBuf)) {
          stripOffset = 16;
          strippedHasher.update(headBuf.subarray(16));
        }
      } else if (isSnes && headBuf.length >= 512) {
        inspectedHead = true;
        if (hasSnesCopierHeader(source.name, headBuf) && source.size % 1024 === 512) {
          stripOffset = 512;
          strippedHasher.update(headBuf.subarray(512));
        }
      }
    } else if (stripOffset > 0) {
      strippedHasher.update(chunk);
    }
  }

  return {
    crc32: fullHasher.digestHex(),
    headerlessCrc32:
      stripOffset > 0 && source.size > stripOffset ? strippedHasher.digestHex() : undefined,
  };
}

export interface ConnectorInputEntry {
  source: ByteSource;
  relativePath: string;
  hasFileHandle?: boolean | undefined;
}

export type StrictConnectorSession = InternalProcessingContext;

export function createStrictConnectorSession(params: {
  systemId: string;
  datEntries: readonly DatGameEntry[];
  datIndexes: DatIndexes;
  keepFolderHandlesWithoutCopying: boolean;
  isCancelled?: (() => boolean) | undefined;
  onProgress?: ((snap: ConnectorProgressSnapshot) => void) | undefined;
}): StrictConnectorSession {
  const {
    systemId,
    datEntries,
    datIndexes,
    keepFolderHandlesWithoutCopying,
    isCancelled = () => false,
    onProgress,
  } = params;

  const catalogHasHashes = doesCatalogHaveHashes(datEntries);
  return {
    systemId,
    datEntries,
    datIndexes,
    catalogHasHashes,
    shouldExtractMatchedBytes: !keepFolderHandlesWithoutCopying,
    isCancelled,
    seenGameVariantKeys: new Set<string>(),
    matched: [],
    ignoredNames: [],
    state: {
      filesRead: 0,
      ignoredCount: 0,
      rarIgnoredCount: 0,
      totalExtractedBytes: 0,
    },
    onProgress,
  };
}

export async function processStrictConnectorEntry(
  ctx: StrictConnectorSession,
  item: ConnectorInputEntry,
  entryIndex: number,
): Promise<void> {
  if (ctx.isCancelled() || ctx.state.abortedReason) return;

  const keepFolderHandlesWithoutCopying = !ctx.shouldExtractMatchedBytes;
  const relPath = item.relativePath || item.source.name;

  if (isUnsafeArchivePath(relPath)) {
    ctx.state.filesRead += 1;
    recordIgnored(ctx, `${relPath} (caminho inseguro bloqueado)`);
    return;
  }

  const leafName = sanitizeArchiveLeafName(relPath);
  if (!leafName) {
    ctx.state.filesRead += 1;
    recordIgnored(ctx, relPath);
    return;
  }

  const ext = getFileExtension(leafName);
  if (ext === "rar") {
    ctx.state.filesRead += 1;
    recordRarIgnored(ctx, leafName);
    emitProgress(ctx, leafName);
    return;
  }

  if (ext === "zip") {
    await processZipByteSource(
      ctx,
      item.source,
      relPath,
      entryIndex,
      Boolean(item.hasFileHandle && keepFolderHandlesWithoutCopying),
    );
    return;
  }

  ctx.state.filesRead += 1;
  emitProgress(ctx, leafName);

  if (
    isIgnoredNonRomFile(leafName, ctx.systemId) ||
    !isCompatibleRomFileName(leafName, ctx.systemId)
  ) {
    recordIgnored(ctx, leafName);
    return;
  }

  const canKeepHandle = Boolean(item.hasFileHandle && keepFolderHandlesWithoutCopying);

  let strictRes: StrictDatMatchResult;
  let romBytesForCache: Uint8Array | undefined;

  if (isContainerOrCompressedRom(leafName)) {
    strictRes = await matchCandidateStrictAgainstDat({
      fileName: leafName,
      sizeBytes: item.source.size,
      systemId: ctx.systemId,
      datIndexes: ctx.datIndexes,
      catalogHasHashes: ctx.catalogHasHashes,
    });
    if (strictRes.matched && !canKeepHandle && item.source.size <= MAX_ENTRY_UNCOMPRESSED_BYTES) {
      romBytesForCache = await item.source.slice(0, item.source.size);
    }
  } else if (item.source.size <= 32 * 1024 * 1024) {
    const buf = await item.source.slice(0, item.source.size);
    strictRes = await matchCandidateStrictAgainstDat({
      fileName: leafName,
      sizeBytes: item.source.size,
      systemId: ctx.systemId,
      datIndexes: ctx.datIndexes,
      catalogHasHashes: ctx.catalogHasHashes,
      bytes: buf,
    });
    if (strictRes.matched && !canKeepHandle) {
      romBytesForCache = buf;
    }
  } else if (item.source.size <= MAX_LOOSE_HASH_BYTES && ctx.catalogHasHashes) {
    const streamed = await computeStreamedCrc32AndHead(item.source, ctx.systemId);
    const hit = matchByCrc32OrSha1({
      fileName: leafName,
      sizeBytes: item.source.size,
      datIndexes: ctx.datIndexes,
      precomputedCrc32: streamed.headerlessCrc32 ?? streamed.crc32,
    });
    strictRes = hit ?? { matched: false, reason: "not-in-dat" };
    if (strictRes.matched && !canKeepHandle) {
      romBytesForCache = await item.source.slice(0, item.source.size);
    }
  } else {
    strictRes = await matchCandidateStrictAgainstDat({
      fileName: leafName,
      sizeBytes: item.source.size,
      systemId: ctx.systemId,
      datIndexes: ctx.datIndexes,
      catalogHasHashes: ctx.catalogHasHashes,
    });
  }

  if (!strictRes.matched) {
    recordIgnored(ctx, leafName);
    return;
  }

  registerMatchedItem(ctx, strictRes, {
    fileName: leafName,
    originPath: relPath,
    sizeBytes: item.source.size,
    bytes: romBytesForCache,
    sourceFileIndex: canKeepHandle ? entryIndex : undefined,
  });
  emitProgress(ctx, leafName);
}

export function finalizeStrictConnectorSession(
  ctx: StrictConnectorSession,
): StrictDatConnectionResult {
  return {
    matched: ctx.matched,
    filesRead: ctx.state.filesRead,
    ignoredCount: ctx.state.ignoredCount,
    rarIgnoredCount: ctx.state.rarIgnoredCount,
    ignoredNames: ctx.ignoredNames,
    abortedReason: ctx.state.abortedReason,
  };
}

export async function runStrictDatConnectionCore(params: {
  entries: readonly ConnectorInputEntry[];
  systemId: string;
  datEntries: readonly DatGameEntry[];
  datIndexes: DatIndexes;
  keepFolderHandlesWithoutCopying: boolean;
  isCancelled?: (() => boolean) | undefined;
  onProgress?: ((snap: ConnectorProgressSnapshot) => void) | undefined;
}): Promise<StrictDatConnectionResult> {
  const ctx = createStrictConnectorSession(params);

  for (let i = 0; i < params.entries.length; i += 1) {
    if (ctx.isCancelled() || ctx.state.abortedReason) break;
    await processStrictConnectorEntry(ctx, params.entries[i]!, i);
  }

  return finalizeStrictConnectorSession(ctx);
}

export function buildStrictConnectedMutations(params: {
  matched: readonly (ConnectedRomMatchItem & { localRomPath: string })[];
  systemId: string;
  libraryGames: readonly Game[];
  verifiedSource: VerifiedSource;
  artResolver?: (officialName: string) => {
    coverUrl?: string | undefined;
    screenshots?: string[] | undefined;
  };
}): ScannedRomBatchMutation[] {
  const { matched, systemId, libraryGames, verifiedSource, artResolver } = params;
  const sysGames = libraryGames.filter(
    (g) => g.systemId === systemId && g.availability !== "missing",
  );

  const mutations: ScannedRomBatchMutation[] = [];

  for (const item of matched) {
    const groupKey = getDatEntryGroupKey(item.datEntry);
    const variantName = item.matchedVariant.name;
    const crcLower = item.crc32?.toLowerCase();
    const variantLower = variantName.toLowerCase();
    const titleNorm = normalizeExactDatName(item.displayTitle);

    const existing = sysGames.find((g) => {
      if (g.datGroupKey && g.datGroupKey === groupKey) return true;
      if (crcLower && g.crc32?.toLowerCase() === crcLower) return true;
      if (g.officialName?.toLowerCase() === variantLower) return true;
      if (titleNorm && normalizeExactDatName(g.officialName || g.title) === titleNorm) return true;
      return false;
    });

    const art = artResolver?.(variantName);
    const source: GameSource = existing?.driveFileId ? "both" : "local";
    const meta = inferRegionAndRevision(variantName);
    const parsedYear =
      item.matchedVariant.year && /^\d{4}$/.test(item.matchedVariant.year)
        ? Number(item.matchedVariant.year)
        : item.datEntry.year && /^\d{4}$/.test(item.datEntry.year)
          ? Number(item.datEntry.year)
          : undefined;

    const variantRecord: VariantRomRecord = {
      variantName,
      localRomPath: item.localRomPath,
      romPath: item.localRomPath,
      driveFileId: existing?.driveFileId,
      romFileName: item.fileName,
      fileSize: item.sizeBytes,
      source,
      crc32: item.crc32,
      sha1: item.sha1,
      verificationStatus: item.verified ? "verified" : existing?.verificationStatus,
    };

    const patch: Partial<Game> = {
      title: existing
        ? cleanGameDisplayTitle(existing.title || item.displayTitle)
        : item.displayTitle,
      officialName: variantName,
      preferredVariantName: variantName,
      datGroupKey: groupKey,
      romPath: item.localRomPath,
      localRomPath: item.localRomPath,
      romFileName: item.fileName,
      romSizeBytes: item.sizeBytes,
      fileSize: item.sizeBytes,
      source,
      availability: "available",
      crc32: item.crc32 ?? existing?.crc32,
      sha1: item.sha1 ?? existing?.sha1,
      region:
        item.matchedVariant.region !== "Unknown"
          ? item.matchedVariant.region
          : meta.region !== "Unknown"
            ? meta.region
            : existing?.region,
      regions:
        item.matchedVariant.regions.length > 0
          ? [...item.matchedVariant.regions]
          : existing?.regions,
      releaseTypes: item.matchedVariant.releaseTypes
        ? [...item.matchedVariant.releaseTypes]
        : existing?.releaseTypes,
      year: existing?.year ?? parsedYear,
      coverUrl: existing?.coverUrl || art?.coverUrl,
      screenshots: existing?.screenshots?.some(Boolean) ? existing.screenshots : art?.screenshots,
      ...(item.verified
        ? {
            verificationStatus: "verified" as const,
            verifiedSource,
            verifiedVariantName: variantName,
            isHack: false,
          }
        : {}),
      variantRoms: {
        ...(existing?.variantRoms ?? {}),
        [variantName]: variantRecord,
      },
    };

    const draft: GameDraft = {
      title: patch.title ?? item.displayTitle,
      officialName: variantName,
      preferredVariantName: variantName,
      datGroupKey: groupKey,
      romPath: item.localRomPath,
      localRomPath: item.localRomPath,
      romFileName: item.fileName,
      romSizeBytes: item.sizeBytes,
      fileSize: item.sizeBytes,
      source: "local",
      availability: "available",
      crc32: item.crc32,
      sha1: item.sha1,
      region: patch.region,
      regions: patch.regions,
      releaseTypes: patch.releaseTypes,
      year: parsedYear,
      coverUrl: art?.coverUrl,
      screenshots: art?.screenshots,
      verificationStatus: item.verified ? "verified" : undefined,
      verifiedSource: item.verified ? verifiedSource : undefined,
      verifiedVariantName: item.verified ? variantName : undefined,
      isHack: item.verified ? false : undefined,
      variantRoms: {
        [variantName]: variantRecord,
      },
    };

    mutations.push({
      targetGameId: existing?.id,
      patch,
      draft,
    });
  }

  return mutations;
}
