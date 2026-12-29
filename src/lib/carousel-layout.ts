export interface CarouselCardBox {
  offsetLeft: number;
  offsetWidth: number;
}

export interface CarouselTrackRectTarget {
  clientWidth: number;
  scrollLeft: number;
  getBoundingClientRect: () => Pick<DOMRect, "left" | "width">;
}

export interface CarouselCardRectTarget extends CarouselCardBox {
  getBoundingClientRect: () => Pick<DOMRect, "left" | "width">;
}

export interface InfiniteCarouselSlot<T> {
  item: T;
  logicalIndex: number;
  slotIndex: number;
  block: 0 | 1 | 2;
  isClone: boolean;
}

export interface InfiniteCarouselModel<T> {
  slots: InfiniteCarouselSlot<T>[];
  looped: boolean;
  baseCount: number;
  centerBlockStart: number;
}

/**
 * Computes symmetric horizontal padding so the first and last cards can be centered
 * inside the scrollable track at any viewport width without hardcoded pixel widths.
 */
export function computeHalfTrackSidePadding(trackWidth: number, activeCardWidth = 0): number {
  if (!Number.isFinite(trackWidth) || trackWidth <= 0) return 0;
  const cardHalf =
    Number.isFinite(activeCardWidth) && activeCardWidth > 0 ? activeCardWidth / 2 : 0;
  return Math.max(0, Math.round(trackWidth / 2 - cardHalf));
}

/**
 * Computes the horizontal scrollLeft offset needed to place the given card's midpoint
 * at the exact horizontal center of the track.
 */
export function computeCenteredScrollLeft(card: CarouselCardBox, trackWidth: number): number {
  if (!Number.isFinite(trackWidth) || trackWidth <= 0) return 0;
  const cardCenter = card.offsetLeft + card.offsetWidth / 2;
  return Math.max(0, Math.round(cardCenter - trackWidth / 2));
}

/**
 * Computes the exact scrollLeft needed to align the card's visual midpoint
 * with the track's visual midpoint using getBoundingClientRect(), falling back
 * to layout offset metrics when DOM rects are not measurable (e.g. jsdom).
 */
export function computeVisualCenteredScrollLeft(
  track: CarouselTrackRectTarget,
  card: CarouselCardRectTarget,
): number {
  if (!Number.isFinite(track.clientWidth) || track.clientWidth <= 0 || card.offsetWidth <= 0) {
    return 0;
  }
  const trackRect = track.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  if (
    Number.isFinite(trackRect.width) &&
    Number.isFinite(cardRect.width) &&
    trackRect.width > 0 &&
    cardRect.width > 0
  ) {
    const cardMid = cardRect.left + cardRect.width / 2;
    const trackMid = trackRect.left + trackRect.width / 2;
    const delta = cardMid - trackMid;
    return Math.max(0, Math.round(track.scrollLeft + delta));
  }
  return computeCenteredScrollLeft(card, track.clientWidth);
}

/**
 * Returns the index of the card whose center sits closest to the viewport center
 * of the scrollable carousel track.
 */
export function findCenteredCardIndex(
  cards: ReadonlyArray<CarouselCardBox | null | undefined>,
  scrollLeft: number,
  trackWidth: number,
): number {
  if (cards.length === 0 || !Number.isFinite(trackWidth) || trackWidth <= 0) return 0;
  const viewportCenter = scrollLeft + trackWidth / 2;
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (!card || card.offsetWidth <= 0) continue;
    const cardCenter = card.offsetLeft + card.offsetWidth / 2;
    const distance = Math.abs(cardCenter - viewportCenter);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }

  return bestIndex;
}

export const MIN_INFINITE_CAROUSEL_ITEMS = 7;

export interface CarouselSlotMetrics {
  scale: number;
  opacity: number;
  translateX: number;
  zIndex: number;
  visible: boolean;
}

