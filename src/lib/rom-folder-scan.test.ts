import { describe, expect, it } from "vitest";

import { SYSTEMS } from "@/data/systems";
import { buildDatIndexes, type DatGameEntry } from "@/lib/dat-parser";
import { applyScannedRomBatchToLibrary, type Game } from "@/lib/library-core";
import {
  buildBatchGamePatchOrDraft,
  extractZipCentralDirectoryCrc32sFromTail,
  FAST_CRC32_MAX_BYTES,
  filterAndDeduplicateScannedFiles,
  getAllowedRomExtensions,
  isCompatibleRomFileName,
  isIgnoredNonRomFile,
  matchScannedFilesToLibraryAndDat,
  parseDiscDescriptorReferences,
  type ScannedFileWithHash,
} from "@/lib/rom-folder-scan";

function buildTestZipWithCentralDirectory(
  entries: { name: string; crc32Hex: string; uncompressedSize: number }[],
): Uint8Array {
  const encoder = new TextEncoder();
  const cdChunks: Uint8Array[] = [];
  let cdTotalSize = 0;
  const localHeaderSize = 64; // simulated local headers before CD

  for (const item of entries) {
    const nameBytes = encoder.encode(item.name);
    const rec = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(rec.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint32(16, Number.parseInt(item.crc32Hex, 16) >>> 0, true);
    view.setUint32(24, item.uncompressedSize >>> 0, true);
    view.setUint16(28, nameBytes.length, true);
    rec.set(nameBytes, 46);
    cdChunks.push(rec);
    cdTotalSize += rec.length;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdTotalSize, true);
  eocdView.setUint32(16, localHeaderSize, true);

  const out = new Uint8Array(localHeaderSize + cdTotalSize + eocd.length);
  let cursor = localHeaderSize;
  for (const chunk of cdChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(eocd, cursor);
  return out;
}

describe("ROM folder scan pure rules", () => {
  it("defines allowed ROM extensions for every console and rejects saves/states/images/docs", () => {
    for (const sys of SYSTEMS) {
      const exts = getAllowedRomExtensions(sys.id);
      expect(exts.length).toBeGreaterThan(0);
    }

    expect(isCompatibleRomFileName("Super Mario World (USA).sfc", "snes")).toBe(true);
    expect(isCompatibleRomFileName("Super Mario World (USA).zip", "snes")).toBe(true);
    expect(isCompatibleRomFileName("Sonic the Hedgehog (USA).md", "megadrive")).toBe(true);
    expect(isCompatibleRomFileName("README.md", "megadrive")).toBe(false);
    expect(isCompatibleRomFileName("README.md", "snes")).toBe(false);

    const ignored = [
      "Super Mario World.srm",
      "Super Mario World.sav",
      "memorycard.mcr",
      "slot1.state",
      "slot1.state0",
      "slot1.state.auto",
      "Super Mario World.srm.bak",
      "manual.txt",
      "info.nfo",
      "cover.png",
      "screen.jpg",
      "gamelist.xml",
      "No-Intro.dat",
    ];
    for (const fileName of ignored) {
      expect(isIgnoredNonRomFile(fileName, "snes")).toBe(true);
      expect(isCompatibleRomFileName(fileName, "snes")).toBe(false);
      expect(isCompatibleRomFileName(fileName, "ps1")).toBe(false);
    }
  });

  it("deduplicates .bin/.raw/.iso tracks when .cue or .gdi exists in the same folder", () => {
    const cueContent = [
      'FILE "Castlevania (USA) (Track 1).bin" BINARY',
      "  TRACK 01 MODE2/2352",
      'FILE "Castlevania (USA) (Track 2).bin" BINARY',
      "  TRACK 02 AUDIO",
    ].join("\n");
    expect(parseDiscDescriptorReferences("Castlevania (USA).cue", cueContent)).toEqual([
      "Castlevania (USA) (Track 1).bin",
      "Castlevania (USA) (Track 2).bin",
    ]);

    const gdiContent = [
      "3",
      "1 0 4 2352 track01.bin 0",
      "2 450 0 2352 track02.raw 0",
      "3 45000 4 2352 track03.bin 0",
    ].join("\n");
    expect(parseDiscDescriptorReferences("Sonic Adventure.gdi", gdiContent)).toEqual([
      "track01.bin",
      "track02.raw",
      "track03.bin",
    ]);

    const ps1Files = [
      {
        path: "/roms/ps1/Castlevania (USA).cue",
        name: "Castlevania (USA).cue",
        sizeBytes: 256,
        referencedTrackFiles: [
          "Castlevania (USA) (Track 1).bin",
          "Castlevania (USA) (Track 2).bin",
        ],
      },
      {
        path: "/roms/ps1/Castlevania (USA) (Track 1).bin",
        name: "Castlevania (USA) (Track 1).bin",
        sizeBytes: 420_000_000,
      },
      {
        path: "/roms/ps1/Castlevania (USA) (Track 2).bin",
        name: "Castlevania (USA) (Track 2).bin",
        sizeBytes: 22_000_000,
      },
      {
        path: "/roms/ps1/Metal Gear Solid (USA).cue",
        name: "Metal Gear Solid (USA).cue",
        sizeBytes: 180,
      },
      {
        path: "/roms/ps1/Metal Gear Solid (USA).bin",
        name: "Metal Gear Solid (USA).bin",
        sizeBytes: 610_000_000,
      },
      {
        path: "/roms/ps1/Silent Hill (USA).chd",
        name: "Silent Hill (USA).chd",
        sizeBytes: 310_000_000,
      },
      {
        path: "/roms/ps1/Silent Hill (USA).srm",
        name: "Silent Hill (USA).srm",
        sizeBytes: 128_000,
      },
    ];

    const filtered = filterAndDeduplicateScannedFiles(ps1Files, "ps1");
    expect(filtered.map((f) => f.name)).toEqual([
      "Castlevania (USA).cue",
      "Metal Gear Solid (USA).cue",
      "Silent Hill (USA).chd",
    ]);

    // Dreamcast .gdi deduplicates generic track01.bin / track02.raw & duplicate .cue
    const dcFiles = [
      {
        path: "/roms/dc/Sonic Adventure (USA).gdi",
        name: "Sonic Adventure (USA).gdi",
        sizeBytes: 120,
      },
      {
        path: "/roms/dc/Sonic Adventure (USA).cue",
        name: "Sonic Adventure (USA).cue",
        sizeBytes: 90,
      },
      { path: "/roms/dc/track01.bin", name: "track01.bin", sizeBytes: 1_000_000 },
      { path: "/roms/dc/track02.raw", name: "track02.raw", sizeBytes: 500_000 },
    ];
    expect(filterAndDeduplicateScannedFiles(dcFiles, "dreamcast").map((f) => f.name)).toEqual([
      "Sonic Adventure (USA).gdi",
    ]);
  });

  it("extracts CRC32s directly from ZIP Central Directory without decompressing entries", async () => {
    const zipBytes = buildTestZipWithCentralDirectory([
      { name: "Super Mario World (USA).sfc", crc32Hex: "b19ed489", uncompressedSize: 524288 },
    ]);

    const tailStart = Math.max(0, zipBytes.length - 64);
    const meta = await extractZipCentralDirectoryCrc32sFromTail(
      zipBytes.subarray(tailStart),
      tailStart,
      (s, e) => zipBytes.subarray(s, e),
    );
    expect(meta).toEqual([
      {
        entryName: "Super Mario World (USA).sfc",
        crc32: "b19ed489",
        uncompressedSize: 524288,
      },
    ]);
  });

  it("matches <= 128 MB by CRC32 (including 1G1R variants[]), > 128 MB by clean title + region, and isolates uncataloged files", () => {
    const smwUsa = {
      name: "Super Mario World (USA)",
      description: "Super Mario World (USA)",
      romName: "Super Mario World (USA).sfc",
      size: 524288,
      crc32: "b19ed489",
      region: "USA",
      regions: ["USA"],
      releaseTypes: ["Retail" as const],
      roms: [{ name: "Super Mario World (USA).sfc", size: 524288, crc32: "b19ed489" }],
    };
    const smwJp = {
      name: "Super Mario World (Japan)",
      description: "Super Mario World (Japan)",
      romName: "Super Mario World (Japan).sfc",
      size: 524288,
      crc32: "a31bead4",
      region: "Japan",
      regions: ["Japan"],
      releaseTypes: ["Retail" as const],
      roms: [{ name: "Super Mario World (Japan).sfc", size: 524288, crc32: "a31bead4" }],
    };

    const gowUsa = {
      name: "God of War (USA)",
      description: "God of War (USA)",
      romName: "God of War (USA).iso",
      size: 4_200_000_000,
      crc32: "11223344",
      region: "USA",
      regions: ["USA"],
      releaseTypes: ["Retail" as const],
      roms: [{ name: "God of War (USA).iso", size: 4_200_000_000, crc32: "11223344" }],
    };
    const gowJp = {
      name: "God of War (Japan)",
      description: "God of War (Japan)",
      romName: "God of War (Japan).iso",
      size: 4_200_000_000,
      crc32: "55667788",
      region: "Japan",
      regions: ["Japan"],
      releaseTypes: ["Retail" as const],
      roms: [{ name: "God of War (Japan).iso", size: 4_200_000_000, crc32: "55667788" }],
    };

    const datEntries: DatGameEntry[] = [
      {
        ...smwUsa,
        baseTitle: "Super Mario World",
        groupKey: "title:supermarioworld",
        variants: [smwUsa, smwJp],
      },
      {
        ...gowUsa,
        baseTitle: "God of War",
        groupKey: "title:godofwar",
        variants: [gowUsa, gowJp],
      },
    ];
    const datIndexes = buildDatIndexes(datEntries);

    const existingGames: Game[] = [
      {
        id: "seed-smw",
        systemId: "snes",
        title: "Super Mario World",
        favorite: false,
        plays: 0,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const scanned: ScannedFileWithHash[] = [
      // Clicked file matching Japan variant CRC32 inside 1G1R variants[]
      {
        path: "/roms/Super Mario World (JP).zip",
        name: "Super Mario World (JP).zip",
        sizeBytes: 380_000,
        crc32s: ["a31bead4"],
      },
      // Large > 128 MB ISO matched via Level 2 clean title + region (picks Japan variant!)
      {
        path: "/roms/God of War (Japan) (Disc 1).iso",
        name: "God of War (Japan) (Disc 1).iso",
        sizeBytes: FAST_CRC32_MAX_BYTES + 1_000_000_000,
        crc32s: [],
      },
      // Uncataloged ROM hack <= 128 MB (CRC miss)
      {
        path: "/roms/Super Mario World (PT-BR Hack).sfc",
        name: "Super Mario World (PT-BR Hack).sfc",
        sizeBytes: 524_288,
        crc32s: ["deadbeef"],
      },
    ];

    const summary = matchScannedFilesToLibraryAndDat({
      files: scanned,
      systemId: "snes",
      libraryGames: existingGames,
      datEntries,
      datIndexes,
      clickedGame: existingGames[0],
      clickedFilePath: "/roms/Super Mario World (JP).zip",
    });

    expect(summary.clickedTargetFileMatch?.kind).toBe("catalog");
    if (summary.clickedTargetFileMatch?.kind === "catalog") {
      expect(summary.clickedTargetFileMatch.officialName).toBe("Super Mario World (Japan)");
      expect(summary.clickedTargetFileMatch.verified).toBe(true);
      expect(summary.clickedTargetFileMatch.matchedBy).toBe("crc32");
      expect(summary.clickedTargetFileMatch.existingGameId).toBe("seed-smw");
    }

    expect(summary.recognized).toHaveLength(1);
    expect(summary.recognized[0]?.officialName).toBe("God of War (Japan)");
    expect(summary.recognized[0]?.matchedBy).toBe("title-region");
    expect(summary.recognized[0]?.verified).toBe(false);

    expect(summary.uncataloged).toHaveLength(1);
    expect(summary.uncataloged[0]?.file.name).toBe("Super Mario World (PT-BR Hack).sfc");
    expect(summary.uncataloged[0]?.isLikelyHack).toBe(true);

    // Apply single only -> updates only seed-smw
    const singleMut = buildBatchGamePatchOrDraft({
      item: summary.clickedTargetFileMatch!,
      overrideTargetGame: existingGames[0],
      verifiedSource: "dat-o-matic",
    });
    const singleRes = applyScannedRomBatchToLibrary(
      existingGames,
      "snes",
      [{ ...singleMut, isPrimaryClicked: true }],
      "2026-06-01T00:00:00.000Z",
      () => "new-1",
    );
    expect(singleRes.games).toHaveLength(1);
    expect(singleRes.games[0]?.verificationStatus).toBe("verified");
    expect(singleRes.games[0]?.localRomPath).toBe("/roms/Super Mario World (JP).zip");

    // Apply batch including uncataloged -> updates seed-smw, adds God of War & Hack
    let seq = 0;
    const batchMuts = [
      { ...singleMut, isPrimaryClicked: true },
      buildBatchGamePatchOrDraft({
        item: summary.recognized[0]!,
        verifiedSource: "dat-o-matic",
      }),
      buildBatchGamePatchOrDraft({
        item: summary.uncataloged[0]!,
        verifiedSource: "dat-o-matic",
      }),
    ];
    const batchRes = applyScannedRomBatchToLibrary(
      existingGames,
      "snes",
      batchMuts,
      "2026-06-01T00:00:00.000Z",
      () => `batch-${++seq}`,
    );
    expect(batchRes.games).toHaveLength(3);
    expect(batchRes.updatedCount).toBe(1);
    expect(batchRes.addedCount).toBe(2);
    const hack = batchRes.games.find((g) => g.romFileName === "Super Mario World (PT-BR Hack).sfc");
    expect(hack?.verificationStatus).toBe("unverified-or-hack");
    expect(hack?.isHack).toBe(true);
  });
});
