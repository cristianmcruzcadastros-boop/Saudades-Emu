import { describe, expect, it } from "vitest";

import {
  buildInfiniteCarouselSlots,
  computeCenteredScrollLeft,
  computeConsoleCarouselLayout,
  computeHalfTrackSidePadding,
  computeVisualCenteredScrollLeft,
  findCenteredCardIndex,
  formatLogicalCounter,
  getCanonicalSlotIndex,
  isOutsideCanonicalBlock,
  resolveShortestInfiniteSlot,
} from "@/lib/carousel-layout";

describe("Home fluid carousel geometry & infinite loop", () => {
  it("computes dynamic half-track side padding based on actual track and active card widths", () => {
    expect(computeHalfTrackSidePadding(390, 184)).toBe(103);
    expect(computeHalfTrackSidePadding(1920, 410)).toBe(755);
    expect(computeHalfTrackSidePadding(3840, 420)).toBe(1710);
    expect(computeHalfTrackSidePadding(0, 200)).toBe(0);
    expect(computeHalfTrackSidePadding(1000)).toBe(500);
  });

  it("centers a given card midpoint at the exact track center", () => {
    expect(computeCenteredScrollLeft({ offsetLeft: 800, offsetWidth: 300 }, 1000)).toBe(450);
    expect(computeCenteredScrollLeft({ offsetLeft: 100, offsetWidth: 200 }, 0)).toBe(0);
  });

  it("computes exact scrollLeft from getBoundingClientRect() visual midpoints and falls back cleanly when unmeasurable", () => {
    // Track viewport spans left=100..1100 (mid=600). Card currently spans left=850..1050 (mid=950).
    // Current scrollLeft=500 -> delta = +350 -> target scrollLeft = 850.
    const visualLeft = computeVisualCenteredScrollLeft(
      {
        clientWidth: 1000,
        scrollLeft: 500,
        getBoundingClientRect: () => ({ left: 100, width: 1000 }),
      },
      {
        offsetLeft: 800,
        offsetWidth: 200,
        getBoundingClientRect: () => ({ left: 850, width: 200 }),
      },
    );
    expect(visualLeft).toBe(850);

    // Fallback when getBoundingClientRect() returns zero widths (e.g. jsdom)
    const fallbackLeft = computeVisualCenteredScrollLeft(
      {
        clientWidth: 1000,
        scrollLeft: 0,
        getBoundingClientRect: () => ({ left: 0, width: 0 }),
      },
      {
        offsetLeft: 800,
        offsetWidth: 300,
        getBoundingClientRect: () => ({ left: 0, width: 0 }),
      },
    );
    expect(fallbackLeft).toBe(450);
  });

  it("selects whichever card sits closest to the middle of the track after scroll or drag", () => {
    const cards = [
      { offsetLeft: 100, offsetWidth: 200 },
      { offsetLeft: 340, offsetWidth: 200 },
      { offsetLeft: 580, offsetWidth: 300 },
      { offsetLeft: 920, offsetWidth: 200 },
    ];

    expect(findCenteredCardIndex(cards, 0, 500)).toBe(0);
    expect(findCenteredCardIndex(cards, 200, 500)).toBe(1);
    expect(findCenteredCardIndex(cards, 470, 500)).toBe(2);
    expect(findCenteredCardIndex(cards, 780, 500)).toBe(3);
  });

  it("does NOT clone extra cards when a list has fewer than 7 real items (e.g. Arcade or small favorites)", () => {
    const empty = buildInfiniteCarouselSlots([]);
    expect(empty.looped).toBe(false);
    expect(empty.slots).toHaveLength(0);

    for (const count of [1, 3, 6]) {
      const items = Array.from({ length: count }, (_, idx) => ({ id: `sys-${idx}` }));
      const model = buildInfiniteCarouselSlots(items);
      expect(model.looped).toBe(false);
      expect(model.baseCount).toBe(count);
      expect(model.centerBlockStart).toBe(0);
      expect(model.slots).toHaveLength(count);
      expect(model.slots.every((s) => !s.isClone)).toBe(true);
      expect(getCanonicalSlotIndex(0, count, false)).toBe(0);
    }
  });

  it("builds a 3-block continuous model when 7+ consoles are present", () => {
    const items = Array.from({ length: 7 }, (_, idx) => ({ id: `s-${idx}` }));
    const model = buildInfiniteCarouselSlots(items);

    expect(model.looped).toBe(true);
    expect(model.baseCount).toBe(7);
    expect(model.centerBlockStart).toBe(7);
    expect(model.slots).toHaveLength(21);

    expect(model.slots.slice(0, 7).every((s) => s.block === 0 && s.isClone)).toBe(true);
    expect(model.slots.slice(7, 14).every((s) => s.block === 1 && !s.isClone)).toBe(true);
    expect(model.slots.slice(14, 21).every((s) => s.block === 2 && s.isClone)).toBe(true);
  });

  it("wraps seamlessly from last console to first to the right and from first to last to the left", () => {
    // 36 consoles -> canonical center block is [36..71]
    expect(resolveShortestInfiniteSlot(71, 0, 36, true, 1)).toBe(72);
    expect(isOutsideCanonicalBlock(72, 36, true)).toBe(true);
    expect(getCanonicalSlotIndex(0, 36, true)).toBe(36);

    expect(resolveShortestInfiniteSlot(36, 35, 36, true, -1)).toBe(35);
    expect(isOutsideCanonicalBlock(35, 36, true)).toBe(true);
    expect(getCanonicalSlotIndex(35, 36, true)).toBe(71);

    expect(resolveShortestInfiniteSlot(36, 1, 36, true, 1)).toBe(37);
    expect(isOutsideCanonicalBlock(37, 36, true)).toBe(false);

    expect(resolveShortestInfiniteSlot(13, 0, 7, true, 1)).toBe(14);
    expect(resolveShortestInfiniteSlot(7, 6, 7, true, -1)).toBe(6);
  });

  it("computes an exact 7-card layout (3 + 1 + 3) across 720p, 1080p, 1440p, and 4K widths and hides distance >= 4", () => {
    const widths = [1140, 1696, 2320, 3616];
    const layouts = widths.map((w) => computeConsoleCarouselLayout(w));

    for (let idx = 0; idx < layouts.length; idx++) {
      const l = layouts[idx]!;
      const trackWidth = widths[idx]!;

      expect(l.visibleCount).toBe(7);
      expect(l.sideRadius).toBe(3);

      const m0 = l.getSlotMetrics(0, 0);
      const m1 = l.getSlotMetrics(1, 1);
      const m2 = l.getSlotMetrics(2, 1);
      const m3 = l.getSlotMetrics(3, 1);
      const m4 = l.getSlotMetrics(4, 1);

      expect(m0.visible).toBe(true);
      expect(m1.visible).toBe(true);
      expect(m2.visible).toBe(true);
      expect(m3.visible).toBe(true);
      expect(m4.visible).toBe(false);
      expect(m4.opacity).toBe(0);

      // Strictly progressive curve from center outward
      expect(m0.scale).toBeGreaterThan(m1.scale);
      expect(m1.scale).toBeGreaterThan(m2.scale);
      expect(m2.scale).toBeGreaterThan(m3.scale);

      expect(m0.opacity).toBeGreaterThan(m1.opacity);
      expect(m1.opacity).toBeGreaterThan(m2.opacity);
      expect(m2.opacity).toBeGreaterThan(m3.opacity);

      // Visual rightmost edge of +3 card fits cleanly inside track without border clipping
      const centerOfSlot3 = 3 * (l.cardWidth + l.gap) + m3.translateX;
      const rightEdgeFromCenter = centerOfSlot3 + (l.cardWidth * m3.scale) / 2;
      expect(rightEdgeFromCenter * 2).toBeLessThanOrEqual(trackWidth);
    }

    // Card size scales monotonically from 720p -> 1080p -> 1440p -> 4K
    expect(layouts[1]!.cardWidth).toBeGreaterThan(layouts[0]!.cardWidth);
    expect(layouts[2]!.cardWidth).toBeGreaterThan(layouts[1]!.cardWidth);
    expect(layouts[3]!.cardWidth).toBeGreaterThan(layouts[2]!.cardWidth);
  });

  it("maintains exact left/right symmetry and zero-drift centering across resize transitions", () => {
    const activeSlotIndex = 36;
    for (const trackWidth of [360, 1140, 1696, 2320, 3616]) {
      const l = computeConsoleCarouselLayout(trackWidth);
      const sidePadding = computeHalfTrackSidePadding(trackWidth, l.cardWidth);

      // Left and right neighbors at identical distances have opposite translateX & identical scale/opacity
      expect(l.getSlotMetrics(0, 0).translateX).toBe(0);
      for (const d of [1, 2, 3]) {
        const left = l.getSlotMetrics(d, -1);
        const right = l.getSlotMetrics(d, 1);
        expect(left.translateX).toBe(-right.translateX);
        expect(left.scale).toBe(right.scale);
        expect(left.opacity).toBe(right.opacity);
      }

      const activeCard = {
        offsetLeft: sidePadding + activeSlotIndex * (l.cardWidth + l.gap),
        offsetWidth: l.cardWidth,
      };
      const scrollLeft = computeCenteredScrollLeft(activeCard, trackWidth);
      const renderedCardCenter = activeCard.offsetLeft + activeCard.offsetWidth / 2 - scrollLeft;
      expect(Math.abs(renderedCardCenter - trackWidth / 2)).toBeLessThanOrEqual(0.5);
    }
  });

  it("adapts automatically to 3 visible cards (1 + 1 + 1) on narrow mobile screens (< 640px)", () => {
    const mobile = computeConsoleCarouselLayout(360);
    expect(mobile.visibleCount).toBe(3);
    expect(mobile.sideRadius).toBe(1);
    expect(mobile.getSlotMetrics(0, 0).visible).toBe(true);
    expect(mobile.getSlotMetrics(1, 1).visible).toBe(true);
    expect(mobile.getSlotMetrics(2, 1).visible).toBe(false);
    expect(mobile.getSlotMetrics(2, 1).opacity).toBe(0);
  });

  it("formats logical counters cleanly", () => {
    expect(formatLogicalCounter(0, 36)).toBe("01 / 36");
    expect(formatLogicalCounter(35, 36)).toBe("36 / 36");
    expect(formatLogicalCounter(0, 1)).toBe("01 / 01");
  });
});