export interface ConsoleCarouselLayout {
  visibleCount: 3 | 7;
  sideRadius: 1 | 3;
  cardWidth: number;
  cardHeight: number;
  gap: number;
  verticalPadding: number;
  trackWidth: number;
  getSlotMetrics: (distance: number, sign: -1 | 0 | 1) => CarouselSlotMetrics;
}

/**
 * Computes responsive console carousel card dimensions, gap, and per-distance scale/opacity/offset
 * from the measured track width so >= 640px screens display exactly 7 cards (3 + 1 + 3) and
 * narrow mobile viewports (< 640px) display 3 cards (1 + 1 + 1), hiding further cards cleanly.
 */
export function computeConsoleCarouselLayout(trackWidth: number): ConsoleCarouselLayout {
  const effectiveWidth = Number.isFinite(trackWidth) && trackWidth > 0 ? trackWidth : 1280;

  if (effectiveWidth < 640) {
    const gap = Math.max(8, Math.round(effectiveWidth * 0.025));
    const sideInset = Math.round(effectiveWidth * 0.03);
    const cardWidth = Math.max(84, Math.floor((effectiveWidth - sideInset * 2 - gap * 2.5) / 2.82));
    const cardHeight = Math.round(cardWidth * 0.78);
    const verticalPadding = Math.max(16, Math.ceil(cardHeight * 0.18));
    const centerGap = gap * 1.25;
    const x1 = cardWidth * ((1.18 + 0.82) / 2) + centerGap;
    const tx1 = Math.round(x1 - (cardWidth + gap));

    return {
      visibleCount: 3,
      sideRadius: 1,
      cardWidth,
      cardHeight,
      gap,
      verticalPadding,
      trackWidth: effectiveWidth,
      getSlotMetrics: (distance, sign) => {
        if (distance === 0) {
          return { scale: 1.18, opacity: 1, translateX: 0, zIndex: 20, visible: true };
        }
        if (distance === 1) {
          return {
            scale: 0.82,
            opacity: 0.84,
            translateX: sign * tx1,
            zIndex: 10,
            visible: true,
          };
        }
        return {
          scale: 0.65,
          opacity: 0,
          translateX: sign * tx1,
          zIndex: 1,
          visible: false,
        };
      },
    };
  }

  const gap = Math.max(10, Math.min(44, Math.round(effectiveWidth * 0.015)));
  const sideInset = Math.round(effectiveWidth * 0.02);
  const cardWidth = Math.max(76, Math.floor((effectiveWidth - sideInset * 2 - gap * 6.7) / 5.94));
  const cardHeight = Math.round(cardWidth * 0.78);
  const verticalPadding = Math.max(22, Math.ceil(cardHeight * 0.2));

  const centerGap = gap * 1.35;
  const x1 = cardWidth * ((1.26 + 0.92) / 2) + centerGap;
  const x2 = x1 + cardWidth * ((0.92 + 0.78) / 2) + gap;
  const x3 = x2 + cardWidth * ((0.78 + 0.64) / 2) + gap;

  const txByDistance = [
    0,
    Math.round(x1 - (cardWidth + gap)),
    Math.round(x2 - 2 * (cardWidth + gap)),
    Math.round(x3 - 3 * (cardWidth + gap)),
  ] as const;

  const scaleByDistance = [1.26, 0.92, 0.78, 0.64] as const;
  const opacityByDistance = [1, 0.88, 0.72, 0.56] as const;

  return {
    visibleCount: 7,
    sideRadius: 3,
    cardWidth,
    cardHeight,
    gap,
    verticalPadding,
    trackWidth: effectiveWidth,
    getSlotMetrics: (distance, sign) => {
      if (distance === 0) {
        return { scale: 1.26, opacity: 1, translateX: 0, zIndex: 20, visible: true };
      }
      if (distance >= 1 && distance <= 3) {
        return {
          scale: scaleByDistance[distance]!,
          opacity: opacityByDistance[distance]!,
          translateX: sign * txByDistance[distance]!,
          zIndex: 14 - distance * 2,
          visible: true,
        };
      }
      return {
        scale: 0.56,
        opacity: 0,
        translateX: sign * txByDistance[3],
        zIndex: 1,
        visible: false,
      };
    },
  };
}

