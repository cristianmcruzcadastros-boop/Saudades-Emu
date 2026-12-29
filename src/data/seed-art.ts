// Generated from the open RetroArch thumbnail base (github.com/libretro-thumbnails, one repo per console).
// Per sample game, in seed order: [boxart, title screen, gameplay] file names ("" = none).

export const LIBRETRO_BASE = "https://raw.githubusercontent.com/libretro-thumbnails";

export const SEED_ART_FOLDERS: Record<string, string> = {
  ps4: "Sony - PlayStation 4",
  ps3: "Sony - PlayStation 3",
  ps2: "Sony - PlayStation 2",
  ps1: "Sony - PlayStation",
  psvita: "Sony - PlayStation Vita",
  psp: "Sony - PlayStation Portable",
  "xbox-360": "Microsoft - Xbox 360",
  xbox: "Microsoft - Xbox",
  wiiu: "Nintendo - Wii U",
  wii: "Nintendo - Wii",
  gamecube: "Nintendo - GameCube",
  n64: "Nintendo - Nintendo 64",
  snes: "Nintendo - Super Nintendo Entertainment System",
  nes: "Nintendo - Nintendo Entertainment System",
  "3ds": "Nintendo - Nintendo 3DS",
  nds: "Nintendo - Nintendo DS",
  gba: "Nintendo - Game Boy Advance",
  gbc: "Nintendo - Game Boy Color",
  gb: "Nintendo - Game Boy",
  gameandwatch: "Handheld Electronic - Game & Watch",
  pokemini: "Nintendo - Pokemon Mini",
  dreamcast: "Sega - Dreamcast",
  saturn: "Sega - Saturn",
  sega32x: "Sega - 32X",
  segacd: "Sega - Mega-CD - Sega CD",
  megadrive: "Sega - Mega Drive - Genesis",
  mastersystem: "Sega - Master System - Mark III",
  gamegear: "Sega - Game Gear",
  "neogeo-aes": "SNK - Neo Geo",
  channelf: "Fairchild - Channel F",
  atari2600: "Atari - 2600",
  odyssey2: "Magnavox - Odyssey2",
  intellivision: "Mattel - Intellivision",
  colecovision: "Coleco - ColecoVision",
  vectrex: "GCE - Vectrex",
  atari5200: "Atari - 5200",
  sg1000: "Sega - SG-1000",
  scv: "Epoch - Super Cassette Vision",
  atari7800: "Atari - 7800",
  pcengine: "NEC - PC Engine - TurboGrafx 16",
  pcecd: "NEC - PC Engine CD - TurboGrafx-CD",
  cdi: "Philips - CD-i",
  "3do": "The 3DO Company - 3DO",
  jaguar: "Atari - Jaguar",
  jaguarcd: "Atari - Jaguar CD",
  neogeocd: "SNK - Neo Geo CD",
  lynx: "Atari - Lynx",
  supervision: "Watara - Supervision",
  virtualboy: "Nintendo - Virtual Boy",
  ngp: "SNK - Neo Geo Pocket",
  wonderswan: "Bandai - WonderSwan",
  ngpc: "SNK - Neo Geo Pocket Color",
  wsc: "Bandai - WonderSwan Color",
  ngage: "Nokia - N-Gage",
  arcade: "MAME",
};

