import { beforeEach, describe, expect, it, vi } from "vitest";

import { DESKTOP_ONLY_HEAVY_SYSTEM_IDS, isDesktopOnlySystem } from "@/data/web-cores";
import { getDesktopBridge, isQuotaExceededError, RomCacheQuotaError } from "@/lib/desktop-bridge";
import {
  clearDriveFolderCache,
  disconnectGoogleDrive,
  downloadDriveFileBytes,
  enableDemoDriveMode,
  ensureNexoDriveTree,
  GOOGLE_DRIVE_SCOPES,
  LARGE_ROM_WARNING_BYTES,
  readCloudLibraryJson,
  uploadRomToDrive,
  writeCloudLibraryJson,
} from "@/lib/google-drive";

describe("Google Drive v2 (drive.file, 4 folders, ROM upload/dedupe & PC-only honesty)", () => {
  beforeEach(async () => {
    window.localStorage.clear();
    clearDriveFolderCache();
    await disconnectGoogleDrive();
    await getDesktopBridge().clearGameCache(true);
  });

  it("uses least-privilege drive.file scope and 100 MB warning threshold", () => {
    expect(GOOGLE_DRIVE_SCOPES).toEqual(["https://www.googleapis.com/auth/drive.file"]);
    expect(LARGE_ROM_WARNING_BYTES).toBe(100 * 1024 * 1024);
  });

  it("creates only the 4 /SAUDADES/ subfolders in demo mode and writes library.json under config", async () => {
    enableDemoDriveMode();
    const tree = await ensureNexoDriveTree();
    expect(tree.rootId).toBeTruthy();
    expect(tree.romsId).toBeTruthy();
    expect(tree.biosId).toBeTruthy();
    expect(tree.savesId).toBeTruthy();
    expect(tree.configId).toBeTruthy();
    expect("coversId" in tree).toBe(false);
    expect(tree.libraryFileId).toBeNull();
    expect(tree.libraryLocation).toBeNull();

    await writeCloudLibraryJson([]);
    const afterWriteTree = await ensureNexoDriveTree();
    expect(afterWriteTree.libraryFileId).toBeTruthy();
    expect(afterWriteTree.libraryLocation).toBe("config");

    const readBack = await readCloudLibraryJson();
    expect(readBack).not.toBeNull();
    expect(readBack?.games).toEqual([]);
  });

  it("prevents duplicate ROM uploads by name+size and MD5, and respects AbortSignal", async () => {
    enableDemoDriveMode();
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

    const first = await uploadRomToDrive("snes", "Test Game (USA).sfc", payload, undefined, {
      expectedMd5: "aabbccdd",
    });
    expect(first.skippedDuplicate).toBeFalsy();
    expect(first.sizeBytes).toBe(payload.byteLength);

    // Same name + size skips duplicate upload
    const second = await uploadRomToDrive("snes", "Test Game (USA).sfc", payload);
    expect(second.skippedDuplicate).toBe(true);
    expect(second.id).toBe(first.id);

    // Same MD5 skips duplicate upload
    const third = await uploadRomToDrive(
      "snes",
      "Test Game (USA).sfc",
      new Uint8Array([9, 9]),
      undefined,
      {
        expectedMd5: "AABBCCDD",
      },
    );
    expect(third.skippedDuplicate).toBe(true);
    expect(third.id).toBe(first.id);

    // Force upload overrides duplicate guard
    const forced = await uploadRomToDrive("snes", "Test Game (USA).sfc", payload, undefined, {
      force: true,
    });
    expect(forced.skippedDuplicate).toBeFalsy();

    // AbortSignal cancels before upload
    const controller = new AbortController();
    controller.abort();
    await expect(
      uploadRomToDrive("snes", "Aborted Game.sfc", payload, undefined, {
        signal: controller.signal,
      }),
    ).rejects.toThrow();

    // AbortSignal cancels download
    await expect(downloadDriveFileBytes(first.id, undefined, controller.signal)).rejects.toThrow();
  });

  it("detects quota errors cleanly and preserves saves when clearing ROM cache", async () => {
    expect(isQuotaExceededError(new RomCacheQuotaError("full"))).toBe(true);
    expect(isQuotaExceededError(new DOMException("Quota exceeded", "QuotaExceededError"))).toBe(
      true,
    );
    expect(isQuotaExceededError(new Error("network offline"))).toBe(false);

    const bridge = getDesktopBridge();
    const romBytes = new Uint8Array([10, 20, 30, 40]);
    const saveBytes = new Uint8Array([99, 88, 77]);

    await bridge.writeCachedRomBytes({
      gameId: "g-cache-1",
      systemId: "snes",
      title: "Cache Test",
      fileName: "Cache Test.sfc",
      bytes: romBytes,
    });
    await bridge.writeLocalSaveBytes({
      systemId: "snes",
      fileName: "Cache Test.srm",
      bytes: saveBytes,
      createBak: false,
    });

    const cleared = await bridge.clearGameCache(true);
    expect(cleared.freedBytes).toBe(romBytes.byteLength);

    const saveAfter = await bridge.readLocalSaveBytes({
      systemId: "snes",
      fileName: "Cache Test.srm",
    });
    expect(saveAfter).toEqual(saveBytes);
  });

  it("classifies heavy desktop-only systems accurately without marking web-playable ones", () => {
    const requiredDesktopOnly = [
      "ps2",
      "gamecube",
      "wii",
      "wiiu",
      "ps3",
      "ps4",
      "xbox",
      "xbox-360",
      "switch",
      "3ds",
      "psvita",
    ];
    for (const id of requiredDesktopOnly) {
      expect(DESKTOP_ONLY_HEAVY_SYSTEM_IDS.has(id)).toBe(true);
      expect(isDesktopOnlySystem(id)).toBe(true);
    }

    expect(isDesktopOnlySystem("snes")).toBe(false);
    expect(isDesktopOnlySystem("gba")).toBe(false);
    expect(isDesktopOnlySystem("ps1")).toBe(false);
  });

  it("verifies zero console.* logging exists inside Drive/sync modules", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    enableDemoDriveMode();
    await ensureNexoDriveTree();
    await uploadRomToDrive("nes", "Silent.nes", new Uint8Array([1, 2, 3]));
    expect(spy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    spy.mockRestore();
    infoSpy.mockRestore();
  });
});
