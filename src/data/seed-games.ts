import { LIBRETRO_BASE, SEED_ART, SEED_ART_FOLDERS } from "@/data/seed-art";
import { cleanScreenshots, type Game } from "@/lib/library-core";

type SeedRow = [title: string, year: number, genre: string];

const SEED: Record<string, SeedRow[]> = {
  ps4: [
    ["Bloodborne", 2015, "RPG de ação"],
    ["God of War", 2018, "Ação"],
  ],
  ps3: [
    ["Uncharted 2: Among Thieves", 2009, "Ação"],
    ["The Last of Us", 2013, "Ação"],
    ["Demon's Souls", 2009, "RPG de ação"],
  ],
  ps2: [
    ["Shadow of the Colossus", 2005, "Aventura"],
    ["God of War", 2005, "Ação"],
    ["Gran Turismo 4", 2004, "Corrida"],
  ],
  ps1: [
    ["Final Fantasy VII", 1997, "RPG"],
    ["Metal Gear Solid", 1998, "Furtividade"],
    ["Crash Bandicoot", 1996, "Plataforma"],
  ],
  psvita: [
    ["Persona 4 Golden", 2012, "RPG"],
    ["Gravity Rush", 2012, "Ação"],
    ["Uncharted: Golden Abyss", 2011, "Ação"],
  ],
  psp: [
    ["Crisis Core: Final Fantasy VII", 2007, "RPG de ação"],
    ["God of War: Chains of Olympus", 2008, "Ação"],
    ["Monster Hunter Freedom Unite", 2009, "Ação"],
  ],
  "xbox-360": [
    ["Halo 3", 2007, "Tiro"],
    ["Gears of War", 2006, "Tiro"],
    ["Fable II", 2008, "RPG"],
  ],
  xbox: [
    ["Halo: Combat Evolved", 2001, "Tiro"],
    ["Star Wars: Knights of the Old Republic", 2003, "RPG"],
    ["Fable", 2004, "RPG"],
  ],
  switch: [
    ["The Legend of Zelda: Breath of the Wild", 2017, "Aventura"],
    ["Super Mario Odyssey", 2017, "Plataforma"],
    ["Animal Crossing: New Horizons", 2020, "Simulação"],
  ],
  wiiu: [
    ["Super Mario 3D World", 2013, "Plataforma"],
    ["Splatoon", 2015, "Tiro"],
    ["Xenoblade Chronicles X", 2015, "RPG"],
  ],
  wii: [
    ["Super Mario Galaxy", 2007, "Plataforma"],
    ["The Legend of Zelda: Twilight Princess", 2006, "Aventura"],
    ["Wii Sports", 2006, "Esportes"],
  ],
  gamecube: [
    ["Metroid Prime", 2002, "Aventura"],
    ["The Legend of Zelda: The Wind Waker", 2002, "Aventura"],
    ["Super Smash Bros. Melee", 2001, "Luta"],
  ],
  n64: [
    ["Super Mario 64", 1996, "Plataforma"],
    ["The Legend of Zelda: Ocarina of Time", 1998, "Aventura"],
    ["GoldenEye 007", 1997, "Tiro"],
  ],
  snes: [
    ["Super Metroid", 1994, "Aventura"],
    ["Chrono Trigger", 1995, "RPG"],
    ["Super Mario World", 1990, "Plataforma"],
  ],
  nes: [
    ["Super Mario Bros. 3", 1988, "Plataforma"],
    ["The Legend of Zelda", 1986, "Aventura"],
    ["Mega Man 2", 1988, "Ação"],
  ],
  "3ds": [
    ["The Legend of Zelda: A Link Between Worlds", 2013, "Aventura"],
    ["Fire Emblem: Awakening", 2012, "Estratégia"],
    ["Pokémon X", 2013, "RPG"],
  ],
  nds: [
    ["Pokémon HeartGold", 2009, "RPG"],
    ["New Super Mario Bros.", 2006, "Plataforma"],
    ["Mario Kart DS", 2005, "Corrida"],
  ],
  gba: [
    ["Metroid Fusion", 2002, "Aventura"],
    ["Pokémon Emerald", 2004, "RPG"],
    ["Advance Wars", 2001, "Estratégia"],
  ],
  gbc: [
    ["Pokémon Gold", 1999, "RPG"],
    ["The Legend of Zelda: Link's Awakening DX", 1998, "Aventura"],
    ["Shantae", 2002, "Plataforma"],
  ],
  gb: [
    ["Tetris", 1989, "Quebra-cabeça"],
    ["Pokémon Red", 1996, "RPG"],
    ["Super Mario Land 2", 1992, "Plataforma"],
  ],
  gameandwatch: [
    ["Ball", 1980, "Ação"],
    ["Donkey Kong", 1982, "Plataforma"],
  ],
  dreamcast: [
    ["Shenmue", 1999, "Aventura"],
    ["Jet Set Radio", 2000, "Ação"],
    ["Soulcalibur", 1999, "Luta"],
  ],
  saturn: [
    ["Panzer Dragoon Saga", 1998, "RPG"],
    ["NiGHTS into Dreams", 1996, "Ação"],
    ["Virtua Fighter 2", 1995, "Luta"],
  ],
  segacd: [
    ["Sonic CD", 1993, "Plataforma"],
    ["Lunar: The Silver Star", 1992, "RPG"],
  ],
  sega32x: [
    ["Knuckles' Chaotix", 1995, "Plataforma"],
    ["Virtua Racing Deluxe", 1994, "Corrida"],
  ],
  megadrive: [
    ["Sonic the Hedgehog 2", 1992, "Plataforma"],
    ["Streets of Rage 2", 1992, "Beat 'em up"],
    ["Gunstar Heroes", 1993, "Ação"],
  ],
  mastersystem: [
    ["Alex Kidd in Miracle World", 1986, "Plataforma"],
    ["Phantasy Star", 1987, "RPG"],
    ["Wonder Boy III: The Dragon's Trap", 1989, "Aventura"],
  ],
  gamegear: [
    ["Sonic Triple Trouble", 1994, "Plataforma"],
    ["Shinobi", 1991, "Ação"],
    ["Columns", 1990, "Quebra-cabeça"],
  ],
  "neogeo-aes": [
    ["Metal Slug", 1996, "Ação"],
    ["The King of Fighters '98", 1998, "Luta"],
    ["Samurai Shodown II", 1994, "Luta"],
  ],
  arcade: [
    ["Metal Slug", 1996, "Ação"],
    ["The King of Fighters '98", 1998, "Luta"],
    ["Street Fighter II': Champion Edition", 1992, "Luta"],
  ],
  channelf: [
    ["Tic-Tac-Toe / Shooting Gallery", 1976, "Variedades"],
    ["Hangman", 1978, "Quebra-cabeça"],
  ],
  atari2600: [
    ["Pitfall!", 1982, "Aventura"],
    ["River Raid", 1982, "Tiro"],
    ["Adventure", 1980, "Aventura"],
  ],
  atari5200: [
    ["Centipede", 1982, "Tiro"],
    ["Pac-Man", 1982, "Labirinto"],
  ],
  odyssey2: [
    ["K.C. Munchkin!", 1981, "Labirinto"],
    ["Quest for the Rings", 1981, "Aventura"],
    ["Pick Axe Pete!", 1982, "Plataforma"],
  ],
  intellivision: [
    ["Astrosmash", 1981, "Tiro"],
    ["BurgerTime", 1983, "Plataforma"],
    ["Utopia", 1981, "Estratégia"],
  ],
  colecovision: [
    ["Donkey Kong", 1982, "Plataforma"],
    ["Zaxxon", 1982, "Tiro"],
    ["Venture", 1982, "Aventura"],
  ],
  vectrex: [
    ["Mine Storm", 1982, "Tiro"],
    ["Scramble", 1982, "Tiro"],
    ["Star Trek: The Motion Picture", 1982, "Tiro"],
  ],
  sg1000: [
    ["Flicky", 1984, "Plataforma"],
    ["Girl's Garden", 1984, "Ação"],
    ["Congo Bongo", 1983, "Plataforma"],
  ],
  scv: [
    ["Lode Runner", 1984, "Quebra-cabeça"],
    ["Dragon Slayer", 1986, "RPG"],
    ["Pole Position II", 1985, "Corrida"],
  ],
  atari7800: [
    ["Ninja Golf", 1990, "Ação"],
    ["Food Fight", 1987, "Ação"],
    ["Ms. Pac-Man", 1987, "Labirinto"],
  ],
  pcengine: [
    ["Bonk's Adventure", 1989, "Plataforma"],
    ["Blazing Lazers", 1989, "Tiro"],
    ["Castlevania: Rondo of Blood", 1993, "Ação"],
  ],
  pcecd: [
    ["Castlevania: Rondo of Blood", 1993, "Ação"],
    ["Ys Book I & II", 1989, "RPG de ação"],
  ],
  cdi: [
    ["Burn:Cycle", 1994, "Aventura"],
    ["Hotel Mario", 1994, "Plataforma"],
  ],
  "3do": [
    ["Road Rash", 1994, "Corrida"],
    ["Star Control II", 1994, "Aventura"],
    ["Gex", 1995, "Plataforma"],
  ],
  jaguar: [
    ["Tempest 2000", 1994, "Tiro"],
    ["Alien vs Predator", 1994, "Tiro"],
    ["Rayman", 1995, "Plataforma"],
  ],
  jaguarcd: [
    ["Battlemorph", 1995, "Tiro"],
    ["Blue Lightning", 1995, "Tiro"],
  ],
  neogeocd: [
    ["Crossed Swords II", 1995, "Ação"],
    ["The King of Fighters '96", 1996, "Luta"],
    ["Samurai Shodown RPG", 1997, "RPG"],
  ],
  gamepocket: [
    ["Astro Bomber", 1984, "Tiro"],
    ["Block Maze", 1984, "Quebra-cabeça"],
  ],
  lynx: [
    ["California Games", 1989, "Esportes"],
    ["Chip's Challenge", 1989, "Quebra-cabeça"],
    ["Blue Lightning", 1989, "Tiro"],
  ],
  supervision: [
    ["Crystball", 1992, "Arcade"],
    ["Alien", 1992, "Ação"],
  ],
  virtualboy: [
    ["Mario's Tennis", 1995, "Esportes"],
    ["Virtual Boy Wario Land", 1995, "Plataforma"],
    ["Red Alarm", 1995, "Tiro"],
  ],
  ngp: [
    ["King of Fighters R-1", 1998, "Luta"],
    ["Samurai Shodown!", 1998, "Luta"],
  ],
  wonderswan: [
    ["GunPey", 1999, "Quebra-cabeça"],
    ["Klonoa: Moonlight Museum", 1999, "Plataforma"],
  ],
  ngpc: [
    ["SNK vs. Capcom: Match of the Millennium", 1999, "Luta"],
    ["Sonic the Hedgehog Pocket Adventure", 1999, "Plataforma"],
    ["Metal Slug: 1st Mission", 1999, "Ação"],
  ],
  wsc: [
    ["Final Fantasy", 2000, "RPG"],
    ["Gunpey EX", 2001, "Quebra-cabeça"],
    ["Judgement Silversword", 2001, "Tiro"],
  ],
  pokemini: [
    ["Pokémon Party Mini", 2001, "Variedades"],
    ["Pokémon Pinball Mini", 2001, "Pinball"],
  ],
  ngage: [
    ["Pathway to Glory", 2004, "Estratégia"],
    ["SonicN", 2003, "Plataforma"],
  ],
};

