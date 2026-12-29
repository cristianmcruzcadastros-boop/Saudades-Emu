import { describe, expect, it } from "vitest";

import { SYSTEMS } from "@/data/systems";
import {
  getDesktopCompanionContract,
  getWebCoreSpec,
  isWebPlayableSystem,
  listAllRegisteredSystemIds,
  WEB_CORE_REGISTRY,
} from "@/data/web-cores";

describe("WebAssembly Core Registry (57 consoles)", () => {
  it("covers every single system in SYSTEMS with explicit single-thread guarantees", () => {
    const allIds = listAllRegisteredSystemIds();
    expect(allIds).toHaveLength(SYSTEMS.length);
    expect(SYSTEMS.length).toBe(57);

    for (const sys of SYSTEMS) {
      expect(WEB_CORE_REGISTRY[sys.id]).toBeDefined();
      const spec = getWebCoreSpec(sys.id);
      expect(spec.systemId).toBe(sys.id);
      expect(spec.requiresCrossOriginIsolation).toBe(false);
      expect(spec.ejsThreads).toBe(false);
      if (spec.mode === "web-wasm") {
        expect(spec.core).toBeTruthy();
        expect(spec.ejsSystem).toBeTruthy();
      } else {
        expect(spec.reason).toBeTruthy();
      }
    }
  });

  it("maps classic consoles and handhelds to expected single-thread WebAssembly cores", () => {
    const expectedWebCores: Record<string, string> = {
      atari2600: "stella2014",
      atari7800: "prosystem",
      nes: "fceumm",
      megadrive: "genesis_plus_gx",
      mastersystem: "genesis_plus_gx",
      gamegear: "genesis_plus_gx",
      sega32x: "picodrive",
      snes: "snes9x",
      gb: "gambatte",
      gbc: "gambatte",
      gba: "mgba",
      virtualboy: "mednafen_vb",
      pcengine: "mednafen_pce_fast",
      ngp: "mednafen_ngp",
      ngpc: "mednafen_ngp",
      wonderswan: "mednafen_wswan",
      wsc: "mednafen_wswan",
      arcade: "fbneo",
      ps1: "pcsx_rearmed",
      nds: "melonds",
      n64: "mupen64plus_next",
    };

    for (const [systemId, core] of Object.entries(expectedWebCores)) {
      expect(isWebPlayableSystem(systemId)).toBe(true);
      const spec = getWebCoreSpec(systemId);
      expect(spec.mode).toBe("web-wasm");
      expect(spec.core).toBe(core);
    }

    expect(getWebCoreSpec("arcade").fallbackCore).toBe("mame2003_plus");

    const ps1 = getWebCoreSpec("ps1");
    expect(ps1.core).toBe("pcsx_rearmed");
    expect(ps1.ejsSystem).toBe("psx");
    expect(ps1.nativeResolutionOnly).toBe(true);
    expect(ps1.disableHeavyShadersInWeb).toBe(true);
    expect(ps1.preferPcAgentRecommended).toBe(true);
    expect(ps1.defaultCoreOptions?.["psx-core"]).toBe("pcsx_rearmed");
    expect(ps1.defaultCoreOptions?.["video_scale"]).toBe("1x");
    expect(ps1.defaultCoreOptions?.["audio_sync"]).toBe("enabled");

    for (const id of ["ps1", "n64", "nds", "arcade"]) {
      expect(getWebCoreSpec(id).preferPcAgentRecommended).toBe(true);
    }
  });

  it("classifies heavy and native-only consoles as desktop-only", () => {
    const desktopSystems = [
      "ps2",
      "gamecube",
      "wii",
      "xbox",
      "xbox-360",
      "ps3",
      "wiiu",
      "ps4",
      "3ds",
      "psvita",
      "switch",
      "psp",
      "dreamcast",
      "saturn",
    ];

    for (const systemId of desktopSystems) {
      expect(isWebPlayableSystem(systemId)).toBe(false);
      expect(getWebCoreSpec(systemId).mode).toBe("desktop-only");
    }

    const companion = getDesktopCompanionContract();
    expect(companion.connected).toBe(false);
    expect(companion.localEndpoint).toContain("127.0.0.1");
    expect(companion.protocolScheme).toBe("saudades://launch");
  });
});
