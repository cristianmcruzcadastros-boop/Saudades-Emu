import { describe, expect, it } from "vitest";

import { getEmulatorById } from "@/data/emulators";
import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  updateSystemControlBinding,
} from "@/lib/controller-mapping";
import {
  DEFAULT_EMULATOR_RUNTIME_CONFIG,
  applyConfigFilePatch,
  buildAdvancedConfigArgs,
  buildEmulatorConfigPatches,
  buildInvisibleLaunchArgs,
  isEmulatorTurboSupported,
  mergeCfgContent,
  mergeIniContent,
  mergeJsonContent,
  mergeSpaceIniContent,
  mergeTomlContent,
  mergeXmlContent,
  mergeYamlContent,
  resolveEmulatorConfig,
  type EmulatorSettingsState,
} from "@/lib/emulator-config";

describe("emulator-config resolution & invisible launch args", () => {
  it("resolves global defaults and per-emulator overrides safely", () => {
    const state: EmulatorSettingsState = {
      global: {
        ...DEFAULT_EMULATOR_RUNTIME_CONFIG,
        resolutionScale: "3x",
        graphicsApi: "vulkan",
        volume: 85,
      },
      perEmulator: {
        duckstation: { useGlobal: true, resolutionScale: "6x" },
        pcsx2: { useGlobal: false, resolutionScale: "4x", aspectRatio: "16:9", muted: true },
      },
    };

    const duck = resolveEmulatorConfig(state, "duckstation");
    expect(duck.resolutionScale).toBe("3x");
    expect(duck.graphicsApi).toBe("vulkan");
    expect(duck.volume).toBe(85);

    const pcsx2 = resolveEmulatorConfig(state, "pcsx2");
    expect(pcsx2.resolutionScale).toBe("4x");
    expect(pcsx2.aspectRatio).toBe("16:9");
    expect(pcsx2.muted).toBe(true);
    expect(pcsx2.graphicsApi).toBe("vulkan");
  });

  it("generates silent fullscreen CLI arguments for all major emulators", () => {
    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("retroarch")!,
        systemId: "snes",
        romPath: "/roms/smw.sfc",
      }),
    ).toEqual(["--fullscreen", "-L", "snes9x_libretro", "/roms/smw.sfc"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("pcsx2")!,
        systemId: "ps2",
        romPath: "/roms/gt4.chd",
      }),
    ).toEqual(["-fullscreen", "-nogui", "-batch", "--", "/roms/gt4.chd"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("duckstation")!,
        systemId: "ps1",
        romPath: "/roms/mgs.chd",
      }),
    ).toEqual(["-fullscreen", "-batch", "--", "/roms/mgs.chd"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("dolphin")!,
        systemId: "gamecube",
        romPath: "/roms/metroid.rvz",
      }),
    ).toEqual(["-b", "-e", "/roms/metroid.rvz"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("ppsspp")!,
        systemId: "psp",
        romPath: "/roms/gow.iso",
      }),
    ).toEqual(["--fullscreen", "/roms/gow.iso"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("cemu")!,
        systemId: "wiiu",
        romPath: "/roms/botw.wua",
      }),
    ).toEqual(["-f", "-g", "/roms/botw.wua"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("rpcs3")!,
        systemId: "ps3",
        romPath: "/roms/demon.iso",
      }),
    ).toEqual(["--no-gui", "--fullscreen", "/roms/demon.iso"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("ryujinx")!,
        systemId: "switch",
        romPath: "/roms/mario.nsp",
      }),
    ).toEqual(["--fullscreen", "/roms/mario.nsp"]);

    expect(
      buildInvisibleLaunchArgs({
        spec: getEmulatorById("mame")!,
        systemId: "arcade",
        romPath: "/roms/mslug.zip",
        biosDir: "/bios/arcade",
      }),
    ).toEqual(["-skip_gameinfo", "-nowindow", "-rompath", "/bios/arcade", "/roms/mslug.zip"]);

    expect(buildAdvancedConfigArgs("retroarch")).toEqual(["--menu"]);
    expect(buildAdvancedConfigArgs("pcsx2")).toEqual([]);
  });
});

