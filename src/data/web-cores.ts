import { getSystem, SYSTEMS } from "@/data/systems";

export type WebCoreRuntimeMode = "web-wasm" | "desktop-only";
export type WebCoreLoadProfile = "light-2d" | "heavy-browser" | "desktop-only";

export interface WebCoreSpec {
  systemId: string;
  mode: WebCoreRuntimeMode;
  /** Performance classification used by the smart efficiency launch router. */
  loadProfile: WebCoreLoadProfile;
  /** EmulatorJS / Libretro system slug used by EJS_core when mode === "web-wasm". */
  ejsSystem?: string | undefined;
  /** Primary Libretro WebAssembly core name (single-thread compatible). */
  core?: string | undefined;
  /** Optional fallback core name (e.g. mame2003_plus for arcade). */
  fallbackCore?: string | undefined;
  /** Default EmulatorJS core/performance options tuned for WebAssembly playback. */
  defaultCoreOptions?: Record<string, string> | undefined;
  /** Disable heavy GLSL CRT shaders inside WebAssembly for smoother FPS (CSS overlay remains available). */
  disableHeavyShadersInWeb?: boolean | undefined;
  /** Keep 1x native internal resolution for CPU-heavy WebAssembly cores like PS1. */
  nativeResolutionOnly?: boolean | undefined;
  /** Intermediate consoles that benefit from DuckStation/RetroArch via PC Agent when connected. */
  preferPcAgentRecommended?: boolean | undefined;
  /** Single-thread WebAssembly guarantee: never requires COOP/COEP headers. */
  requiresCrossOriginIsolation: false;
  ejsThreads: false;
  label: string;
  reason?: string | undefined;
}

export interface DesktopCompanionContract {
  connected: boolean;
  localEndpoint: string;
  protocolScheme: string;
  statusLabel: string;
}

export const DESKTOP_COMPANION_ENDPOINT = "http://127.0.0.1:48720";
export const DESKTOP_COMPANION_PROTOCOL = "saudades://launch";

function webCore(
  systemId: string,
  ejsSystem: string,
  core: string,
  label: string,
  fallbackCore?: string,
  extra?: Partial<
    Pick<
      WebCoreSpec,
      | "loadProfile"
      | "defaultCoreOptions"
      | "disableHeavyShadersInWeb"
      | "nativeResolutionOnly"
      | "preferPcAgentRecommended"
    >
  >,
): WebCoreSpec {
  return {
    systemId,
    mode: "web-wasm",
    loadProfile: extra?.loadProfile ?? "light-2d",
    ejsSystem,
    core,
    fallbackCore,
    requiresCrossOriginIsolation: false,
    ejsThreads: false,
    label,
    ...extra,
  };
}

function desktopOnlyCore(systemId: string, reason: string): WebCoreSpec {
  const sysName = getSystem(systemId)?.name ?? systemId;
  return {
    systemId,
    mode: "desktop-only",
    loadProfile: "desktop-only",
    requiresCrossOriginIsolation: false,
    ejsThreads: false,
    label: `App Desktop (${sysName})`,
    reason,
  };
}

