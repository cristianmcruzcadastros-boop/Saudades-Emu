// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BrandBackground, UNIFIED_HOME_BACKGROUND } from "@/components/nexo/BrandBackground";
import { getSystem } from "@/data/systems";

describe("BrandBackground", () => {
  it("renders unified background by default and switches to SNES custom background when selected", () => {
    const snes = getSystem("snes")!;
    const { container, rerender } = render(
      <BrandBackground brand="retro" tintKey="nes" useUnified />,
    );

    const img = () => container.querySelector("img");
    expect(img()?.getAttribute("src")).toBe(UNIFIED_HOME_BACKGROUND);

    rerender(
      <BrandBackground
        brand={snes.brand}
        tintKey={snes.id}
        useUnified
        customBackground={snes.background}
      />,
    );
    expect(img()?.getAttribute("src")).toBe(snes.background);

    rerender(<BrandBackground brand="nintendo" tintKey="n64" useUnified />);
    expect(img()?.getAttribute("src")).toBe(UNIFIED_HOME_BACKGROUND);
  });
});
