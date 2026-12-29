import type { UniversalGamepadInputCode } from "@/lib/gamepad-universal";

export type SpeedrunMode = "off" | "rigorous" | "free";
export type SpeedrunRunMode = "rigorous" | "free";
export type SpeedrunHudLayout = "dock" | "floating";

export interface SpeedrunCategory {
  id: string;
  name: string;
  splits: string[];
  pbTotalMs?: number | undefined;
  pbSplitsMs?: number[] | undefined;
  bestSegmentsMs?: number[] | undefined;
  attempts: number;
  attemptsResetAt?: number | undefined;
  completedRuns: number;
}

export interface SpeedrunRunRecord {
  id: string;
  categoryId: string;
  categoryName: string;
  mode: SpeedrunRunMode;
  valid: boolean;
  invalidationReason?: string | undefined;
  totalMs: number;
  splitsMs: number[];
  date: number;
  romCrc32?: string | undefined;
  romVerified?: boolean | undefined;
  core?: string | undefined;
}

export interface GameSpeedrunData {
  mode?: SpeedrunMode | undefined;
  categories: SpeedrunCategory[];
  activeCategoryId?: string | undefined;
  history?: SpeedrunRunRecord[] | undefined;
}

export interface SpeedrunHotkeyBinding {
  keyboardCode?: string | undefined;
  gamepadTokens?: UniversalGamepadInputCode[] | undefined;
}

export interface SpeedrunHotkeysConfig {
  splitOrStart: SpeedrunHotkeyBinding;
  reset: SpeedrunHotkeyBinding;
  pause: SpeedrunHotkeyBinding;
  undo: SpeedrunHotkeyBinding;
  skip: SpeedrunHotkeyBinding;
  finish: SpeedrunHotkeyBinding;
}

export interface SpeedrunSettingsConfig {
  hudLayout: SpeedrunHudLayout;
  hotkeys: SpeedrunHotkeysConfig;
}

export type SpeedrunHotkeyAction = keyof SpeedrunHotkeysConfig;

export const DEFAULT_SPEEDRUN_HOTKEYS: SpeedrunHotkeysConfig = {
  splitOrStart: { keyboardCode: "F6", gamepadTokens: ["btn:11"] },
  reset: { keyboardCode: "F8", gamepadTokens: ["btn:10", "btn:11"] },
  pause: { keyboardCode: "KeyP", gamepadTokens: [] },
  undo: { keyboardCode: "Backspace", gamepadTokens: [] },
  skip: { keyboardCode: "PageDown", gamepadTokens: [] },
  finish: { keyboardCode: "F9", gamepadTokens: [] },
};

export const DEFAULT_SPEEDRUN_SETTINGS_CONFIG: SpeedrunSettingsConfig = {
  hudLayout: "dock",
  hotkeys: DEFAULT_SPEEDRUN_HOTKEYS,
};

const MAX_IMPORT_BYTES = 512 * 1024;
const MAX_SPLITS_COUNT = 100;
const MAX_HISTORY_RECORDS = 50;

export function createDefaultSpeedrunCategory(
  name = "Any%",
  splits: string[] = ["Fase 1", "Meio do jogo", "Chefe Final"],
  id = "cat-any-percent",
): SpeedrunCategory {
  return {
    id,
    name,
    splits: [...splits],
    attempts: 0,
    completedRuns: 0,
  };
}

export function sanitizeSpeedrunText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  // Strip control characters and normalize whitespace safely.
  let cleaned = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    cleaned += code < 32 || code === 127 ? " " : raw[i];
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function parseSplitsFromText(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (out.length >= MAX_SPLITS_COUNT) break;
    const clean = sanitizeSpeedrunText(line, 120);
    if (clean) out.push(clean);
  }
  return out;
}

export function formatSpeedrunTime(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) {
    return "00:00.00";
  }
  const totalCs = Math.floor(ms / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hours = Math.floor(totalMin / 60);

  const csStr = String(cs).padStart(2, "0");
  const secStr = String(sec).padStart(2, "0");
  const minStr = String(min).padStart(2, "0");

  if (hours > 0) {
    return `${hours}:${minStr}:${secStr}.${csStr}`;
  }
  return `${minStr}:${secStr}.${csStr}`;
}

