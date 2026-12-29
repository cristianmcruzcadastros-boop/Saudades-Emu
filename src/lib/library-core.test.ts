import { describe, expect, it } from "vitest";

import { makeSeedGames } from "@/data/seed-games";
import {
  SYSTEMS,
  getBiosFolderId,
  getMainCarouselItems,
  getRomFolderId,
  getSaveFolderId,
  siblingSystemsForSharedRom,
  systemsIn,
  systemsSharingRomFolder,
} from "@/data/systems";
import { readableOn } from "@/lib/console-theme";
import { apply1G1R, parseDatContent } from "@/lib/dat-parser";
import { DAT_DB_NAME, DAT_DB_VERSION } from "@/lib/dat-storage";
import {
  SCREENSHOT_SLOTS,
  addGamePlayTime,
  addMissingSeeds,
  addPlayTimeToGames,
  addSeedArt,
  applyHashVerificationPatch,
  buildLaunchGameForVariant,
  cleanDraft,
  cleanScreenshots,
  compareSaveVersions,
  dedupeGamesById,
  filledSlots,
  filterDatEntriesForImport,
  filterGamesCombined,
  filterSystemGames,
  formatPlayTime,
  gamesForSystem,
  mergeCloudLibraryMetadata,
  mergeDriveRomsIntoLibrary,
  preferredVariantStorageKey,
  resolveGameVariantsWithStatus,
  sanitizeGameForCloudSync,
  summarizeDatForImportFilter,
  migrateLegacySystems,
  recordPlay,
  syncSharedRomWithSiblings,
  titleFromRomFileName,
  toggleFavorite,
  type Game,
} from "@/lib/library-core";