/**
 * Builds a 3-block [...items, ...items, ...items] continuous carousel model when >= 7 systems
 * are present (enough to fill the 3 + 1 + 3 viewport without repeating the same console in view),
 * or a single uncloned block when there are fewer than 7 real items.
 */
export function buildInfiniteCarouselSlots<T>(items: readonly T[]): InfiniteCarouselModel<T> {
  const baseCount = items.length;
  if (baseCount < MIN_INFINITE_CAROUSEL_ITEMS) {
    return {
      slots: items.map((item, idx) => ({
        item,
        logicalIndex: idx,
        slotIndex: idx,
        block: 0,
        isClone: false,
      })),
      looped: false,
      baseCount,
      centerBlockStart: 0,
    };
  }

  const slots: InfiniteCarouselSlot<T>[] = [];
  for (const block of [0, 1, 2] as const) {
    for (let i = 0; i < baseCount; i++) {
      slots.push({
        item: items[i]!,
        logicalIndex: i,
        slotIndex: block * baseCount + i,
        block,
        isClone: block !== 1,
      });
    }
  }

  return {
    slots,
    looped: true,
    baseCount,
    centerBlockStart: baseCount,
  };
}

/**
 * Maps a logical console index into its canonical slot (middle block when looped).
 */
export function getCanonicalSlotIndex(
  logicalIndex: number,
  baseCount: number,
  looped: boolean,
): number {
  if (baseCount <= 0) return 0;
  const wrapped = ((logicalIndex % baseCount) + baseCount) % baseCount;
  return looped ? baseCount + wrapped : wrapped;
}

/**
 * Picks the closest slot instance of `targetLogicalIndex` relative to `currentSlot`
 * so wrapping from last -> first continues forward to the right (and first -> last to the left).
 */
export function resolveShortestInfiniteSlot(
  currentSlot: number,
  targetLogicalIndex: number,
  baseCount: number,
  looped: boolean,
  directionHint: -1 | 0 | 1 = 0,
): number {
  if (baseCount <= 0) return 0;
  const wrapped = ((targetLogicalIndex % baseCount) + baseCount) % baseCount;
  if (!looped) return wrapped;

  const candidates = [wrapped, baseCount + wrapped, baseCount * 2 + wrapped];
  let best = candidates[1]!;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const distance = Math.abs(candidate - currentSlot);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    } else if (distance === bestDistance) {
      if (directionHint > 0 && candidate > currentSlot) {
        best = candidate;
      } else if (directionHint < 0 && candidate < currentSlot) {
        best = candidate;
      } else if (directionHint === 0 && candidate >= baseCount && candidate < baseCount * 2) {
        best = candidate;
      }
    }
  }

  return best;
}

/**
 * True when the visual slot lies inside the left or right clone block and should be
 * silently re-anchored back to its canonical center-block twin once motion settles.
 */
export function isOutsideCanonicalBlock(
  slotIndex: number,
  baseCount: number,
  looped: boolean,
): boolean {
  if (!looped || baseCount <= 0) return false;
  return slotIndex < baseCount || slotIndex >= baseCount * 2;
}

/**
 * Formats the zero-padded logical position counter (e.g. "01 / 36").
 */
export function formatLogicalCounter(logicalIndex: number, total: number): string {
  if (total <= 0) return "00 / 00";
  const safeIdx = ((logicalIndex % total) + total) % total;
  const width = Math.max(2, String(total).length);
  return `${String(safeIdx + 1).padStart(width, "0")} / ${String(total).padStart(width, "0")}`;
}
