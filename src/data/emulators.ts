export type DesktopPlatform = "win32" | "linux" | "darwin";

export type EmulatorId =
  | "retroarch"
  | "mame"
  | "duckstation"
  | "pcsx2"
  | "rpcs3"
  | "shadps4"
  | "xemu"
  | "xenia-canary"
  | "dolphin"
  | "cemu"
  | "ppsspp"
  | "azahar"
  | "melonds"
  | "vita3k"
  | "ryujinx"
  | "eka2l1";

export type ReleaseSource =
  | {
      kind: "github-release";
      owner: string;
      repo: string;
      includePrerelease?: boolean | undefined;
      /** Ordered substrings matched against release asset filenames per OS. */
      assetPatterns: Partial<Record<DesktopPlatform, string[]>>;
      /** Optional direct portable download URL template when GitHub release has source-only assets. */
      portableUrlByPlatform?: Partial<Record<DesktopPlatform, string>> | undefined;
    }
  | {
      kind: "dolphin-feed";
      feedUrl: string;
      fallbackGithub: { owner: string; repo: string };
      assetPatterns: Partial<Record<DesktopPlatform, string[]>>;
    };

export interface EmulatorSpec {
  id: EmulatorId;
  name: string;
  description: string;
  officialUrl: string;
  systems: string[];
  source: ReleaseSource;
  needsBios: boolean;
  biosNotes?: string | undefined;
  biosFiles?: string[] | undefined;
  /** Folders preserved when extracting an emulator update over an existing install. */
  preserveSubdirs: string[];
  /** Executable candidates searched inside the extracted emulator folder. */
  executableHints: Partial<Record<DesktopPlatform, string[]>>;
  /**
   * CLI arguments passed via child_process.spawn (shell: false).
   * Placeholders: {rom}, {core}, {biosDir}
   */
  launchArgTemplate: string[];
  /** Libretro core name per systemId (only used by RetroArch). */
  coreBySystem?: Record<string, string> | undefined;
  /** RetroArch core options per systemId (e.g. Neo Geo AES vs Arcade MVS mode). */
  coreOptionsBySystem?: Record<string, Record<string, string>> | undefined;
}

const RETROARCH_CORES: Record<string, string> = {
  channelf: "freechaf_libretro",
  atari2600: "stella_libretro",
  odyssey2: "o2em_libretro",
  intellivision: "freeintv_libretro",
  colecovision: "bluemsx_libretro",
  vectrex: "vecx_libretro",
  atari5200: "a5200_libretro",
  sg1000: "genesis_plus_gx_libretro",
  nes: "mesen_libretro",
  scv: "emuscv_libretro",
  mastersystem: "genesis_plus_gx_libretro",
  atari7800: "prosystem_libretro",
  pcengine: "mednafen_pce_fast_libretro",
  megadrive: "genesis_plus_gx_libretro",
  pcecd: "mednafen_pce_libretro",
  snes: "snes9x_libretro",
  "neogeo-aes": "fbneo_libretro",
  cdi: "same_cdi_libretro",
  segacd: "genesis_plus_gx_libretro",
  "3do": "opera_libretro",
  jaguar: "virtualjaguar_libretro",
  neogeocd: "neocd_libretro",
  sega32x: "picodrive_libretro",
  saturn: "mednafen_saturn_libretro",
  jaguarcd: "virtualjaguar_libretro",
  n64: "mupen64plus_next_libretro",
  dreamcast: "flycast_libretro",
  gameandwatch: "gw_libretro",
  gamepocket: "mame_libretro",
  gb: "gambatte_libretro",
  lynx: "handy_libretro",
  gamegear: "genesis_plus_gx_libretro",
  supervision: "potator_libretro",
  virtualboy: "mednafen_vb_libretro",
  gbc: "gambatte_libretro",
  ngp: "mednafen_ngp_libretro",
  wonderswan: "mednafen_wswan_libretro",
  ngpc: "mednafen_ngp_libretro",
  wsc: "mednafen_wswan_libretro",
  gba: "mgba_libretro",
  pokemini: "pokemini_libretro",
  arcade: "fbneo_libretro",
};