export const WEB_CORE_REGISTRY: Record<string, WebCoreSpec> = {
  // --- WebAssembly Single-Thread Native Cores ---
  channelf: webCore("channelf", "channelf", "freechaf", "FreeChaF (WebAssembly)"),
  atari2600: webCore("atari2600", "atari2600", "stella2014", "Stella 2014 (WebAssembly)"),
  odyssey2: webCore("odyssey2", "odyssey2", "o2em", "O2EM (WebAssembly)"),
  intellivision: webCore("intellivision", "intellivision", "freeintv", "FreeIntv (WebAssembly)"),
  colecovision: webCore("colecovision", "coleco", "gearcoleco", "Gearcoleco (WebAssembly)"),
  vectrex: webCore("vectrex", "vectrex", "vecx", "VecX (WebAssembly)"),
  atari5200: webCore("atari5200", "atari5200", "a5200", "a5200 (WebAssembly)"),
  nes: webCore("nes", "nes", "fceumm", "FCEUmm (WebAssembly)"),
  sg1000: webCore("sg1000", "segaSG", "genesis_plus_gx", "Genesis Plus GX (WebAssembly)"),
  mastersystem: webCore(
    "mastersystem",
    "segaMS",
    "genesis_plus_gx",
    "Genesis Plus GX (WebAssembly)",
  ),
  atari7800: webCore("atari7800", "atari7800", "prosystem", "ProSystem (WebAssembly)"),
  pcengine: webCore("pcengine", "pce", "mednafen_pce_fast", "Beetle PCE Fast (WebAssembly)"),
  megadrive: webCore("megadrive", "segaMD", "genesis_plus_gx", "Genesis Plus GX (WebAssembly)"),
  pcecd: webCore("pcecd", "pce", "mednafen_pce_fast", "Beetle PCE Fast (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
  }),
  snes: webCore("snes", "snes", "snes9x", "Snes9x (WebAssembly)"),
  "neogeo-aes": webCore("neogeo-aes", "arcade", "fbneo", "FinalBurn Neo (WebAssembly)"),
  segacd: webCore(
    "segacd",
    "segaCD",
    "genesis_plus_gx",
    "Genesis Plus GX (WebAssembly)",
    undefined,
    {
      loadProfile: "heavy-browser",
    },
  ),
  neogeocd: webCore("neogeocd", "neocd", "neocd", "NeoCD (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
  }),
  sega32x: webCore("sega32x", "sega32x", "picodrive", "PicoDrive (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
  }),
  ps1: webCore("ps1", "psx", "pcsx_rearmed", "PCSX ReARMed (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
    nativeResolutionOnly: true,
    disableHeavyShadersInWeb: true,
    preferPcAgentRecommended: true,
    defaultCoreOptions: {
      "psx-core": "pcsx_rearmed",
      pcsx_rearmed_drc: "enabled",
      pcsx_rearmed_neon_enhancement_enable: "disabled",
      pcsx_rearmed_neon_enhancement_no_main: "disabled",
      pcsx_rearmed_frameskip: "0",
      pcsx_rearmed_spu_reverb: "enabled",
      pcsx_rearmed_spu_interpolation: "simple",
      video_scale: "1x",
      audio_sync: "enabled",
      audio_latency: "64",
    },
  }),
  n64: webCore("n64", "n64", "mupen64plus_next", "Mupen64Plus-Next (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
    nativeResolutionOnly: true,
    disableHeavyShadersInWeb: true,
    preferPcAgentRecommended: true,
  }),
  gameandwatch: webCore("gameandwatch", "gw", "gw", "Game & Watch (WebAssembly)"),
  gb: webCore("gb", "gb", "gambatte", "Gambatte (WebAssembly)"),
  lynx: webCore("lynx", "lynx", "handy", "Handy (WebAssembly)"),
  gamegear: webCore("gamegear", "segaGG", "genesis_plus_gx", "Genesis Plus GX (WebAssembly)"),
  supervision: webCore("supervision", "supervision", "potator", "Potator (WebAssembly)"),
  virtualboy: webCore("virtualboy", "vb", "mednafen_vb", "Beetle VB (WebAssembly)"),
  gbc: webCore("gbc", "gbc", "gambatte", "Gambatte (WebAssembly)"),
  ngp: webCore("ngp", "ngp", "mednafen_ngp", "Beetle NeoPop (WebAssembly)"),
  wonderswan: webCore("wonderswan", "ws", "mednafen_wswan", "Beetle WonderSwan (WebAssembly)"),
  ngpc: webCore("ngpc", "ngp", "mednafen_ngp", "Beetle NeoPop (WebAssembly)"),
  wsc: webCore("wsc", "ws", "mednafen_wswan", "Beetle WonderSwan (WebAssembly)"),
  gba: webCore("gba", "gba", "mgba", "mGBA (WebAssembly)"),
  pokemini: webCore("pokemini", "pokemini", "pokemini", "PokeMini (WebAssembly)"),
  nds: webCore("nds", "nds", "melonds", "melonDS (WebAssembly)", undefined, {
    loadProfile: "heavy-browser",
    disableHeavyShadersInWeb: true,
    preferPcAgentRecommended: true,
  }),
  arcade: webCore(
    "arcade",
    "arcade",
    "fbneo",
    "FinalBurn Neo / MAME 2003-Plus (WebAssembly)",
    "mame2003_plus",
    {
      loadProfile: "heavy-browser",
      preferPcAgentRecommended: true,
    },
  ),

  // --- Desktop-Only Heavy / Native Hardware Systems ---
  scv: desktopOnlyCore("scv", "Requer emulador nativo no PC via App Desktop SAUDADES."),
  gamepocket: desktopOnlyCore(
    "gamepocket",
    "Requer emulador nativo no PC via App Desktop SAUDADES.",
  ),
  cdi: desktopOnlyCore("cdi", "Mídia óptica CD-i exige execução via App Desktop SAUDADES."),
  "3do": desktopOnlyCore(
    "3do",
    "3DO requer núcleo nativo no App Desktop SAUDADES para áudio e vídeo estáveis.",
  ),
  jaguar: desktopOnlyCore("jaguar", "Atari Jaguar requer emulador nativo no App Desktop SAUDADES."),
  jaguarcd: desktopOnlyCore(
    "jaguarcd",
    "Atari Jaguar CD requer emulador nativo no App Desktop SAUDADES.",
  ),
  saturn: desktopOnlyCore(
    "saturn",
    "Sega Saturn exige emulador nativo desktop para desempenho preciso.",
  ),
  dreamcast: desktopOnlyCore(
    "dreamcast",
    "Dreamcast exige aceleração gráfica nativa no App Desktop SAUDADES.",
  ),
  ps2: desktopOnlyCore("ps2", "PlayStation 2 exige PCSX2 nativo no PC via App Desktop SAUDADES."),
  gamecube: desktopOnlyCore(
    "gamecube",
    "GameCube exige Dolphin nativo no PC via App Desktop SAUDADES.",
  ),
  xbox: desktopOnlyCore("xbox", "Xbox Clássico exige Xemu nativo no PC via App Desktop SAUDADES."),
  "xbox-360": desktopOnlyCore(
    "xbox-360",
    "Xbox 360 exige Xenia Canary nativo no PC via App Desktop SAUDADES.",
  ),
  ps3: desktopOnlyCore("ps3", "PlayStation 3 exige RPCS3 nativo no PC via App Desktop SAUDADES."),
  wii: desktopOnlyCore("wii", "Nintendo Wii exige Dolphin nativo no PC via App Desktop SAUDADES."),
  wiiu: desktopOnlyCore("wiiu", "Wii U exige Cemu nativo no PC via App Desktop SAUDADES."),
  ps4: desktopOnlyCore("ps4", "PlayStation 4 exige ShadPS4 nativo no PC via App Desktop SAUDADES."),
  ngage: desktopOnlyCore(
    "ngage",
    "Nokia N-Gage exige EKA2L1 nativo no PC via App Desktop SAUDADES.",
  ),
  psp: desktopOnlyCore(
    "psp",
    "PSP exige PPSSPP nativo no App Desktop SAUDADES para renderização em alta definição.",
  ),
  "3ds": desktopOnlyCore("3ds", "Nintendo 3DS exige Azahar nativo no PC via App Desktop SAUDADES."),
  psvita: desktopOnlyCore("psvita", "PS Vita exige Vita3K nativo no PC via App Desktop SAUDADES."),
  switch: desktopOnlyCore(
    "switch",
    "Nintendo Switch exige Ryujinx nativo no PC via App Desktop SAUDADES.",
  ),
};

