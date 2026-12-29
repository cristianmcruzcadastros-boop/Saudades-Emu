import { zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import { buildDatIndexes, type DatGameEntry } from "@/lib/dat-parser";
import {
  clearAllWebRomHandlesForTest,
  getDesktopBridge,
  isQuotaExceededError,
  RomCacheQuotaError,
} from "@/lib/desktop-bridge";
import { applyScannedRomBatchToLibrary, type Game } from "@/lib/library-core";
import { crc32Bytes, sha1Bytes } from "@/lib/rom-hasher";
import {
  buildStrictConnectedMutations,
  byteSourceFromUint8Array,
  extractSingleZipEntryFromByteSource,
  isUnsafeArchivePath,
  isZipBombMetadata,
  runStrictDatConnectionCore,
} from "@/lib/strict-dat-connector";

function makeDatEntry(params: {
  name: string;
  baseTitle: string;
  crc32?: string;
  sha1?: string;
  size?: number;
  romName?: string;
}): DatGameEntry {
  const romName = params.romName ?? `${params.name}.sfc`;
  return {
    name: params.name,
    baseTitle: params.baseTitle,
    description: params.name,
    year: "1991",
    region: "USA",
    regions: ["USA"],
    releaseTypes: [],
    romName,
    crc32: params.crc32,
    sha1: params.sha1,
    size: params.size,
    roms: [
      {
        name: romName,
        size: params.size,
        crc32: params.crc32,
        sha1: params.sha1,
      },
    ],
  };
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

describe("Strict .dat ROM connector", () => {
  it("matches loose native ROMs and individual .zip games strictly against .dat, ignores extras/hacks/wrong-system/.rar files, and avoids duplicates", async () => {
    const smwBytes = new Uint8Array([0x53, 0x4d, 0x57, 0x01, 0x02, 0x03, 0x04, 0x05]);
    const ctBytes = new Uint8Array([0x43, 0x54, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e]);
    const hackBytes = new Uint8Array([0x99, 0x88, 0x77, 0x66]);
    const mdBytes = new Uint8Array([0x53, 0x45, 0x47, 0x41]);

    const datEntries: DatGameEntry[] = [
      makeDatEntry({
        name: "Super Mario World (USA)",
        baseTitle: "Super Mario World",
        crc32: crc32Bytes(smwBytes),
        sha1: await sha1Bytes(smwBytes),
        size: smwBytes.byteLength,
      }),
      makeDatEntry({
        name: "Chrono Trigger (USA)",
        baseTitle: "Chrono Trigger",
        crc32: crc32Bytes(ctBytes),
        sha1: await sha1Bytes(ctBytes),
        size: ctBytes.byteLength,
      }),
    ];
    const datIndexes = buildDatIndexes(datEntries);

    const individualCtZip = zipSync({
      "Chrono Trigger (USA).sfc": ctBytes,
      "readme-ct.txt": new TextEncoder().encode("extra note"),
    });

    const result = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("Super Mario World (USA).sfc", smwBytes),
          relativePath: "Super Mario World (USA).sfc",
        },
        {
          source: byteSourceFromUint8Array("Super Mario World (USA).sfc", smwBytes),
          relativePath: "duplicates/Super Mario World (USA).sfc",
        },
        {
          source: byteSourceFromUint8Array("Chrono Trigger (USA).zip", individualCtZip),
          relativePath: "Chrono Trigger (USA).zip",
        },
        {
          source: byteSourceFromUint8Array("Super Mario World (Kaizo Hack).sfc", hackBytes),
          relativePath: "Super Mario World (Kaizo Hack).sfc",
        },
        {
          source: byteSourceFromUint8Array("Sonic The Hedgehog (USA).md", mdBytes),
          relativePath: "Sonic The Hedgehog (USA).md",
        },
        {
          source: byteSourceFromUint8Array(
            "old-pack.rar",
            new Uint8Array([0x52, 0x61, 0x72, 0x21]),
          ),
          relativePath: "old-pack.rar",
        },
        {
          source: byteSourceFromUint8Array("readme.txt", new TextEncoder().encode("read me")),
          relativePath: "readme.txt",
        },
        {
          source: byteSourceFromUint8Array("boxart.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
          relativePath: "boxart.png",
        },
      ],
      systemId: "snes",
      datEntries,
      datIndexes,
      keepFolderHandlesWithoutCopying: false,
    });

    expect(result.matched).toHaveLength(2);
    expect(result.matched.map((m) => m.officialName).sort()).toEqual([
      "Chrono Trigger (USA)",
      "Super Mario World (USA)",
    ]);
    expect(result.matched.every((m) => m.verified)).toBe(true);
    expect(result.rarIgnoredCount).toBe(1);
    // 1 readme inside zip + 1 hack + 1 wrong system + 1 .rar + 1 readme + 1 boxart = 6 ignored
    expect(result.ignoredCount).toBe(6);

    const initialGames: Game[] = [
      {
        id: "seed-smw",
        systemId: "snes",
        title: "Super Mario World",
        favorite: false,
        plays: 2,
        addedAt: "2026-01-01T00:00:00.000Z",
        screenshots: ["", "", "", "", "", ""],
      },
    ];

    const mutations = buildStrictConnectedMutations({
      matched: result.matched.map((m) => ({
        ...m,
        localRomPath: `cache/roms/snes/${m.fileName}`,
      })),
      systemId: "snes",
      libraryGames: initialGames,
      verifiedSource: "dat-o-matic",
    });

    const batch1 = applyScannedRomBatchToLibrary(
      initialGames,
      "snes",
      mutations,
      "2026-01-01T00:00:00.000Z",
    );
    expect(batch1.updatedCount).toBe(1);
    expect(batch1.addedCount).toBe(1);
    expect(batch1.games).toHaveLength(2);

    // Re-applying the same batch produces zero duplicates
    const mutations2 = buildStrictConnectedMutations({
      matched: result.matched.map((m) => ({
        ...m,
        localRomPath: `cache/roms/snes/${m.fileName}`,
      })),
      systemId: "snes",
      libraryGames: batch1.games,
      verifiedSource: "dat-o-matic",
    });
    const batch2 = applyScannedRomBatchToLibrary(
      batch1.games,
      "snes",
      mutations2,
      "2026-01-01T00:00:00.000Z",
    );
    expect(batch2.games).toHaveLength(2);
    expect(batch2.addedCount).toBe(0);
  });

  it("matches individual Arcade / FBNeo multi-chip .zip romsets and .chd directly against the Arcade .dat without extracting internal chips", async () => {
    const p1Bytes = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06]);
    const s1Bytes = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
    const p1Crc = crc32Bytes(p1Bytes);
    const s1Crc = crc32Bytes(s1Bytes);

    const mslugZip = zipSync({
      "201-p1.p1": p1Bytes,
      "201-s1.s1": s1Bytes,
    });
    const unknownZip = zipSync({
      "mystery.bin": new Uint8Array([0x99, 0x98, 0x97, 0x96]),
    });

    const arcadeDat: DatGameEntry[] = [
      {
        name: "mslug",
        baseTitle: "Metal Slug - Super Vehicle-001",
        description: "Metal Slug - Super Vehicle-001",
        year: "1996",
        region: "World",
        regions: ["World"],
        releaseTypes: [],
        romName: "mslug.zip",
        crc32: p1Crc,
        size: p1Bytes.byteLength,
        roms: [
          { name: "201-p1.p1", size: p1Bytes.byteLength, crc32: p1Crc },
          { name: "201-s1.s1", size: s1Bytes.byteLength, crc32: s1Crc },
        ],
      },
      {
        name: "sfiii3n",
        baseTitle: "Street Fighter III 3rd Strike",
        description: "Street Fighter III 3rd Strike",
        year: "1999",
        region: "Japan",
        regions: ["Japan"],
        releaseTypes: [],
        romName: "sfiii3n.chd",
        crc32: "11223344",
        size: 70_000_000,
        roms: [{ name: "sfiii3n.chd", size: 70_000_000, crc32: "11223344" }],
      },
    ];

    const result = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("mslug.zip", mslugZip),
          relativePath: "arcade/mslug.zip",
          hasFileHandle: true,
        },
        {
          source: byteSourceFromUint8Array("sfiii3n.chd", new Uint8Array([0x4d, 0x43, 0x48, 0x44])),
          relativePath: "arcade/sfiii3n.chd",
          hasFileHandle: true,
        },
        {
          source: byteSourceFromUint8Array("unknown-hack.zip", unknownZip),
          relativePath: "arcade/unknown-hack.zip",
          hasFileHandle: true,
        },
        {
          source: byteSourceFromUint8Array("neogeo-pack.rar", new Uint8Array([0x52, 0x61, 0x72])),
          relativePath: "arcade/neogeo-pack.rar",
          hasFileHandle: true,
        },
      ],
      systemId: "arcade",
      datEntries: arcadeDat,
      datIndexes: buildDatIndexes(arcadeDat),
      keepFolderHandlesWithoutCopying: true,
    });

    expect(result.matched).toHaveLength(2);
    expect(result.matched[0]?.officialName).toBe("mslug");
    expect(result.matched[0]?.verified).toBe(true);
    expect(result.matched[0]?.bytes).toBeUndefined(); // kept as handle on disk
    expect(result.matched[0]?.zipEntryName).toBeUndefined(); // whole arcade .zip kept intact
    expect(result.matched[1]?.officialName).toBe("sfiii3n");
    expect(result.rarIgnoredCount).toBe(1);
    expect(result.ignoredCount).toBe(2);
  });

  it("strips 16-byte iNES header (.nes) and 512-byte copier header (.sfc) when matching headerless No-Intro hashes while keeping playable ROM intact", async () => {
    const prgBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
    const inesHeader = new Uint8Array([
      0x4e, 0x45, 0x53, 0x1a, 0x02, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const headeredNes = concatBytes(inesHeader, prgBytes);

    const nesDat: DatGameEntry[] = [
      makeDatEntry({
        name: "Super Mario Bros. 3 (USA)",
        baseTitle: "Super Mario Bros. 3",
        romName: "Super Mario Bros. 3 (USA).nes",
        crc32: crc32Bytes(prgBytes),
        sha1: await sha1Bytes(prgBytes),
        size: prgBytes.byteLength,
      }),
    ];

    const nesRes = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("smb3.nes", headeredNes),
          relativePath: "smb3.nes",
        },
      ],
      systemId: "nes",
      datEntries: nesDat,
      datIndexes: buildDatIndexes(nesDat),
      keepFolderHandlesWithoutCopying: false,
    });

    expect(nesRes.matched).toHaveLength(1);
    expect(nesRes.matched[0]?.officialName).toBe("Super Mario Bros. 3 (USA)");
    expect(nesRes.matched[0]?.verified).toBe(true);
    // Playable bytes retain the 16-byte iNES header so EmulatorJS/FCEUmm identifies the mapper
    expect(nesRes.matched[0]?.bytes?.byteLength).toBe(headeredNes.byteLength);

    // SNES 512-byte copier header test inside an individual game .zip
    const snesBody = new Uint8Array(1024).fill(0x2a);
    const copierHeader = new Uint8Array(512).fill(0x00);
    const headeredSfc = concatBytes(copierHeader, snesBody);
    const snesDat: DatGameEntry[] = [
      makeDatEntry({
        name: "EarthBound (USA)",
        baseTitle: "EarthBound",
        crc32: crc32Bytes(snesBody),
        sha1: await sha1Bytes(snesBody),
        size: snesBody.byteLength,
      }),
    ];

    const zippedHeaderedSfc = zipSync({
      "EarthBound_copier.sfc": headeredSfc,
    });

    const snesRes = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("earthbound.zip", zippedHeaderedSfc),
          relativePath: "earthbound.zip",
        },
      ],
      systemId: "snes",
      datEntries: snesDat,
      datIndexes: buildDatIndexes(snesDat),
      keepFolderHandlesWithoutCopying: false,
    });

    expect(snesRes.matched).toHaveLength(1);
    expect(snesRes.matched[0]?.officialName).toBe("EarthBound (USA)");
    expect(snesRes.matched[0]?.verified).toBe(true);
  });

  it("falls back to exact normalized name matching only when the .dat catalog has no hashes", async () => {
    const hashlessDat: DatGameEntry[] = [
      makeDatEntry({
        name: "Mega Man X (USA)",
        baseTitle: "Mega Man X",
        romName: "Mega Man X (USA).sfc",
      }),
    ];

    const result = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("Mega Man X (USA).sfc", new Uint8Array([1, 2, 3, 4])),
          relativePath: "Mega Man X (USA).sfc",
        },
        {
          source: byteSourceFromUint8Array("Mega Man X (Hack).sfc", new Uint8Array([5, 6, 7, 8])),
          relativePath: "Mega Man X (Hack).sfc",
        },
      ],
      systemId: "snes",
      datEntries: hashlessDat,
      datIndexes: buildDatIndexes(hashlessDat),
      keepFolderHandlesWithoutCopying: false,
    });

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.officialName).toBe("Mega Man X (USA)");
    expect(result.matched[0]?.matchedBy).toBe("normalized-name");
    expect(result.matched[0]?.verified).toBe(false);
    expect(result.ignoredCount).toBe(1);
  });

  it("blocks Zip Bomb metadata and Path Traversal entries cleanly", async () => {
    expect(isUnsafeArchivePath("../evil.sfc")).toBe(true);
    expect(isUnsafeArchivePath("/etc/passwd.sfc")).toBe(true);
    expect(isUnsafeArchivePath("C:\\roms\\evil.sfc")).toBe(true);
    expect(isUnsafeArchivePath("subdir/Super Mario World (USA).sfc")).toBe(false);

    expect(isZipBombMetadata(1024, 600 * 1024 * 1024)).toBe(true); // > 512MB
    expect(isZipBombMetadata(1024, 50 * 1024 * 1024)).toBe(true); // ratio > 250
    expect(isZipBombMetadata(1024 * 1024, 2 * 1024 * 1024)).toBe(false);

    const romBytes = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
    const datEntries: DatGameEntry[] = [
      makeDatEntry({
        name: "Donkey Kong Country (USA)",
        baseTitle: "Donkey Kong Country",
        crc32: crc32Bytes(romBytes),
        sha1: await sha1Bytes(romBytes),
        size: romBytes.byteLength,
      }),
    ];

    const traversalZip = zipSync({
      "../../Donkey Kong Country (USA).sfc": romBytes,
    });
    const validZip = zipSync({
      "valid/Donkey Kong Country (USA).sfc": romBytes,
    });

    const result = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("evil.zip", traversalZip),
          relativePath: "evil.zip",
        },
        {
          source: byteSourceFromUint8Array("dkc.zip", validZip),
          relativePath: "dkc.zip",
        },
      ],
      systemId: "snes",
      datEntries,
      datIndexes: buildDatIndexes(datEntries),
      keepFolderHandlesWithoutCopying: false,
    });

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.originPath).toContain("valid/Donkey Kong Country (USA).sfc");
    expect(result.ignoredNames.some((n) => n.includes("caminho inseguro bloqueado"))).toBe(true);
  });

  it("reads folder FileSystemFileHandle entries (including individual game ZIP entry) on demand without duplicating ROMs into cache", async () => {
    await clearAllWebRomHandlesForTest();
    const bridge = getDesktopBridge();

    const romBytes = new Uint8Array([0x41, 0x42, 0x43, 0x44, 0x45, 0x46]);
    const datEntries: DatGameEntry[] = [
      makeDatEntry({
        name: "Super Metroid (Japan, USA)",
        baseTitle: "Super Metroid",
        crc32: crc32Bytes(romBytes),
        sha1: await sha1Bytes(romBytes),
        size: romBytes.byteLength,
      }),
    ];

    const zipped = zipSync({
      "Super Metroid (Japan, USA).sfc": romBytes,
    });

    // When keepFolderHandlesWithoutCopying=true, core returns zipEntryName + sourceFileIndex instead of bytes
    const coreRes = await runStrictDatConnectionCore({
      entries: [
        {
          source: byteSourceFromUint8Array("metroid.zip", zipped),
          relativePath: "snes-dir/metroid.zip",
          hasFileHandle: true,
        },
      ],
      systemId: "snes",
      datEntries,
      datIndexes: buildDatIndexes(datEntries),
      keepFolderHandlesWithoutCopying: true,
    });

    expect(coreRes.matched).toHaveLength(1);
    expect(coreRes.matched[0]?.bytes).toBeUndefined();
    expect(coreRes.matched[0]?.zipEntryName).toBe("Super Metroid (Japan, USA).sfc");

    const fakeHandle = {
      kind: "file",
      name: "metroid.zip",
      queryPermission: vi.fn(async () => "granted" as const),
      getFile: vi.fn(async () => new File([zipped], "metroid.zip")),
    } as unknown as FileSystemFileHandle;

    const localPath = "handle/snes/snes-dir/metroid.zip/Super Metroid (Japan, USA).sfc";
    await bridge.writeWebRomHandle?.({
      gameId: "",
      systemId: "snes",
      localPath,
      handle: fakeHandle,
      zipEntryName: coreRes.matched[0]?.zipEntryName,
      fileName: "Super Metroid (Japan, USA).sfc",
      sizeBytes: romBytes.byteLength,
    });

    const loaded = await bridge.readCachedRomBytes?.({
      gameId: "generated-game-id",
      localPath,
    });
    expect(loaded).toEqual(romBytes);

    // Also verify direct ZIP single-entry extraction helper
    const single = await extractSingleZipEntryFromByteSource(
      byteSourceFromUint8Array("metroid.zip", zipped),
      "Super Metroid (Japan, USA).sfc",
    );
    expect(single).toEqual(romBytes);

    expect(isQuotaExceededError(new RomCacheQuotaError())).toBe(false);
    const domQuotaErr = new DOMException("Storage full", "QuotaExceededError");
    expect(isQuotaExceededError(domQuotaErr)).toBe(true);
  });
});
