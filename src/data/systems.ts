import bgNintendo from "@/assets/bg-nintendo.jpg";
import bgRetro from "@/assets/bg-retro.jpg";
import bgSega from "@/assets/bg-sega.jpg";
import bgSnes from "@/assets/backgrounds/bg-snes.webp";
import bgSony from "@/assets/bg-sony.jpg";
import bgXbox from "@/assets/bg-xbox.jpg";
// Locally cut-out photos (no reliable transparent version on Commons, or user-supplied).
import img3do from "@/assets/consoles/console-3do.png";
import img3ds from "@/assets/consoles/console-3ds.png";
import imgArcade from "@/assets/consoles/console-arcade.webp";
import imgAtari2600 from "@/assets/consoles/console-atari2600.png";
import imgAtari5200 from "@/assets/consoles/console-atari5200.png";
import imgAtari7800 from "@/assets/consoles/console-atari7800.png";
import imgCdi from "@/assets/consoles/console-cdi.png";
import imgChannelF from "@/assets/consoles/console-channelf.png";
import imgColecoVision from "@/assets/consoles/console-colecovision.png";
import imgDreamcast from "@/assets/consoles/console-dreamcast.png";
import imgGameAndWatch from "@/assets/consoles/console-gameandwatch.png";
import imgGameCube from "@/assets/consoles/console-gamecube.png";
import imgGameGear from "@/assets/consoles/console-gamegear.png";
import imgGamePocket from "@/assets/consoles/console-gamepocket.png";
import imgGb from "@/assets/consoles/console-gb.png";
import imgGba from "@/assets/consoles/console-gba.png";
import imgGbc from "@/assets/consoles/console-gbc.png";
import imgIntellivision from "@/assets/consoles/console-intellivision.png";
import imgJaguar from "@/assets/consoles/console-jaguar.png";
import imgJaguarCd from "@/assets/consoles/console-jaguarcd.png";
import imgLynx from "@/assets/consoles/console-lynx.png";
import imgMasterSystem from "@/assets/consoles/console-mastersystem.png";
import imgMegaDrive from "@/assets/consoles/console-megadrive.png";
import imgN64 from "@/assets/consoles/console-n64.png";
import imgNds from "@/assets/consoles/console-nds.png";
import imgNeoGeoAes from "@/assets/consoles/console-neogeo-aes.png";
import imgNeoGeoCd from "@/assets/consoles/console-neogeocd.png";
import imgNes from "@/assets/consoles/console-nes.png";
import imgNgage from "@/assets/consoles/console-ngage.png";
import imgNgp from "@/assets/consoles/console-ngp.png";
import imgNgpc from "@/assets/consoles/console-ngpc.png";
import imgOdyssey2 from "@/assets/consoles/console-odyssey2.png";
import imgPceCd from "@/assets/consoles/console-pcecd.png";
import imgPcEngine from "@/assets/consoles/console-pcengine.png";
import imgPokemonMini from "@/assets/consoles/console-pokemini.png";
import imgPs1 from "@/assets/consoles/console-ps1.png";
import imgPs2 from "@/assets/consoles/console-ps2.png";
import imgPs3 from "@/assets/consoles/console-ps3.png";
import imgPs4 from "@/assets/consoles/console-ps4.png";
import imgPsp from "@/assets/consoles/console-psp.png";
import imgPsVita from "@/assets/consoles/console-psvita.png";
import imgSaturn from "@/assets/consoles/console-saturn.png";
import imgScv from "@/assets/consoles/console-scv.png";
import imgSega32x from "@/assets/consoles/console-sega32x.png";
import imgSegaCd from "@/assets/consoles/console-segacd.png";
import imgSg1000 from "@/assets/consoles/console-sg1000.png";
import imgSnes from "@/assets/consoles/console-snes.png";
import imgSupervision from "@/assets/consoles/console-supervision.png";
import imgSwitch from "@/assets/consoles/console-switch.png";
import imgVectrex from "@/assets/consoles/console-vectrex.png";
import imgVirtualBoy from "@/assets/consoles/console-virtualboy.png";
import imgWii from "@/assets/consoles/console-wii.png";
import imgWiiU from "@/assets/consoles/console-wiiu.png";
import imgWonderSwan from "@/assets/consoles/console-wonderswan.png";
import imgWsc from "@/assets/consoles/console-wsc.png";
import imgXbox360 from "@/assets/consoles/console-xbox-360.png";
import imgXbox from "@/assets/consoles/console-xbox.png";