export function getWebCoreSpec(systemId: string): WebCoreSpec {
  return (
    WEB_CORE_REGISTRY[systemId] ??
    desktopOnlyCore(systemId, "Sistema disponível apenas via App Desktop SAUDADES.")
  );
}

export function getWebSystemLoadProfile(systemId: string): WebCoreLoadProfile {
  return getWebCoreSpec(systemId).loadProfile;
}

export const DESKTOP_ONLY_HEAVY_SYSTEM_IDS = new Set<string>([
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
]);

export function isWebPlayableSystem(systemId: string): boolean {
  return getWebCoreSpec(systemId).mode === "web-wasm";
}

export function isDesktopOnlySystem(systemId: string): boolean {
  return DESKTOP_ONLY_HEAVY_SYSTEM_IDS.has(systemId) || !isWebPlayableSystem(systemId);
}

export function listAllRegisteredSystemIds(): string[] {
  return SYSTEMS.map((s) => s.id);
}

export function getDesktopCompanionContract(): DesktopCompanionContract {
  return {
    connected: false,
    localEndpoint: DESKTOP_COMPANION_ENDPOINT,
    protocolScheme: DESKTOP_COMPANION_PROTOCOL,
    statusLabel: "Ponte local do App Desktop (127.0.0.1 / saudades://) ainda não conectada",
  };
}
