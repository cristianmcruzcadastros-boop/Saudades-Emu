import type { CSSProperties } from "react";

import type { GameSystem } from "@/data/systems";

const DARK_TEXT = "#111318";
const LIGHT_TEXT = "#ffffff";

function luminance(hex: string): number {
  const n = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Text color (dark or white) with the better contrast on a given accent. */
export function readableOn(hex: string): string {
  return contrastRatio(hex, DARK_TEXT) >= contrastRatio(hex, LIGHT_TEXT) ? DARK_TEXT : LIGHT_TEXT;
}

/** CSS variables that recolor everything inside to a console's palette. */
export function consoleStyle(system: Pick<GameSystem, "palette">): CSSProperties {
  const { base, accent, glow } = system.palette;
  return {
    "--brand": accent,
    "--brand-foreground": readableOn(accent),
    "--brand-2": glow,
    "--console-base": base,
  } as CSSProperties;
}