export function formatSpeedrunDelta(deltaMs: number | null | undefined): string {
  if (typeof deltaMs !== "number" || !Number.isFinite(deltaMs)) return "—";
  const sign = deltaMs < 0 ? "-" : "+";
  const abs = Math.abs(deltaMs);
  const totalCs = Math.floor(abs / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hours = Math.floor(totalMin / 60);

  const csStr = String(cs).padStart(2, "0");
  if (hours > 0) {
    return `${sign}${hours}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${csStr}`;
  }
  if (totalMin > 0) {
    return `${sign}${totalMin}:${String(sec).padStart(2, "0")}.${csStr}`;
  }
  return `${sign}${sec}.${csStr}`;
}

export function computeSegmentDurations(splitsMs: readonly number[]): (number | null)[] {
  const result: (number | null)[] = [];
  for (let i = 0; i < splitsMs.length; i += 1) {
    const cur = splitsMs[i];
    if (typeof cur !== "number" || !Number.isFinite(cur) || cur < 0) {
      result.push(null);
      continue;
    }
    if (i === 0) {
      result.push(cur);
      continue;
    }
    const prev = splitsMs[i - 1];
    if (typeof prev !== "number" || !Number.isFinite(prev) || prev < 0 || cur < prev) {
      result.push(null);
      continue;
    }
    result.push(cur - prev);
  }
  return result;
}

export interface SplitDeltaEvaluation {
  pbSplitMs: number | null;
  deltaMs: number | null;
  segmentMs: number | null;
  bestSegmentMs: number | null;
  isGold: boolean;
  status: "gold" | "ahead" | "behind" | "neutral";
}

export function evaluateSplitDelta(params: {
  splitIndex: number;
  currentCumulativeMs: number;
  previousSplitMs: number | null | undefined;
  category: SpeedrunCategory;
}): SplitDeltaEvaluation {
  const { splitIndex, currentCumulativeMs, previousSplitMs, category } = params;
  const rawPbSplit = category.pbSplitsMs?.[splitIndex];
  const pbSplitMs =
    typeof rawPbSplit === "number" && Number.isFinite(rawPbSplit) && rawPbSplit >= 0
      ? rawPbSplit
      : null;

  const deltaMs =
    typeof currentCumulativeMs === "number" &&
    Number.isFinite(currentCumulativeMs) &&
    currentCumulativeMs >= 0 &&
    pbSplitMs !== null
      ? currentCumulativeMs - pbSplitMs
      : null;

  let segmentMs: number | null = null;
  if (
    typeof currentCumulativeMs === "number" &&
    Number.isFinite(currentCumulativeMs) &&
    currentCumulativeMs >= 0
  ) {
    if (splitIndex === 0) {
      segmentMs = currentCumulativeMs;
    } else if (
      typeof previousSplitMs === "number" &&
      Number.isFinite(previousSplitMs) &&
      previousSplitMs >= 0 &&
      currentCumulativeMs >= previousSplitMs
    ) {
      segmentMs = currentCumulativeMs - previousSplitMs;
    }
  }

  const rawBestSeg = category.bestSegmentsMs?.[splitIndex];
  const bestSegmentMs =
    typeof rawBestSeg === "number" && Number.isFinite(rawBestSeg) && rawBestSeg > 0
      ? rawBestSeg
      : null;

  const isGold =
    segmentMs !== null && segmentMs > 0 && (bestSegmentMs === null || segmentMs < bestSegmentMs);

  let status: SplitDeltaEvaluation["status"] = "neutral";
  if (isGold) {
    status = "gold";
  } else if (deltaMs !== null) {
    status = deltaMs <= 0 ? "ahead" : "behind";
  }

  return {
    pbSplitMs,
    deltaMs,
    segmentMs,
    bestSegmentMs,
    isGold,
    status,
  };
}

export function recordCompletedSpeedrun(
  category: SpeedrunCategory,
  run: SpeedrunRunRecord,
): SpeedrunCategory {
  if (!run.valid) {
    return category;
  }

  const expectedLen = category.splits.length;
  if (expectedLen === 0 || run.splitsMs.length !== expectedLen) {
    return category;
  }

  const segments = computeSegmentDurations(run.splitsMs);
  const nextBestSegments = [...(category.bestSegmentsMs ?? [])];
  while (nextBestSegments.length < expectedLen) {
    nextBestSegments.push(0);
  }

  let hasAnyBestUpdate = false;
  for (let i = 0; i < expectedLen; i += 1) {
    const seg = segments[i];
    if (typeof seg === "number" && Number.isFinite(seg) && seg > 0) {
      const existing = nextBestSegments[i];
      if (!existing || existing <= 0 || seg < existing) {
        nextBestSegments[i] = seg;
        hasAnyBestUpdate = true;
      }
    }
  }

  const allCompleted = run.splitsMs.every(
    (t) => typeof t === "number" && Number.isFinite(t) && t >= 0,
  );
  const validTotal =
    allCompleted &&
    typeof run.totalMs === "number" &&
    Number.isFinite(run.totalMs) &&
    run.totalMs > 0;

  const isNewPb =
    validTotal &&
    (category.pbTotalMs === undefined ||
      !Number.isFinite(category.pbTotalMs) ||
      category.pbTotalMs <= 0 ||
      run.totalMs < category.pbTotalMs);

  return {
    ...category,
    completedRuns: validTotal ? category.completedRuns + 1 : category.completedRuns,
    pbTotalMs: isNewPb ? run.totalMs : category.pbTotalMs,
    pbSplitsMs: isNewPb ? [...run.splitsMs] : category.pbSplitsMs,
    bestSegmentsMs:
      hasAnyBestUpdate || (category.bestSegmentsMs && category.bestSegmentsMs.length > 0)
        ? nextBestSegments
        : undefined,
  };
}

export function getActiveSpeedrunCategory(
  data: GameSpeedrunData | null | undefined,
): SpeedrunCategory | null {
  if (!data || !Array.isArray(data.categories) || data.categories.length === 0) return null;
  if (data.activeCategoryId) {
    const found = data.categories.find((c) => c.id === data.activeCategoryId);
    if (found) return found;
  }
  return data.categories[0] ?? null;
}

export function incrementSpeedrunAttempt(
  data: GameSpeedrunData | undefined,
  categoryId: string,
): GameSpeedrunData {
  const base = sanitizeGameSpeedrunData(data) ?? {
    mode: "free",
    categories: [createDefaultSpeedrunCategory()],
  };
  return {
    ...base,
    categories: base.categories.map((cat) =>
      cat.id === categoryId ? { ...cat, attempts: Math.max(0, cat.attempts) + 1 } : cat,
    ),
  };
}

export function resetSpeedrunCategoryAttempts(
  data: GameSpeedrunData | undefined,
  categoryId: string,
  resetAt = Date.now(),
): GameSpeedrunData {
  const base = sanitizeGameSpeedrunData(data) ?? {
    mode: "free",
    categories: [createDefaultSpeedrunCategory()],
  };
  const safeResetAt = Number.isFinite(resetAt) && resetAt > 0 ? Math.round(resetAt) : Date.now();
  return {
    ...base,
    categories: base.categories.map((cat) =>
      cat.id === categoryId ? { ...cat, attempts: 0, attemptsResetAt: safeResetAt } : cat,
    ),
  };
}

export function appendSpeedrunRunToData(
  data: GameSpeedrunData | undefined,
  run: SpeedrunRunRecord,
): GameSpeedrunData {
  const base = sanitizeGameSpeedrunData(data) ?? {
    mode: run.mode,
    categories: [createDefaultSpeedrunCategory(run.categoryName, [], run.categoryId)],
    activeCategoryId: run.categoryId,
  };

  const nextCategories = base.categories.map((cat) =>
    cat.id === run.categoryId ? recordCompletedSpeedrun(cat, run) : cat,
  );
  const existingHistory = Array.isArray(base.history) ? base.history : [];
  const nextHistory = [run, ...existingHistory.filter((h) => h.id !== run.id)]
    .sort((a, b) => b.date - a.date)
    .slice(0, MAX_HISTORY_RECORDS);

  return {
    ...base,
    categories: nextCategories,
    history: nextHistory,
  };
}

function parseLiveSplitTimeMs(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Supports "HH:MM:SS.fffffff", "MM:SS.cc", or "SS.ccc"
  const match = trimmed.match(/^(?:(?:(\d+):)?(\d{1,2}):)?(\d{1,2})(?:\.(\d+))?$/);
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const mins = match[2] ? Number(match[2]) : 0;
  const secs = Number(match[3]);
  const fracStr = (match[4] ?? "").padEnd(3, "0").slice(0, 3);
  const ms = Number(fracStr || "0");
  if (![hours, mins, secs, ms].every(Number.isFinite)) return null;
  return Math.max(0, Math.round(((hours * 60 + mins) * 60 + secs) * 1000 + ms));
}

function formatMsToLiveSplitXmlTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const remMs = safe % 1000;
  const totalSec = Math.floor(safe / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hours = Math.floor(totalMin / 60);
  return `${String(hours).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(remMs).padStart(3, "0")}0000`;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function exportSpeedrunCategoryToLss(category: SpeedrunCategory, gameTitle: string): string {
  const safeGame = escapeXml(sanitizeSpeedrunText(gameTitle, 140) || "Jogo");
  const safeCat = escapeXml(sanitizeSpeedrunText(category.name, 80) || "Any%");
  const attempts = Math.max(0, Math.round(category.attempts || 0));

  const segmentXml = category.splits
    .map((splitName, idx) => {
      const cleanSplit = escapeXml(sanitizeSpeedrunText(splitName, 120) || `Split ${idx + 1}`);
      const pbTime = category.pbSplitsMs?.[idx];
      const bestSeg = category.bestSegmentsMs?.[idx];
      const pbXml =
        typeof pbTime === "number" && Number.isFinite(pbTime) && pbTime >= 0
          ? `<SplitTime name="Personal Best"><RealTime>${formatMsToLiveSplitXmlTime(pbTime)}</RealTime></SplitTime>`
          : `<SplitTime name="Personal Best" />`;
      const bestXml =
        typeof bestSeg === "number" && Number.isFinite(bestSeg) && bestSeg > 0
          ? `<BestSegmentTime><RealTime>${formatMsToLiveSplitXmlTime(bestSeg)}</RealTime></BestSegmentTime>`
          : `<BestSegmentTime />`;

      return [
        "    <Segment>",
        `      <Name>${cleanSplit}</Name>`,
        "      <Icon />",
        "      <SplitTimes>",
        `        ${pbXml}`,
        "      </SplitTimes>",
        `      ${bestXml}`,
        "      <SegmentHistory />",
        "    </Segment>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Run version="1.7.0">',
    "  <GameIcon />",
    `  <GameName>${safeGame}</GameName>`,
    `  <CategoryName>${safeCat}</CategoryName>`,
    "  <Offset>00:00:00</Offset>",
    `  <AttemptCount>${attempts}</AttemptCount>`,
    "  <AttemptHistory />",
    "  <Segments>",
    segmentXml,
    "  </Segments>",
    "  <AutoSplitterSettings />",
    "</Run>",
  ].join("\n");
}

export function importSpeedrunCategoryFromLss(
  xmlText: string,
  createId: () => string = () =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `cat-${Date.now()}`,
): SpeedrunCategory {
  if (typeof xmlText !== "string" || !xmlText.trim()) {
    throw new Error("Arquivo .lss vazio.");
  }
  if (xmlText.length > MAX_IMPORT_BYTES) {
    throw new Error("Arquivo .lss excede o limite de 512 KB.");
  }
  // Security: reject XML DTD / entity declarations and script tags before parsing.
  if (/<!DOCTYPE|<!ENTITY|<script[\s>]/i.test(xmlText)) {
    throw new Error("Arquivo .lss contém declarações não permitidas.");
  }

  if (typeof DOMParser === "undefined") {
    throw new Error("Leitor XML indisponível neste ambiente.");
  }

  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const parserError = doc.querySelector("parsererror");
  if (parserError) {
    throw new Error("Formato XML .lss inválido.");
  }

  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "run") {
    throw new Error("Arquivo .lss não possui raiz <Run> válida do LiveSplit.");
  }

  const categoryName =
    sanitizeSpeedrunText(root.querySelector(":scope > CategoryName")?.textContent ?? "", 80) ||
    "Any%";
  const attemptRaw = Number(
    root.querySelector(":scope > AttemptCount")?.textContent?.trim() ?? "0",
  );
  const attempts =
    Number.isFinite(attemptRaw) && attemptRaw > 0 ? Math.min(999_999, Math.round(attemptRaw)) : 0;

  const segmentNodes = Array.from(root.querySelectorAll(":scope > Segments > Segment")).slice(
    0,
    MAX_SPLITS_COUNT,
  );

  if (segmentNodes.length === 0) {
    throw new Error("Nenhum split encontrado no arquivo .lss.");
  }

  const splits: string[] = [];
  const pbSplitsMs: number[] = [];
  const bestSegmentsMs: number[] = [];
  let hasCompletePb = true;
  let hasAnyBestSeg = false;

  for (let i = 0; i < segmentNodes.length; i += 1) {
    const seg = segmentNodes[i]!;
    const segName =
      sanitizeSpeedrunText(seg.querySelector(":scope > Name")?.textContent ?? "", 120) ||
      `Split ${i + 1}`;
    splits.push(segName);

    const splitTimeNodes = Array.from(seg.querySelectorAll(":scope > SplitTimes > SplitTime"));
    const pbNode =
      splitTimeNodes.find((n) => n.getAttribute("name") === "Personal Best") ?? splitTimeNodes[0];
    const pbRealTime = pbNode?.querySelector(":scope > RealTime")?.textContent;
    const parsedPb = parseLiveSplitTimeMs(pbRealTime);
    if (parsedPb !== null) {
      pbSplitsMs.push(parsedPb);
    } else {
      hasCompletePb = false;
      pbSplitsMs.push(-1);
    }

    const bestSegRealTime = seg.querySelector(":scope > BestSegmentTime > RealTime")?.textContent;
    const parsedBest = parseLiveSplitTimeMs(bestSegRealTime);
    if (parsedBest !== null && parsedBest > 0) {
      bestSegmentsMs.push(parsedBest);
      hasAnyBestSeg = true;
    } else {
      bestSegmentsMs.push(0);
    }
  }

  const lastPb = pbSplitsMs[pbSplitsMs.length - 1];
  const pbTotalMs = hasCompletePb && typeof lastPb === "number" && lastPb > 0 ? lastPb : undefined;

  return {
    id: createId(),
    name: categoryName,
    splits,
    ...(pbTotalMs !== undefined ? { pbTotalMs, pbSplitsMs } : {}),
    ...(hasAnyBestSeg ? { bestSegmentsMs } : {}),
    attempts,
    completedRuns: pbTotalMs !== undefined ? Math.max(1, attempts > 0 ? 1 : 0) : 0,
  };
}

export function exportSpeedrunCategoryToJson(
  category: SpeedrunCategory,
  gameTitle?: string,
): string {
  return JSON.stringify(
    {
      format: "saudades-speedrun-v1",
      ...(gameTitle ? { gameTitle: sanitizeSpeedrunText(gameTitle, 140) } : {}),
      category: sanitizeSpeedrunCategory(category),
    },
    null,
    2,
  );
}

export function importSpeedrunCategoryFromJson(
  jsonText: string,
  createId: () => string = () =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `cat-${Date.now()}`,
): SpeedrunCategory {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    throw new Error("Arquivo JSON vazio.");
  }
  if (jsonText.length > MAX_IMPORT_BYTES) {
    throw new Error("Arquivo JSON excede o limite de 512 KB.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Conteúdo JSON inválido.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Estrutura JSON de speedrun inválida.");
  }
  const obj = parsed as Record<string, unknown>;
  const candidate =
    obj["category"] && typeof obj["category"] === "object" && !Array.isArray(obj["category"])
      ? obj["category"]
      : obj;

  const clean = sanitizeSpeedrunCategory(candidate);
  if (!clean || clean.splits.length === 0) {
    throw new Error("O JSON não contém categoria com splits válidos.");
  }
  return {
    ...clean,
    id: createId(),
  };
}

function sanitizeNumberArray(
  raw: unknown,
  maxLen: number,
  allowNegativeMarker = false,
): number[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: number[] = [];
  for (const val of raw.slice(0, maxLen)) {
    if (typeof val !== "number" || !Number.isFinite(val)) {
      out.push(allowNegativeMarker ? -1 : 0);
      continue;
    }
    if (val < 0) {
      out.push(allowNegativeMarker ? -1 : 0);
    } else {
      out.push(Math.round(val));
    }
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeSpeedrunCategory(raw: unknown): SpeedrunCategory | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = sanitizeSpeedrunText(obj["id"], 80) || "cat-any-percent";
  const name = sanitizeSpeedrunText(obj["name"], 80);
  if (!name) return null;

  const rawSplits = Array.isArray(obj["splits"]) ? obj["splits"] : [];
  const splits = rawSplits
    .map((s) => sanitizeSpeedrunText(s, 120))
    .filter(Boolean)
    .slice(0, MAX_SPLITS_COUNT);
  if (splits.length === 0) return null;

  const rawPb = obj["pbTotalMs"];
  const pbTotalMs =
    typeof rawPb === "number" && Number.isFinite(rawPb) && rawPb > 0
      ? Math.round(rawPb)
      : undefined;

  const pbSplitsMs =
    pbTotalMs !== undefined
      ? sanitizeNumberArray(obj["pbSplitsMs"], splits.length, true)
      : undefined;
  const bestSegmentsMs = sanitizeNumberArray(obj["bestSegmentsMs"], splits.length, false);
  const attempts =
    typeof obj["attempts"] === "number" && Number.isFinite(obj["attempts"]) && obj["attempts"] > 0
      ? Math.round(obj["attempts"])
      : 0;
  const attemptsResetAt =
    typeof obj["attemptsResetAt"] === "number" &&
    Number.isFinite(obj["attemptsResetAt"]) &&
    obj["attemptsResetAt"] > 0
      ? Math.round(obj["attemptsResetAt"])
      : undefined;
  const completedRuns =
    typeof obj["completedRuns"] === "number" &&
    Number.isFinite(obj["completedRuns"]) &&
    obj["completedRuns"] > 0
      ? Math.round(obj["completedRuns"])
      : 0;

  return {
    id,
    name,
    splits,
    ...(pbTotalMs !== undefined ? { pbTotalMs } : {}),
    ...(pbSplitsMs && pbSplitsMs.length === splits.length ? { pbSplitsMs } : {}),
    ...(bestSegmentsMs && bestSegmentsMs.length > 0 ? { bestSegmentsMs } : {}),
    attempts,
    ...(attemptsResetAt !== undefined ? { attemptsResetAt } : {}),
    completedRuns,
  };
}

export function sanitizeSpeedrunRunRecord(raw: unknown): SpeedrunRunRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = sanitizeSpeedrunText(obj["id"], 80);
  const categoryId = sanitizeSpeedrunText(obj["categoryId"], 80);
  const categoryName = sanitizeSpeedrunText(obj["categoryName"], 80);
  if (!id || !categoryId || !categoryName) return null;

  const mode: SpeedrunRunMode = obj["mode"] === "rigorous" ? "rigorous" : "free";
  const valid = Boolean(obj["valid"]);
  const invalidationReason = !valid
    ? sanitizeSpeedrunText(obj["invalidationReason"], 160) || undefined
    : undefined;
  const rawTotal = obj["totalMs"];
  const totalMs =
    typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal >= 0
      ? Math.round(rawTotal)
      : 0;
  const splitsMs = sanitizeNumberArray(obj["splitsMs"], MAX_SPLITS_COUNT, true) ?? [];
  const rawDate = obj["date"];
  const date =
    typeof rawDate === "number" && Number.isFinite(rawDate) && rawDate > 0
      ? Math.round(rawDate)
      : 0;
  if (!date) return null;

  const romCrc32 = sanitizeSpeedrunText(obj["romCrc32"], 24) || undefined;
  const romVerified = typeof obj["romVerified"] === "boolean" ? obj["romVerified"] : undefined;
  const core = sanitizeSpeedrunText(obj["core"], 48) || undefined;

  return {
    id,
    categoryId,
    categoryName,
    mode,
    valid,
    ...(invalidationReason ? { invalidationReason } : {}),
    totalMs,
    splitsMs,
    date,
    ...(romCrc32 ? { romCrc32 } : {}),
    ...(romVerified !== undefined ? { romVerified } : {}),
    ...(core ? { core } : {}),
  };
}

export function sanitizeGameSpeedrunData(raw: unknown): GameSpeedrunData | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawMode = obj["mode"];
  const mode: SpeedrunMode | undefined =
    rawMode === "rigorous" || rawMode === "free" || rawMode === "off" ? rawMode : undefined;

  const rawCategories = Array.isArray(obj["categories"]) ? obj["categories"] : [];
  const categories: SpeedrunCategory[] = [];
  const seenIds = new Set<string>();
  for (const item of rawCategories) {
    const clean = sanitizeSpeedrunCategory(item);
    if (!clean || seenIds.has(clean.id)) continue;
    seenIds.add(clean.id);
    categories.push(clean);
  }

  const rawHistory = Array.isArray(obj["history"]) ? obj["history"] : [];
  const history: SpeedrunRunRecord[] = [];
  const seenHistoryIds = new Set<string>();
  for (const item of rawHistory) {
    const clean = sanitizeSpeedrunRunRecord(item);
    if (!clean || seenHistoryIds.has(clean.id)) continue;
    seenHistoryIds.add(clean.id);
    history.push(clean);
  }
  history.sort((a, b) => b.date - a.date);

  if (categories.length === 0 && history.length === 0 && !mode) {
    return undefined;
  }

  const rawActiveId = sanitizeSpeedrunText(obj["activeCategoryId"], 80);
  const activeCategoryId =
    rawActiveId && categories.some((c) => c.id === rawActiveId) ? rawActiveId : categories[0]?.id;

  return {
    ...(mode ? { mode } : {}),
    categories,
    ...(activeCategoryId ? { activeCategoryId } : {}),
    ...(history.length > 0 ? { history: history.slice(0, MAX_HISTORY_RECORDS) } : {}),
  };
}

function mergeTwoCategories(local: SpeedrunCategory, cloud: SpeedrunCategory): SpeedrunCategory {
  const localPb =
    typeof local.pbTotalMs === "number" && Number.isFinite(local.pbTotalMs) && local.pbTotalMs > 0
      ? local.pbTotalMs
      : undefined;
  const cloudPb =
    typeof cloud.pbTotalMs === "number" && Number.isFinite(cloud.pbTotalMs) && cloud.pbTotalMs > 0
      ? cloud.pbTotalMs
      : undefined;

  let winnerPb: number | undefined;
  let winnerPbSplits: number[] | undefined;
  if (localPb !== undefined && cloudPb !== undefined) {
    if (cloudPb < localPb) {
      winnerPb = cloudPb;
      winnerPbSplits = cloud.pbSplitsMs;
    } else {
      winnerPb = localPb;
      winnerPbSplits = local.pbSplitsMs;
    }
  } else if (localPb !== undefined) {
    winnerPb = localPb;
    winnerPbSplits = local.pbSplitsMs;
  } else if (cloudPb !== undefined) {
    winnerPb = cloudPb;
    winnerPbSplits = cloud.pbSplitsMs;
  }

  const maxSplits = Math.max(
    local.splits.length,
    cloud.splits.length,
    local.bestSegmentsMs?.length ?? 0,
    cloud.bestSegmentsMs?.length ?? 0,
  );
  const mergedBestSegments: number[] = [];
  let hasBest = false;
  for (let i = 0; i < maxSplits; i += 1) {
    const l = local.bestSegmentsMs?.[i];
    const c = cloud.bestSegmentsMs?.[i];
    const lValid = typeof l === "number" && Number.isFinite(l) && l > 0 ? l : undefined;
    const cValid = typeof c === "number" && Number.isFinite(c) && c > 0 ? c : undefined;
    if (lValid !== undefined && cValid !== undefined) {
      mergedBestSegments.push(Math.min(lValid, cValid));
      hasBest = true;
    } else if (lValid !== undefined) {
      mergedBestSegments.push(lValid);
      hasBest = true;
    } else if (cValid !== undefined) {
      mergedBestSegments.push(cValid);
      hasBest = true;
    } else {
      mergedBestSegments.push(0);
    }
  }

  const localResetAt = local.attemptsResetAt ?? 0;
  const cloudResetAt = cloud.attemptsResetAt ?? 0;
  let mergedAttempts = Math.max(local.attempts, cloud.attempts);
  let mergedResetAt: number | undefined = local.attemptsResetAt ?? cloud.attemptsResetAt;
  if (localResetAt > cloudResetAt) {
    mergedAttempts = local.attempts;
    mergedResetAt = local.attemptsResetAt;
  } else if (cloudResetAt > localResetAt) {
    mergedAttempts = cloud.attempts;
    mergedResetAt = cloud.attemptsResetAt;
  }

  return {
    ...local,
    splits: local.splits.length > 0 ? local.splits : cloud.splits,
    attempts: mergedAttempts,
    ...(mergedResetAt !== undefined ? { attemptsResetAt: mergedResetAt } : {}),
    completedRuns: Math.max(local.completedRuns, cloud.completedRuns),
    ...(winnerPb !== undefined ? { pbTotalMs: winnerPb } : {}),
    ...(winnerPbSplits ? { pbSplitsMs: [...winnerPbSplits] } : {}),
    ...(hasBest ? { bestSegmentsMs: mergedBestSegments } : {}),
  };
}

export function mergeGameSpeedrunData(
  local: GameSpeedrunData | undefined,
  cloud: GameSpeedrunData | undefined,
): GameSpeedrunData | undefined {
  const cleanLocal = sanitizeGameSpeedrunData(local);
  const cleanCloud = sanitizeGameSpeedrunData(cloud);
  if (!cleanLocal && !cleanCloud) return undefined;
  if (!cleanLocal) return cleanCloud;
  if (!cleanCloud) return cleanLocal;

  const mergedCategories = cleanLocal.categories.map((c) => ({ ...c }));
  for (const cloudCat of cleanCloud.categories) {
    const cloudNameKey = cloudCat.name.toLowerCase();
    const idx = mergedCategories.findIndex(
      (l) => l.id === cloudCat.id || l.name.toLowerCase() === cloudNameKey,
    );
    if (idx >= 0) {
      mergedCategories[idx] = mergeTwoCategories(mergedCategories[idx]!, cloudCat);
    } else {
      mergedCategories.push({ ...cloudCat });
    }
  }

  const historyMap = new Map<string, SpeedrunRunRecord>();
  for (const r of [...(cleanLocal.history ?? []), ...(cleanCloud.history ?? [])]) {
    if (!historyMap.has(r.id)) {
      historyMap.set(r.id, r);
    }
  }
  const mergedHistory = [...historyMap.values()]
    .sort((a, b) => b.date - a.date)
    .slice(0, MAX_HISTORY_RECORDS);

  const mode = cleanLocal.mode ?? cleanCloud.mode;
  const activeCategoryId =
    cleanLocal.activeCategoryId &&
    mergedCategories.some((c) => c.id === cleanLocal.activeCategoryId)
      ? cleanLocal.activeCategoryId
      : cleanCloud.activeCategoryId &&
          mergedCategories.some((c) => c.id === cleanCloud.activeCategoryId)
        ? cleanCloud.activeCategoryId
        : mergedCategories[0]?.id;

  return {
    ...(mode ? { mode } : {}),
    categories: mergedCategories,
    ...(activeCategoryId ? { activeCategoryId } : {}),
    ...(mergedHistory.length > 0 ? { history: mergedHistory } : {}),
  };
}

function sanitizeHotkeyBinding(
  raw: unknown,
  fallback: SpeedrunHotkeyBinding,
): SpeedrunHotkeyBinding {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...(fallback.keyboardCode ? { keyboardCode: fallback.keyboardCode } : {}),
      ...(fallback.gamepadTokens ? { gamepadTokens: [...fallback.gamepadTokens] } : {}),
    };
  }
  const obj = raw as Record<string, unknown>;
  const keyboardCode =
    obj["keyboardCode"] === ""
      ? undefined
      : typeof obj["keyboardCode"] === "string" && obj["keyboardCode"].trim()
        ? obj["keyboardCode"].trim().slice(0, 32)
        : fallback.keyboardCode;

  let gamepadTokens: UniversalGamepadInputCode[] | undefined;
  if (Array.isArray(obj["gamepadTokens"])) {
    const clean = obj["gamepadTokens"]
      .filter((t): t is UniversalGamepadInputCode => typeof t === "string" && t.trim().length > 0)
      .slice(0, 4);
    gamepadTokens = isReservedPauseGamepadCombo(clean) ? [] : clean;
  } else {
    gamepadTokens = fallback.gamepadTokens ? [...fallback.gamepadTokens] : undefined;
  }

  return {
    ...(keyboardCode ? { keyboardCode } : {}),
    ...(gamepadTokens !== undefined ? { gamepadTokens } : {}),
  };
}