/** Consoles that already got sample games before the catalog changed. */
export const LEGACY_SEEDED_SYSTEMS = [
  "ps5",
  "ps3",
  "ps2",
  "ps1",
  "psvita",
  "psp",
  "xbox-series",
  "xbox-one",
  "xbox-360",
  "xbox",
  "switch2",
  "switch",
  "wiiu",
  "wii",
  "gamecube",
  "n64",
  "snes",
  "nes",
  "3ds",
  "nds",
  "gba",
  "gbc",
  "gb",
  "dreamcast",
  "saturn",
  "megadrive",
  "mastersystem",
  "gamegear",
  "neogeo",
  "atari2600",
];

function artUrl(
  systemId: string,
  kind: "Named_Boxarts" | "Named_Titles" | "Named_Snaps",
  name: string,
) {
  const folder = SEED_ART_FOLDERS[systemId];
  if (!folder || !name) return "";
  const repo = folder.replaceAll(" ", "_");
  return `${LIBRETRO_BASE}/${encodeURIComponent(repo)}/master/${kind}/${encodeURIComponent(name)}.png`;
}

/** Built lazily (never at module scope) so the worker never runs work during startup. */
export function makeSeedGames(): Game[] {
  const games: Game[] = [];
  for (const [systemId, rows] of Object.entries(SEED)) {
    rows.forEach(([title, year, genre], i) => {
      const [box = "", menu = "", play = ""] = SEED_ART[systemId]?.[i] ?? [];
      games.push({
        id: `seed-${systemId}-${i}`,
        systemId,
        title,
        year,
        genre,
        coverUrl: artUrl(systemId, "Named_Boxarts", box) || undefined,
        screenshots: cleanScreenshots([
          artUrl(systemId, "Named_Titles", menu),
          artUrl(systemId, "Named_Snaps", play),
        ]),
        favorite: false,
        plays: 0,
        addedAt: "2026-01-01T00:00:00.000Z",
      });
    });
  }
  return games;
}