export const EMULATORS: EmulatorSpec[] = [
  {
    id: "retroarch",
    name: "RetroArch (Libretro)",
    description:
      "Frontend multi-sistema portátil com cores Libretro para consoles clássicos, portáteis e Arcade (MAME / FBNeo).",
    officialUrl: "https://www.retroarch.com/",
    systems: Object.keys(RETROARCH_CORES),
    source: {
      kind: "github-release",
      owner: "libretro",
      repo: "RetroArch",
      includePrerelease: false,
      assetPatterns: {
        win32: ["Win64.7z", "Win64.zip", "win64"],
        linux: ["Linux-x86_64", "AppImage", ".7z"],
        darwin: ["Metal.dmg", ".dmg"],
      },
      portableUrlByPlatform: {
        win32: "https://buildbot.libretro.com/stable/{version}/windows/x86_64/RetroArch.7z",
        linux: "https://buildbot.libretro.com/stable/{version}/linux/x86_64/RetroArch.7z",
        darwin:
          "https://buildbot.libretro.com/stable/{version}/apple/osx/universal/RetroArch_Metal.dmg",
      },
    },
    needsBios: true,
    biosNotes:
      "Consoles como 3DO, Neo Geo AES, Neo Geo CD, Arcade (MVS), Sega CD, Saturn, Dreamcast, CD-i e PC Engine CD exigem BIOS na pasta system/bios.",
    biosFiles: [
      "neogeo.zip",
      "syscard3.pce",
      "bios_CD_U.bin",
      "panafz10.bin",
      "sega_101.bin",
      "mpr-17933.bin",
      "dc_boot.bin",
      "dc_flash.bin",
    ],
    preserveSubdirs: ["saves", "states", "system", "config", "playlists", "retroarch.cfg"],
    executableHints: {
      win32: ["retroarch.exe"],
      linux: ["retroarch", "RetroArch-Linux-x86_64.AppImage"],
      darwin: ["RetroArch.app/Contents/MacOS/RetroArch"],
    },
    launchArgTemplate: ["-f", "-L", "{core}", "{rom}"],
    coreBySystem: RETROARCH_CORES,
    coreOptionsBySystem: {
      "neogeo-aes": { "fbneo-neogeo-mode": "AES" },
      arcade: { "fbneo-neogeo-mode": "MVS" },
    },
  },
  {
    id: "mame",
    name: "MAME",
    description: "Emulador oficial de preservação Arcade com suporte completo a placas clássicas.",
    officialUrl: "https://www.mamedev.org/",
    systems: ["arcade"],
    source: {
      kind: "github-release",
      owner: "mamedev",
      repo: "mame",
      includePrerelease: false,
      assetPatterns: {
        win32: ["b_64bit.exe", "64bit.exe", ".exe", ".zip"],
        linux: ["linux", ".tar.xz", ".zip"],
        darwin: ["mac", ".dmg", ".zip"],
      },
    },
    needsBios: true,
    biosNotes:
      "Para placas arcade com BIOS compartilhada (ex.: neogeo.zip), mantenha os arquivos na pasta bios/arcade.",
    biosFiles: ["neogeo.zip"],
    preserveSubdirs: ["roms", "nvram", "sta", "cfg", "ini", "mame.ini"],
    executableHints: {
      win32: ["mame.exe", "mame64.exe"],
      linux: ["mame"],
      darwin: ["mame"],
    },
    launchArgTemplate: ["-rompath", "{biosDir}", "{rom}"],
  },
  {
    id: "duckstation",
    name: "DuckStation",
    description: "Emulador oficial portátil de alta precisão para PlayStation (PS1).",
    officialUrl: "https://www.duckstation.org/",
    systems: ["ps1"],
    source: {
      kind: "github-release",
      owner: "stenzek",
      repo: "duckstation",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows-x64-release.zip", "win64", ".zip"],
        linux: ["linux-x64", "AppImage", ".zip"],
        darwin: ["mac", ".zip", ".dmg"],
      },
    },
    needsBios: true,
    biosNotes:
      "PlayStation 1 exige uma imagem de BIOS original (ex.: scph5501.bin ou scph1001.bin).",
    biosFiles: ["scph5501.bin", "scph5500.bin", "scph5502.bin"],
    preserveSubdirs: ["memcards", "savestates", "bios", "settings.ini"],
    executableHints: {
      win32: ["duckstation-qt-x64-ReleaseLTCG.exe", "duckstation-nogui-x64-ReleaseLTCG.exe"],
      linux: ["duckstation-qt", "DuckStation-x64.AppImage"],
      darwin: ["DuckStation.app/Contents/MacOS/DuckStation"],
    },
    launchArgTemplate: ["-fullscreen", "-batch", "--", "{rom}"],
  },
  {
    id: "pcsx2",
    name: "PCSX2",
    description: "Emulador oficial portátil de PlayStation 2 (Qt Build).",
    officialUrl: "https://pcsx2.net/",
    systems: ["ps2"],
    source: {
      kind: "github-release",
      owner: "PCSX2",
      repo: "pcsx2",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows-x64-Qt.7z", "windows-x64", ".7z", ".zip"],
        linux: ["linux-appimage", "AppImage", ".7z"],
        darwin: ["macos", ".tar.xz", ".dmg"],
      },
    },
    needsBios: true,
    biosNotes: "PlayStation 2 exige um dump de BIOS PS2 válido (ex.: SCPH-70012.bin).",
    biosFiles: ["SCPH-70012.bin", "scph39001.bin"],
    preserveSubdirs: ["memcards", "sstates", "bios", "inis"],
    executableHints: {
      win32: ["pcsx2-qt.exe"],
      linux: ["pcsx2-qt", "pcsx2.AppImage"],
      darwin: ["PCSX2.app/Contents/MacOS/PCSX2"],
    },
    launchArgTemplate: ["-fullscreen", "-batch", "--", "{rom}"],
  },
  {
    id: "rpcs3",
    name: "RPCS3",
    description: "Emulador open-source de PlayStation 3.",
    officialUrl: "https://rpcs3.net/",
    systems: ["ps3"],
    source: {
      kind: "github-release",
      owner: "RPCS3",
      repo: "rpcs3-binaries-win",
      includePrerelease: true,
      assetPatterns: {
        win32: ["win64.7z", ".7z", ".zip"],
        linux: ["linux64.AppImage", ".AppImage", ".7z"],
        darwin: ["macos", ".dmg", ".7z"],
      },
    },
    needsBios: true,
    biosNotes: "RPCS3 requer a instalação do firmware oficial PS3 (PS3UPDAT.PUP).",
    biosFiles: ["PS3UPDAT.PUP"],
    preserveSubdirs: ["dev_hdd0", "config", "GuiConfigs", "savestates"],
    executableHints: {
      win32: ["rpcs3.exe"],
      linux: ["rpcs3", "rpcs3.AppImage"],
      darwin: ["RPCS3.app/Contents/MacOS/rpcs3"],
    },
    launchArgTemplate: ["--no-gui", "--fullscreen", "{rom}"],
  },
  {
    id: "shadps4",
    name: "shadPS4",
    description: "Emulador experimental de PlayStation 4 em desenvolvimento ativo.",
    officialUrl: "https://shadps4.net/",
    systems: ["ps4"],
    source: {
      kind: "github-release",
      owner: "shadps4-emu",
      repo: "shadPS4",
      includePrerelease: true,
      assetPatterns: {
        win32: ["win64-qt", "win64-sdl", "win64", ".zip"],
        linux: ["linux-qt", "AppImage", ".zip"],
        darwin: ["macos", ".zip", ".dmg"],
      },
    },
    needsBios: false,
    biosNotes: "Alguns títulos exigem módulos de sistema/firmware extraídos do console PS4.",
    preserveSubdirs: ["user", "sys_modules", "config.toml"],
    executableHints: {
      win32: ["shadPS4.exe", "shadps4.exe"],
      linux: ["shadps4", "Shadps4-qt.AppImage"],
      darwin: ["shadps4"],
    },
    launchArgTemplate: ["-g", "{rom}"],
  },
  {
    id: "xemu",
    name: "xemu",
    description: "Emulador portátil oficial para o Xbox clássico.",
    officialUrl: "https://xemu.app/",
    systems: ["xbox"],
    source: {
      kind: "github-release",
      owner: "xemu-project",
      repo: "xemu",
      includePrerelease: true,
      assetPatterns: {
        win32: ["xemu-win-x86_64-release.zip", "win-x86_64", ".zip"],
        linux: ["xemu-linux", "AppImage", ".zip"],
        darwin: ["xemu-macos", ".zip", ".dmg"],
      },
    },
    needsBios: true,
    biosNotes: "Xbox clássico exige MCPX Boot ROM, Flash BIOS (Complex 4627) e imagem de HDD.",
    biosFiles: ["mcpx_1.0.bin", "Complex_4627v1.03.bin", "xbox_hdd.qcow2"],
    preserveSubdirs: ["bios", "saves", "xemu.toml"],
    executableHints: {
      win32: ["xemu.exe"],
      linux: ["xemu"],
      darwin: ["xemu.app/Contents/MacOS/xemu"],
    },
    launchArgTemplate: ["-full-screen", "-dvd_path", "{rom}"],
  },
  {
    id: "xenia-canary",
    name: "Xenia Canary",
    description: "Build oficial Xenia Canary para Xbox 360.",
    officialUrl: "https://github.com/xenia-canary/xenia-canary",
    systems: ["xbox-360"],
    source: {
      kind: "github-release",
      owner: "xenia-canary",
      repo: "xenia-canary",
      includePrerelease: true,
      assetPatterns: {
        win32: ["xenia_canary.zip", "xenia_canary_windows.zip", ".zip"],
        linux: ["xenia_canary_linux.tar.gz", "linux", ".zip"],
        darwin: [".zip"],
      },
    },
    needsBios: false,
    preserveSubdirs: ["content", "saves", "xenia-canary.config.toml"],
    executableHints: {
      win32: ["xenia_canary.exe"],
      linux: ["xenia_canary"],
    },
    launchArgTemplate: ["--fullscreen=true", "{rom}"],
  },
  {
    id: "dolphin",
    name: "Dolphin",
    description: "Emulador oficial portátil para GameCube e Nintendo Wii.",
    officialUrl: "https://dolphin-emu.org/",
    systems: ["gamecube", "wii"],
    source: {
      kind: "dolphin-feed",
      feedUrl: "https://dolphin-emu.org/download/list/master/1/",
      fallbackGithub: { owner: "dolphin-emu", repo: "dolphin" },
      assetPatterns: {
        win32: ["x64.7z", "win-x64", ".7z"],
        linux: ["AppImage", "linux", ".7z"],
        darwin: ["universal.dmg", ".dmg"],
      },
    },
    needsBios: false,
    preserveSubdirs: ["User", "GC", "Wii", "StateSaves", "Config"],
    executableHints: {
      win32: ["Dolphin.exe"],
      linux: ["dolphin-emu", "Dolphin_Emulator-x86_64.AppImage"],
      darwin: ["Dolphin.app/Contents/MacOS/Dolphin"],
    },
    launchArgTemplate: ["-b", "-e", "{rom}"],
  },
  {
    id: "cemu",
    name: "Cemu",
    description: "Emulador oficial open-source para Nintendo Wii U.",
    officialUrl: "https://cemu.info/",
    systems: ["wiiu"],
    source: {
      kind: "github-release",
      owner: "cemu-project",
      repo: "Cemu",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows-x64.zip", ".zip"],
        linux: ["AppImage", "ubuntu", ".zip"],
        darwin: ["macos", ".dmg", ".zip"],
      },
    },
    needsBios: false,
    preserveSubdirs: ["mlc01", "keys.txt", "settings.xml", "controllerProfiles"],
    executableHints: {
      win32: ["Cemu.exe"],
      linux: ["Cemu", "Cemu.AppImage"],
      darwin: ["Cemu.app/Contents/MacOS/Cemu"],
    },
    launchArgTemplate: ["-f", "-g", "{rom}"],
  },
  {
    id: "ppsspp",
    name: "PPSSPP",
    description: "Emulador oficial portátil para PlayStation Portable (PSP).",
    officialUrl: "https://www.ppsspp.org/",
    systems: ["psp"],
    source: {
      kind: "github-release",
      owner: "hrydgard",
      repo: "ppsspp",
      includePrerelease: false,
      assetPatterns: {
        win32: ["ppsspp_win.zip", "Windows", ".zip"],
        linux: ["linux", "AppImage", ".zip"],
        darwin: ["macOS", ".dmg", ".zip"],
      },
      portableUrlByPlatform: {
        win32: "https://www.ppsspp.org/files/{version}/ppsspp_win.zip",
      },
    },
    needsBios: false,
    preserveSubdirs: ["memstick", "PSP", "SAVEDATA"],
    executableHints: {
      win32: ["PPSSPPWindows64.exe", "PPSSPPWindows.exe"],
      linux: ["PPSSPPSDL"],
      darwin: ["PPSSPPSDL.app/Contents/MacOS/PPSSPPSDL"],
    },
    launchArgTemplate: ["--fullscreen", "{rom}"],
  },
  {
    id: "melonds",
    name: "melonDS",
    description: "Emulador oficial portátil para Nintendo DS.",
    officialUrl: "https://melonds.kuribo64.net/",
    systems: ["nds"],
    source: {
      kind: "github-release",
      owner: "melonDS-emu",
      repo: "melonDS",
      includePrerelease: false,
      assetPatterns: {
        win32: ["windows-x86_64.zip", "win64", ".zip"],
        linux: ["linux-x86_64.zip", "AppImage", ".zip"],
        darwin: ["macOS-universal.zip", "macOS", ".zip"],
      },
    },
    needsBios: false,
    biosNotes:
      "Opcional para modo direto, recomendado para boot de firmware DSi/DS (bios7.bin, bios9.bin, firmware.bin).",
    biosFiles: ["bios7.bin", "bios9.bin", "firmware.bin"],
    preserveSubdirs: ["saves", "melonDS.ini", "melonDS.toml"],
    executableHints: {
      win32: ["melonDS.exe"],
      linux: ["melonDS"],
      darwin: ["melonDS.app/Contents/MacOS/melonDS"],
    },
    launchArgTemplate: ["-f", "{rom}"],
  },
  {
    id: "azahar",
    name: "Azahar (3DS)",
    description: "Emulador oficial open-source sucessor do Citra/Lime3DS para Nintendo 3DS.",
    officialUrl: "https://azahar-emu.org/",
    systems: ["3ds"],
    source: {
      kind: "github-release",
      owner: "azahar-emu",
      repo: "azahar",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows-msys2.zip", "windows-msvc.zip", "windows", ".zip"],
        linux: ["linux-appimage", "AppImage", ".tar.gz"],
        darwin: ["macos", ".zip", ".dmg"],
      },
    },
    needsBios: false,
    preserveSubdirs: ["user", "sdmc", "nand", "config"],
    executableHints: {
      win32: ["azahar.exe", "azahar-qt.exe"],
      linux: ["azahar", "azahar.AppImage"],
      darwin: ["Azahar.app/Contents/MacOS/azahar"],
    },
    launchArgTemplate: ["-f", "{rom}"],
  },
  {
    id: "vita3k",
    name: "Vita3K",
    description: "Emulador experimental oficial para PlayStation Vita.",
    officialUrl: "https://vita3k.org/",
    systems: ["psvita"],
    source: {
      kind: "github-release",
      owner: "Vita3K",
      repo: "Vita3K",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows-latest.zip", "windows", ".zip"],
        linux: ["ubuntu-latest.zip", "AppImage", ".zip"],
        darwin: ["macos-latest.dmg", "macos", ".dmg", ".zip"],
      },
    },
    needsBios: true,
    biosNotes:
      "Vita3K requer o firmware oficial do PS Vita (PSP2UPDAT.PUP) instalado na primeira execução.",
    biosFiles: ["PSP2UPDAT.PUP"],
    preserveSubdirs: ["ux0", "config.yml"],
    executableHints: {
      win32: ["Vita3K.exe"],
      linux: ["Vita3K", "Vita3K.AppImage"],
      darwin: ["Vita3K.app/Contents/MacOS/Vita3K"],
    },
    launchArgTemplate: ["-F", "-r", "{rom}"],
  },
  {
    id: "ryujinx",
    name: "Ryujinx (Ryubing)",
    description: "Emulador portátil open-source para Nintendo Switch.",
    officialUrl: "https://github.com/Ryubing/Stable-Releases",
    systems: ["switch"],
    source: {
      kind: "github-release",
      owner: "Ryubing",
      repo: "Stable-Releases",
      includePrerelease: false,
      assetPatterns: {
        win32: ["win_x64.zip", "win", ".zip"],
        linux: ["linux_x64.tar.gz", "AppImage", ".zip"],
        darwin: ["macos_universal.tar.gz", ".app.tar.gz", ".zip"],
      },
    },
    needsBios: true,
    biosNotes: "Requer prod.keys e firmware do Nintendo Switch extraídos do próprio console.",
    biosFiles: ["prod.keys", "title.keys"],
    preserveSubdirs: ["portable", "bis", "games", "system", "Config.json"],
    executableHints: {
      win32: ["Ryujinx.exe"],
      linux: ["Ryujinx"],
      darwin: ["Ryujinx.app/Contents/MacOS/Ryujinx"],
    },
    launchArgTemplate: ["--fullscreen", "{rom}"],
  },
  {
    id: "eka2l1",
    name: "EKA2L1",
    description: "Emulador open-source para Symbian S60 e Nokia N-Gage.",
    officialUrl: "https://12z1.com/",
    systems: ["ngage"],
    source: {
      kind: "github-release",
      owner: "EKA2L1",
      repo: "EKA2L1",
      includePrerelease: true,
      assetPatterns: {
        win32: ["windows", "win64", ".zip"],
        linux: ["linux", "AppImage", ".zip"],
        darwin: ["macos", ".zip", ".dmg"],
      },
    },
    needsBios: true,
    biosNotes: "Nokia N-Gage exige os arquivos de sistema/ROM do dispositivo instalados no EKA2L1.",
    preserveSubdirs: ["data", "config.yml"],
    executableHints: {
      win32: ["eka2l1_qt.exe", "eka2l1.exe"],
      linux: ["eka2l1_qt", "eka2l1"],
      darwin: ["eka2l1_qt"],
    },
    launchArgTemplate: ["--app", "{rom}"],
  },
];