export function sanitizeSpeedrunSettingsConfig(raw: unknown): SpeedrunSettingsConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      hudLayout: DEFAULT_SPEEDRUN_SETTINGS_CONFIG.hudLayout,
      hotkeys: {
        splitOrStart: { ...DEFAULT_SPEEDRUN_HOTKEYS.splitOrStart },
        reset: { ...DEFAULT_SPEEDRUN_HOTKEYS.reset },
        pause: { ...DEFAULT_SPEEDRUN_HOTKEYS.pause },
        undo: { ...DEFAULT_SPEEDRUN_HOTKEYS.undo },
        skip: { ...DEFAULT_SPEEDRUN_HOTKEYS.skip },
        finish: { ...DEFAULT_SPEEDRUN_HOTKEYS.finish },
      },
    };
  }
  const obj = raw as Record<string, unknown>;
  const hudLayout: SpeedrunHudLayout = obj["hudLayout"] === "floating" ? "floating" : "dock";
  const rawHotkeys =
    obj["hotkeys"] && typeof obj["hotkeys"] === "object" && !Array.isArray(obj["hotkeys"])
      ? (obj["hotkeys"] as Record<string, unknown>)
      : {};

  return {
    hudLayout,
    hotkeys: {
      splitOrStart: sanitizeHotkeyBinding(
        rawHotkeys["splitOrStart"],
        DEFAULT_SPEEDRUN_HOTKEYS.splitOrStart,
      ),
      reset: sanitizeHotkeyBinding(rawHotkeys["reset"], DEFAULT_SPEEDRUN_HOTKEYS.reset),
      pause: sanitizeHotkeyBinding(rawHotkeys["pause"], DEFAULT_SPEEDRUN_HOTKEYS.pause),
      undo: sanitizeHotkeyBinding(rawHotkeys["undo"], DEFAULT_SPEEDRUN_HOTKEYS.undo),
      skip: sanitizeHotkeyBinding(rawHotkeys["skip"], DEFAULT_SPEEDRUN_HOTKEYS.skip),
      finish: sanitizeHotkeyBinding(rawHotkeys["finish"], DEFAULT_SPEEDRUN_HOTKEYS.finish),
    },
  };
}