/** Sanitizes an official Dat-o-Matic / Redump name the way libretro-thumbnails does. */
export function sanitizeLibretroThumbnailName(name: string): string {
  return name.replace(/[&*/:<>?\\|"]/g, "_").trim();
}

export function buildLibretroArtUrls(
  systemId: string,
  officialName: string,
): { coverUrl?: string | undefined; screenshots?: string[] | undefined } {
  const folder = SEED_ART_FOLDERS[systemId];
  const cleanName = sanitizeLibretroThumbnailName(officialName);
  if (!folder || !cleanName) return {};
  const repo = encodeURIComponent(folder.replaceAll(" ", "_"));
  const file = encodeURIComponent(cleanName);
  return {
    coverUrl: `${LIBRETRO_BASE}/${repo}/master/Named_Boxarts/${file}.png`,
    screenshots: [
      `${LIBRETRO_BASE}/${repo}/master/Named_Titles/${file}.png`,
      `${LIBRETRO_BASE}/${repo}/master/Named_Snaps/${file}.png`,
      "",
      "",
      "",
      "",
    ],
  };
}

export const SEED_ART: Record<string, [string, string, string][]> = {
  ps4: [
    ["", "", ""],
    ["", "", ""],
  ],
  ps3: [
    ["", "", "Uncharted 2 - Among Thieves (USA) (En,Fr,Es)"],
    ["", "", "Last of Us, The (USA) (En,Fr,Es,Pt)"],
    ["Demon's Souls (USA)", "", "Demon's Souls (USA)"],
  ],
  ps2: [
    [
      "Shadow of the Colossus (USA)",
      "Shadow of the Colossus (USA)",
      "Shadow of the Colossus (USA)",
    ],
    ["God of War (USA)", "God of War (USA)", "God of War (USA)"],
    [
      "Gran Turismo 4 (USA, Canada) (v1.01)",
      "Gran Turismo 4 (USA) (v2.00)",
      "Gran Turismo 4 (USA) (v2.00)",
    ],
  ],
  ps1: [
    ["Final Fantasy VII (USA)", "Final Fantasy VII (USA)", "Final Fantasy VII (USA)"],
    ["Metal Gear Solid (USA)", "Metal Gear Solid (USA)", "Metal Gear Solid (USA)"],
    ["Crash Bandicoot (USA)", "Crash Bandicoot (USA)", "Crash Bandicoot (USA)"],
  ],
  psvita: [
    ["Persona 4 Golden (USA)", "", ""],
    ["Gravity Rush (USA)", "", ""],
    ["", "", ""],
  ],
  psp: [
    [
      "Crisis Core - Final Fantasy VII (USA)",
      "Crisis Core - Final Fantasy VII (USA)",
      "Crisis Core - Final Fantasy VII (USA)",
    ],
    [
      "God of War - Chains of Olympus (USA)",
      "God of War - Chains of Olympus (USA)",
      "God of War - Chains of Olympus (USA)",
    ],
    [
      "Monster Hunter Freedom Unite (USA) (En,Fr,De,Es,It)",
      "Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It)",
      "Monster Hunter Freedom Unite (USA) (En,Fr,De,Es,It)",
    ],
  ],
  "xbox-360": [
    ["", "", ""],
    ["", "", ""],
    ["", "", ""],
  ],
  xbox: [
    ["Halo - Combat Evolved (USA)", "Halo - Combat Evolved (USA)", ""],
    [
      "Star Wars - Knights of the Old Republic (USA)",
      "Star Wars - Knights Of The Old Republic (USA)",
      "Star Wars - Knights Of The Old Republic (USA)",
    ],
    ["Fable (USA)", "Fable (USA)", "Fable (USA)"],
  ],
  wiiu: [
    ["Super Mario 3D World (USA)", "Super Mario 3D World (USA)", "Super Mario 3D World (USA)"],
    ["Splatoon (USA) (En,Fr,Es)", "Splatoon (USA) (En,Fr,Es)", "Splatoon (USA) (En,Fr,Es)"],
    [
      "Xenoblade Chronicles X (USA) (En,Fr,Es)",
      "Xenoblade Chronicles X (USA) (En,Fr,Es)",
      "Xenoblade Chronicles X (USA) (En,Fr,Es)",
    ],
  ],
  wii: [
    ["Super Mario Galaxy (USA)", "Super Mario Galaxy (USA)", "Super Mario Galaxy (USA)"],
    [
      "Legend of Zelda, The - Twilight Princess (USA)",
      "Legend of Zelda, The - Twilight Princess (USA)",
      "Legend of Zelda, The - Twilight Princess (USA)",
    ],
    ["Wii Sports (USA)", "Wii Sports (USA)", "Wii Sports (USA)"],
  ],
  gamecube: [
    ["Metroid Prime (USA)", "Metroid Prime (USA)", "Metroid Prime (USA)"],
    [
      "Legend of Zelda, The - The Wind Waker (USA)",
      "Legend of Zelda, The - The Wind Waker (USA)",
      "Legend of Zelda, The - The Wind Waker (USA)",
    ],
    [
      "Super Smash Bros. Melee (USA)",
      "Super Smash Bros. Melee (USA)",
      "Super Smash Bros. Melee (USA)",
    ],
  ],
  n64: [
    ["Super Mario 64 (USA)", "Super Mario 64 (USA)", "Super Mario 64 (USA)"],
    [
      "Legend of Zelda, The - Ocarina of Time (USA)",
      "Legend of Zelda, The - Ocarina of Time (USA)",
      "Legend of Zelda, The - Ocarina of Time (USA)",
    ],
    ["GoldenEye 007 (USA)", "GoldenEye 007 (USA)", "GoldenEye 007 (USA)"],
  ],
  snes: [
    [
      "Super Metroid (Europe) (En,Fr,De)",
      "Super Metroid (Europe) (En,Fr,De)",
      "Super Metroid (Europe) (En,Fr,De)",
    ],
    ["Chrono Trigger (USA)", "Chrono Trigger (USA)", "Chrono Trigger (USA)"],
    ["Super Mario World (USA)", "Super Mario World (USA)", "Super Mario World (USA)"],
  ],
  nes: [
    ["Super Mario Bros. 3 (USA)", "Super Mario Bros. 3 (USA)", "Super Mario Bros. 3 (USA)"],
    ["Legend of Zelda, The (USA)", "Legend of Zelda, The (USA)", "Legend of Zelda, The (USA)"],
    ["Mega Man 2 (USA)", "Mega Man 2 (USA)", "Mega Man 2 (USA)"],
  ],
  "3ds": [
    [
      "Legend of Zelda, The - A Link Between Worlds (USA) (En,Fr,Es)",
      "Legend of Zelda, The - A Link Between Worlds (USA) (En,Fr,Es)",
      "Legend of Zelda, The - A Link Between Worlds (USA) (En,Fr,Es)",
    ],
    [
      "Fire Emblem - Awakening (USA)",
      "Fire Emblem - Awakening (USA)",
      "Fire Emblem - Awakening (USA)",
    ],
    ["Pokemon X (USA)", "Pokemon X (USA)", "Pokemon X (USA)"],
  ],
  nds: [
    [
      "Pokemon - HeartGold Version (USA)",
      "Pokemon - HeartGold Version (USA)",
      "Pokemon - HeartGold Version (USA)",
    ],
    ["New Super Mario Bros. (USA)", "New Super Mario Bros. (USA)", "New Super Mario Bros. (USA)"],
    [
      "Mario Kart DS (USA) (En,Fr,De,Es,It)",
      "Mario Kart DS (USA) (En,Fr,De,Es,It)",
      "Mario Kart DS (USA) (En,Fr,De,Es,It)",
    ],
  ],
  gba: [
    ["Metroid Fusion (USA)", "Metroid Fusion (USA)", "Metroid Fusion (USA)"],
    [
      "Pokemon - Emerald Version (USA, Europe)",
      "Pokemon - Emerald Version (USA, Europe)",
      "Pokemon - Emerald Version (USA, Europe)",
    ],
    ["Advance Wars (USA)", "Advance Wars (USA)", "Advance Wars (USA)"],
  ],
  gbc: [
    [
      "Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible)",
      "Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible)",
      "Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible)",
    ],
    [
      "Legend of Zelda, The - Link's Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible)",
      "Legend of Zelda, The - Link's Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible)",
      "Legend of Zelda, The - Link's Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible)",
    ],
    ["Shantae (USA)", "Shantae (USA)", "Shantae (USA)"],
  ],
  gb: [
    ["Tetris (Japan) (En)", "Tetris (Japan) (En)", "Tetris (Japan) (En)"],
    [
      "Pokemon - Red Version (USA, Europe) (SGB Enhanced)",
      "Pokemon - Red Version (USA, Europe) (SGB Enhanced)",
      "Pokemon - Red Version (USA, Europe) (SGB Enhanced)",
    ],
    [
      "Super Mario Land 2 - 6 Golden Coins (USA, Europe)",
      "Super Mario Land 2 - 6 Golden Coins (USA, Europe)",
      "Super Mario Land 2 - 6 Golden Coins (USA, Europe)",
    ],
  ],
  dreamcast: [
    ["Shenmue (USA)", "Shenmue (USA)", "Shenmue (USA)"],
    [
      "Jet Set Radio (Europe) (En,Fr,De,Es)",
      "Jet Set Radio (Europe) (En,Fr,De,Es)",
      "Jet Set Radio (Europe) (En,Fr,De,Es)",
    ],
    ["Soulcalibur (USA)", "Soulcalibur (USA)", "Soulcalibur (USA)"],
  ],
  saturn: [
    ["Panzer Dragoon Saga (USA)", "Panzer Dragoon Saga (USA)", "Panzer Dragoon Saga (USA)"],
    ["Nights Into Dreams... (USA)", "Nights Into Dreams... (USA)", "Nights Into Dreams... (USA)"],
    ["Virtua Fighter 2 (USA)", "Virtua Fighter 2 (USA)", "Virtua Fighter 2 (USA)"],
  ],
  segacd: [
    ["Sonic CD (USA)", "Sonic CD (USA)", "Sonic CD (USA)"],
    [
      "Lunar - The Silver Star (USA)",
      "Lunar - The Silver Star (USA)",
      "Lunar - The Silver Star (USA)",
    ],
  ],
  sega32x: [
    [
      "Knuckles' Chaotix (Japan, USA)",
      "Knuckles' Chaotix (Japan, USA)",
      "Knuckles' Chaotix (Japan, USA)",
    ],
    ["Virtua Racing Deluxe (USA)", "Virtua Racing Deluxe (USA)", "Virtua Racing Deluxe (USA)"],
  ],
  megadrive: [
    ["Sonic The Hedgehog 2 (USA)", "Sonic The Hedgehog 2 (World)", "Sonic The Hedgehog 2 (World)"],
    ["Streets of Rage 2 (USA)", "Streets of Rage 2 (USA)", "Streets of Rage 2 (USA)"],
    ["Gunstar Heroes (USA)", "Gunstar Heroes (USA)", "Gunstar Heroes (USA)"],
  ],
  mastersystem: [
    [
      "Alex Kidd in Miracle World (USA, Europe)",
      "Alex Kidd in Miracle World (USA, Europe)",
      "Alex Kidd in Miracle World (USA, Europe)",
    ],
    ["Phantasy Star (USA, Europe)", "Phantasy Star (USA, Europe)", "Phantasy Star (USA, Europe)"],
    [
      "Wonder Boy III - The Dragon's Trap (USA, Europe)",
      "Wonder Boy III - The Dragon's Trap (USA, Europe)",
      "Wonder Boy III - The Dragon's Trap (USA, Europe)",
    ],
  ],
  gamegear: [
    [
      "Sonic The Hedgehog - Triple Trouble (USA, Europe, Brazil)",
      "Sonic The Hedgehog - Triple Trouble (USA, Europe, Brazil)",
      "Sonic The Hedgehog - Triple Trouble (USA, Europe)",
    ],
    ["Shinobi (World) (Rev A)", "Shinobi (World) (Rev A)", "Shinobi (USA, Europe)"],
    [
      "Columns (USA, Europe, Brazil) (En)",
      "Columns (USA, Europe, Brazil) (En)",
      "Columns (USA, Europe, Brazil) (En)",
    ],
  ],
  "neogeo-aes": [
    [
      "Metal Slug - Super Vehicle-001",
      "Metal Slug - Super Vehicle-001",
      "Metal Slug - Super Vehicle-001",
    ],
    [
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGH-2420)",
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGH-2420)",
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGH-2420)",
    ],
    ["", "", ""],
  ],
  arcade: [
    [
      "Metal Slug - Super Vehicle-001 (NGM-2010)",
      "Metal Slug - Super Vehicle-001 (NGM-2010)",
      "Metal Slug - Super Vehicle-001 (NGM-2010)",
    ],
    [
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGM-2420)",
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGM-2420)",
      "The King of Fighters '98 - The Slugfest _ King of Fighters '98 - dream match never ends (NGM-2420)",
    ],
    [
      "Street Fighter II' - Champion Edition (World 920513)",
      "Street Fighter II' - Champion Edition (World 920513)",
      "Street Fighter II' - Champion Edition (World 920513)",
    ],
  ],
  channelf: [
    ["Videocart-01 - Tic-Tac-Toe + Shooting Gallery + Doodle + Quadra-Doodle (USA)", "", ""],
    ["Videocart-18 - Hangman (USA)", "", ""],
  ],
  atari2600: [
    [
      "Pitfall! - Pitfall Harry's Jungle Adventure (USA)",
      "Pitfall! - Pitfall Harry's Jungle Adventure (USA)",
      "Pitfall! - Pitfall Harry's Jungle Adventure (USA)",
    ],
    ["River Raid (USA)", "River Raid (USA)", "River Raid (USA)"],
    ["Adventure (USA)", "Adventure (USA)", "Adventure (USA)"],
  ],
  atari5200: [
    ["Centipede (USA)", "Centipede (USA)", "Centipede (USA)"],
    ["Pac-Man (USA)", "Pac-Man (USA)", "Pac-Man (USA)"],
  ],
  odyssey2: [
    ["K.C. Munchkin (USA)", "K.C. Munchkin (USA)", "K.C. Munchkin (USA)"],
    [
      "Quest for the Rings (USA, Europe)",
      "Quest for the Rings (USA, Europe)",
      "Quest for the Rings (USA, Europe)",
    ],
    ["Pick Axe Pete (USA, Europe)", "Pick Axe Pete (USA, Europe)", "Pick Axe Pete (USA, Europe)"],
  ],
  intellivision: [
    ["Astrosmash (USA, Europe)", "Astrosmash (USA, Europe)", "Astrosmash (USA, Europe)"],
    ["BurgerTime (USA, Europe)", "BurgerTime (USA, Europe)", "BurgerTime (USA, Europe)"],
    ["Utopia (USA, Europe)", "Utopia (USA, Europe)", "Utopia (USA, Europe)"],
  ],
  colecovision: [
    ["Donkey Kong (USA)", "Donkey Kong (USA)", "Donkey Kong (USA)"],
    ["Zaxxon (USA, Europe)", "Zaxxon (USA, Europe)", "Zaxxon (USA, Europe)"],
    ["Venture (USA, Europe)", "Venture (USA, Europe)", "Venture (USA, Europe)"],
  ],
  vectrex: [
    ["Mine Storm (World)", "Mine Storm (World)", "Mine Storm (World)"],
    ["Scramble (USA, Europe)", "Scramble (USA, Europe)", "Scramble (USA, Europe)"],
    [
      "Star Trek - The Motion Picture (USA)",
      "Star Trek - The Motion Picture (USA)",
      "Star Trek - The Motion Picture (USA)",
    ],
  ],
  sg1000: [
    ["Flicky (Japan)", "Flicky (Japan)", "Flicky (Japan)"],
    ["Girl's Garden (Japan)", "Girl's Garden (Japan)", "Girl's Garden (Japan)"],
    ["Congo Bongo (Japan)", "Congo Bongo (Japan)", "Congo Bongo (Japan)"],
  ],
  scv: [
    ["", "", ""],
    ["Dragon-Slayer (Japan)", "", ""],
    ["Pole Position II (Japan)", "Pole Position II (Japan) (En)", "Pole Position II (Japan) (En)"],
  ],
  atari7800: [
    ["Ninja Golf (USA)", "Ninja Golf (USA)", "Ninja Golf (USA)"],
    ["Food Fight (USA)", "Food Fight (USA)", "Food Fight (USA)"],
    ["Ms. Pac-Man (USA)", "Ms. Pac-Man (USA)", "Ms. Pac-Man (USA)"],
  ],
  pcengine: [
    ["Bonk's Adventure (USA)", "Bonk's Adventure (USA)", "Bonk's Adventure (USA)"],
    ["Blazing Lazers (USA)", "Blazing Lazers (USA)", "Blazing Lazers (USA)"],
    ["", "", ""],
  ],
  pcecd: [
    [
      "Akumajou Dracula X - Chi no Rondo (Japan)",
      "Akumajou Dracula X - Chi no Rondo (Japan)",
      "Akumajou Dracula X - Chi no Rondo (Japan)",
    ],
    ["Ys Book I & II (USA)", "Ys Book I & II (USA)", "Ys Book I & II (USA)"],
  ],
  cdi: [
    ["BurnCycle (USA)", "BurnCycle (USA)", "BurnCycle (USA)"],
    ["Hotel Mario (USA)", "Hotel Mario (USA)", "Hotel Mario (USA)"],
  ],
  "3do": [
    ["Road Rash (USA)", "Road Rash (USA)", "Road Rash (USA)"],
    ["Star Control II (USA)", "Star Control II (USA)", "Star Control II (USA)"],
    ["Gex (USA, Europe)", "Gex (USA, Europe)", "Gex (USA, Europe)"],
  ],
  jaguar: [
    ["Tempest 2000 (World)", "Tempest 2000 (World)", "Tempest 2000 (World)"],
    ["Alien vs Predator (World)", "Alien vs Predator (World)", "Alien vs Predator (World)"],
    ["Rayman (World)", "Rayman (World)", "Rayman (World)"],
  ],
  jaguarcd: [
    ["Battlemorph (World)", "Battlemorph (World)", "Battlemorph (World)"],
    ["Blue Lightning (World)", "Blue Lightning (World)", "Blue Lightning (World)"],
  ],
  neogeocd: [
    ["Crossed Swords II (World)", "Crossed Swords II (World)", "Crossed Swords II (World)"],
    [
      "King of Fighters '96, The (World)",
      "King of Fighters '96, The (World) (En,Ja)",
      "King of Fighters '96, The (World) (En,Ja)",
    ],
    ["", "", ""],
  ],
  gameandwatch: [
    ["Ball", "Ball", "Ball"],
    ["Donkey Kong", "Donkey Kong", "Donkey Kong"],
  ],
  lynx: [
    ["California Games (World)", "California Games (World)", "California Games (World)"],
    ["Chip's Challenge (World)", "Chip's Challenge (World)", "Chip's Challenge (World)"],
    ["Blue Lightning (World)", "Blue Lightning (World)", "Blue Lightning (World)"],
  ],
  supervision: [
    ["Crystball (USA, Europe)", "Crystball (USA, Europe)", "Crystball (USA, Europe)"],
    ["Alien (USA, Europe)", "Alien (USA, Europe)", "Alien (USA, Europe)"],
  ],
  virtualboy: [
    ["Mario's Tennis (Japan, USA)", "Mario's Tennis (Japan, USA)", "Mario's Tennis (Japan, USA)"],
    [
      "Virtual Boy Wario Land (Japan, USA)",
      "Virtual Boy Wario Land (Japan, USA)",
      "Virtual Boy Wario Land (Japan, USA)",
    ],
    ["Red Alarm (USA)", "Red Alarm (USA)", "Red Alarm (USA)"],
  ],
  ngp: [
    [
      "King of Fighters R-1 (Japan, Europe) (En,Ja)",
      "King of Fighters R-1 (Japan, Europe) (En,Ja)",
      "King of Fighters R-1 (Japan, Europe) (En,Ja)",
    ],
    [
      "Samurai Shodown! (Japan, Europe) (En,Ja)",
      "Samurai Shodown! (Japan, Europe) (En,Ja)",
      "Samurai Shodown! (Japan, Europe) (En,Ja)",
    ],
  ],
  wonderswan: [
    ["GunPey (Japan)", "GunPey (Japan)", "GunPey (Japan)"],
    [
      "Klonoa - Moonlight Museum (Japan)",
      "Klonoa - Moonlight Museum (Japan)",
      "Klonoa - Moonlight Museum (Japan)",
    ],
  ],
  ngpc: [
    ["", "", ""],
    [
      "Sonic The Hedgehog - Pocket Adventure (World)",
      "Sonic The Hedgehog - Pocket Adventure (World)",
      "Sonic The Hedgehog - Pocket Adventure (World)",
    ],
    [
      "Metal Slug - 1st Mission (World) (En,Ja)",
      "Metal Slug - 1st Mission (World) (En,Ja)",
      "Metal Slug - 1st Mission (World) (En,Ja)",
    ],
  ],
  wsc: [
    ["Final Fantasy (Japan)", "Final Fantasy (Japan)", "Final Fantasy (Japan)"],
    ["GunPey EX (Japan)", "GunPey EX (Japan)", "GunPey EX (Japan)"],
    ["", "", ""],
  ],
  pokemini: [
    ["Pokemon Party Mini (USA)", "Pokemon Party Mini (USA)", "Pokemon Party Mini (USA)"],
    ["Pokemon Pinball Mini (USA)", "Pokemon Pinball Mini (USA)", "Pokemon Pinball Mini (USA)"],
  ],
  ngage: [
    ["Pathway to Glory (World)", "Pathway to Glory (World)", "Pathway to Glory (World)"],
    ["SonicN (World)", "SonicN (World)", "SonicN (World)"],
  ],
};
