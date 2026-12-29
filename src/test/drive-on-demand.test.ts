import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DatGameEntry } from "@/lib/dat-parser";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import {
  disconnectGoogleDrive,
  downloadDriveFileBytes,
  enableDemoDriveMode,
  scanAllDriveRoms,
} from "@/lib/google-drive";
import {
  detachLocalCachedRom,
  isCloudOnlyGame,
  mergeDriveRomsIntoLibrary,
  type DriveRomEntry,
  type Game,
} from "@/lib/library-core";
import { isCompatibleRomFileName } from "@/lib/rom-folder-scan";

describe("Google Drive On-Demand Index & Browser Cache", () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await disconnectGoogleDrive();
    await getDesktopBridge().clearGameCache();
  });

  it("indexes Drive ROMs with metadata only and zero automatic ROM byte downloads", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    enableDemoDriveMode();

    const entries = await scanAllDriveRoms();
    expect(entries.length).toBeGreaterThanOrEqual(2);
    for (const e of entries) {
      expect(e.driveFileId).toBeTruthy();
      expect(e.fileName).toBeTruthy();
      expect(e.sizeBytes).toBeGreaterThan(0);
      expect(e.modifiedTime).toBeTruthy();
    }
    // Demo scan must never initiate network file downloads
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("merges Drive metadata with .dat matching, skips non-ROM files, and preserves cloud-only vs both states", () => {
    const existingLocal: Game = {
      id: "local-smw",
      systemId: "snes",
      title: "Super Mario World",
      officialName: "Super Mario World (USA)",
      regions: ["USA"],
      romPath: "cache/roms/snes/Super Mario World (USA).sfc",
      localRomPath: "cache/roms/snes/Super Mario World (USA).sfc",
      romFileName: "Super Mario World (USA).sfc",
      source: "local",
      availability: "available",
      favorite: true,
      plays: 4,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const driveRoms: DriveRomEntry[] = [
      {
        systemId: "snes",
        driveFileId: "drv-smw",
        fileName: "Super Mario World (USA).sfc",
        sizeBytes: 524288,
        md5Checksum: "abc123",
        modifiedTime: "2026-02-01T00:00:00.000Z",
      },
      {
        systemId: "snes",
        driveFileId: "drv-ct",
        fileName: "Chrono Trigger (USA).sfc",
        sizeBytes: 4194304,
        md5Checksum: "def456",
        modifiedTime: "2026-02-01T00:00:00.000Z",
      },
      {
        systemId: "snes",
        driveFileId: "drv-readme",
        fileName: "README.txt",
        sizeBytes: 256,
        modifiedTime: "2026-02-01T00:00:00.000Z",
      },
    ];

    const datEntries: DatGameEntry[] = [
      {
        name: "Chrono Trigger (USA)",
        description: "Chrono Trigger (USA)",
        baseTitle: "Chrono Trigger",
        romName: "Chrono Trigger (USA).sfc",
        year: "1995",
        region: "USA",
        regions: ["USA"],
        releaseTypes: ["Retail"],
        crc32: "2d206bf7",
        roms: [{ name: "Chrono Trigger (USA).sfc", crc32: "2d206bf7" }],
      },
    ];

    const merged = mergeDriveRomsIntoLibrary(
      [existingLocal],
      driveRoms,
      "2026-02-02T00:00:00.000Z",
      undefined,
      undefined,
      {
        isCompatibleFile: isCompatibleRomFileName,
        datEntriesBySystem: { snes: datEntries },
      },
    );

    expect(merged.addedCount).toBe(1);
    expect(merged.updatedCount).toBe(1);
    expect(merged.games).toHaveLength(2);
    expect(merged.games.some((g) => g.romFileName === "README.txt")).toBe(false);

    const smw = merged.games.find((g) => g.id === "local-smw")!;
    expect(smw.source).toBe("both");
    expect(isCloudOnlyGame(smw)).toBe(false);
    expect(smw.driveMd5).toBe("abc123");

    const ct = merged.games.find((g) => g.driveFileId === "drv-ct")!;
    expect(ct.source).toBe("drive");
    expect(isCloudOnlyGame(ct)).toBe(true);
    expect(ct.localRomPath).toBeUndefined();
    expect(ct.officialName).toBe("Chrono Trigger (USA)");
    expect(ct.year).toBe(1995);
    expect(ct.driveMd5).toBe("def456");
  });

  it("downloads a single ROM on demand into cache, reuses cached bytes, and detaches back to cloud-only", async () => {
    enableDemoDriveMode();
    const entries = await scanAllDriveRoms();
    const ctEntry = entries.find((e) => e.systemId === "snes")!;
    expect(ctEntry).toBeDefined();

    const progressUpdates: number[] = [];
    const bytes = await downloadDriveFileBytes(ctEntry.driveFileId, (pct) => {
      progressUpdates.push(pct);
    });
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(progressUpdates[progressUpdates.length - 1]).toBe(100);

    const bridge = getDesktopBridge();
    const cached = await bridge.writeCachedRomBytes({
      gameId: "drive-snes-ct",
      systemId: "snes",
      title: "Chrono Trigger",
      fileName: ctEntry.fileName,
      bytes,
    });
    expect(await bridge.hasLocalFile(cached.localPath)).toBe(true);

    const readBack = await bridge.readCachedRomBytes!({
      gameId: "drive-snes-ct",
      localPath: cached.localPath,
    });
    expect(readBack).toEqual(bytes);

    // Detach local cache while keeping Drive reference
    await bridge.removeCachedRom!({
      gameId: "drive-snes-ct",
      localPath: cached.localPath,
    });
    const afterDelete = await bridge.readCachedRomBytes!({
      gameId: "drive-snes-ct",
      localPath: cached.localPath,
    });
    expect(afterDelete).toBeNull();

    const updatedGames = detachLocalCachedRom(
      [
        {
          id: "drive-snes-ct",
          systemId: "snes",
          title: "Chrono Trigger",
          romFileName: ctEntry.fileName,
          driveFileId: ctEntry.driveFileId,
          localRomPath: cached.localPath,
          romPath: cached.localPath,
          source: "both",
          availability: "available",
          favorite: false,
          plays: 1,
          addedAt: "2026-02-01T00:00:00.000Z",
        },
      ],
      "drive-snes-ct",
    );
    expect(updatedGames[0]!.source).toBe("drive");
    expect(updatedGames[0]!.driveFileId).toBe(ctEntry.driveFileId);
    expect(updatedGames[0]!.localRomPath).toBeUndefined();
    expect(isCloudOnlyGame(updatedGames[0]!)).toBe(true);
  });
});