/** Which home-screen background art a console uses. */
export type BrandKey = "sony" | "xbox" | "nintendo" | "sega" | "retro";
export type Category = "mesa" | "portatil" | "arcade";
/** What the game ships on, shown next to the box on the console page. */
export type MediaKind = "cartucho" | "disco";

export interface ConsolePalette {
  /** Dark page base the gradient starts from. */
  base: string;
  /** Highlight color for text, borders and glows. */
  accent: string;
  /** Secondary glow in the background gradient. */
  glow: string;
}

export interface GameSystem {
  id: string;
  name: string;
  short: string;
  maker: string;
  brand: BrandKey;
  year: number;
  category: Category;
  palette: ConsolePalette;
  /** Hardware photo on a transparent background (Wikimedia Commons or a local cut-out). */
  image: string;
  /** Optional dedicated full-screen background art for this specific console. */
  background?: string | undefined;
  media: MediaKind;
  /** Decoupled ROM folder id (defaults to system id). */
  romFolderId?: string | undefined;
  /** Decoupled BIOS folder id (defaults to system id). */
  biosFolderId?: string | undefined;
  /** Decoupled Save folder id (defaults to system id). */
  saveFolderId?: string | undefined;
}

export interface CarouselCardItem {
  kind: "system";
  system: GameSystem;
}

export const BRANDS: Record<BrandKey, { label: string; background: string }> = {
  sony: { label: "PlayStation", background: bgSony },
  xbox: { label: "Xbox", background: bgXbox },
  nintendo: { label: "Nintendo", background: bgNintendo },
  sega: { label: "Sega", background: bgSega },
  retro: { label: "Clássicos", background: bgRetro },
};

export const CATEGORIES: Record<Category, { label: string; short: string }> = {
  mesa: { label: "Consoles", short: "Consoles" },
  portatil: { label: "Portátil", short: "Portátil" },
  arcade: { label: "Arcade", short: "Arcade" },
};

export const CATEGORY_ORDER: Category[] = ["mesa", "portatil", "arcade"];