describe("library rules", () => {
  it("has 36 desk consoles, 20 handhelds, and 1 unified Arcade platform (57 total, no duplicates)", () => {
    expect(systemsIn("mesa")).toHaveLength(36);
    expect(systemsIn("portatil")).toHaveLength(20);
    expect(systemsIn("arcade")).toHaveLength(1);
    expect(new Set(SYSTEMS.map((s) => s.id)).size).toBe(57);

    const mesaCards = getMainCarouselItems("mesa");
    expect(mesaCards).toHaveLength(36);
    const mesaIds = mesaCards.map((c) => c.system.id);
    expect(mesaIds).toContain("neogeo-aes");
    expect(mesaIds).toContain("neogeocd");
    expect(mesaIds).not.toContain("neogeo-mvs");

    const arcadeCards = getMainCarouselItems("arcade");
    expect(arcadeCards).toHaveLength(1);
    expect(arcadeCards[0]!.system.id).toBe("arcade");
  });

  it("lists desk consoles from Channel F (1976) to PlayStation 4 (2013) in release order", () => {
    const mesa = systemsIn("mesa");
    expect([mesa[0]!.name, mesa[0]!.year]).toEqual(["Channel F", 1976]);
    expect([mesa.at(-1)!.name, mesa.at(-1)!.year]).toEqual(["PlayStation 4", 2013]);
    expect(mesa.map((s) => s.year)).toEqual([...mesa.map((s) => s.year)].sort((a, b) => a - b));
  });

  it("lists handhelds from Game & Watch (1980) to Switch (2017) in release order", () => {
    const port = systemsIn("portatil");
    expect([port[0]!.name, port[0]!.year]).toEqual(["Game & Watch", 1980]);
    expect([port.at(-1)!.name, port.at(-1)!.year]).toEqual(["Nintendo Switch", 2017]);
    expect(port.map((s) => s.year)).toEqual([...port.map((s) => s.year)].sort((a, b) => a - b));
  });

  it("drops the consoles removed from the catalog", () => {
    const ids = SYSTEMS.map((s) => s.id);
    for (const gone of ["ps5", "xbox-series", "xbox-one", "switch2", "neogeo-mvs"])
      expect(ids).not.toContain(gone);
  });

  it("picks dark text on bright accents and white on deep ones", () => {
    expect(readableOn("#9bbc0f")).toBe("#111318");
    expect(readableOn("#18133a")).toBe("#ffffff");
  });

  it("adds samples only for consoles that never had them", () => {
    const seeds = makeSeedGames();
    const kept = seeds.filter((g) => g.systemId === "snes" && g.id !== "seed-snes-0");
    const out = addMissingSeeds(kept, seeds, ["snes"]);
    expect(out.games.some((g) => g.id === "seed-snes-0")).toBe(false);
    expect(out.games.some((g) => g.systemId === "vectrex")).toBe(true);
    expect(addMissingSeeds(out.games, seeds, out.seededSystems).games).toHaveLength(
      out.games.length,
    );
  });

  it("ties every sample game to a listed console", () => {
    const ids = new Set(SYSTEMS.map((s) => s.id));
    for (const g of makeSeedGames()) expect(ids.has(g.systemId)).toBe(true);
  });

  it("playing a game adds one to its play count and stores the time", () => {
    const games = makeSeedGames();
    const id = games[0]!.id;
    const next = recordPlay(games, id, "2026-11-16T10:00:00.000Z");
    expect(next[0]!.plays).toBe(1);
    expect(next[0]!.lastPlayed).toBe("2026-11-16T10:00:00.000Z");
  });

  it("favorites filter shows only starred games of that console", () => {
    const games = toggleFavorite(makeSeedGames(), "seed-snes-1");
    const favs = gamesForSystem(games, "snes", true);
    expect(favs.map((g) => g.id)).toEqual(["seed-snes-1"]);
  });

  it("rejects a game without a name", () => {
    expect(() => cleanDraft({ title: "   " })).toThrow();
  });

  it("uses only transparent-background photos (no white-backed JPGs)", () => {
    const jpgs = SYSTEMS.filter((s) => /\.jpe?g$/i.test(s.image)).map((s) => s.id);
    expect(jpgs).toEqual([]);
  });

  it("assigns dedicated background art to Super Nintendo while leaving others undefined for default", () => {
    const snes = SYSTEMS.find((s) => s.id === "snes");
    const nes = SYSTEMS.find((s) => s.id === "nes");
    expect(snes?.background).toBeTruthy();
    expect(nes?.background).toBeUndefined();
  });

  it("orders the gallery as Menu then Gameplay 1 to 9", () => {
    expect(SCREENSHOT_SLOTS).toEqual([
      "Menu",
      "Gameplay 1",
      "Gameplay 2",
      "Gameplay 3",
      "Gameplay 4",
      "Gameplay 5",
      "Gameplay 6",
      "Gameplay 7",
      "Gameplay 8",
      "Gameplay 9",
    ]);
  });

  it("keeps each screenshot in its own slot, even with gaps", () => {
    const shots = cleanScreenshots(["", " https://a/menu.png ", "", "https://a/g3.png"]);
    expect(shots).toEqual([
      "",
      "https://a/menu.png",
      "",
      "https://a/g3.png",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
    expect(filledSlots(shots)).toEqual([1, 3]);
    expect(cleanScreenshots(["", "  "])).toBeUndefined();
    expect(cleanScreenshots(Array.from({ length: 14 }, (_, i) => `u${i}`))).toHaveLength(10);
  });

  it("disc consoles show box + disc, cartridge consoles box + cartridge", () => {
    const media = (id: string) => SYSTEMS.find((s) => s.id === id)!.media;
    expect(["ps1", "ps2", "ps3", "saturn", "dreamcast", "xbox", "gamecube"].map(media)).toEqual(
      Array(7).fill("disco"),
    );
    expect(["atari2600", "nes", "snes", "megadrive", "n64", "gb", "gba"].map(media)).toEqual(
      Array(7).fill("cartucho"),
    );
  });

  it("gives old saved sample games their images without overwriting the user's own", () => {
    const seeds = makeSeedGames();
    const seed = seeds.find((g) => g.id === "seed-snes-2")!;
    expect(seed.screenshots?.[0]).toContain("Named_Titles");
    const saved = [
      { ...seed, coverUrl: undefined, screenshots: undefined },
      { ...seeds.find((g) => g.id === "seed-snes-0")!, coverUrl: "https://meu/capa.png" },
    ];
    const [a, b] = addSeedArt(saved, seeds);
    expect(a!.coverUrl).toBe(seed.coverUrl);
    expect(a!.screenshots).toEqual(seed.screenshots);
    expect(b!.coverUrl).toBe("https://meu/capa.png");
  });

  it("swaps sample images from the retired image host for the current ones", () => {
    const seeds = makeSeedGames();
    const seed = seeds.find((g) => g.id === "seed-snes-2")!;
    const old = {
      ...seed,
      coverUrl: "https://old.host/box.png",
      screenshots: ["https://old.host/t.png", "", "", "", "", ""],
    };
    const [g] = addSeedArt([old], seeds, "https://old.host/");
    expect(g!.coverUrl).toBe(seed.coverUrl);
    expect(g!.screenshots).toEqual(seed.screenshots);
  });

  it("merges Drive ROMs without duplicating existing games or deleting local-only games", () => {
    const localGames = [
      {
        id: "local-1",
        systemId: "snes",
        title: "Chrono Trigger",
        source: "local" as const,
        romFileName: "Chrono Trigger (USA).sfc",
        localRomPath: "/roms/snes/Chrono Trigger (USA).sfc",
        romPath: "/roms/snes/Chrono Trigger (USA).sfc",
        favorite: true,
        plays: 4,
        addedAt: "2026-11-20T10:00:00.000Z",
      },
      {
        id: "local-only",
        systemId: "nes",
        title: "Castlevania",
        source: "local" as const,
        localRomPath: "/roms/nes/Castlevania.nes",
        romPath: "/roms/nes/Castlevania.nes",
        favorite: false,
        plays: 1,
        addedAt: "2026-11-20T10:00:00.000Z",
      },
    ];

    const driveRoms = [
      {
        systemId: "snes",
        driveFileId: "drv-ct-1",
        fileName: "Chrono Trigger (USA).sfc",
        sizeBytes: 4_194_304,
      },
      {
        systemId: "gba",
        driveFileId: "drv-minish-1",
        fileName: "The_Legend_of_Zelda_Minish_Cap (USA).gba",
        sizeBytes: 16_777_216,
      },
    ];

    const merged = mergeDriveRomsIntoLibrary(localGames, driveRoms, "2026-11-25T12:00:00.000Z");
    expect(merged.addedCount).toBe(1);
    expect(merged.updatedCount).toBe(1);
    expect(merged.games).toHaveLength(3);

    const ct = merged.games.find((g) => g.id === "local-1")!;
    expect(ct.source).toBe("both");
    expect(ct.driveFileId).toBe("drv-ct-1");
    expect(ct.favorite).toBe(true);
    expect(ct.plays).toBe(4);

    const nesLocal = merged.games.find((g) => g.id === "local-only")!;
    expect(nesLocal.source).toBe("local");

    const minish = merged.games.find((g) => g.driveFileId === "drv-minish-1")!;
    expect(minish.source).toBe("drive");
    expect(minish.title).toBe(titleFromRomFileName("The_Legend_of_Zelda_Minish_Cap (USA).gba"));
    expect(minish.localRomPath).toBeUndefined();

    // Running merge a second time stays idempotent with zero duplicates
    const second = mergeDriveRomsIntoLibrary(merged.games, driveRoms, "2026-11-25T12:05:00.000Z");
    expect(second.addedCount).toBe(0);
    expect(second.games).toHaveLength(3);
  });

  it("merges cloud library.json metadata without losing local ROM paths or local-only titles", () => {
    const localGames = [
      {
        id: "g1",
        systemId: "ps1",
        title: "Metal Gear Solid",
        source: "local" as const,
        localRomPath: "/roms/ps1/mgs.chd",
        romPath: "/roms/ps1/mgs.chd",
        favorite: false,
        plays: 2,
        lastPlayed: "2026-11-21T10:00:00.000Z",
        addedAt: "2026-11-10T10:00:00.000Z",
      },
    ];
    const cloudGames = [
      {
        id: "g1",
        systemId: "ps1",
        title: "Metal Gear Solid",
        source: "drive" as const,
        driveFileId: "drv-mgs",
        favorite: true,
        plays: 5,
        lastPlayed: "2026-11-24T18:00:00.000Z",
        addedAt: "2026-11-10T10:00:00.000Z",
      },
      {
        id: "g2",
        systemId: "gba",
        title: "Metroid Fusion",
        source: "drive" as const,
        driveFileId: "drv-mf",
        favorite: false,
        plays: 1,
        addedAt: "2026-11-22T12:00:00.000Z",
      },
    ];

    const merged = mergeCloudLibraryMetadata(localGames, cloudGames);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.source).toBe("both");
    expect(merged[0]!.localRomPath).toBe("/roms/ps1/mgs.chd");
    expect(merged[0]!.favorite).toBe(true);
    expect(merged[0]!.plays).toBe(5);
    expect(merged[0]!.lastPlayed).toBe("2026-11-24T18:00:00.000Z");
    expect(merged[1]!.source).toBe("drive");
  });

  it("detects newer local vs Drive saves and respects the user's conflict policy", () => {
    const olderLocal = {
      location: "local" as const,
      fileName: "chrono.sav",
      modifiedTime: "2026-11-25T10:00:00.000Z",
      sizeBytes: 32768,
    };
    const newerDrive = {
      location: "drive" as const,
      fileName: "chrono.sav",
      modifiedTime: "2026-11-25T11:30:00.000Z",
      sizeBytes: 32768,
    };

    const askDriveNewer = compareSaveVersions(olderLocal, newerDrive, "ask");
    expect(askDriveNewer.status).toBe("newer-on-drive");
    expect(askDriveNewer.newerLocation).toBe("drive");
    expect(askDriveNewer.requiresPrompt).toBe(true);

    const autoDriveNewer = compareSaveVersions(olderLocal, newerDrive, "auto-newest");
    expect(autoDriveNewer.requiresPrompt).toBe(false);
    expect(autoDriveNewer.recommendedAction).toBe("update-with-newest");

    const keepCurrent = compareSaveVersions(olderLocal, newerDrive, "keep-current");
    expect(keepCurrent.requiresPrompt).toBe(false);
    expect(keepCurrent.recommendedAction).toBe("keep-current");

    const newerLocal = {
      ...olderLocal,
      modifiedTime: "2026-11-25T12:00:00.000Z",
    };
    const askLocalNewer = compareSaveVersions(newerLocal, newerDrive, "ask");
    expect(askLocalNewer.status).toBe("newer-on-local");
    expect(askLocalNewer.newerLocation).toBe("local");
    expect(askLocalNewer.requiresPrompt).toBe(true);

    // Within 2s tolerance counts as in-sync without prompting
    const synced = compareSaveVersions(
      olderLocal,
      { ...newerDrive, modifiedTime: "2026-11-25T10:00:01.000Z" },
      "ask",
    );
    expect(synced.status).toBe("in-sync");
    expect(synced.requiresPrompt).toBe(false);
  });

  it("keeps Neo Geo AES, Neo Geo CD, and Arcade in separate ROM, BIOS, and save folders", () => {
    expect(getRomFolderId("neogeo-aes")).toBe("neogeo-aes");
    expect(getRomFolderId("neogeocd")).toBe("neogeocd");
    expect(getRomFolderId("arcade")).toBe("arcade");

    expect(getBiosFolderId("neogeo-aes")).toBe("neogeo-aes");
    expect(getBiosFolderId("neogeocd")).toBe("neogeocd");
    expect(getBiosFolderId("arcade")).toBe("arcade");

    expect(getSaveFolderId("neogeo-aes")).toBe("neogeo-aes");
    expect(getSaveFolderId("neogeocd")).toBe("neogeocd");
    expect(getSaveFolderId("arcade")).toBe("arcade");

    expect(systemsSharingRomFolder("arcade").map((s) => s.id)).toEqual(["arcade"]);
    expect(siblingSystemsForSharedRom("neogeo-aes")).toEqual([]);
    expect(siblingSystemsForSharedRom("neogeocd")).toEqual([]);
  });

  it("maps /NEXO/roms/arcade/ and /NEXO/roms/neogeo-aes/ ROMs into their respective systems", () => {
    const driveRoms = [
      {
        systemId: "arcade",
        driveFileId: "drv-mslug3",
        fileName: "mslug3.zip",
        sizeBytes: 80_000_000,
      },
      {
        systemId: "neogeo-aes",
        driveFileId: "drv-aes-kof98",
        fileName: "kof98.zip",
        sizeBytes: 64_000_000,
      },
      {
        systemId: "neogeocd",
        driveFileId: "drv-ngcd-kof",
        fileName: "KOF 96.chd",
        sizeBytes: 420_000_000,
      },
    ];

    const res = mergeDriveRomsIntoLibrary([], driveRoms, "2026-11-26T10:00:00.000Z");

    expect(res.addedCount).toBe(3);
    expect(res.games.filter((g) => g.systemId === "arcade")).toHaveLength(1);
    expect(res.games.filter((g) => g.systemId === "neogeo-aes")).toHaveLength(1);
    expect(res.games.filter((g) => g.systemId === "neogeocd")).toHaveLength(1);
  });

  it("migrates legacy neogeo to neogeo-aes and moves neogeo-mvs user games into arcade", () => {
    const legacy = [
      {
        id: "seed-neogeo-0",
        systemId: "neogeo",
        title: "Metal Slug",
        favorite: false,
        plays: 0,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "seed-neogeo-mvs-0",
        systemId: "neogeo-mvs",
        title: "Metal Slug",
        favorite: false,
        plays: 0,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "user-garou",
        systemId: "neogeo-mvs",
        title: "Garou: Mark of the Wolves",
        localRomPath: "/roms/neogeo/garou.zip",
        romPath: "/roms/neogeo/garou.zip",
        romFileName: "garou.zip",
        source: "local" as const,
        favorite: true,
        plays: 3,
        addedAt: "2026-11-20T10:00:00.000Z",
      },
    ];

    const migrated = migrateLegacySystems(legacy, ["neogeo", "neogeo-mvs"]);
    expect(migrated.seededSystems).toContain("neogeo-aes");
    expect(migrated.seededSystems).not.toContain("neogeo");
    expect(migrated.seededSystems).not.toContain("neogeo-mvs");
    expect(migrated.games.some((g) => g.id === "seed-neogeo-aes-0")).toBe(true);
    expect(migrated.games.some((g) => g.id === "seed-neogeo-mvs-0")).toBe(false);

    const migratedMvs = migrated.games.find(
      (g) => g.systemId === "arcade" && g.title === "Garou: Mark of the Wolves",
    );
    expect(migratedMvs).toBeDefined();

    // Explicit sibling mirroring helper still works if a caller passes shared sibling IDs
    const addedAes = {
      id: "user-kof2002",
      systemId: "neogeo-aes",
      title: "The King of Fighters 2002",
      localRomPath: "/roms/neogeo-aes/kof2002.zip",
      romPath: "/roms/neogeo-aes/kof2002.zip",
      romFileName: "kof2002.zip",
      source: "local" as const,
      favorite: true,
      plays: 2,
      addedAt: "2026-11-26T12:00:00.000Z",
    };
    const synced = syncSharedRomWithSiblings([...migrated.games, addedAes], addedAes, ["arcade"]);
    const mirrored = synced.find((g) => g.systemId === "arcade" && g.romFileName === "kof2002.zip");
    expect(mirrored).toBeDefined();
    expect(mirrored!.favorite).toBe(false);
    expect(mirrored!.plays).toBe(0);
  });

  it("never creates duplicate seed-neogeo-aes keys across migration, addMissingSeeds, or cloud merge", () => {
    const seeds = makeSeedGames();
    const aesSeeds = seeds.filter((g) => g.systemId === "neogeo-aes");

    // Case 1: legacy neogeo seeds appear before already-saved neogeo-aes seeds, and duplicates exist
    const dirty = [
      { ...aesSeeds[0]!, id: "seed-neogeo-0", systemId: "neogeo", favorite: true, plays: 2 },
      { ...aesSeeds[1]!, id: "seed-neogeo-1", systemId: "neogeo" },
      { ...aesSeeds[2]!, id: "seed-neogeo-2", systemId: "neogeo" },
      ...aesSeeds,
      ...aesSeeds,
    ];
    const migrated = migrateLegacySystems(dirty, []);
    const mergedSeeds = addMissingSeeds(migrated.games, seeds, migrated.seededSystems);

    const aesAfter = mergedSeeds.games.filter((g) => g.systemId === "neogeo-aes");
    expect(aesAfter.map((g) => g.id).sort()).toEqual([
      "seed-neogeo-aes-0",
      "seed-neogeo-aes-1",
      "seed-neogeo-aes-2",
    ]);
    expect(aesAfter.find((g) => g.id === "seed-neogeo-aes-0")!.favorite).toBe(true);
    expect(aesAfter.find((g) => g.id === "seed-neogeo-aes-0")!.plays).toBe(2);

    // Case 2: cloud library.json still holds legacy neogeo seeds while local has neogeo-aes seeds
    const cloudMerged = mergeCloudLibraryMetadata(aesSeeds, [
      { ...aesSeeds[0]!, id: "seed-neogeo-0", systemId: "neogeo", plays: 4 },
      { ...aesSeeds[1]!, id: "seed-neogeo-1", systemId: "neogeo" },
      { ...aesSeeds[2]!, id: "seed-neogeo-2", systemId: "neogeo" },
    ]);
    expect(cloudMerged.map((g) => g.id).sort()).toEqual([
      "seed-neogeo-aes-0",
      "seed-neogeo-aes-1",
      "seed-neogeo-aes-2",
    ]);
    expect(cloudMerged.find((g) => g.id === "seed-neogeo-aes-0")!.plays).toBe(4);
    expect(dedupeGamesById(dirty).length).toBe(6);
  });

  it("applies Dat-o-Matic verification patches and filters across Disponíveis, Coleção completa, Favoritos, and Hacks", () => {
    const dat = parseDatContent(`<datafile>
      <game name="Super Mario World (USA)">
        <year>1990</year>
        <rom name="Super Mario World (USA).sfc" size="524288" crc="b19ed489" sha1="6b47bb75d16514b6a476aa0c73a683a2a4c18765"/>
      </game>
      <game name="Chrono Trigger (USA)">
        <year>1995</year>
        <rom name="Chrono Trigger (USA).sfc" size="4194304" crc="2d206bf7" sha1="aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbcccccccc"/>
      </game>
      <game name="Chrono Trigger (Japan)">
        <year>1995</year>
        <rom name="Chrono Trigger (Japan).sfc" size="4194304" crc="99999999" sha1="dddddddddddddddddddddddddddddddddddddddd"/>
      </game>
    </datafile>`);

    const ownedOfficial: Game = {
      id: "g-smw",
      systemId: "snes",
      title: "Super Mario World",
      localRomPath: "/roms/snes/smw.sfc",
      romPath: "/roms/snes/smw.sfc",
      favorite: true,
      plays: 5,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const verifiedPatch = applyHashVerificationPatch(
      ownedOfficial,
      {
        matched: true,
        entry: dat.entries[0]!,
        crc32: "b19ed489",
        sha1: "6b47bb75d16514b6a476aa0c73a683a2a4c18765",
      },
      "dat-o-matic",
    );
    const verifiedGame: Game = { ...ownedOfficial, ...verifiedPatch };
    expect(verifiedGame.verificationStatus).toBe("verified");
    expect(verifiedGame.verifiedSource).toBe("dat-o-matic");
    expect(verifiedGame.officialName).toBe("Super Mario World (USA)");
    expect(verifiedGame.region).toBe("USA");

    const unverifiedRom: Game = {
      id: "g-smw-br",
      systemId: "snes",
      title: "Super Mario World (Tradução PT-BR)",
      localRomPath: "/roms/snes/smw-ptbr.sfc",
      romPath: "/roms/snes/smw-ptbr.sfc",
      favorite: false,
      plays: 1,
      addedAt: "2026-01-02T00:00:00.000Z",
    };
    const hackPatch = applyHashVerificationPatch(
      unverifiedRom,
      { matched: false, crc32: "deadbeef", sha1: "0000000000000000000000000000000000000000" },
      "dat-o-matic",
    );
    const hackGame: Game = { ...unverifiedRom, ...hackPatch };
    expect(hackGame.verificationStatus).toBe("unverified-or-hack");

    const games = [verifiedGame, hackGame];

    // 1. Disponíveis (default): excludes missing .dat entries
    const available = filterSystemGames(games, "snes", "available", dat.entries, { use1G1R: true });
    expect(available.items.map((g) => g.id)).toEqual(["g-smw", "g-smw-br"]);

    // 2. Coleção completa (with 1G1R): includes verified + missing Chrono Trigger (USA), collapsing Japan revision
    const collection = filterSystemGames(games, "snes", "collection", dat.entries, {
      use1G1R: true,
    });
    expect(collection.stats.verifiedCount).toBe(1);
    expect(collection.stats.totalOfficial).toBe(2);
    const missing = collection.items.filter((g) => g.availability === "missing");
    expect(missing.map((g) => g.title)).toEqual(["Chrono Trigger"]);
    expect(missing.map((g) => g.officialName)).toEqual(["Chrono Trigger (USA)"]);

    // 3. Favoritos
    const favs = filterSystemGames(games, "snes", "favorites", dat.entries);
    expect(favs.items.map((g) => g.id)).toEqual(["g-smw"]);

    // 4. Hacks
    const hacks = filterSystemGames(games, "snes", "hacks", dat.entries);
    expect(hacks.items.map((g) => g.id)).toEqual(["g-smw-br"]);
  });

  it("summarizes and selectively filters .dat entries before IndexedDB import", () => {
    const dat = parseDatContent(`<datafile>
      <game name="Monica no Castelo do Dragao (Brazil)"><rom name="monica.sms" crc="11111111"/></game>
      <game name="Sonic The Hedgehog 2 (USA, Europe)"><rom name="s2.sms" crc="22222222"/></game>
      <game name="Phantasy Star (Japan)"><rom name="ps.sms" crc="33333333"/></game>
      <game name="Bare Knuckle (Japan, USA)"><rom name="bk.sms" crc="44444444"/></game>
      <game name="Sonic Chaos (USA) (Proto)"><rom name="sc_proto.sms" crc="55555555"/></game>
      <game name="Ristar (Europe) (Beta)"><rom name="ristar_beta.sms" crc="66666666"/></game>
      <game name="Alex Kidd (World) (Preview)"><rom name="ak_prev.sms" crc="77777777"/></game>
      <game name="Sapo Xule (Brazil) (Unl)"><rom name="sx_unl.sms" crc="88888888"/></game>
    </datafile>`);

    const summary = summarizeDatForImportFilter(dat.entries);
    expect(summary.total).toBe(8);
    expect(summary.buckets.Brazil).toBe(2);
    expect(summary.buckets.USA).toBe(3);
    expect(summary.buckets.Europe).toBe(2);
    expect(summary.buckets.Japan).toBe(2);
    expect(summary.buckets.World).toBe(1);
    expect(summary.buckets.Proto).toBe(1);
    expect(summary.buckets["Beta/Demo"]).toBe(2);
    expect(summary.buckets["Unl/Outros"]).toBe(1);

    // Keep only Brazil, USA, Europe + Retail (excluding Japan-only, Proto, Beta/Demo, Unl)
    const filtered = filterDatEntriesForImport(dat.entries, {
      regions: ["Brazil", "USA", "Europe"],
      releaseTypes: ["Retail"],
    });
    expect(filtered.map((e) => e.name)).toEqual([
      "Monica no Castelo do Dragao (Brazil)",
      "Sonic The Hedgehog 2 (USA, Europe)",
      "Bare Knuckle (Japan, USA)",
    ]);
  });

  it("combines library tabs, multi-region/release-type filters, and text search", () => {
    const dat = parseDatContent(`<datafile>
      <game name="Sonic 2 (USA, Europe)"><rom name="s2.md" crc="aaaa1111"/></game>
      <game name="Ristar (Japan)"><rom name="ristar.md" crc="bbbb2222"/></game>
      <game name="Virtua Racing (Brazil)"><rom name="vr.md" crc="cccc3333"/></game>
      <game name="Comix Zone (USA) (Proto 1)"><rom name="cz.md" crc="dddd4444"/></game>
      <game name="Pier Solar (World) (Unl)"><rom name="ps.md" crc="eeee5555"/></game>
    </datafile>`);

    const ownedUsaEurope: Game = {
      id: "g-sonic2",
      systemId: "megadrive",
      title: "Sonic 2 (USA, Europe)",
      officialName: "Sonic 2 (USA, Europe)",
      region: "USA, Europe",
      regions: ["USA", "Europe"],
      releaseTypes: ["Retail"],
      localRomPath: "/roms/md/s2.md",
      romPath: "/roms/md/s2.md",
      verificationStatus: "verified",
      crc32: "aaaa1111",
      favorite: true,
      plays: 2,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const ownedProto: Game = {
      id: "g-comix-proto",
      systemId: "megadrive",
      title: "Comix Zone (USA) (Proto 1)",
      officialName: "Comix Zone (USA) (Proto 1)",
      region: "USA",
      regions: ["USA"],
      releaseTypes: ["Proto"],
      localRomPath: "/roms/md/cz.md",
      romPath: "/roms/md/cz.md",
      verificationStatus: "verified",
      crc32: "dddd4444",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-02T00:00:00.000Z",
    };

    const games = [ownedUsaEurope, ownedProto];

    // Disponíveis + Proto
    const availProto = filterGamesCombined(games, "megadrive", {
      tab: "available",
      regionFilter: "Proto",
      datEntries: dat.entries,
    });
    expect(availProto.items.map((g) => g.id)).toEqual(["g-comix-proto"]);
    expect(availProto.regionCounts.USA).toBe(2);
    expect(availProto.regionCounts.Europe).toBe(1);
    expect(availProto.regionCounts.Proto).toBe(1);

    // Disponíveis + Europe -> includes multi-region (USA, Europe)
    const availEurope = filterGamesCombined(games, "megadrive", {
      tab: "available",
      regionFilter: "Europe",
      datEntries: dat.entries,
    });
    expect(availEurope.items.map((g) => g.id)).toEqual(["g-sonic2"]);

    // Coleção completa + Brazil
    const collBrazil = filterGamesCombined(games, "megadrive", {
      tab: "collection",
      regionFilter: "Brazil",
      datEntries: dat.entries,
      use1G1R: false,
    });
    expect(collBrazil.items.map((g) => g.title)).toEqual(["Virtua Racing"]);
    expect(collBrazil.items.map((g) => g.officialName)).toEqual(["Virtua Racing (Brazil)"]);

    // Coleção completa + Unl/Outros + text search
    const collUnl = filterGamesCombined(games, "megadrive", {
      tab: "collection",
      regionFilter: "Unl/Outros",
      searchQuery: "pier",
      datEntries: dat.entries,
      use1G1R: false,
    });
    expect(collUnl.items.map((g) => g.title)).toEqual(["Pier Solar"]);
    expect(collUnl.items.map((g) => g.officialName)).toEqual(["Pier Solar (World) (Unl)"]);
  });

  it("summarizes and filters Arcade MAME DAT entries (parents, BIOS/devices, regions) uniformly", () => {
    const arcadeDat = parseDatContent(`<datafile>
      <machine name="neogeo" isbios="yes">
        <description>Neo Geo BIOS</description>
        <rom name="sp-s2.sp1" crc="9036d879"/>
      </machine>
      <machine name="mslug" romof="neogeo">
        <description>Metal Slug - Super Vehicle-001 (NGM-2010)</description>
        <rom name="201-p1.p1" crc="08d8daa5"/>
      </machine>
      <machine name="sf2ce">
        <description>Street Fighter II': Champion Edition (World)</description>
        <rom name="sf2ce.21" crc="11223344"/>
      </machine>
      <machine name="sf2ceua" cloneof="sf2ce" romof="sf2ce">
        <description>Street Fighter II': Champion Edition (USA)</description>
        <rom name="sf2ceua.21" crc="55667788"/>
      </machine>
      <machine name="qsound_hle" isdevice="yes" runnable="no">
        <description>Capcom QSound HLE</description>
        <rom name="dl-1425.bin" crc="99aabbcc"/>
      </machine>
    </datafile>`);

    const summary = summarizeDatForImportFilter(arcadeDat.entries);
    expect(summary.arcade.hasArcadeFlags).toBe(true);
    expect(summary.arcade.parents).toBe(4);
    expect(summary.arcade.clones).toBe(1);
    expect(summary.arcade.biosOrDevices).toBe(2);

    // Hide clones + hide BIOS/devices while keeping all arcade parents together
    const parentsNoBios = filterDatEntriesForImport(arcadeDat.entries, {
      regions: ["USA", "Europe", "Japan", "Brazil", "World", "Other"],
      releaseTypes: ["Retail", "Proto", "Beta/Demo", "Unl"],
      arcadeOnlyParents: true,
      arcadeHideBiosAndDevices: true,
    });
    expect(parentsNoBios.map((e) => e.name)).toEqual(["mslug", "sf2ce"]);

    const arcadeGames: Game[] = [
      {
        id: "arc-mslug",
        systemId: "arcade",
        title: "Metal Slug",
        regions: ["Japan"],
        releaseTypes: ["Retail"],
        localRomPath: "/roms/arcade/mslug.zip",
        romPath: "/roms/arcade/mslug.zip",
        favorite: false,
        plays: 1,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "arc-sf2ce",
        systemId: "arcade",
        title: "Street Fighter II': Champion Edition (World)",
        regions: ["World"],
        releaseTypes: ["Retail"],
        localRomPath: "/roms/arcade/sf2ce.zip",
        romPath: "/roms/arcade/sf2ce.zip",
        favorite: true,
        plays: 4,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const allArcade = filterGamesCombined(arcadeGames, "arcade", {
      tab: "available",
    });
    expect(allArcade.items).toHaveLength(2);
    expect(allArcade.regionCounts.World).toBe(1);
    expect(allArcade.regionCounts.Japan).toBe(1);

    const worldOnly = filterGamesCombined(arcadeGames, "arcade", {
      tab: "available",
      regionFilter: "World",
    });
    expect(worldOnly.items.map((g) => g.id)).toEqual(["arc-sf2ce"]);
  });

  it("resets legacy DAT cache via v2 store and handles 1G1R variants, principal switching, and variant launch", () => {
    expect(DAT_DB_NAME).toBe("nexo-dat-catalogs-v2");
    expect(DAT_DB_VERSION).toBe(2);

    const dat = parseDatContent(`<datafile>
      <game name="Chrono Trigger (Japan)"><year>1995</year><rom name="ct_jp.sfc" size="4194304" crc="11111111" sha1="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"/></game>
      <game name="Chrono Trigger (USA)"><year>1995</year><rom name="ct_usa.sfc" size="4194304" crc="22222222" sha1="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"/></game>
      <game name="Chrono Trigger (USA) (Beta)"><year>1995</year><rom name="ct_beta.sfc" size="4194304" crc="33333333" sha1="cccccccccccccccccccccccccccccccccccccccc"/></game>
    </datafile>`);
    const grouped = apply1G1R(dat.entries);
    expect(grouped).toHaveLength(1);
    const ctGroup = grouped[0]!;

    // User owns the Japan variant and verifies it against the 1G1R-grouped catalog
    const ownedJp: Game = {
      id: "g-ct-jp",
      systemId: "snes",
      title: "Chrono Trigger",
      localRomPath: "/roms/snes/ct_jp.sfc",
      romPath: "/roms/snes/ct_jp.sfc",
      romFileName: "ct_jp.sfc",
      source: "local",
      favorite: true,
      plays: 2,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const jpVariant = ctGroup.variants!.find((v) => v.name === "Chrono Trigger (Japan)")!;
    const patch = applyHashVerificationPatch(
      ownedJp,
      {
        matched: true,
        entry: ctGroup,
        matchedVariant: jpVariant,
        crc32: "11111111",
        sha1: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
      "dat-o-matic",
    );
    const verifiedJp: Game = { ...ownedJp, ...patch };
    expect(verifiedJp.verificationStatus).toBe("verified");
    expect(verifiedJp.verifiedVariantName).toBe("Chrono Trigger (Japan)");
    expect(verifiedJp.datGroupKey).toBe("title:chrono trigger");
    expect(verifiedJp.variantRoms?.["Chrono Trigger (Japan)"]?.crc32).toBe("11111111");

    // In Coleção completa, owning (Japan) counts the 1G1R group as owned (no duplicate missing entry)
    const collDefault = filterGamesCombined([verifiedJp], "snes", {
      tab: "collection",
      datEntries: grouped,
      use1G1R: true,
    });
    expect(collDefault.items).toHaveLength(1);
    expect(collDefault.items[0]!.availability).not.toBe("missing");

    // Switching principal version persists via preferredVariants map across re-filtering,
    // while keeping displayed title clean and officialName / preferredVariantName / art lookup full
    const prefKey = preferredVariantStorageKey("snes", "title:chrono trigger");
    const preferredVariants = { [prefKey]: "Chrono Trigger (USA)" };
    const artLookups: string[] = [];
    const collPromoted = filterGamesCombined([verifiedJp], "snes", {
      tab: "available",
      datEntries: grouped,
      preferredVariants,
      resolveArt: (official) => {
        artLookups.push(official);
        return { coverUrl: `https://art/${official}.png` };
      },
    });
    expect(collPromoted.items[0]!.title).toBe("Chrono Trigger");
    expect(collPromoted.items[0]!.officialName).toBe("Chrono Trigger (USA)");
    expect(collPromoted.items[0]!.preferredVariantName).toBe("Chrono Trigger (USA)");
    expect(artLookups).toContain("Chrono Trigger (USA)");

    // Legacy entries whose title still carries (Proto)/(USA) are also cleaned for display
    const legacyTagged: Game = {
      id: "g-legacy-proto",
      systemId: "snes",
      title: "Star Fox 2 (USA) (Beta)",
      source: "local",
      localRomPath: "/roms/snes/sf2.sfc",
      romPath: "/roms/snes/sf2.sfc",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    const cleanedView = filterGamesCombined([legacyTagged], "snes", {
      tab: "available",
      datEntries: grouped,
    });
    expect(cleanedView.items[0]!.title).toBe("Star Fox 2");
    expect(cleanedView.items[0]!.officialName).toBe("Star Fox 2 (USA) (Beta)");

    // Resolution reports Principal / Verificada / Sem arquivo statuses per variant with full names
    const resolved = resolveGameVariantsWithStatus(
      verifiedJp,
      [verifiedJp],
      grouped,
      preferredVariants,
    );
    expect(resolved.variants).toHaveLength(3);
    const usaRow = resolved.variants.find((r) => r.variant.name === "Chrono Trigger (USA)")!;
    const jpRow = resolved.variants.find((r) => r.variant.name === "Chrono Trigger (Japan)")!;
    const betaRow = resolved.variants.find(
      (r) => r.variant.name === "Chrono Trigger (USA) (Beta)",
    )!;
    expect(usaRow.isPrincipal).toBe(true);
    expect(usaRow.status).toBe("missing");
    expect(jpRow.isPrincipal).toBe(false);
    expect(jpRow.status).toBe("verified");
    expect(betaRow.status).toBe("missing");

    // Launching a specific variant builds a launch target without mutating principal state
    const launchJp = buildLaunchGameForVariant(verifiedJp, jpRow.variant, jpRow.linkedRom);
    expect(launchJp.title).toBe("Chrono Trigger");
    expect(launchJp.officialName).toBe("Chrono Trigger (Japan)");
    expect(launchJp.localRomPath).toBe("/roms/snes/ct_jp.sfc");
    expect(launchJp.availability).toBe("available");

    const launchBeta = buildLaunchGameForVariant(verifiedJp, betaRow.variant, betaRow.linkedRom);
    expect(launchBeta.title).toBe("Chrono Trigger");
    expect(launchBeta.officialName).toBe("Chrono Trigger (USA) (Beta)");
    expect(launchBeta.availability).toBe("missing");
  });

  it("accumulates valid playtime seconds via addGamePlayTime/addPlayTimeToGames and formats concisely in pt-BR", () => {
    const baseGame: Game = {
      id: "snes-chrono",
      systemId: "snes",
      title: "Chrono Trigger",
      source: "local",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    expect(formatPlayTime(undefined)).toBe("Ainda não jogado");
    expect(formatPlayTime(0, 0)).toBe("Ainda não jogado");
    expect(formatPlayTime(0, 2)).toBe("0 min");
    expect(formatPlayTime(45)).toBe("< 1 min");
    expect(formatPlayTime(24 * 60 + 12)).toBe("24 min");
    expect(formatPlayTime(3 * 3600)).toBe("3h");
    expect(formatPlayTime(3 * 3600 + 15 * 60 + 40)).toBe("3h 15min");

    // Ignores <= 0 or NaN/Infinity deltas without mutating
    expect(addGamePlayTime(baseGame, 0)).toBe(baseGame);
    expect(addGamePlayTime(baseGame, -15)).toBe(baseGame);
    expect(addGamePlayTime(baseGame, Number.NaN)).toBe(baseGame);
    expect(addGamePlayTime(baseGame, Number.POSITIVE_INFINITY)).toBe(baseGame);

    const afterFirst = addGamePlayTime(baseGame, 90);
    expect(afterFirst.playTimeSeconds).toBe(90);
    const afterSecond = addGamePlayTime(afterFirst, 150);
    expect(afterSecond.playTimeSeconds).toBe(240);

    const updatedList = addPlayTimeToGames([baseGame], "snes-chrono", 600);
    expect(updatedList[0]?.playTimeSeconds).toBe(600);
    expect(addPlayTimeToGames([baseGame], "snes-chrono", -5)).toEqual([baseGame]);
  });

  it("syncs playTimeSeconds to cloud metadata and merges by keeping the largest value (Math.max)", () => {
    const localHigher: Game = {
      id: "gba-minish",
      systemId: "gba",
      title: "The Legend of Zelda: The Minish Cap",
      source: "drive",
      availability: "available",
      favorite: false,
      plays: 3,
      playTimeSeconds: 5400,
      lastPlayed: "2026-05-01T10:00:00.000Z",
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    const cloudLower: Game = {
      ...localHigher,
      plays: 2,
      playTimeSeconds: 1800,
      lastPlayed: "2026-04-01T10:00:00.000Z",
    };

    const sanitized = sanitizeGameForCloudSync(localHigher);
    expect(sanitized.playTimeSeconds).toBe(5400);

    const merged1 = mergeCloudLibraryMetadata([localHigher], [cloudLower]);
    expect(merged1[0]?.playTimeSeconds).toBe(5400);
    expect(merged1[0]?.plays).toBe(3);

    const cloudHigher: Game = {
      ...localHigher,
      plays: 5,
      playTimeSeconds: 11700,
      lastPlayed: "2026-06-01T10:00:00.000Z",
    };
    const merged2 = mergeCloudLibraryMetadata([localHigher], [cloudHigher]);
    expect(merged2[0]?.playTimeSeconds).toBe(11700);
    expect(merged2[0]?.plays).toBe(5);
  });
});
