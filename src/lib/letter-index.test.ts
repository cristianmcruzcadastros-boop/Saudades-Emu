import { describe, expect, it } from "vitest";

import {
  LETTER_BUCKETS,
  buildLetterIndex,
  getInitialLetterBucket,
  normalizeForLetterSearch,
  resolveTypeAheadJump,
  stepAvailableLetterBucket,
} from "@/lib/letter-index";

describe("letter-index pure utilities", () => {
  it("normalizes accents via NFD and maps digits/symbols to #", () => {
    expect(normalizeForLetterSearch("  Águia de Fogo")).toBe("AGUIA DE FOGO");
    expect(getInitialLetterBucket("Águia de Fogo")).toBe("A");
    expect(getInitialLetterBucket("éclair")).toBe("E");
    expect(getInitialLetterBucket("chronicles")).toBe("C");
    expect(getInitialLetterBucket("7th Saga")).toBe("#");
    expect(getInitialLetterBucket("007 GoldenEye")).toBe("#");
    expect(getInitialLetterBucket(".hack//Infection")).toBe("#");
    expect(getInitialLetterBucket("'96 KOF")).toBe("#");
    expect(getInitialLetterBucket("")).toBe("#");
  });

  it("builds filtered index with firstIndex and counts for # and A-Z", () => {
    const games = [
      { title: "007 Nightfire" },
      { title: "7th Saga" },
      { title: "ActRaiser" },
      { title: "Águia Dourada" },
      { title: "F-Zero" },
      { title: "Mario Kart" },
      { title: "Metroid" },
    ];

    const summary = buildLetterIndex(games);
    expect(LETTER_BUCKETS).toHaveLength(27);
    expect(summary.availableBuckets).toEqual(["#", "A", "F", "M"]);
    expect(summary.buckets["#"]).toEqual({ bucket: "#", firstIndex: 0, count: 2 });
    expect(summary.buckets["A"]).toEqual({ bucket: "A", firstIndex: 2, count: 2 });
    expect(summary.buckets["F"]).toEqual({ bucket: "F", firstIndex: 4, count: 1 });
    expect(summary.buckets["M"]).toEqual({ bucket: "M", firstIndex: 5, count: 2 });
    expect(summary.buckets["Z"]).toEqual({ bucket: "Z", firstIndex: -1, count: 0 });
  });

  it("cycles across available buckets in order with wrap-around", () => {
    const available = ["#", "A", "F", "M"] as const;
    expect(stepAvailableLetterBucket(available, "A", 1)).toBe("F");
    expect(stepAvailableLetterBucket(available, "M", 1)).toBe("#");
    expect(stepAvailableLetterBucket(available, "#", -1)).toBe("M");
    expect(stepAvailableLetterBucket([], "A", 1)).toBeNull();
  });

  it("supports ~700 ms buffered type-ahead, fallback to last letter, and digit fallback to #", () => {
    const games = [
      { title: "007 GoldenEye" },
      { title: "1942" },
      { title: "Chrono Trigger" },
      { title: "F-Zero" },
      { title: "Mega Man X" },
      { title: "Mario Kart" },
      { title: "Mario Paint" },
      { title: "Zelda" },
    ];

    // 1. Single letter "M" jumps to first M game ("Mega Man X")
    const r1 = resolveTypeAheadJump({
      items: games,
      key: "m",
      buffer: "",
      lastTypedAt: 0,
      now: 1000,
    });
    expect(r1).toEqual({ matchedIndex: 4, buffer: "M", badge: "M", timestamp: 1000 });

    // 2. Rapid "A" -> "MA" refines to "Mario Kart"
    const r2 = resolveTypeAheadJump({
      items: games,
      key: "a",
      buffer: r1!.buffer,
      lastTypedAt: r1!.timestamp,
      now: 1200,
    });
    expect(r2).toEqual({ matchedIndex: 5, buffer: "MA", badge: "MA", timestamp: 1200 });

    // 3. Rapid "R" -> "MAR" stays on "Mario Kart"
    const r3 = resolveTypeAheadJump({
      items: games,
      key: "r",
      buffer: r2!.buffer,
      lastTypedAt: r2!.timestamp,
      now: 1450,
    });
    expect(r3).toEqual({ matchedIndex: 5, buffer: "MAR", badge: "MAR", timestamp: 1450 });

    // 4. Rapid "Z" ("MARZ" has no match) -> falls back to isolated "Z" -> "Zelda"
    const r4 = resolveTypeAheadJump({
      items: games,
      key: "z",
      buffer: r3!.buffer,
      lastTypedAt: r3!.timestamp,
      now: 1650,
    });
    expect(r4).toEqual({ matchedIndex: 7, buffer: "Z", badge: "Z", timestamp: 1650 });

    // 5. After > 700 ms timeout, buffer resets so "F" matches "F-Zero"
    const r5 = resolveTypeAheadJump({
      items: games,
      key: "f",
      buffer: r4!.buffer,
      lastTypedAt: r4!.timestamp,
      now: 2500,
    });
    expect(r5).toEqual({ matchedIndex: 3, buffer: "F", badge: "F", timestamp: 2500 });

    // 6. Digit "1" matches "1942" directly; digit "9" without exact match falls back to "#" ("007 GoldenEye")
    const d1 = resolveTypeAheadJump({
      items: games,
      key: "1",
      buffer: "",
      lastTypedAt: 0,
      now: 3000,
    });
    expect(d1).toEqual({ matchedIndex: 1, buffer: "1", badge: "1", timestamp: 3000 });

    const d9 = resolveTypeAheadJump({
      items: games,
      key: "9",
      buffer: "",
      lastTypedAt: 0,
      now: 4000,
    });
    expect(d9).toEqual({ matchedIndex: 0, buffer: "#", badge: "#", timestamp: 4000 });
  });
});