const EMULATOR_BY_ID = new Map<EmulatorId, EmulatorSpec>(EMULATORS.map((e) => [e.id, e]));

const EMULATOR_BY_SYSTEM = new Map<string, EmulatorSpec>();
const EMULATORS_BY_SYSTEM = new Map<string, EmulatorSpec[]>();
for (const emu of EMULATORS) {
  for (const sysId of emu.systems) {
    EMULATOR_BY_SYSTEM.set(sysId, emu);
    const list = EMULATORS_BY_SYSTEM.get(sysId);
    if (list) list.push(emu);
    else EMULATORS_BY_SYSTEM.set(sysId, [emu]);
  }
}

export function getEmulatorById(id: EmulatorId): EmulatorSpec | undefined {
  return EMULATOR_BY_ID.get(id);
}

export function getEmulatorForSystem(systemId: string): EmulatorSpec | undefined {
  return EMULATOR_BY_SYSTEM.get(systemId);
}

export function getEmulatorsForSystem(systemId: string): EmulatorSpec[] {
  return EMULATORS_BY_SYSTEM.get(systemId) ?? [];
}

const RETROARCH_BIOS_SYSTEMS = new Set([
  "3do",
  "neogeo-aes",
  "neogeocd",
  "saturn",
  "dreamcast",
  "pcecd",
  "segacd",
  "cdi",
  "arcade",
]);

export function systemNeedsBios(systemId: string): boolean {
  const emu = getEmulatorForSystem(systemId);
  if (!emu) return false;
  if (emu.id === "retroarch") {
    return RETROARCH_BIOS_SYSTEMS.has(systemId);
  }
  return emu.needsBios;
}
