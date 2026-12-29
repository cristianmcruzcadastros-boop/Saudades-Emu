import { describe, expect, it } from "vitest";

import { apply1G1R, buildDatIndexes, parseDatContent } from "@/lib/dat-parser";
import { crc32Bytes, hashRomBytes, matchRomHashAgainstDat, sha1Bytes } from "@/lib/rom-hasher";

/** Builds a minimal valid Store (method 0) ZIP archive in memory for testing. */
function makeStoredZip(fileName: string, payload: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(fileName);
  const crc = Number.parseInt(crc32Bytes(payload), 16) >>> 0;

  const lfh = new Uint8Array(30 + nameBytes.length);
  const lfhView = new DataView(lfh.buffer);
  lfhView.setUint32(0, 0x04034b50, true);
  lfhView.setUint16(4, 20, true);
  lfhView.setUint16(8, 0, true); // method 0 (stored)
  lfhView.setUint32(14, crc, true);
  lfhView.setUint32(18, payload.length, true);
  lfhView.setUint32(22, payload.length, true);
  lfhView.setUint16(26, nameBytes.length, true);
  lfh.set(nameBytes, 30);

  const cdh = new Uint8Array(46 + nameBytes.length);
  const cdhView = new DataView(cdh.buffer);
  cdhView.setUint32(0, 0x02014b50, true);
  cdhView.setUint16(4, 20, true);
  cdhView.setUint16(6, 20, true);
  cdhView.setUint16(10, 0, true);
  cdhView.setUint32(16, crc, true);
  cdhView.setUint32(20, payload.length, true);
  cdhView.setUint32(24, payload.length, true);
  cdhView.setUint16(28, nameBytes.length, true);
  cdhView.setUint32(42, 0, true); // local header offset
  cdh.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, 1, true);
  eocdView.setUint16(10, 1, true);
  eocdView.setUint32(12, cdh.length, true);
  eocdView.setUint32(16, lfh.length + payload.length, true);

  const out = new Uint8Array(lfh.length + payload.length + cdh.length + eocd.length);
  out.set(lfh, 0);
  out.set(payload, lfh.length);
  out.set(cdh, lfh.length + payload.length);
  out.set(eocd, lfh.length + payload.length + cdh.length);
  return out;
}

describe("rom-hasher", () => {
  it("computes standard CRC32 and SHA-1 digests", async () => {
    const data = new TextEncoder().encode("123456789");
    expect(crc32Bytes(data)).toBe("cbf43926");
    expect(await sha1Bytes(data)).toBe("f7c3bc1d808e04732adf679965ccc34ca7ae3441");
  });

  it("extracts inner ROM from .zip, strips 16-byte iNES header for NES, and matches DAT", async () => {
    const prgChr = new TextEncoder().encode("PURE_NES_PRG_CHR_PAYLOAD");
    const header = new Uint8Array(16);
    header.set([0x4e, 0x45, 0x53, 0x1a, 2, 1, 0, 0], 0); // NES\x1a
    const inesRom = new Uint8Array(16 + prgChr.length);
    inesRom.set(header, 0);
    inesRom.set(prgChr, 16);

    const zipBytes = makeStoredZip("Mega Man 2 (USA).nes", inesRom);
    const hashed = await hashRomBytes(zipBytes, "Mega Man 2 (USA).zip", "nes");

    const expectedCrc = crc32Bytes(prgChr);
    const expectedSha1 = await sha1Bytes(prgChr);
    expect(hashed.primary.headerlessCrc32).toBe(expectedCrc);
    expect(hashed.primary.headerlessSha1).toBe(expectedSha1);

    const dat = parseDatContent(`<datafile>
      <game name="Mega Man 2 (USA)">
        <rom name="Mega Man 2 (USA).nes" size="${prgChr.length}" crc="${expectedCrc}" sha1="${expectedSha1}" />
      </game>
    </datafile>`);
    const indexes = buildDatIndexes(dat.entries);

    const verifiedMatch = matchRomHashAgainstDat(hashed, indexes, "Mega Man 2 (USA).zip");
    expect(verifiedMatch.matched).toBe(true);
    if (verifiedMatch.matched) {
      expect(verifiedMatch.entry.name).toBe("Mega Man 2 (USA)");
    }

    // Modified ROM (hack / translation) should NOT match the official DAT
    const hackRom = new TextEncoder().encode("PT_BR_TRANSLATED_HACK_ROM");
    const hackHash = await hashRomBytes(hackRom, "Mega Man 2 (PT-BR).nes", "nes");
    const hackMatch = matchRomHashAgainstDat(hackHash, indexes, "Mega Man 2 (PT-BR).nes");
    expect(hackMatch.matched).toBe(false);
  });

  it("verifies a secondary regional variant stored inside a 1G1R entry's variants[]", async () => {
    const jpRom = new TextEncoder().encode("CHRONO_TRIGGER_JAPAN_ROM");
    const jpCrc = crc32Bytes(jpRom);
    const jpSha1 = await sha1Bytes(jpRom);

    const usaRom = new TextEncoder().encode("CHRONO_TRIGGER_USA_ROM");
    const usaCrc = crc32Bytes(usaRom);
    const usaSha1 = await sha1Bytes(usaRom);

    const parsed = parseDatContent(`<datafile>
      <game name="Chrono Trigger (Japan)"><rom name="ct_jp.sfc" size="${jpRom.length}" crc="${jpCrc}" sha1="${jpSha1}"/></game>
      <game name="Chrono Trigger (USA)"><rom name="ct_usa.sfc" size="${usaRom.length}" crc="${usaCrc}" sha1="${usaSha1}"/></game>
    </datafile>`);

    const grouped = apply1G1R(parsed.entries);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.name).toBe("Chrono Trigger (USA)");

    const indexes = buildDatIndexes(grouped);
    const hashedJp = await hashRomBytes(jpRom, "ct_jp.sfc", "snes");
    const match = matchRomHashAgainstDat(hashedJp, indexes, "ct_jp.sfc");

    expect(match.matched).toBe(true);
    if (match.matched) {
      expect(match.entry.name).toBe("Chrono Trigger (USA)");
      expect(match.matchedVariant.name).toBe("Chrono Trigger (Japan)");
      expect(match.crc32).toBe(jpCrc);
    }
  });
});
