export type ConfigFilePatch =
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "ini";
      sections: Record<string, Record<string, string>>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "cfg";
      entries: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "space-ini";
      entries: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "json";
      patch: Record<string, unknown>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "xml";
      rootTag?: string;
      paths: Record<string, string>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "yaml";
      sections: Record<string, Record<string, string | number | boolean>>;
    }
  | {
      relativePath: string;
      alternatePaths?: string[];
      format: "toml";
      tables: Record<string, Record<string, string | number | boolean>>;
    };

function detectLineEnding(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function mergeIniContent(
  existing: string,
  sections: Record<string, Record<string, string>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingBySection = new Map<string, Map<string, string>>();
  for (const [sec, kv] of Object.entries(sections)) {
    const map = new Map<string, string>();
    for (const [k, v] of Object.entries(kv)) {
      map.set(k, v);
    }
    remainingBySection.set(sec, map);
  }

  const findSectionKey = (rawHeader: string): string | undefined => {
    for (const key of remainingBySection.keys()) {
      if (key.toLowerCase() === rawHeader.toLowerCase()) return key;
    }
    return undefined;
  };

  const out: string[] = [];
  let currentSection: string | undefined;

  const flushSectionMissing = (sec: string | undefined) => {
    if (!sec) return;
    const rem = remainingBySection.get(sec);
    if (!rem || rem.size === 0) return;

    let trailingBlanks = 0;
    while (trailingBlanks < out.length && out[out.length - 1 - trailingBlanks]?.trim() === "") {
      trailingBlanks += 1;
    }
    const insertIdx = out.length - trailingBlanks;
    const additions: string[] = [];
    for (const [k, v] of rem.entries()) {
      additions.push(`${k} = ${v}`);
    }
    rem.clear();
    out.splice(insertIdx, 0, ...additions);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const secMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (secMatch) {
      flushSectionMissing(currentSection);
      currentSection = findSectionKey(secMatch[1]!.trim());
      out.push(line);
      continue;
    }

    if (currentSection && trimmed && !trimmed.startsWith(";") && !trimmed.startsWith("#")) {
      const eqIdx = line.indexOf("=");
      if (eqIdx > 0) {
        const rawKey = line.slice(0, eqIdx).trim();
        const rem = remainingBySection.get(currentSection);
        if (rem) {
          let matchedKey: string | undefined;
          for (const candidate of rem.keys()) {
            if (candidate.toLowerCase() === rawKey.toLowerCase()) {
              matchedKey = candidate;
              break;
            }
          }
          if (matchedKey !== undefined) {
            const nextVal = rem.get(matchedKey)!;
            rem.delete(matchedKey);
            out.push(`${rawKey} = ${nextVal}`);
            continue;
          }
        }
      }
    }

    out.push(line);
  }

  flushSectionMissing(currentSection);

  for (const [sec, rem] of remainingBySection.entries()) {
    if (rem.size === 0) continue;
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    out.push(`[${sec}]`);
    for (const [k, v] of rem.entries()) {
      out.push(`${k} = ${v}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function mergeCfgContent(existing: string, entries: Record<string, string>): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remaining = new Map<string, string>(Object.entries(entries));
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      out.push(line);
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      if (remaining.has(key)) {
        const val = remaining.get(key)!.replace(/["\r\n]/g, "");
        remaining.delete(key);
        out.push(`${key} = "${val}"`);
        continue;
      }
    }
    out.push(line);
  }

  for (const [key, rawVal] of remaining.entries()) {
    const val = rawVal.replace(/["\r\n]/g, "");
    out.push(`${key} = "${val}"`);
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function mergeSpaceIniContent(existing: string, entries: Record<string, string>): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remaining = new Map<string, string>(Object.entries(entries));
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      out.push(line);
      continue;
    }
    const match = /^([a-zA-Z0-9_.-]+)(\s+)(.*)$/.exec(trimmed);
    if (match) {
      const key = match[1]!;
      if (remaining.has(key)) {
        const val = remaining.get(key)!;
        remaining.delete(key);
        const pad = " ".repeat(Math.max(2, 26 - key.length));
        out.push(`${key}${pad}${val}`);
        continue;
      }
    }
    out.push(line);
  }

  for (const [key, val] of remaining.entries()) {
    const pad = " ".repeat(Math.max(2, 26 - key.length));
    out.push(`${key}${pad}${val}`);
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function deepMergeObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof out[key] === "object" &&
      out[key] !== null &&
      !Array.isArray(out[key])
    ) {
      out[key] = deepMergeObjects(
        out[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

function mergeJsonContent(existing: string, patch: Record<string, unknown>): string {
  let base: Record<string, unknown> = {};
  if (existing.trim()) {
    try {
      const parsed = JSON.parse(existing) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        base = parsed as Record<string, unknown>;
      }
    } catch {
      base = {};
    }
  }
  return `${JSON.stringify(deepMergeObjects(base, patch), null, 2)}\n`;
}

function escapeXmlValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function upsertXmlInsideBlock(
  block: string,
  segments: string[],
  value: string,
  indent: string,
): string {
  const tag = segments[0]!;
  const safeVal = escapeXmlValue(value);
  const leafRe = new RegExp(`(<${tag}>)([\\s\\S]*?)(</${tag}>)`);
  const selfClosingRe = new RegExp(`<${tag}\\s*/>`);

  if (segments.length === 1) {
    if (leafRe.test(block)) {
      return block.replace(leafRe, `$1${safeVal}$3`);
    }
    if (selfClosingRe.test(block)) {
      return block.replace(selfClosingRe, `<${tag}>${safeVal}</${tag}>`);
    }
    return `${block.replace(/\s*$/, "")}\n${indent}<${tag}>${safeVal}</${tag}>\n`;
  }

  const rest = segments.slice(1);
  if (leafRe.test(block)) {
    return block.replace(leafRe, (_full, open: string, inner: string, close: string) => {
      const updatedInner = upsertXmlInsideBlock(inner, rest, value, `${indent}    `);
      return `${open}${updatedInner}${updatedInner.endsWith("\n") ? indent : ""}${close}`;
    });
  }

  const nestedInner = upsertXmlInsideBlock("", rest, value, `${indent}    `);
  return `${block.replace(/\s*$/, "")}\n${indent}<${tag}>${nestedInner}${indent}</${tag}>\n`;
}

function mergeXmlContent(
  existing: string,
  paths: Record<string, string>,
  rootTag = "content",
): string {
  let doc = existing.trim();
  if (!doc) {
    doc = `<?xml version="1.0" encoding="UTF-8"?>\n<${rootTag}>\n</${rootTag}>\n`;
  }

  const rootOpenRe = new RegExp(`(<${rootTag}\\b[^>]*>)([\\s\\S]*?)(</${rootTag}>)`);
  for (const [pathKey, value] of Object.entries(paths)) {
    const segments = pathKey.split("/").filter(Boolean);
    if (segments.length === 0) continue;

    if (rootOpenRe.test(doc)) {
      doc = doc.replace(rootOpenRe, (_m, open: string, inner: string, close: string) => {
        const updatedInner = upsertXmlInsideBlock(inner, segments, value, "    ");
        return `${open}${updatedInner}${close}`;
      });
    } else {
      doc = upsertXmlInsideBlock(doc, segments, value, "    ");
    }
  }

  return doc.endsWith("\n") ? doc : `${doc}\n`;
}

function formatYamlScalar(value: string | number | boolean): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (/^[a-zA-Z0-9_.:-]+$/.test(value) && value !== "true" && value !== "false") {
    return value;
  }
  return `"${value.replace(/"/g, '\\"')}"`;
}

function mergeYamlContent(
  existing: string,
  sections: Record<string, Record<string, string | number | boolean>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingBySection = new Map<string, Map<string, string | number | boolean>>();
  for (const [sec, kv] of Object.entries(sections)) {
    remainingBySection.set(sec, new Map(Object.entries(kv)));
  }

  const out: string[] = [];
  let activeSection: string | undefined;
  let sectionIndent = "  ";

  const flushYamlSection = (sec: string | undefined) => {
    if (!sec) return;
    const rem = remainingBySection.get(sec);
    if (!rem || rem.size === 0) return;
    for (const [k, v] of rem.entries()) {
      out.push(`${sectionIndent}${k}: ${formatYamlScalar(v)}`);
    }
    rem.clear();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      out.push(line);
      continue;
    }

    const indentLen = line.length - line.trimStart().length;
    if (indentLen === 0) {
      const topMatch = /^([^:#]+):\s*(.*)$/.exec(trimmed);
      if (topMatch) {
        flushYamlSection(activeSection);
        const secName = topMatch[1]!.trim();
        activeSection = remainingBySection.has(secName) ? secName : undefined;
        sectionIndent = "  ";
        if (activeSection && topMatch[2] === "{}") {
          out.push(`${secName}:`);
          continue;
        }
      }
      out.push(line);
      continue;
    }

    if (activeSection) {
      const keyMatch = /^(\s+)([^:#]+):(.*)$/.exec(line);
      if (keyMatch && keyMatch[1]!.length <= 4) {
        sectionIndent = keyMatch[1]!;
        const key = keyMatch[2]!.trim();
        const rem = remainingBySection.get(activeSection);
        if (rem && rem.has(key)) {
          const val = rem.get(key)!;
          rem.delete(key);
          out.push(`${sectionIndent}${key}: ${formatYamlScalar(val)}`);
          continue;
        }
      }
    }

    out.push(line);
  }

  flushYamlSection(activeSection);

  for (const [sec, rem] of remainingBySection.entries()) {
    if (rem.size === 0) continue;
    out.push(`${sec}:`);
    for (const [k, v] of rem.entries()) {
      out.push(`  ${k}: ${formatYamlScalar(v)}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

function formatTomlScalar(value: string | number | boolean): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return `'${value.replace(/'/g, "\\'")}'`;
}

function mergeTomlContent(
  existing: string,
  tables: Record<string, Record<string, string | number | boolean>>,
): string {
  const eol = detectLineEnding(existing);
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const remainingByTable = new Map<string, Map<string, string | number | boolean>>();
  for (const [tbl, kv] of Object.entries(tables)) {
    remainingByTable.set(tbl, new Map(Object.entries(kv)));
  }

  const out: string[] = [];
  let currentTable: string | undefined;

  const flushTable = (tbl: string | undefined) => {
    if (!tbl) return;
    const rem = remainingByTable.get(tbl);
    if (!rem || rem.size === 0) return;
    let trailingBlanks = 0;
    while (trailingBlanks < out.length && out[out.length - 1 - trailingBlanks]?.trim() === "") {
      trailingBlanks += 1;
    }
    const insertIdx = out.length - trailingBlanks;
    const additions: string[] = [];
    for (const [k, v] of rem.entries()) {
      additions.push(`${k} = ${formatTomlScalar(v)}`);
    }
    rem.clear();
    out.splice(insertIdx, 0, ...additions);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const tblMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (tblMatch) {
      flushTable(currentTable);
      const tblName = tblMatch[1]!.trim();
      currentTable = remainingByTable.has(tblName) ? tblName : undefined;
      out.push(line);
      continue;
    }

    if (currentTable && trimmed && !trimmed.startsWith("#")) {
      const eqIdx = line.indexOf("=");
      if (eqIdx > 0) {
        const key = line.slice(0, eqIdx).trim();
        const rem = remainingByTable.get(currentTable);
        if (rem && rem.has(key)) {
          const val = rem.get(key)!;
          rem.delete(key);
          out.push(`${key} = ${formatTomlScalar(val)}`);
          continue;
        }
      }
    }

    out.push(line);
  }

  flushTable(currentTable);

  for (const [tbl, rem] of remainingByTable.entries()) {
    if (rem.size === 0) continue;
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    out.push(`[${tbl}]`);
    for (const [k, v] of rem.entries()) {
      out.push(`${k} = ${formatTomlScalar(v)}`);
    }
  }

  return out.length > 0 ? `${out.join(eol)}${eol}` : "";
}

export function applyConfigFilePatch(existing: string, patch: ConfigFilePatch): string {
  switch (patch.format) {
    case "ini":
      return mergeIniContent(existing, patch.sections);
    case "cfg":
      return mergeCfgContent(existing, patch.entries);
    case "space-ini":
      return mergeSpaceIniContent(existing, patch.entries);
    case "json":
      return mergeJsonContent(existing, patch.patch);
    case "xml":
      return mergeXmlContent(existing, patch.paths, patch.rootTag);
    case "yaml":
      return mergeYamlContent(existing, patch.sections);
    case "toml":
      return mergeTomlContent(existing, patch.tables);
  }
}
