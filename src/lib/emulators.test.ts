import { describe, expect, it } from "vitest";

import {
  EMULATORS,
  getEmulatorById,
  getEmulatorForSystem,
  getEmulatorsForSystem,
  systemNeedsBios,
} from "@/data/emulators";
import { SYSTEMS } from "@/data/systems";
import { computeUpdateStatus, normalizeVersion } from "@/lib/emulator-updates";

describe("emulator catalog & updates", () => {
  it("maps every console in SYSTEMS to an official emulator", () => {
    for (const sys of SYSTEMS) {
      const emu = getEmulatorForSystem(sys.id);
      expect(emu, `Missing emulator for ${sys.id}`).toBeDefined();
      expect(emu!.officialUrl).toMatch(/^https:\/\//);
    }
  });

  it("includes required official emulators (RetroArch, MAME, DuckStation, PCSX2, RPCS3, shadPS4, xemu, Xenia, Dolphin, Cemu, PPSSPP, Azahar, melonDS, Vita3K, EKA2L1)", () => {
    const ids = EMULATORS.map((e) => e.id);
    for (const id of [
      "retroarch",
      "mame",
      "duckstation",
      "pcsx2",
      "rpcs3",
      "shadps4",
      "xemu",
      "xenia-canary",
      "dolphin",
      "cemu",
      "ppsspp",
      "azahar",
      "melonds",
      "vita3k",
      "eka2l1",
    ]) {
      expect(ids).toContain(id);
    }
  });

  it("flags BIOS-requiring consoles accurately", () => {
    expect(systemNeedsBios("ps1")).toBe(true);
    expect(systemNeedsBios("ps2")).toBe(true);
    expect(systemNeedsBios("xbox")).toBe(true);
    expect(systemNeedsBios("dreamcast")).toBe(true);
    expect(systemNeedsBios("neogeo-aes")).toBe(true);
    expect(systemNeedsBios("neogeocd")).toBe(true);
    expect(systemNeedsBios("arcade")).toBe(true);
    expect(systemNeedsBios("pcecd")).toBe(true);
    expect(systemNeedsBios("segacd")).toBe(true);
    expect(systemNeedsBios("cdi")).toBe(true);
    expect(systemNeedsBios("ngage")).toBe(true);
    expect(systemNeedsBios("snes")).toBe(false);
    expect(systemNeedsBios("gamecube")).toBe(false);
  });

  it("maps Arcade to MAME + RetroArch FBNeo MVS, PS4 to shadPS4, and N-Gage to EKA2L1", () => {
    const retro = getEmulatorById("retroarch");
    const aesEmu = getEmulatorForSystem("neogeo-aes");
    const cdEmu = getEmulatorForSystem("neogeocd");
    const arcadeEmu = getEmulatorForSystem("arcade");
    const arcadeEmus = getEmulatorsForSystem("arcade").map((e) => e.id);

    expect(aesEmu?.id).toBe("retroarch");
    expect(cdEmu?.id).toBe("retroarch");
    expect(arcadeEmu?.id).toBe("mame");
    expect(arcadeEmus).toEqual(["retroarch", "mame"]);

    expect(retro?.coreBySystem?.["neogeo-aes"]).toBe("fbneo_libretro");
    expect(retro?.coreBySystem?.["arcade"]).toBe("fbneo_libretro");
    expect(retro?.coreBySystem?.["neogeocd"]).toBe("neocd_libretro");
    expect(retro?.coreOptionsBySystem?.["neogeo-aes"]?.["fbneo-neogeo-mode"]).toBe("AES");
    expect(retro?.coreOptionsBySystem?.["arcade"]?.["fbneo-neogeo-mode"]).toBe("MVS");

    expect(getEmulatorForSystem("ps4")?.id).toBe("shadps4");
    expect(getEmulatorForSystem("ngage")?.id).toBe("eka2l1");
  });

  it("computes update statuses accurately", () => {
    expect(normalizeVersion("v1.20.0")).toBe("1.20.0");
    expect(computeUpdateStatus(null, "v1.20.0")).toBe("not-installed");
    expect(computeUpdateStatus("v1.20.0", "1.20.0")).toBe("up-to-date");
    expect(computeUpdateStatus("v1.19.0", "v1.20.0")).toBe("update-available");
  });
});
