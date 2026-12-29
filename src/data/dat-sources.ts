import { SYSTEMS } from "@/data/systems";

export type DatStandard = "no-intro" | "redump" | "fbneo" | "mame";
export type VerifiedSource = "dat-o-matic" | "redump" | "fbneo" | "mame" | "custom-dat";

export interface DatSourceSpec {
  systemId: string;
  standard: DatStandard;
  verifiedSource: VerifiedSource;
  catalogName: string;
  primaryUrl: string | null;
  fallbackUrls: string[];
  manualOnly?: boolean | undefined;
  notes?: string | undefined;
}

const LIBRETRO_DB_RAW = "https://raw.githubusercontent.com/libretro/libretro-database/master";

const noIntroUrls = (datName: string, extraFallbacks: string[] = []) => {
  const enc = encodeURIComponent(datName);
  return {
    primaryUrl: `${LIBRETRO_DB_RAW}/metadat/no-intro/${enc}.dat`,
    fallbackUrls: [`${LIBRETRO_DB_RAW}/dat/${enc}.dat`, ...extraFallbacks],
  };
};

const redumpUrls = (datName: string, extraFallbacks: string[] = []) => {
  const enc = encodeURIComponent(datName);
  return {
    primaryUrl: `${LIBRETRO_DB_RAW}/metadat/redump/${enc}.dat`,
    fallbackUrls: [`${LIBRETRO_DB_RAW}/dat/${enc}.dat`, ...extraFallbacks],
  };
};

const fbneoUrls = (datName: string, extraFallbacks: string[] = []) => {
  const enc = encodeURIComponent(datName);
  return {
    primaryUrl: `${LIBRETRO_DB_RAW}/metadat/fbneo-split/${enc}.dat`,
    fallbackUrls: [
      `${LIBRETRO_DB_RAW}/dat/${enc}.dat`,
      `${LIBRETRO_DB_RAW}/metadat/mame/${enc}.dat`,
      ...extraFallbacks,
    ],
  };
};

const mameFallback = (datName: string) =>
  `${LIBRETRO_DB_RAW}/metadat/mame/${encodeURIComponent(datName)}.dat`;

