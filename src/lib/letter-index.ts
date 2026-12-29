export const LETTER_BUCKETS = [
  "#",
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  "Y",
  "Z",
] as const;

export type LetterBucket = (typeof LETTER_BUCKETS)[number];

export interface LetterIndexEntry {
  bucket: LetterBucket;
  firstIndex: number;
  count: number;
}

export interface LetterIndexSummary {
  buckets: Record<LetterBucket, LetterIndexEntry>;
  availableBuckets: LetterBucket[];
}

export const TYPE_AHEAD_BUFFER_MS = 700;
export const TYPE_AHEAD_BADGE_MS = 900;

/**
 * Normalizes a display title for alphabetical indexing & prefix matching:
 * strips NFD diacritics (e.g. Á -> A), trims leading whitespace, and uppercases.
 */
export function normalizeForLetterSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trimStart()
    .toUpperCase();
}

/**
 * Computes the initial-letter bucket ("#" or "A"-"Z") from a cleaned display title.
 * Digits 0-9 and leading symbols map to "#".
 */
export function getInitialLetterBucket(title: string): LetterBucket {
  const normalized = normalizeForLetterSearch(title);
  const first = normalized[0];
  if (first && /^[A-Z]$/.test(first)) {
    return first as LetterBucket;
  }
  return "#";
}

/**
 * Builds the letter index over the currently visible/filtered game list,
 * recording the first item index and item count for each bucket ("#", "A"-"Z").
 */
export function buildLetterIndex<T extends { title: string }>(
  items: readonly T[],
): LetterIndexSummary {
  const buckets = {} as Record<LetterBucket, LetterIndexEntry>;
  for (const bucket of LETTER_BUCKETS) {
    buckets[bucket] = { bucket, firstIndex: -1, count: 0 };
  }

  for (let i = 0; i < items.length; i += 1) {
    const bucket = getInitialLetterBucket(items[i]!.title);
    const entry = buckets[bucket];
    if (entry.firstIndex === -1) {
      entry.firstIndex = i;
    }
    entry.count += 1;
  }

  const availableBuckets = LETTER_BUCKETS.filter((b) => buckets[b].count > 0);
  return { buckets, availableBuckets };
}

/**
 * Cycles across available letter buckets in response to Left/Right or wheel deltas.
 */
export function stepAvailableLetterBucket(
  availableBuckets: readonly LetterBucket[],
  currentBucket: LetterBucket,
  delta: number,
): LetterBucket | null {
  if (availableBuckets.length === 0) return null;
  const idx = availableBuckets.indexOf(currentBucket);
  if (idx < 0) {
    return delta >= 0 ? availableBuckets[0]! : availableBuckets[availableBuckets.length - 1]!;
  }
  const len = availableBuckets.length;
  const nextIdx = (((idx + delta) % len) + len) % len;
  return availableBuckets[nextIdx]!;
}

export interface TypeAheadJumpResult {
  matchedIndex: number;
  buffer: string;
  badge: string;
  timestamp: number;
}

/**
 * Pure type-ahead search over `items` using a short rolling buffer (~700 ms).
 * - Typing "M" jumps to the first game starting with M.
 * - Quickly typing "MAR" refines to the first game starting with "MAR".
 * - If the accumulated sequence has no match, falls back to the isolated last character.
 * - Isolated digits 0-9 without an exact leading-digit match fall back to bucket "#".
 */
export function resolveTypeAheadJump<T extends { title: string }>(params: {
  items: readonly T[];
  key: string;
  buffer: string;
  lastTypedAt: number;
  now: number;
  timeoutMs?: number | undefined;
}): TypeAheadJumpResult | null {
  const { items, key, buffer, lastTypedAt, now, timeoutMs = TYPE_AHEAD_BUFFER_MS } = params;
  if (!/^[a-zA-Z0-9]$/.test(key)) return null;

  const ch = key.toUpperCase();
  const isFresh = !buffer || now - lastTypedAt > timeoutMs;
  const nextSeq = isFresh ? ch : buffer + ch;

  const findPrefixMatch = (prefix: string) =>
    items.findIndex((item) => normalizeForLetterSearch(item.title).startsWith(prefix));

  const seqMatch = findPrefixMatch(nextSeq);
  if (seqMatch >= 0) {
    return { matchedIndex: seqMatch, buffer: nextSeq, badge: nextSeq, timestamp: now };
  }

  if (nextSeq.length > 1) {
    const singleMatch = findPrefixMatch(ch);
    if (singleMatch >= 0) {
      return { matchedIndex: singleMatch, buffer: ch, badge: ch, timestamp: now };
    }
  }

  if (/^[0-9]$/.test(ch)) {
    const hashMatch = items.findIndex((item) => getInitialLetterBucket(item.title) === "#");
    if (hashMatch >= 0) {
      return { matchedIndex: hashMatch, buffer: "#", badge: "#", timestamp: now };
    }
  }

  return { matchedIndex: -1, buffer: ch, badge: ch, timestamp: now };
}