/** Commons paths look like "a/ab/File.png"; anything else is a bundled asset URL. */
const commons = (path: string) => {
  if (!/^[0-9a-f]\/[0-9a-f]{2}\//.test(path)) return path;
  const file = path.split("/").pop();
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/960px-${file}`;
};

/** Consoles whose games come on optical discs (CD, GD, DVD, Blu-ray, UMD); the rest use cartridges or cards. */
const DISC_SYSTEMS = new Set([
  "pcecd",
  "cdi",
  "segacd",
  "3do",
  "neogeocd",
  "saturn",
  "ps1",
  "jaguarcd",
  "dreamcast",
  "ps2",
  "gamecube",
  "xbox",
  "xbox-360",
  "ps3",
  "wii",
  "wiiu",
  "ps4",
  "psp",
]);

interface SysExtra {
  background?: string | undefined;
  romFolderId?: string | undefined;
  biosFolderId?: string | undefined;
  saveFolderId?: string | undefined;
}

function sys(
  id: string,
  name: string,
  short: string,
  maker: string,
  brand: BrandKey,
  year: number,
  category: Category,
  [base, accent, glow]: [string, string, string],
  imagePath: string,
  extra?: SysExtra,
): GameSystem {
  return {
    id,
    name,
    short,
    maker,
    brand,
    year,
    category,
    palette: { base, accent, glow },
    image: commons(imagePath),
    media: DISC_SYSTEMS.has(id) ? "disco" : "cartucho",
    ...extra,
  };
}

/** Desk consoles first, then handhelds, then unified Arcade; each category in exact release order. */
export const SYSTEMS: GameSystem[] = [
  // Consoles de Mesa (36)
  sys(
    "channelf",
    "Channel F",
    "Channel F",
    "Fairchild",
    "retro",
    1976,
    "mesa",
    ["#1b140d", "#e39b4f", "#c9a46a"],
    imgChannelF,
  ),
  sys(
    "atari2600",
    "Atari 2600",
    "2600",
    "Atari",
    "retro",
    1977,
    "mesa",
    ["#24160c", "#e8893a", "#c9a46a"],
    imgAtari2600,
  ),
  sys(
    "odyssey2",
    "Magnavox Odyssey²",
    "Odyssey²",
    "Magnavox",
    "retro",
    1978,
    "mesa",
    ["#15161a", "#c2cad6", "#d9a441"],
    imgOdyssey2,
  ),
  sys(
    "intellivision",
    "Intellivision",
    "Intv",
    "Mattel",
    "retro",
    1979,
    "mesa",
    ["#1f170b", "#d8aa4c", "#8a6a3a"],
    imgIntellivision,
  ),
  sys(
    "colecovision",
    "ColecoVision",
    "Coleco",
    "Coleco",
    "retro",
    1982,
    "mesa",
    ["#121418", "#5b9cf5", "#c0c6d0"],
    imgColecoVision,
  ),
  sys(
    "vectrex",
    "Vectrex",
    "Vectrex",
    "GCE",
    "retro",
    1982,
    "mesa",
    ["#0b0f12", "#8fe3ff", "#ff5577"],
    imgVectrex,
  ),
  sys(
    "atari5200",
    "Atari 5200",
    "5200",
    "Atari",
    "retro",
    1982,
    "mesa",
    ["#161518", "#d6a856", "#8c96a8"],
    imgAtari5200,
  ),
  sys(
    "nes",
    "Nintendinho (NES)",
    "NES",
    "Nintendo",
    "nintendo",
    1983,
    "mesa",
    ["#1c1c1f", "#e4262c", "#a9abb0"],
    imgNes,
  ),
  sys(
    "sg1000",
    "Sega SG-1000",
    "SG-1000",
    "Sega",
    "sega",
    1983,
    "mesa",
    ["#1a0c0c", "#e5484d", "#c0c6d0"],
    imgSg1000,
  ),
  sys(
    "scv",
    "Epoch Super Cassette Vision",
    "SCV",
    "Epoch",
    "retro",
    1984,
    "mesa",
    ["#0f1830", "#ff6b5b", "#5b8def"],
    imgScv,
  ),
  sys(
    "mastersystem",
    "Master System",
    "SMS",
    "Sega",
    "sega",
    1985,
    "mesa",
    ["#0e0d0f", "#e3262c", "#d9b44a"],
    imgMasterSystem,
  ),
  sys(
    "atari7800",
    "Atari 7800",
    "7800",
    "Atari",
    "retro",
    1986,
    "mesa",
    ["#121214", "#c6ccd6", "#e0b24a"],
    imgAtari7800,
  ),
  sys(
    "pcengine",
    "PC Engine / TurboGrafx-16",
    "PCE",
    "NEC",
    "retro",
    1987,
    "mesa",
    ["#12151c", "#f28a24", "#e8e8e8"],
    imgPcEngine,
  ),
  sys(
    "megadrive",
    "Mega Drive / Genesis",
    "MD",
    "Sega",
    "sega",
    1988,
    "mesa",
    ["#0f0c0a", "#e0ac2a", "#e3262c"],
    imgMegaDrive,
  ),
  sys(
    "pcecd",
    "PC Engine / TurboGrafx-16 CD",
    "PCE CD",
    "NEC",
    "retro",
    1988,
    "mesa",
    ["#14161f", "#ff9b3d", "#5b8def"],
    imgPceCd,
  ),
  sys(
    "snes",
    "Super Nintendo",
    "SNES",
    "Nintendo",
    "nintendo",
    1990,
    "mesa",
    ["#1b1429", "#a984ff", "#7c4dff"],
    imgSnes,
    { background: bgSnes },
  ),
  sys(
    "neogeo-aes",
    "Neo Geo AES",
    "AES",
    "SNK",
    "retro",
    1990,
    "mesa",
    ["#0c0e16", "#4a86ff", "#e3b23c"],
    imgNeoGeoAes,
    {
      romFolderId: "neogeo-aes",
      biosFolderId: "neogeo-aes",
      saveFolderId: "neogeo-aes",
    },
  ),
  sys(
    "cdi",
    "Philips CD-i",
    "CD-i",
    "Philips",
    "retro",
    1991,
    "mesa",
    ["#10151c", "#58b4ff", "#d4b46a"],
    imgCdi,
  ),
  sys(
    "segacd",
    "Sega CD",
    "Sega CD",
    "Sega",
    "sega",
    1991,
    "mesa",
    ["#0d1018", "#3e8bff", "#e3262c"],
    imgSegaCd,
  ),
  sys(
    "3do",
    "3DO Interactive Multiplayer",
    "3DO",
    "Panasonic",
    "retro",
    1993,
    "mesa",
    ["#141416", "#f4c542", "#e5484d"],
    img3do,
  ),
  sys(
    "jaguar",
    "Atari Jaguar",
    "Jaguar",
    "Atari",
    "retro",
    1993,
    "mesa",
    ["#160b0b", "#e2382f", "#c0c6d0"],
    imgJaguar,
  ),
  sys(
    "neogeocd",
    "Neo Geo CD",
    "NGCD",
    "SNK",
    "retro",
    1994,
    "mesa",
    ["#0b1020", "#6fa0ff", "#e3b23c"],
    imgNeoGeoCd,
    {
      romFolderId: "neogeocd",
      biosFolderId: "neogeocd",
      saveFolderId: "neogeocd",
    },
  ),
  sys(
    "sega32x",
    "Sega 32X",
    "32X",
    "Sega",
    "sega",
    1994,
    "mesa",
    ["#121216", "#e6b83c", "#3f8cff"],
    imgSega32x,
  ),
  sys(
    "saturn",
    "Sega Saturn",
    "Saturn",
    "Sega",
    "sega",
    1994,
    "mesa",
    ["#101218", "#5b8cff", "#c0c6d0"],
    imgSaturn,
  ),
  sys(
    "ps1",
    "PlayStation",
    "PS1",
    "Sony",
    "sony",
    1994,
    "mesa",
    ["#1d1f25", "#5b8def", "#e8444c"],
    imgPs1,
  ),
  sys(
    "jaguarcd",
    "Atari Jaguar CD",
    "Jag CD",
    "Atari",
    "retro",
    1995,
    "mesa",
    ["#180d10", "#ff4742", "#d0d6e0"],
    imgJaguarCd,
  ),
  sys(
    "n64",
    "Nintendo 64",
    "N64",
    "Nintendo",
    "nintendo",
    1996,
    "mesa",
    ["#121318", "#2bb24c", "#3a6bff"],
    imgN64,
  ),
  sys(
    "dreamcast",
    "Dreamcast",
    "DC",
    "Sega",
    "sega",
    1998,
    "mesa",
    ["#15171c", "#ff6a1f", "#3f8cff"],
    imgDreamcast,
  ),
  sys(
    "ps2",
    "PlayStation 2",
    "PS2",
    "Sony",
    "sony",
    2000,
    "mesa",
    ["#090d1c", "#5b84ff", "#2a3a80"],
    imgPs2,
  ),
  sys(
    "gamecube",
    "GameCube",
    "GC",
    "Nintendo",
    "nintendo",
    2001,
    "mesa",
    ["#18133a", "#8f74ff", "#b8a8ff"],
    imgGameCube,
  ),
  sys(
    "xbox",
    "Xbox",
    "Xbox",
    "Microsoft",
    "xbox",
    2001,
    "mesa",
    ["#0a1409", "#7ad03a", "#2e6b1f"],
    imgXbox,
  ),
  sys(
    "xbox-360",
    "Xbox 360",
    "360",
    "Microsoft",
    "xbox",
    2005,
    "mesa",
    ["#111511", "#a4e04a", "#e8e8e8"],
    imgXbox360,
  ),
  sys(
    "ps3",
    "PlayStation 3",
    "PS3",
    "Sony",
    "sony",
    2006,
    "mesa",
    ["#0e0f12", "#c8ccd4", "#4d6bff"],
    imgPs3,
  ),
  sys(
    "wii",
    "Nintendo Wii",
    "Wii",
    "Nintendo",
    "nintendo",
    2006,
    "mesa",
    ["#141a22", "#5ec8f2", "#e8eef4"],
    imgWii,
  ),
  sys(
    "wiiu",
    "Nintendo Wii U",
    "Wii U",
    "Nintendo",
    "nintendo",
    2012,
    "mesa",
    ["#081822", "#00a7d6", "#e8eef4"],
    imgWiiU,
  ),
  sys(
    "ps4",
    "PlayStation 4",
    "PS4",
    "Sony",
    "sony",
    2013,
    "mesa",
    ["#080d18", "#3b82f6", "#93c5fd"],
    imgPs4,
  ),

  // Consoles Portáteis (20)
  sys(
    "gameandwatch",
    "Game & Watch",
    "G&W",
    "Nintendo",
    "nintendo",
    1980,
    "portatil",
    ["#1c160c", "#e2b24a", "#d64545"],
    imgGameAndWatch,
  ),
  sys(
    "gamepocket",
    "Epoch Game Pocket Computer",
    "GPC",
    "Epoch",
    "retro",
    1984,
    "portatil",
    ["#15171a", "#7fb8d8", "#e0d8c0"],
    imgGamePocket,
  ),
  sys(
    "gb",
    "Game Boy",
    "GB",
    "Nintendo",
    "nintendo",
    1989,
    "portatil",
    ["#141b0f", "#9bbc0f", "#8b8fa0"],
    imgGb,
  ),
  sys(
    "lynx",
    "Atari Lynx",
    "Lynx",
    "Atari",
    "retro",
    1989,
    "portatil",
    ["#121212", "#f07d1e", "#c0c6d0"],
    imgLynx,
  ),
  sys(
    "gamegear",
    "Game Gear",
    "GG",
    "Sega",
    "sega",
    1990,
    "portatil",
    ["#0d0d12", "#3f86ff", "#e5484d"],
    imgGameGear,
  ),
  sys(
    "supervision",
    "Watara Supervision",
    "SV",
    "Watara",
    "retro",
    1992,
    "portatil",
    ["#161918", "#74b896", "#c0c6d0"],
    imgSupervision,
  ),
  sys(
    "virtualboy",
    "Virtual Boy",
    "VB",
    "Nintendo",
    "nintendo",
    1995,
    "portatil",
    ["#180606", "#ff2a2a", "#ff2a2a"],
    imgVirtualBoy,
  ),
  sys(
    "gbc",
    "Game Boy Color",
    "GBC",
    "Nintendo",
    "nintendo",
    1998,
    "portatil",
    ["#1c0f28", "#c35cff", "#ffd23f"],
    imgGbc,
  ),
  sys(
    "ngp",
    "Neo Geo Pocket",
    "NGP",
    "SNK",
    "retro",
    1998,
    "portatil",
    ["#111520", "#6ea8ff", "#d4b46a"],
    imgNgp,
  ),
  sys(
    "wonderswan",
    "WonderSwan",
    "WS",
    "Bandai",
    "retro",
    1999,
    "portatil",
    ["#12151a", "#7da8d6", "#e5e7eb"],
    imgWonderSwan,
  ),
  sys(
    "ngpc",
    "Neo Geo Pocket Color",
    "NGPC",
    "SNK",
    "retro",
    1999,
    "portatil",
    ["#0f1420", "#4fb3ff", "#e3b23c"],
    imgNgpc,
  ),
  sys(
    "wsc",
    "WonderSwan Color",
    "WSC",
    "Bandai",
    "retro",
    2000,
    "portatil",
    ["#0e1a1d", "#3fd0c0", "#5b8def"],
    imgWsc,
  ),
  sys(
    "gba",
    "Game Boy Advance",
    "GBA",
    "Nintendo",
    "nintendo",
    2001,
    "portatil",
    ["#130f2c", "#8a7dff", "#b8a8ff"],
    imgGba,
  ),
  sys(
    "pokemini",
    "Pokémon Mini",
    "Mini",
    "Nintendo",
    "nintendo",
    2001,
    "portatil",
    ["#101a28", "#5eb2ff", "#ffd23f"],
    imgPokemonMini,
  ),
  sys(
    "ngage",
    "Nokia N-Gage",
    "N-Gage",
    "Nokia",
    "retro",
    2003,
    "portatil",
    ["#111820", "#66c2ff", "#ff8c42"],
    imgNgage,
  ),
  sys(
    "nds",
    "Nintendo DS",
    "DS",
    "Nintendo",
    "nintendo",
    2004,
    "portatil",
    ["#121722", "#6aa8ff", "#c8ccd4"],
    imgNds,
  ),
  sys(
    "psp",
    "PSP",
    "PSP",
    "Sony",
    "sony",
    2004,
    "portatil",
    ["#0b0c10", "#6e8cff", "#c8ccd4"],
    imgPsp,
  ),
  sys(
    "3ds",
    "Nintendo 3DS",
    "3DS",
    "Nintendo",
    "nintendo",
    2011,
    "portatil",
    ["#08181c", "#2fd1d1", "#ff3b4e"],
    img3ds,
  ),
  sys(
    "psvita",
    "PS Vita",
    "Vita",
    "Sony",
    "sony",
    2011,
    "portatil",
    ["#0a1020", "#3a7dff", "#c8ccd4"],
    imgPsVita,
  ),
  sys(
    "switch",
    "Nintendo Switch",
    "Switch",
    "Nintendo",
    "nintendo",
    2017,
    "portatil",
    ["#121215", "#ff4554", "#00c3e3"],
    imgSwitch,
  ),

  // Arcade (plataforma unificada)
  sys(
    "arcade",
    "Arcade",
    "Arcade",
    "Vários",
    "retro",
    1978,
    "arcade",
    ["#160c14", "#ff6b35", "#f7c948"],
    imgArcade,
    {
      romFolderId: "arcade",
      biosFolderId: "arcade",
      saveFolderId: "arcade",
    },
  ),
];

export function getSystem(id: string): GameSystem | undefined {
  return SYSTEMS.find((s) => s.id === id);
}

export function systemsIn(category: Category): GameSystem[] {
  return SYSTEMS.filter((s) => s.category === category);
}

export function getMainCarouselItems(category: Category): CarouselCardItem[] {
  return systemsIn(category).map((system) => ({ kind: "system", system }));
}

export function getRomFolderId(systemOrId: GameSystem | string): string {
  const sysObj = typeof systemOrId === "string" ? getSystem(systemOrId) : systemOrId;
  if (!sysObj) return typeof systemOrId === "string" ? systemOrId : "";
  return sysObj.romFolderId ?? sysObj.id;
}

export function getBiosFolderId(systemOrId: GameSystem | string): string {
  const sysObj = typeof systemOrId === "string" ? getSystem(systemOrId) : systemOrId;
  if (!sysObj) return typeof systemOrId === "string" ? systemOrId : "";
  return sysObj.biosFolderId ?? sysObj.id;
}

export function getSaveFolderId(systemOrId: GameSystem | string): string {
  const sysObj = typeof systemOrId === "string" ? getSystem(systemOrId) : systemOrId;
  if (!sysObj) return typeof systemOrId === "string" ? systemOrId : "";
  return sysObj.saveFolderId ?? sysObj.id;
}

export function systemsSharingRomFolder(romFolderId: string): GameSystem[] {
  return SYSTEMS.filter((s) => getRomFolderId(s) === romFolderId);
}

export function siblingSystemsForSharedRom(systemId: string): GameSystem[] {
  const folder = getRomFolderId(systemId);
  return SYSTEMS.filter((s) => s.id !== systemId && getRomFolderId(s) === folder);
}