export const DAT_SOURCES: Record<string, DatSourceSpec> = {
  // --- No-Intro (Dat-o-Matic) ---
  channelf: {
    systemId: "channelf",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Fairchild - Channel F",
    ...noIntroUrls("Fairchild - Channel F"),
  },
  atari2600: {
    systemId: "atari2600",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Atari - 2600",
    ...noIntroUrls("Atari - 2600"),
  },
  odyssey2: {
    systemId: "odyssey2",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Magnavox - Odyssey2",
    ...noIntroUrls("Magnavox - Odyssey2"),
  },
  intellivision: {
    systemId: "intellivision",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Mattel - Intellivision",
    ...noIntroUrls("Mattel - Intellivision"),
  },
  colecovision: {
    systemId: "colecovision",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Coleco - ColecoVision",
    ...noIntroUrls("Coleco - ColecoVision"),
  },
  vectrex: {
    systemId: "vectrex",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "GCE - Vectrex",
    ...noIntroUrls("GCE - Vectrex"),
  },
  atari5200: {
    systemId: "atari5200",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Atari - 5200",
    ...noIntroUrls("Atari - 5200"),
  },
  nes: {
    systemId: "nes",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Nintendo Entertainment System",
    ...noIntroUrls("Nintendo - Nintendo Entertainment System", [
      `${LIBRETRO_DB_RAW}/metadat/headered/Nintendo%20-%20Nintendo%20Entertainment%20System.dat`,
    ]),
  },
  sg1000: {
    systemId: "sg1000",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Sega - SG-1000",
    ...noIntroUrls("Sega - SG-1000"),
  },
  scv: {
    systemId: "scv",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Epoch - Super Cassette Vision",
    ...noIntroUrls("Epoch - Super Cassette Vision", [
      mameFallback("Epoch - Super Cassette Vision"),
    ]),
  },
  mastersystem: {
    systemId: "mastersystem",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Sega - Master System - Mark III",
    ...noIntroUrls("Sega - Master System - Mark III"),
  },
  atari7800: {
    systemId: "atari7800",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Atari - 7800",
    ...noIntroUrls("Atari - 7800"),
  },
  pcengine: {
    systemId: "pcengine",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "NEC - PC Engine - TurboGrafx 16",
    ...noIntroUrls("NEC - PC Engine - TurboGrafx 16"),
  },
  megadrive: {
    systemId: "megadrive",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Sega - Mega Drive - Genesis",
    ...noIntroUrls("Sega - Mega Drive - Genesis"),
  },
  snes: {
    systemId: "snes",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Super Nintendo Entertainment System",
    ...noIntroUrls("Nintendo - Super Nintendo Entertainment System"),
  },
  jaguar: {
    systemId: "jaguar",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Atari - Jaguar",
    ...noIntroUrls("Atari - Jaguar"),
  },
  sega32x: {
    systemId: "sega32x",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Sega - 32X",
    ...noIntroUrls("Sega - 32X"),
  },
  n64: {
    systemId: "n64",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Nintendo 64",
    ...noIntroUrls("Nintendo - Nintendo 64", [
      `${LIBRETRO_DB_RAW}/metadat/no-intro/Nintendo%20-%20Nintendo%2064%20(BigEndian).dat`,
    ]),
  },
  gameandwatch: {
    systemId: "gameandwatch",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Game & Watch",
    ...noIntroUrls("Handheld Electronic - Game & Watch", [
      `${LIBRETRO_DB_RAW}/metadat/no-intro/Nintendo%20-%20Game%20%26%20Watch.dat`,
      mameFallback("Handheld Electronic - Game & Watch"),
    ]),
  },
  gamepocket: {
    systemId: "gamepocket",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Epoch - Game Pocket Computer",
    ...noIntroUrls("Epoch - Game Pocket Computer", [mameFallback("Epoch - Game Pocket Computer")]),
  },
  gb: {
    systemId: "gb",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Game Boy",
    ...noIntroUrls("Nintendo - Game Boy"),
  },
  lynx: {
    systemId: "lynx",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Atari - Lynx",
    ...noIntroUrls("Atari - Lynx"),
  },
  gamegear: {
    systemId: "gamegear",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Sega - Game Gear",
    ...noIntroUrls("Sega - Game Gear"),
  },
  supervision: {
    systemId: "supervision",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Watara - Supervision",
    ...noIntroUrls("Watara - Supervision"),
  },
  virtualboy: {
    systemId: "virtualboy",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Virtual Boy",
    ...noIntroUrls("Nintendo - Virtual Boy"),
  },
  gbc: {
    systemId: "gbc",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Game Boy Color",
    ...noIntroUrls("Nintendo - Game Boy Color"),
  },
  ngp: {
    systemId: "ngp",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "SNK - Neo Geo Pocket",
    ...noIntroUrls("SNK - Neo Geo Pocket"),
  },
  wonderswan: {
    systemId: "wonderswan",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Bandai - WonderSwan",
    ...noIntroUrls("Bandai - WonderSwan"),
  },
  ngpc: {
    systemId: "ngpc",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "SNK - Neo Geo Pocket Color",
    ...noIntroUrls("SNK - Neo Geo Pocket Color"),
  },
  wsc: {
    systemId: "wsc",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Bandai - WonderSwan Color",
    ...noIntroUrls("Bandai - WonderSwan Color"),
  },
  gba: {
    systemId: "gba",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Game Boy Advance",
    ...noIntroUrls("Nintendo - Game Boy Advance"),
  },
  pokemini: {
    systemId: "pokemini",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Pokemon Mini",
    ...noIntroUrls("Nintendo - Pokemon Mini"),
  },
  ngage: {
    systemId: "ngage",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nokia - N-Gage",
    ...noIntroUrls("Nokia - N-Gage"),
  },
  nds: {
    systemId: "nds",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Nintendo DS",
    ...noIntroUrls("Nintendo - Nintendo DS"),
  },
  "3ds": {
    systemId: "3ds",
    standard: "no-intro",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Nintendo 3DS",
    ...noIntroUrls("Nintendo - Nintendo 3DS"),
  },

  // --- FBNeo / MAME / Arcade ---
  "neogeo-aes": {
    systemId: "neogeo-aes",
    standard: "fbneo",
    verifiedSource: "fbneo",
    catalogName: "SNK - Neo Geo (FBNeo / AES)",
    ...fbneoUrls("SNK - Neo Geo"),
  },
  arcade: {
    systemId: "arcade",
    standard: "mame",
    verifiedSource: "mame",
    catalogName: "Arcade",
    primaryUrl: `${LIBRETRO_DB_RAW}/metadat/mame/MAME.dat`,
    fallbackUrls: [
      `${LIBRETRO_DB_RAW}/metadat/fbneo-split/Arcade.dat`,
      `${LIBRETRO_DB_RAW}/metadat/fbneo-split/SNK%20-%20Neo%20Geo.dat`,
      `${LIBRETRO_DB_RAW}/dat/MAME.dat`,
    ],
    notes:
      "Suporta arquivos .dat/.xml oficiais do MAME e FinalBurn Neo com filtro de clones e BIOS.",
  },

  // --- Redump (Optical Discs & Modern Digital) ---
  pcecd: {
    systemId: "pcecd",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "NEC - PC Engine CD & TurboGrafx CD",
    ...redumpUrls("NEC - PC Engine CD - TurboGrafx-CD", [
      `${LIBRETRO_DB_RAW}/metadat/redump/NEC%20-%20PC%20Engine%20CD%20%26%20TurboGrafx%20CD.dat`,
    ]),
  },
  cdi: {
    systemId: "cdi",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Philips - CD-i",
    ...redumpUrls("Philips - CD-i"),
  },
  segacd: {
    systemId: "segacd",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sega - Mega-CD & Sega CD",
    ...redumpUrls("Sega - Mega-CD - Sega CD", [
      `${LIBRETRO_DB_RAW}/metadat/redump/Sega%20-%20Mega-CD%20%26%20Sega%20CD.dat`,
    ]),
  },
  "3do": {
    systemId: "3do",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "The 3DO Company - 3DO",
    ...redumpUrls("The 3DO Company - 3DO"),
  },
  neogeocd: {
    systemId: "neogeocd",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "SNK - Neo Geo CD",
    ...redumpUrls("SNK - Neo Geo CD"),
  },
  saturn: {
    systemId: "saturn",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sega - Saturn",
    ...redumpUrls("Sega - Saturn"),
  },
  ps1: {
    systemId: "ps1",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation",
    ...redumpUrls("Sony - PlayStation"),
  },
  jaguarcd: {
    systemId: "jaguarcd",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Atari - Jaguar CD",
    ...redumpUrls("Atari - Jaguar CD", [
      `${LIBRETRO_DB_RAW}/metadat/redump/Atari%20-%20Jaguar%20CD%20Interactive%20Multimedia%20System.dat`,
    ]),
    notes: "Caso o espelho público não possua todas as entradas, importe o .dat oficial do Redump.",
  },
  dreamcast: {
    systemId: "dreamcast",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sega - Dreamcast",
    ...redumpUrls("Sega - Dreamcast"),
  },
  ps2: {
    systemId: "ps2",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation 2",
    ...redumpUrls("Sony - PlayStation 2"),
  },
  gamecube: {
    systemId: "gamecube",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Nintendo - GameCube",
    ...redumpUrls("Nintendo - GameCube"),
  },
  xbox: {
    systemId: "xbox",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Microsoft - Xbox",
    ...redumpUrls("Microsoft - Xbox"),
  },
  "xbox-360": {
    systemId: "xbox-360",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Microsoft - Xbox 360",
    ...redumpUrls("Microsoft - Xbox 360"),
    notes: "Caso o espelho público não possua o índice completo, importe o .dat oficial do Redump.",
  },
  wii: {
    systemId: "wii",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Nintendo - Wii",
    ...redumpUrls("Nintendo - Wii"),
  },
  ps3: {
    systemId: "ps3",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation 3",
    ...redumpUrls("Sony - PlayStation 3"),
  },
  wiiu: {
    systemId: "wiiu",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Nintendo - Wii U",
    ...redumpUrls("Nintendo - Wii U", [
      `${LIBRETRO_DB_RAW}/metadat/no-intro/Nintendo%20-%20Wii%20U%20(Digital)%20(CDN).dat`,
    ]),
  },
  ps4: {
    systemId: "ps4",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation 4",
    ...redumpUrls("Sony - PlayStation 4"),
    notes: "Para PlayStation 4, recomenda-se importar manualmente o .dat oficial do Redump.",
  },
  psp: {
    systemId: "psp",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation Portable",
    ...redumpUrls("Sony - PlayStation Portable"),
  },
  psvita: {
    systemId: "psvita",
    standard: "redump",
    verifiedSource: "redump",
    catalogName: "Sony - PlayStation Vita",
    ...redumpUrls("Sony - PlayStation Vita", [
      `${LIBRETRO_DB_RAW}/metadat/no-intro/Sony%20-%20PlayStation%20Vita%20(PSN)%20(Content).dat`,
    ]),
    notes:
      "Alguns títulos de PS Vita exigem importar manualmente o .dat atualizado do Dat-o-Matic ou Redump.",
  },
  switch: {
    systemId: "switch",
    standard: "redump",
    verifiedSource: "dat-o-matic",
    catalogName: "Nintendo - Nintendo Switch",
    ...noIntroUrls("Nintendo - Nintendo Switch", [
      `${LIBRETRO_DB_RAW}/metadat/redump/Nintendo%20-%20Nintendo%20Switch.dat`,
    ]),
    notes:
      "Sem espelho público direto completo: baixe o .dat do Dat-o-Matic/No-Intro e importe manualmente.",
  },
};

export function getDatSource(systemId: string): DatSourceSpec | undefined {
  return DAT_SOURCES[systemId];
}

export function getAllMappedDatSources(): DatSourceSpec[] {
  return SYSTEMS.map((sys) => DAT_SOURCES[sys.id]).filter((s): s is DatSourceSpec => Boolean(s));
}