export function isReservedPauseGamepadCombo(tokens: readonly UniversalGamepadInputCode[]): boolean {
  if (tokens.length === 0) return false;
  const set = new Set(tokens);
  if (set.has("btn:16")) return true;
  if (set.has("btn:8") && set.has("btn:9")) return true;
  return false;
}

export function matchesGamepadHotkey(
  activeTokens: ReadonlySet<string>,
  bindingTokens: readonly UniversalGamepadInputCode[] | undefined,
): boolean {
  if (!bindingTokens || bindingTokens.length === 0) return false;
  if (isReservedPauseGamepadCombo(bindingTokens)) return false;
  return bindingTokens.every((t) => activeTokens.has(t));
}

export function formatKeyboardCodeLabel(code?: string | undefined): string {
  if (!code) return "Não definido";
  if (code === "Space") return "Espaço";
  if (code === "Backspace") return "Backspace";
  if (code === "PageDown") return "PageDown";
  if (code === "PageUp") return "PageUp";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

export function formatGamepadComboLabel(
  tokens?: readonly UniversalGamepadInputCode[] | undefined,
): string {
  if (!tokens || tokens.length === 0) return "Não definido";
  const tokenLabel = (t: string): string => {
    switch (t) {
      case "btn:0":
        return "A / Cruz";
      case "btn:1":
        return "B / Círculo";
      case "btn:2":
        return "X / Quadrado";
      case "btn:3":
        return "Y / Triângulo";
      case "btn:4":
        return "L1 / LB";
      case "btn:5":
        return "R1 / RB";
      case "btn:6":
        return "L2 / LT";
      case "btn:7":
        return "R2 / RT";
      case "btn:8":
        return "Select";
      case "btn:9":
        return "Start";
      case "btn:10":
        return "L3";
      case "btn:11":
        return "R3";
      case "btn:12":
        return "D-Pad ↑";
      case "btn:13":
        return "D-Pad ↓";
      case "btn:14":
        return "D-Pad ←";
      case "btn:15":
        return "D-Pad →";
      default:
        return t;
    }
  };
  return tokens.map(tokenLabel).join(" + ");
}
