import { describe, expect, it } from "vitest";

import { getDatSource } from "@/data/dat-sources";
import { SYSTEMS } from "@/data/systems";
import {
  apply1G1R,
  buildDatIndexes,
  cleanGameDisplayTitle,
  getDatEntryGroupKey,
  inferRegionAndRevision,
  parseDatContent,
  promoteVariantOnDatEntry,
} from "@/lib/dat-parser";

describe("dat-parser", () => {
  it("maps every console in SYSTEMS to an official DAT source", () => {
    for (const sys of SYSTEMS) {
      const spec = getDatSource(sys.id);
      expect(spec, `Missing DAT source mapping for ${sys.id}`).toBeDefined();
      expect(spec!.catalogName.length).toBeGreaterThan(2);
    }
  });

  it("parses standard Dat-o-Matic Logiqx XML with crc, md5, sha1, size, region, and revision", () => {
    const xml = `<?xml version="1.0"?>
<datafile>
  <header>
    <name>Nintendo - Super Nintendo Entertainment System</name>
    <description>Nintendo - Super Nintendo Entertainment System</description>
    <version>2026-01-15</version>
  </header>
  <game name="Super Mario World (USA) (Rev 1)">
    <description>Super Mario World (USA) (Rev 1)</description>
    <rom name="Super Mario World (USA) (Rev 1).sfc" size="524288" crc="b19ed489" md5="cdd3c8c37322978ca8669b34bc89c804" sha1="6b47bb75d16514b6a476aa0c73a683a2a4c18765" status="verified"/>
  </game>
  <machine name="mslug">
    <description>Metal Slug - Super Vehicle-001 (NGM-2010)</description>
    <year>1996</year>
    <manufacturer>Nazca</manufacturer>
    <rom name="201-p1.p1" size="2097152" crc="08d8daa5" sha1="1111111111111111111111111111111111111111"/>
    <rom name="201-s1.s1" size="131072" crc="2f55958d" sha1="2222222222222222222222222222222222222222"/>
  </machine>
</datafile>`;

    const parsed = parseDatContent(xml);
    expect(parsed.format).toBe("xml");
    expect(parsed.header.name).toBe("Nintendo - Super Nintendo Entertainment System");
    expect(parsed.header.version).toBe("2026-01-15");
    expect(parsed.entries).toHaveLength(2);

    const smw = parsed.entries[0]!;
    expect(smw.name).toBe("Super Mario World (USA) (Rev 1)");
    expect(smw.romName).toBe("Super Mario World (USA) (Rev 1).sfc");
    expect(smw.size).toBe(524288);
    expect(smw.crc32).toBe("b19ed489");
    expect(smw.md5).toBe("cdd3c8c37322978ca8669b34bc89c804");
    expect(smw.sha1).toBe("6b47bb75d16514b6a476aa0c73a683a2a4c18765");
    expect(smw.region).toBe("USA");
    expect(smw.revision).toBe("Rev 1");
    expect(smw.baseTitle).toBe("Super Mario World");

    const mslug = parsed.entries[1]!;
    expect(mslug.name).toBe("mslug");
    expect(mslug.year).toBe("1996");
    expect(mslug.roms).toHaveLength(2);
    const indexes = buildDatIndexes(parsed.entries);
    expect(indexes.byCrc32.get("2f55958d")?.[0]?.name).toBe("mslug");
  });

  it("parses ClrMamePro text DAT format used by libretro-database", () => {
    const clr = `clrmamepro (
  name "Sega - Mega Drive - Genesis"
  version "2026-02-01"
)
game (
  name "Phantasy Star (Brazil)"
  description "Phantasy Star (Brazil)"
  rom ( name "Phantasy Star (Brazil).md" size 524288 crc 0735B99A md5 0123456789ABCDEF0123456789ABCDEF sha1 ABCDEF0123456789ABCDEF0123456789ABCDEF01 )
)`;
    const parsed = parseDatContent(clr);
    expect(parsed.format).toBe("clrmamepro");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]!.crc32).toBe("0735b99a");
    expect(parsed.entries[0]!.region).toBe("Brazil");
    expect(parsed.entries[0]!.size).toBe(524288);
  });

  it("infers region, revision, and applies 1G1R prioritizing Brazil > USA > World > Japan", () => {
    expect(inferRegionAndRevision("Sonic 2 (USA, Europe) (Rev A)")).toMatchObject({
      regions: ["USA", "Europe"],
      revision: "Rev A",
      baseTitle: "Sonic 2",
      isDemoOrBeta: false,
    });
    expect(inferRegionAndRevision("Star Fox 2 (USA) (Beta)")).toMatchObject({
      isDemoOrBeta: true,
    });

    const parsed = parseDatContent(`<datafile>
      <game name="Turma da Monica (Japan)"><rom name="tm_jp.sms" crc="11111111"/></game>
      <game name="Turma da Monica (USA) (Beta)"><rom name="tm_beta.sms" crc="22222222"/></game>
      <game name="Turma da Monica (USA)"><rom name="tm_usa.sms" crc="33333333"/></game>
      <game name="Turma da Monica (Brazil)"><rom name="tm_br.sms" crc="44444444"/></game>
    </datafile>`);

    const grouped = apply1G1R(parsed.entries);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.name).toBe("Turma da Monica (Brazil)");
  });

  it("extracts multiple regions and structured releaseTypes (Proto, Beta, Demo, Preview, Unl, Retail)", () => {
    expect(inferRegionAndRevision("Streets of Rage 2 (Japan, USA)")).toMatchObject({
      regions: ["Japan", "USA"],
      releaseTypes: ["Retail"],
      isDemoOrBeta: false,
    });
    expect(inferRegionAndRevision("Asterix and the Great Rescue (Spain)")).toMatchObject({
      regions: ["Other"],
      releaseTypes: ["Retail"],
    });
    expect(inferRegionAndRevision("Sonic Crackers (Japan) (Proto 1)")).toMatchObject({
      regions: ["Japan"],
      releaseTypes: ["Proto"],
      isDemoOrBeta: true,
    });
    expect(inferRegionAndRevision("Comix Zone (USA) (Beta)")).toMatchObject({
      regions: ["USA"],
      releaseTypes: ["Beta"],
      isDemoOrBeta: true,
    });
    expect(inferRegionAndRevision("Earthworm Jim (Europe) (Preview)")).toMatchObject({
      regions: ["Europe"],
      releaseTypes: ["Demo"],
      isDemoOrBeta: true,
    });
    expect(inferRegionAndRevision("Kiosk Demo Disc (USA) (Sample)")).toMatchObject({
      regions: ["USA"],
      releaseTypes: ["Demo"],
      isDemoOrBeta: true,
    });
    expect(inferRegionAndRevision("Somari (Asia) (Unl)")).toMatchObject({
      regions: ["Asia"],
      releaseTypes: ["Unl"],
      isDemoOrBeta: true,
    });

    const parsed = parseDatContent(`<datafile>
      <game name="Pier Solar (World) (Aftermarket)"><rom name="piersolar.md" crc="aaaaaaaa"/></game>
      <game name="Top Gear (USA, Europe)"><rom name="topgear.sfc" crc="bbbbbbbb"/></game>
    </datafile>`);
    expect(parsed.entries[0]!.regions).toEqual(["World"]);
    expect(parsed.entries[0]!.releaseTypes).toEqual(["Unl"]);
    expect(parsed.entries[1]!.regions).toEqual(["USA", "Europe"]);
    expect(parsed.entries[1]!.releaseTypes).toEqual(["Retail"]);
  });

  it("extracts Arcade/MAME flags (cloneof, isbios, isdevice) without marking romof=neogeo parents as clones", () => {
    const parsed = parseDatContent(`<datafile>
      <machine name="neogeo" isbios="yes">
        <description>Neo Geo BIOS</description>
        <rom name="sp-s2.sp1" crc="9036d879"/>
      </machine>
      <machine name="mslug" romof="neogeo" sourcefile="neogeo/neogeo.cpp">
        <description>Metal Slug - Super Vehicle-001 (NGM-2010)</description>
        <rom name="201-p1.p1" crc="08d8daa5"/>
      </machine>
      <machine name="kof98" romof="neogeo" sourcefile="neogeo/neogeo.cpp">
        <description>The King of Fighters '98 (NGM-2420)</description>
        <rom name="242-p1.p1" crc="11112222"/>
      </machine>
      <machine name="sf2ceua" cloneof="sf2ce" romof="sf2ce">
        <description>Street Fighter II': Champion Edition (USA 920313)</description>
        <rom name="sf2ceua.21" crc="33334444"/>
      </machine>
      <machine name="ym2610" isdevice="yes" runnable="no">
        <description>Yamaha YM2610 OPNB</description>
      </machine>
    </datafile>`);

    const [bios, mslug, kof98, sfClone, dev] = parsed.entries;
    expect(bios!.isBios).toBe(true);
    expect(bios!.isClone).toBe(false);
    expect(mslug!.isClone).toBe(false);
    expect(kof98!.isClone).toBe(false);
    expect(sfClone!.isClone).toBe(true);
    expect(sfClone!.cloneOf).toBe("sf2ce");
    expect(dev!.isDevice).toBe(true);

    // 1G1R keeps distinct Arcade parent entries separate
    const grouped = apply1G1R([mslug!, kof98!]);
    expect(grouped).toHaveLength(2);
  });

  it("groups variants[] per game (including cloneOf & exclusives) and allows promoting a secondary variant", () => {
    const parsed = parseDatContent(`<datafile>
      <game name="Chrono Trigger (Japan)"><rom name="ct_jp.sfc" crc="11111111" sha1="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"/></game>
      <game name="Chrono Trigger (USA) (Beta)"><rom name="ct_beta.sfc" crc="22222222" sha1="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"/></game>
      <game name="Chrono Trigger (USA)"><rom name="ct_usa.sfc" crc="33333333" sha1="cccccccccccccccccccccccccccccccccccccccc"/></game>
      <game name="Bahamut Lagoon (Japan)"><rom name="bl_jp.sfc" crc="44444444" sha1="dddddddddddddddddddddddddddddddddddddddd"/></game>
      <machine name="sf2ce"><description>Street Fighter II': Champion Edition (World)</description><rom name="sf2ce.21" crc="55555555"/></machine>
      <machine name="sf2ceua" cloneof="sf2ce"><description>Street Fighter II': Champion Edition (USA)</description><rom name="sf2ceua.21" crc="66666666"/></machine>
    </datafile>`);

    const grouped = apply1G1R(parsed.entries);
    expect(grouped).toHaveLength(3);

    const ct = grouped.find((e) => e.baseTitle === "Chrono Trigger")!;
    expect(ct.baseTitle).toBe("Chrono Trigger");
    expect(ct.name).toBe("Chrono Trigger (USA)");
    expect(ct.variants?.map((v) => v.name)).toEqual([
      "Chrono Trigger (USA)",
      "Chrono Trigger (Japan)",
      "Chrono Trigger (USA) (Beta)",
    ]);
    expect(getDatEntryGroupKey(ct)).toBe("title:chrono trigger");

    expect(cleanGameDisplayTitle("Super Mario World (USA) (En,Fr,De) (Rev 1) [!]")).toBe(
      "Super Mario World",
    );
    expect(cleanGameDisplayTitle("Sonic the Hedgehog 2 (World) (Proto)")).toBe(
      "Sonic the Hedgehog 2",
    );

    // Japan-only exclusive still becomes principal of its own 1-variant group
    const bl = grouped.find((e) => e.baseTitle === "Bahamut Lagoon")!;
    expect(bl.name).toBe("Bahamut Lagoon (Japan)");
    expect(bl.variants).toHaveLength(1);

    // Arcade parent + cloneOf group together cleanly
    const sf = grouped.find((e) => e.name === "sf2ce" || e.name === "sf2ceua")!;
    expect(sf.variants?.map((v) => v.name).sort()).toEqual(["sf2ce", "sf2ceua"]);
    expect(getDatEntryGroupKey(sf)).toBe("clone:sf2ce");

    // Idempotent second pass preserves all variants
    expect(apply1G1R(grouped)[0]!.variants).toHaveLength(3);

    // Promoting secondary variant switches principal fields while retaining clean baseTitle & full variants[]
    const promoted = promoteVariantOnDatEntry(ct, "Chrono Trigger (Japan)");
    expect(promoted.baseTitle).toBe("Chrono Trigger");
    expect(promoted.name).toBe("Chrono Trigger (Japan)");
    expect(promoted.crc32).toBe("11111111");
    expect(promoted.variants).toHaveLength(3);
  });
});
