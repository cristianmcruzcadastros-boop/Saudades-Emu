import { describe, expect, it } from "vitest";

import {
  mergeCloudPreferencesPayload,
  sanitizePreferencesForCloudSync,
} from "@/lib/cloud-preferences";
import { mergeCloudLibraryMetadata, sanitizeGameForCloudSync, type Game } from "@/lib/library-core";
import {
  DEFAULT_SPEEDRUN_HOTKEYS,
  appendSpeedrunRunToData,
  evaluateSplitDelta,
  exportSpeedrunCategoryToJson,
  exportSpeedrunCategoryToLss,
  formatSpeedrunDelta,
  formatSpeedrunTime,
  importSpeedrunCategoryFromJson,
  importSpeedrunCategoryFromLss,
  isReservedPauseGamepadCombo,
  matchesGamepadHotkey,
  mergeGameSpeedrunData,
  recordCompletedSpeedrun,
  resetSpeedrunCategoryAttempts,
  sanitizeSpeedrunSettingsConfig,
  type SpeedrunCategory,
  type SpeedrunRunRecord,
} from "@/lib/speedrun";

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "game-smw",
    systemId: "snes",
    title: "Super Mario World",
    favorite: false,
    plays: 1,
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("speedrun pure rules, parsers, and cloud sync", () => {
  it("formats times and ahead/behind deltas with centisecond precision", () => {
    expect(formatSpeedrunTime(0)).toBe("00:00.00");
    expect(formatSpeedrunTime(65_432)).toBe("01:05.43");
    expect(formatSpeedrunTime(3_723_890)).toBe("1:02:03.89");

    expect(formatSpeedrunDelta(-840)).toBe("-0.84");
    expect(formatSpeedrunDelta(1_200)).toBe("+1.20");
    expect(formatSpeedrunDelta(72_500)).toBe("+1:12.50");
  });

  it("evaluates ahead, behind, and gold splits accurately", () => {
    const category: SpeedrunCategory = {
      id: "cat-any",
      name: "Any%",
      splits: ["Yoshi's Island", "Donut Plains", "Bowser"],
      pbTotalMs: 30_000,
      pbSplitsMs: [10_000, 20_000, 30_000],
      bestSegmentsMs: [9_500, 9_500, 9_500],
      attempts: 3,
      completedRuns: 1,
    };

    // Split 0: 9,000ms -> ahead by 1s AND gold segment (< 9,500)
    const s0 = evaluateSplitDelta({
      splitIndex: 0,
      currentCumulativeMs: 9_000,
      previousSplitMs: null,
      category,
    });
    expect(s0.status).toBe("gold");
    expect(s0.isGold).toBe(true);
    expect(s0.deltaMs).toBe(-1_000);

    // Split 1: cumulative 19,200ms (seg 10,200ms > best 9,500) -> ahead, not gold
    const s1 = evaluateSplitDelta({
      splitIndex: 1,
      currentCumulativeMs: 19_200,
      previousSplitMs: 9_000,
      category,
    });
    expect(s1.isGold).toBe(false);
    expect(s1.status).toBe("ahead");
    expect(s1.deltaMs).toBe(-800);

    // Split 2: cumulative 31,500ms (seg 12,300ms > best 9,500) -> behind
    const s2 = evaluateSplitDelta({
      splitIndex: 2,
      currentCumulativeMs: 31_500,
      previousSplitMs: 19_200,
      category,
    });
    expect(s2.isGold).toBe(false);
    expect(s2.status).toBe("behind");
    expect(s2.deltaMs).toBe(1_500);
  });

  it("updates PB and Best Segments only when run is valid", () => {
    const baseCat: SpeedrunCategory = {
      id: "cat-any",
      name: "Any%",
      splits: ["Fase 1", "Chefe"],
      pbTotalMs: 25_000,
      pbSplitsMs: [12_000, 25_000],
      bestSegmentsMs: [11_000, 12_000],
      attempts: 2,
      completedRuns: 1,
    };

    const invalidatedRigorousRun: SpeedrunRunRecord = {
      id: "run-bad",
      categoryId: "cat-any",
      categoryName: "Any%",
      mode: "rigorous",
      valid: false,
      invalidationReason: "Tentativa de Load State",
      totalMs: 15_000,
      splitsMs: [7_000, 15_000],
      date: 1000,
    };

    const afterInvalid = recordCompletedSpeedrun(baseCat, invalidatedRigorousRun);
    expect(afterInvalid.pbTotalMs).toBe(25_000);
    expect(afterInvalid.bestSegmentsMs).toEqual([11_000, 12_000]);
    expect(afterInvalid.completedRuns).toBe(1);

    const validFasterRun: SpeedrunRunRecord = {
      id: "run-good",
      categoryId: "cat-any",
      categoryName: "Any%",
      mode: "rigorous",
      valid: true,
      totalMs: 22_000,
      splitsMs: [10_500, 22_000],
      date: 2000,
    };

    const afterValid = recordCompletedSpeedrun(baseCat, validFasterRun);
    expect(afterValid.pbTotalMs).toBe(22_000);
    expect(afterValid.pbSplitsMs).toEqual([10_500, 22_000]);
    expect(afterValid.bestSegmentsMs).toEqual([10_500, 11_500]);
    expect(afterValid.completedRuns).toBe(2);

    const appended = appendSpeedrunRunToData(
      { mode: "rigorous", categories: [baseCat], activeCategoryId: baseCat.id },
      invalidatedRigorousRun,
    );
    // Invalid run is still logged in history for transparency, without overwriting PB.
    expect(appended.history?.[0]?.valid).toBe(false);
    expect(appended.categories[0]?.pbTotalMs).toBe(25_000);
  });

  it("exports and imports .lss XML safely while blocking XXE/DOCTYPE/script payloads", () => {
    const category: SpeedrunCategory = {
      id: "cat-100",
      name: "100% <All Stages>",
      splits: ["World 1 & Start", "World 2", "Final Boss"],
      pbTotalMs: 92_340,
      pbSplitsMs: [21_100, 55_200, 92_340],
      bestSegmentsMs: [20_000, 33_000, 35_000],
      attempts: 12,
      completedRuns: 3,
    };

    const xml = exportSpeedrunCategoryToLss(category, "Super Mario World");
    expect(xml).toContain("<GameName>Super Mario World</GameName>");
    expect(xml).toContain("&lt;All Stages&gt;");
    expect(xml).toContain("World 1 &amp; Start");

    const imported = importSpeedrunCategoryFromLss(xml, () => "cat-imported");
    expect(imported.id).toBe("cat-imported");
    expect(imported.name).toBe("100% <All Stages>");
    expect(imported.splits).toEqual(["World 1 & Start", "World 2", "Final Boss"]);
    expect(imported.pbTotalMs).toBe(92_340);
    expect(imported.pbSplitsMs).toEqual([21_100, 55_200, 92_340]);
    expect(imported.bestSegmentsMs).toEqual([20_000, 33_000, 35_000]);
    expect(imported.attempts).toBe(12);

    const xxePayload = `<?xml version="1.0"?>
<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<Run><CategoryName>&xxe;</CategoryName><Segments><Segment><Name>A</Name></Segment></Segments></Run>`;
    expect(() => importSpeedrunCategoryFromLss(xxePayload)).toThrow(/não permitidas/i);

    const scriptPayload = `<Run><CategoryName>Any%</CategoryName><Segments><Segment><Name><script>alert(1)</script></Name></Segment></Segments></Run>`;
    expect(() => importSpeedrunCategoryFromLss(scriptPayload)).toThrow(/não permitidas/i);
  });

  it("exports and imports JSON splits cleanly", () => {
    const cat: SpeedrunCategory = {
      id: "cat-any",
      name: "Any%",
      splits: ["Intro", "Castle"],
      pbTotalMs: 40_000,
      pbSplitsMs: [15_000, 40_000],
      attempts: 4,
      completedRuns: 1,
    };
    const json = exportSpeedrunCategoryToJson(cat, "Castlevania");
    const parsed = importSpeedrunCategoryFromJson(json, () => "cat-json");
    expect(parsed.id).toBe("cat-json");
    expect(parsed.name).toBe("Any%");
    expect(parsed.splits).toEqual(["Intro", "Castle"]);
    expect(parsed.pbTotalMs).toBe(40_000);
  });

  it("protects Select+Start and Guide from being hijacked as speedrun gamepad hotkeys", () => {
    expect(isReservedPauseGamepadCombo(["btn:8", "btn:9"])).toBe(true);
    expect(isReservedPauseGamepadCombo(["btn:16"])).toBe(true);
    expect(isReservedPauseGamepadCombo(["btn:11"])).toBe(false);

    const held = new Set<string>(["btn:8", "btn:9", "btn:11"]);
    expect(matchesGamepadHotkey(held, ["btn:8", "btn:9"])).toBe(false);
    expect(matchesGamepadHotkey(held, ["btn:11"])).toBe(true);
  });

  it("merges speedrun PB (min valid), best segments (min), attempts (max), and speedrunConfig across cloud devices", () => {
    const localGame = makeGame({
      speedrun: {
        mode: "rigorous",
        activeCategoryId: "cat-any",
        categories: [
          {
            id: "cat-any",
            name: "Any%",
            splits: ["Stage 1", "Boss"],
            pbTotalMs: 50_000,
            pbSplitsMs: [20_000, 50_000],
            bestSegmentsMs: [18_000, 29_000],
            attempts: 5,
            completedRuns: 2,
          },
        ],
        history: [
          {
            id: "r1",
            categoryId: "cat-any",
            categoryName: "Any%",
            mode: "rigorous",
            valid: true,
            totalMs: 50_000,
            splitsMs: [20_000, 50_000],
            date: 1000,
          },
        ],
      },
    });

    const cloudGame = makeGame({
      speedrun: {
        mode: "rigorous",
        activeCategoryId: "cat-any",
        categories: [
          {
            id: "cat-any",
            name: "Any%",
            splits: ["Stage 1", "Boss"],
            pbTotalMs: 44_000,
            pbSplitsMs: [19_000, 44_000],
            bestSegmentsMs: [19_000, 25_000],
            attempts: 9,
            completedRuns: 4,
          },
        ],
        history: [
          {
            id: "r2",
            categoryId: "cat-any",
            categoryName: "Any%",
            mode: "rigorous",
            valid: true,
            totalMs: 44_000,
            splitsMs: [19_000, 44_000],
            date: 2000,
          },
        ],
      },
    });

    const sanitized = sanitizeGameForCloudSync(localGame);
    expect(sanitized.speedrun?.categories[0]?.pbTotalMs).toBe(50_000);

    const directMerge = mergeGameSpeedrunData(localGame.speedrun, cloudGame.speedrun);
    expect(directMerge?.categories[0]?.pbTotalMs).toBe(44_000);
    expect(directMerge?.categories[0]?.bestSegmentsMs).toEqual([18_000, 25_000]);
    expect(directMerge?.categories[0]?.attempts).toBe(9);
    expect(directMerge?.history?.map((h) => h.id)).toEqual(["r2", "r1"]);

    const cloudMergedGames = mergeCloudLibraryMetadata([localGame], [cloudGame]);
    expect(cloudMergedGames[0]?.speedrun?.categories[0]?.pbTotalMs).toBe(44_000);

    const prefsSanitized = sanitizePreferencesForCloudSync({
      updatedAt: "2026-06-01T10:00:00.000Z",
      favoriteSystemIds: [],
      recentSystemIds: [],
      settings: {
        speedrunConfig: {
          hudLayout: "floating",
          hotkeys: {
            splitOrStart: { keyboardCode: "KeyK", gamepadTokens: ["btn:10"] },
          },
        },
      },
    });
    expect(prefsSanitized.speedrunConfig?.hudLayout).toBe("floating");
    expect(prefsSanitized.speedrunConfig?.hotkeys.splitOrStart.keyboardCode).toBe("KeyK");

    const mergedPrefs = mergeCloudPreferencesPayload(
      {
        updatedAt: "2026-01-01T00:00:00.000Z",
        favoriteSystemIds: [],
        recentSystemIds: [],
        settings: {} as Record<string, unknown>,
      },
      prefsSanitized,
    );
    expect(mergedPrefs.changed).toBe(true);
    expect((mergedPrefs.settings["speedrunConfig"] as { hudLayout: string }).hudLayout).toBe(
      "floating",
    );
  });

  it("resets attempts without erasing PB/splits, syncs attemptsResetAt across devices, and sanitizes finish hotkey", () => {
    const baseCategory: SpeedrunCategory = {
      id: "cat-any",
      name: "Any%",
      splits: ["Stage 1", "Boss"],
      pbTotalMs: 42_000,
      pbSplitsMs: [18_000, 42_000],
      bestSegmentsMs: [17_500, 23_000],
      attempts: 14,
      completedRuns: 3,
    };

    const localData = resetSpeedrunCategoryAttempts(
      { mode: "rigorous", activeCategoryId: "cat-any", categories: [baseCategory] },
      "cat-any",
      5_000,
    );
    const resetLocal = localData.categories[0]!;
    expect(resetLocal.attempts).toBe(0);
    expect(resetLocal.attemptsResetAt).toBe(5_000);
    expect(resetLocal.pbTotalMs).toBe(42_000);
    expect(resetLocal.pbSplitsMs).toEqual([18_000, 42_000]);
    expect(resetLocal.bestSegmentsMs).toEqual([17_500, 23_000]);
    expect(resetLocal.splits).toEqual(["Stage 1", "Boss"]);
    expect(resetLocal.completedRuns).toBe(3);

    // Cloud has older reset timestamp (or none) with higher attempts -> local reset wins cleanly
    const mergedAfterReset = mergeGameSpeedrunData(localData, {
      mode: "rigorous",
      activeCategoryId: "cat-any",
      categories: [baseCategory],
    });
    expect(mergedAfterReset?.categories[0]?.attempts).toBe(0);
    expect(mergedAfterReset?.categories[0]?.attemptsResetAt).toBe(5_000);

    // If cloud later resets again and adds 2 attempts (attemptsResetAt = 9_000), newer reset wins
    const mergedNewerReset = mergeGameSpeedrunData(localData, {
      mode: "rigorous",
      activeCategoryId: "cat-any",
      categories: [{ ...baseCategory, attempts: 2, attemptsResetAt: 9_000 }],
    });
    expect(mergedNewerReset?.categories[0]?.attempts).toBe(2);
    expect(mergedNewerReset?.categories[0]?.attemptsResetAt).toBe(9_000);

    // Default splitOrStart is F6 (never Space, reserved for Turbo)
    expect(DEFAULT_SPEEDRUN_HOTKEYS.splitOrStart.keyboardCode).toBe("F6");

    // Finish hotkey sanitization preserves valid binding and strips reserved Select+Start
    const sanitizedCfg = sanitizeSpeedrunSettingsConfig({
      hudLayout: "dock",
      hotkeys: {
        ...DEFAULT_SPEEDRUN_HOTKEYS,
        finish: { keyboardCode: "F10", gamepadTokens: ["btn:8", "btn:9"] },
      },
    });
    expect(sanitizedCfg.hotkeys.finish.keyboardCode).toBe("F10");
    expect(sanitizedCfg.hotkeys.finish.gamepadTokens).toEqual([]);
  });
});