describe("safe emulator config file mergers", () => {
  it("merges INI sections line-by-line preserving comments, untouched keys, and other sections", () => {
    const existing = [
      "; User PCSX2 configuration",
      "[UI]",
      "MainWindowGeometry = AAAA",
      "ConfirmShutdown = true",
      "",
      "[Pad1]",
      "Type = DualShock2",
      "Up = SDL-0/DPadUp",
      "",
      "[EmuCore/GS]",
      "Renderer = -1",
      "upscale_multiplier = 1",
    ].join("\n");

    const merged = mergeIniContent(existing, {
      UI: { ConfirmShutdown: "false", StartFullscreen: "true" },
      "EmuCore/GS": { upscale_multiplier: "3", VsyncEnable: "1" },
      Hotkeys: { ShutdownVM: "SDL-0/Back & SDL-0/Start" },
    });

    expect(merged).toContain("; User PCSX2 configuration");
    expect(merged).toContain("MainWindowGeometry = AAAA");
    expect(merged).toContain("ConfirmShutdown = false");
    expect(merged).toContain("StartFullscreen = true");
    expect(merged).toContain("[Pad1]\nType = DualShock2\nUp = SDL-0/DPadUp");
    expect(merged).toContain("upscale_multiplier = 3");
    expect(merged).toContain("VsyncEnable = 1");
    expect(merged).toContain("[Hotkeys]\nShutdownVM = SDL-0/Back & SDL-0/Start");
  });

  it("merges RetroArch .cfg lines preserving existing player bindings and comments", () => {
    const existing = [
      "# RetroArch custom bindings",
      'input_player1_a = "z"',
      'video_driver = "gl"',
      'video_vsync = "false"',
    ].join("\n");

    const merged = mergeCfgContent(existing, {
      video_driver: "vulkan",
      video_vsync: "true",
      audio_mute_enable: "false",
    });

    expect(merged).toContain("# RetroArch custom bindings");
    expect(merged).toContain('input_player1_a = "z"');
    expect(merged).toContain('video_driver = "vulkan"');
    expect(merged).toContain('video_vsync = "true"');
    expect(merged).toContain('audio_mute_enable = "false"');
  });

  it("merges JSON config safely preserving untouched fields (Ryujinx Config.json)", () => {
    const existing = JSON.stringify(
      {
        system_language: "Portuguese",
        controller_configs: [{ player_index: "Player1" }],
        graphics_backend: "OpenGl",
        res_scale: 1,
      },
      null,
      2,
    );

    const merged = mergeJsonContent(existing, {
      graphics_backend: "Vulkan",
      res_scale: 4,
      start_fullscreen: true,
    });
    const parsed = JSON.parse(merged) as Record<string, unknown>;

    expect(parsed["system_language"]).toBe("Portuguese");
    expect(parsed["controller_configs"]).toEqual([{ player_index: "Player1" }]);
    expect(parsed["graphics_backend"]).toBe("Vulkan");
    expect(parsed["res_scale"]).toBe(4);
    expect(parsed["start_fullscreen"]).toBe(true);
  });

  it("merges XML settings safely preserving other nodes (Cemu settings.xml)", () => {
    const existing = `<?xml version="1.0" encoding="UTF-8"?>
<content>
    <GamePaths>
        <Entry>D:\\WiiU</Entry>
    </GamePaths>
    <fullscreen>false</fullscreen>
    <Graphic>
        <api>0</api>
        <VSync>0</VSync>
    </Graphic>
</content>
`;

    const merged = mergeXmlContent(existing, {
      fullscreen: "true",
      "Graphic/api": "1",
      "Graphic/VSync": "1",
      "Audio/TVVolume": "80",
    });

    expect(merged).toContain("<Entry>D:\\WiiU</Entry>");
    expect(merged).toContain("<fullscreen>true</fullscreen>");
    expect(merged).toContain("<api>1</api>");
    expect(merged).toContain("<VSync>1</VSync>");
    expect(merged).toContain("<TVVolume>80</TVVolume>");
  });

  it("merges YAML sections safely preserving untouched sections (RPCS3 config.yml)", () => {
    const existing = [
      "Core:",
      "  PPU Decoder: Recompiler (LLVM)",
      "Video:",
      "  Renderer: OpenGL",
      "  Resolution Scale: 100",
      "  VSync: false",
    ].join("\n");

    const merged = mergeYamlContent(existing, {
      Video: {
        Renderer: "Vulkan",
        "Resolution Scale": 200,
        VSync: true,
      },
      Audio: {
        "Master Volume": 90,
      },
    });

    expect(merged).toContain("PPU Decoder: Recompiler (LLVM)");
    expect(merged).toContain("  Renderer: Vulkan");
    expect(merged).toContain("  Resolution Scale: 200");
    expect(merged).toContain("  VSync: true");
    expect(merged).toContain("Audio:\n  Master Volume: 90");
  });

  it("merges TOML tables and space-delimited MAME INI safely", () => {
    const tomlExisting = [
      "[sys.mem]",
      "size = '128'",
      "",
      "[display.window]",
      "fullscreen_on_startup = false",
      "vsync = false",
    ].join("\n");

    const mergedToml = mergeTomlContent(tomlExisting, {
      "display.window": { fullscreen_on_startup: true, vsync: true },
      audio: { volume_limit: 0.75 },
    });

    expect(mergedToml).toContain("[sys.mem]\nsize = '128'");
    expect(mergedToml).toContain("fullscreen_on_startup = true");
    expect(mergedToml).toContain("vsync = true");
    expect(mergedToml).toContain("[audio]\nvolume_limit = 0.75");

    const mameExisting = [
      "# MAME config",
      "rompath                   roms",
      "window                    1",
      "waitvsync                 0",
    ].join("\n");
    const mergedMame = mergeSpaceIniContent(mameExisting, {
      window: "0",
      waitvsync: "1",
      skip_gameinfo: "1",
    });

    expect(mergedMame).toContain("rompath                   roms");
    expect(mergedMame).toContain("window                    0");
    expect(mergedMame).toContain("waitvsync                 1");
    expect(mergedMame).toContain("skip_gameinfo             1");
  });

  it("builds and applies patches for RetroArch, DuckStation, PCSX2, Dolphin, and Ryujinx", () => {
    const cfg = {
      ...DEFAULT_EMULATOR_RUNTIME_CONFIG,
      resolutionScale: "4x" as const,
      graphicsApi: "vulkan" as const,
      aspectRatio: "16:9" as const,
      vsync: true,
      shaderFilter: "crt" as const,
      volume: 70,
      muted: false,
      exitShortcut: "esc" as const,
    };

    const retroPatches = buildEmulatorConfigPatches("retroarch", cfg);
    expect(retroPatches[0]?.relativePath).toBe("retroarch.cfg");
    const retroOut = applyConfigFilePatch('input_player1_b = "x"\n', retroPatches[0]!);
    expect(retroOut).toContain('input_player1_b = "x"');
    expect(retroOut).toContain('video_driver = "vulkan"');
    expect(retroOut).toContain('video_shader_enable = "true"');
    expect(retroOut).toContain('aspect_ratio_index = "1"');
    expect(retroOut).toContain('input_exit_emulator = "escape"');

    const dolphinPatches = buildEmulatorConfigPatches("dolphin", cfg);
    expect(dolphinPatches.map((p) => p.relativePath)).toEqual([
      "User/Config/Dolphin.ini",
      "User/Config/GFX.ini",
      "User/Config/Hotkeys.ini",
    ]);
    const gfxOut = applyConfigFilePatch("", dolphinPatches[1]!);
    expect(gfxOut).toContain("EFBScale = 4");
    expect(gfxOut).toContain("AspectRatio = 1");
    expect(gfxOut).toContain("PostProcessingShader = crt");

    const ryuPatches = buildEmulatorConfigPatches("ryujinx", cfg);
    const ryuOut = JSON.parse(applyConfigFilePatch("{}", ryuPatches[0]!)) as Record<
      string,
      unknown
    >;
    expect(ryuOut["graphics_backend"]).toBe("Vulkan");
    expect(ryuOut["res_scale"]).toBe(4);
    expect(ryuOut["aspect_ratio"]).toBe("Fixed16x9");
    expect(ryuOut["audio_volume"]).toBe(0.7);
  });

  it("writes per-console controller patches & calibrated generic gamepads for RetroArch, DuckStation, PCSX2, Dolphin, and PPSSPP safely", () => {
    const baseCfg = { ...DEFAULT_EMULATOR_RUNTIME_CONFIG };
    let profiles = updateSystemControlBinding(DEFAULT_CONTROLLER_PROFILES_STATE, "snes", "a", {
      keyboard: "KeyK",
      gamepad: "hat:9:right",
    });
    profiles = updateSystemControlBinding(profiles, "ps2", "a", {
      gamepad: "btn:2",
    });
    profiles = {
      ...profiles,
      genericCalibrations: {
        "Generic USB Pad": {
          gamepadId: "Generic USB Pad",
          displayName: "Generic USB Pad",
          brand: "generic",
          updatedAt: "2026-01-01T00:00:00.000Z",
          bindings: { a: "btn:3" },
        },
      },
    };

    // 1. RetroArch (.cfg + .rmp) preserving unrelated comments/keys
    const raPatches = buildEmulatorConfigPatches("retroarch", baseCfg, {
      systemId: "snes",
      profilesState: profiles,
    });
    expect(raPatches.map((p) => p.relativePath)).toEqual([
      "retroarch.cfg",
      "config/remaps/snes.rmp",
    ]);
    const raCfgOut = applyConfigFilePatch(
      '# Custom comment\nmenu_driver = "ozone"\n',
      raPatches[0]!,
    );
    expect(raCfgOut).toContain("# Custom comment");
    expect(raCfgOut).toContain('menu_driver = "ozone"');
    expect(raCfgOut).toContain('input_player1_a = "k"');
    expect(raCfgOut).toContain('input_player1_a_btn = "h0right"');
    const raRmpOut = applyConfigFilePatch("", raPatches[1]!);
    expect(raRmpOut).toContain('input_player1_btn_a = "h0right"');

    // 2. DuckStation [Pad1] + calibrated generic gamepad
    const duckPatches = buildEmulatorConfigPatches("duckstation", baseCfg, {
      systemId: "ps1",
      profilesState: profiles,
      connectedGamepadId: "Generic USB Pad",
    });
    const duckOut = applyConfigFilePatch("[Display]\nCustom = true\n", duckPatches[0]!);
    expect(duckOut).toContain("Custom = true");
    expect(duckOut).toContain("[Pad1]");
    expect(duckOut).toContain("Type = AnalogController");
    // PS1 'a' defaults to btn:0 (south), calibrated to btn:3 -> SDL-0/Y
    expect(duckOut).toContain("Cross = SDL-0/Y");

    // 3. PCSX2 [Pad1]
    const pcsx2Patches = buildEmulatorConfigPatches("pcsx2", baseCfg, {
      systemId: "ps2",
      profilesState: profiles,
    });
    const pcsx2Out = applyConfigFilePatch("; header\n", pcsx2Patches[0]!);
    expect(pcsx2Out).toContain("; header");
    expect(pcsx2Out).toContain("Type = DualShock2");
    expect(pcsx2Out).toContain("Cross = SDL-0/X");

    // 4. Dolphin GCPadNew.ini & WiimoteNew.ini with | OR-syntax
    const gcPatches = buildEmulatorConfigPatches("dolphin", baseCfg, {
      systemId: "gamecube",
      profilesState: profiles,
    });
    expect(gcPatches.some((p) => p.relativePath === "User/Config/GCPadNew.ini")).toBe(true);
    const gcIniOut = applyConfigFilePatch(
      "",
      gcPatches.find((p) => p.relativePath === "User/Config/GCPadNew.ini")!,
    );
    expect(gcIniOut).toContain("[GCPad1]");
    expect(gcIniOut).toContain("Buttons/A = `Button A` | `Z`");

    const wiiPatches = buildEmulatorConfigPatches("dolphin", baseCfg, {
      systemId: "wii",
      profilesState: profiles,
    });
    expect(wiiPatches.some((p) => p.relativePath === "User/Config/WiimoteNew.ini")).toBe(true);

    // 5. PPSSPP controls.ini
    const pspPatches = buildEmulatorConfigPatches("ppsspp", baseCfg, {
      systemId: "psp",
      profilesState: profiles,
    });
    expect(pspPatches.some((p) => p.relativePath === "memstick/PSP/SYSTEM/controls.ini")).toBe(
      true,
    );
    const pspCtrlOut = applyConfigFilePatch(
      "",
      pspPatches.find((p) => p.relativePath === "memstick/PSP/SYSTEM/controls.ini")!,
    );
    expect(pspCtrlOut).toContain("[ControlMapping]");
    expect(pspCtrlOut).toContain("Cross = 1-54, 10-189");
  });

  it("reports Turbo compatibility per emulator and patches sys_fast_forward hotkeys on supported emulators", () => {
    expect(isEmulatorTurboSupported("retroarch")).toBe(true);
    expect(isEmulatorTurboSupported("duckstation")).toBe(true);
    expect(isEmulatorTurboSupported("pcsx2")).toBe(true);
    expect(isEmulatorTurboSupported("dolphin")).toBe(true);
    expect(isEmulatorTurboSupported("ppsspp")).toBe(true);
    expect(isEmulatorTurboSupported("cemu")).toBe(false);
    expect(isEmulatorTurboSupported("rpcs3")).toBe(false);
    expect(isEmulatorTurboSupported("ryujinx")).toBe(false);
    expect(isEmulatorTurboSupported("mame")).toBe(false);

    const baseCfg = { ...DEFAULT_EMULATOR_RUNTIME_CONFIG };
    const defaultProfiles = DEFAULT_CONTROLLER_PROFILES_STATE;

    // Default global Turbo ("Space") applies Hold bindings out of the box on supported PC emulators
    const raDefaultPatches = buildEmulatorConfigPatches("retroarch", baseCfg, {
      systemId: "snes",
      profilesState: defaultProfiles,
    });
    const raDefaultOut = applyConfigFilePatch("", raDefaultPatches[0]!);
    expect(raDefaultOut).toContain('input_hold_fast_forward = "space"');
    expect(raDefaultOut).toContain('input_toggle_fast_forward = "nul"');

    const duckDefaultPatches = buildEmulatorConfigPatches("duckstation", baseCfg, {
      systemId: "ps1",
      profilesState: defaultProfiles,
    });
    expect(applyConfigFilePatch("", duckDefaultPatches[0]!)).toContain(
      "FastForward = Keyboard/Space",
    );

    const pcsx2DefaultPatches = buildEmulatorConfigPatches("pcsx2", baseCfg, {
      systemId: "ps2",
      profilesState: defaultProfiles,
    });
    expect(applyConfigFilePatch("", pcsx2DefaultPatches[0]!)).toContain(
      "HoldTurbo = Keyboard/Space",
    );

    const dolphinDefaultPatches = buildEmulatorConfigPatches("dolphin", baseCfg, {
      systemId: "gamecube",
      profilesState: defaultProfiles,
    });
    expect(
      applyConfigFilePatch(
        "",
        dolphinDefaultPatches.find((p) => p.relativePath === "User/Config/Hotkeys.ini")!,
      ),
    ).toContain("Emulation Speed/Disable Emulation Speed Limit = `SPACE`");

    const pspDefaultPatches = buildEmulatorConfigPatches("ppsspp", baseCfg, {
      systemId: "psp",
      profilesState: defaultProfiles,
    });
    expect(
      applyConfigFilePatch(
        "",
        pspDefaultPatches.find((p) => p.relativePath === "memstick/PSP/SYSTEM/controls.ini")!,
      ),
    ).toContain("Unthrottle = 1-62");

    // Customized Space + gamepad btn:5 binding also maps to Hold keys
    const profiles = updateSystemControlBinding(
      DEFAULT_CONTROLLER_PROFILES_STATE,
      "snes",
      "sys_fast_forward",
      { keyboard: "Space", gamepad: "btn:5" },
    );

    const raPatches = buildEmulatorConfigPatches("retroarch", baseCfg, {
      systemId: "snes",
      profilesState: profiles,
    });
    const raOut = applyConfigFilePatch("", raPatches[0]!);
    expect(raOut).toContain('input_hold_fast_forward = "space"');
    expect(raOut).toContain('input_hold_fast_forward_btn = "5"');
    expect(raOut).toContain('input_toggle_fast_forward = "nul"');
    expect(raOut).toContain('input_toggle_fast_forward_btn = "nul"');

    const duckProfiles = updateSystemControlBinding(profiles, "ps1", "sys_fast_forward", {
      keyboard: "Space",
      gamepad: "btn:5",
    });
    const duckPatches = buildEmulatorConfigPatches("duckstation", baseCfg, {
      systemId: "ps1",
      profilesState: duckProfiles,
    });
    const duckOut = applyConfigFilePatch("", duckPatches[0]!);
    expect(duckOut).toContain("FastForward = SDL-0/RightShoulder");

    const pcsx2Profiles = updateSystemControlBinding(profiles, "ps2", "sys_fast_forward", {
      keyboard: "KeyF",
      gamepad: null,
    });
    const pcsx2Patches = buildEmulatorConfigPatches("pcsx2", baseCfg, {
      systemId: "ps2",
      profilesState: pcsx2Profiles,
    });
    const pcsx2Out = applyConfigFilePatch("", pcsx2Patches[0]!);
    expect(pcsx2Out).toContain("HoldTurbo = Keyboard/F");

    const dolphinProfiles = updateSystemControlBinding(profiles, "gamecube", "sys_fast_forward", {
      keyboard: "KeyF",
      gamepad: "btn:5",
    });
    const dolphinPatches = buildEmulatorConfigPatches("dolphin", baseCfg, {
      systemId: "gamecube",
      profilesState: dolphinProfiles,
    });
    const hotkeysOut = applyConfigFilePatch(
      "",
      dolphinPatches.find((p) => p.relativePath === "User/Config/Hotkeys.ini")!,
    );
    expect(hotkeysOut).toContain(
      "Emulation Speed/Disable Emulation Speed Limit = `Shoulder R` | `F`",
    );

    const pspProfiles = updateSystemControlBinding(profiles, "psp", "sys_fast_forward", {
      keyboard: "Tab",
      gamepad: null,
    });
    const pspPatches = buildEmulatorConfigPatches("ppsspp", baseCfg, {
      systemId: "psp",
      profilesState: pspProfiles,
    });
    const pspCtrlOut = applyConfigFilePatch(
      "",
      pspPatches.find((p) => p.relativePath === "memstick/PSP/SYSTEM/controls.ini")!,
    );
    expect(pspCtrlOut).toContain("Unthrottle = 1-61");
  });
});
