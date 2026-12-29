// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GameCoverTile } from "@/components/nexo/GameCoverTile";
import { PhysicalMedia } from "@/components/nexo/PhysicalMedia";
import {
  clearCoverTileCaches,
  COVER_TEMPLATES,
  computeCoverBoxSize,
  getCoverTemplate,
  isAspectRatioCompatible,
  resolveGameBoxArtUrl,
} from "@/data/cover-templates";
import { getSystem, SYSTEMS } from "@/data/systems";
import type { Game } from "@/lib/library-core";

function mockImgDimensions(img: HTMLImageElement, naturalWidth: number, naturalHeight: number) {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: naturalWidth });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: naturalHeight });
}

describe("Cover templates & GameCoverTile", () => {
  const snes = getSystem("snes")!;
  const ps2 = getSystem("ps2")!;

  afterEach(() => {
    clearCoverTileCaches();
    vi.restoreAllMocks();
  });

  it("registers standard aspect ratios for every system and configures SNES PNG template", () => {
    for (const system of SYSTEMS) {
      expect(COVER_TEMPLATES[system.id]).toBeDefined();
      expect(getCoverTemplate(system.id).aspectRatio).toBeGreaterThan(0);
    }

    const snesTemplate = getCoverTemplate("snes");
    expect(snesTemplate.aspectRatio).toBeCloseTo(720 / 520, 4);
    expect(snesTemplate.templateUrl).toBeTruthy();
    expect(snesTemplate.windowRect).toEqual({
      left: "0.97%",
      top: "4.81%",
      width: "82.22%",
      height: "73.27%",
    });

    expect(getCoverTemplate("saturn").aspectRatio).toBeCloseTo(480 / 800, 4);
    expect(getCoverTemplate("ps1").aspectRatio).toBe(1);
    expect(getCoverTemplate("ps3").aspectRatio).toBeCloseTo(560 / 720, 4);
    expect(getCoverTemplate("psp").aspectRatio).toBeCloseTo(460 / 780, 4);
    expect(getCoverTemplate("psvita").aspectRatio).toBeCloseTo(520 / 670, 4);
    expect(getCoverTemplate("switch").aspectRatio).toBeCloseTo(480 / 780, 4);
    expect(getCoverTemplate("ps2").aspectRatio).toBeCloseTo(520 / 720, 4);

    // Uniform dimensions match standard aspect ratios
    const snesActive = computeCoverBoxSize(snesTemplate.aspectRatio, true);
    expect(snesActive).toEqual({ width: 260, height: 188 });

    // Responsive bounds scale covers proportionally for 1080p/4K shelves
    const snes4k = computeCoverBoxSize(snesTemplate.aspectRatio, true, {
      maxWidth: 420,
      maxHeight: 340,
    });
    expect(snes4k).toEqual({ width: 420, height: 303 });
    expect(snes4k.width / snes4k.height).toBeCloseTo(snesTemplate.aspectRatio, 2);

    // Aspect ratio tolerance (±18%)
    expect(isAspectRatioCompatible(720, 520, 720 / 520)).toBe(true);
    expect(isAspectRatioCompatible(640, 480, 720 / 520)).toBe(true); // 4:3 USA SNES box
    expect(isAspectRatioCompatible(340, 620, 720 / 520)).toBe(false); // vertical JP box
  });

  it("Case 1: renders matching SNES 4:3/720x520 box art directly with object-cover and no template overlay", () => {
    const usaSnes: Game = {
      id: "g-usa",
      systemId: "snes",
      title: "Super Mario World",
      officialName: "Super Mario World (USA)",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const resolved = resolveGameBoxArtUrl(usaSnes, "snes");
    expect(resolved).toContain("/Named_Boxarts/Super%20Mario%20World%20(USA).png");

    const { container } = render(<GameCoverTile game={usaSnes} system={snes} active />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(resolved);

    mockImgDimensions(img, 640, 480);
    fireEvent.load(img);

    const imgsAfter = container.querySelectorAll("img");
    expect(imgsAfter).toHaveLength(1);
    expect(imgsAfter[0]!.className).toContain("object-cover");
  });

  it("Case 2: frames mismatched vertical Japanese box art inside SNES template windowRect with backdrop blur", () => {
    const jpSnes: Game = {
      id: "g-jp",
      systemId: "snes",
      title: "Chrono Trigger",
      officialName: "Chrono Trigger (Japan)",
      coverUrl: "https://covers.local/chrono-jp-vertical.png",
      availability: "missing",
      favorite: true,
      plays: 0,
      addedAt: "",
    };

    const { container } = render(<GameCoverTile game={jpSnes} system={snes} active />);
    const initialImg = container.querySelector("img")!;
    expect(initialImg.className).toContain("object-contain");
    expect(initialImg.className).toContain("brightness-[0.72]");
    expect(screen.getByLabelText("Favorito")).toBeTruthy();

    mockImgDimensions(initialImg, 340, 620);
    fireEvent.load(initialImg);

    const imgs = [...container.querySelectorAll("img")];
    // Blurred backdrop + sharp foreground + SNES PNG template overlay
    expect(imgs).toHaveLength(3);
    expect(imgs[0]!.className).toContain("blur-md");
    expect(imgs[1]!.className).toContain("object-contain");
    expect(imgs[2]!.getAttribute("src")).toBe(getCoverTemplate("snes").templateUrl);

    const windowEl = imgs[0]!.parentElement!;
    expect(windowEl.style.left).toBe("0.97%");
    expect(windowEl.style.top).toBe("4.81%");
    expect(windowEl.style.width).toBe("82.22%");
    expect(windowEl.style.height).toBe("73.27%");
  });

  it("Case 3: cascades through Named_Titles -> Named_Snaps -> Wikipedia -> clean title card inside template PNG", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ type: "standard" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const protoGame: Game = {
      id: "dat-missing-snes-proto",
      systemId: "snes",
      title: "Star Fox 2 (USA) (Proto)",
      officialName: "Star Fox 2 (USA) (Proto)",
      availability: "missing",
      favorite: false,
      plays: 0,
      addedAt: "",
    };

    const { container } = render(<GameCoverTile game={protoGame} system={snes} active />);

    // 1. Named_Boxarts fails -> falls back to Named_Titles
    const boxImg = container.querySelector("img")!;
    expect(boxImg.getAttribute("src")).toContain("/Named_Boxarts/");
    fireEvent.error(boxImg);

    const titleScreenImg = [...container.querySelectorAll("img")].find((i) =>
      i.getAttribute("src")?.includes("/Named_Titles/"),
    )!;
    expect(titleScreenImg).toBeTruthy();
    expect(screen.getByText("Star Fox 2")).toBeTruthy();
    fireEvent.error(titleScreenImg);

    // 2. Named_Titles fails -> falls back to Named_Snaps
    const snapImg = [...container.querySelectorAll("img")].find((i) =>
      i.getAttribute("src")?.includes("/Named_Snaps/"),
    )!;
    expect(snapImg).toBeTruthy();
    fireEvent.error(snapImg);

    // 3. Named_Snaps fails -> queries Wikipedia REST API and falls back to clean title card inside SNES template
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => {
      const imgs = [...container.querySelectorAll("img")];
      expect(imgs).toHaveLength(1);
      expect(imgs[0]!.getAttribute("src")).toBe(getCoverTemplate("snes").templateUrl);
    });
    expect(screen.getByText("Star Fox 2")).toBeTruthy();
  });

  it("Case 3 Wikipedia hit: uses Wikipedia thumbnail inside template window when Libretro art is absent", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "standard",
          thumbnail: { source: "https://upload.wikimedia.org/star_fox_2.jpg" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const noBoxGame: Game = {
      id: "g-wiki",
      systemId: "ps2",
      title: "Custom Homebrew",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "",
    };

    const { container } = render(<GameCoverTile game={noBoxGame} system={ps2} active />);
    // Trigger error on box, title, snap
    fireEvent.error(container.querySelector("img")!);
    fireEvent.error(
      [...container.querySelectorAll("img")].find((i) =>
        i.getAttribute("src")?.includes("/Named_Titles/"),
      )!,
    );
    fireEvent.error(
      [...container.querySelectorAll("img")].find((i) =>
        i.getAttribute("src")?.includes("/Named_Snaps/"),
      )!,
    );

    await waitFor(() => {
      const imgs = [...container.querySelectorAll("img")];
      expect(
        imgs.some((i) => i.getAttribute("src") === "https://upload.wikimedia.org/star_fox_2.jpg"),
      ).toBe(true);
    });
    expect(screen.getByText("Custom Homebrew")).toBeTruthy();
  });

  it("registers Master System background cover template and layers it behind object-contain art without affecting other systems", () => {
    const sms = getSystem("mastersystem")!;
    const smsTemplate = getCoverTemplate("mastersystem");

    expect(smsTemplate.backgroundTemplateUrl).toBeTruthy();
    expect(smsTemplate.backgroundColor).toBe("#ffffff");
    expect(smsTemplate.aspectRatio).toBeCloseTo(1700 / 2400, 4);
    expect(getCoverTemplate("ps2").backgroundTemplateUrl).toBeUndefined();
    expect(getCoverTemplate("megadrive").backgroundTemplateUrl).toBeUndefined();

    const alexKidd: Game = {
      id: "g-sms-1",
      systemId: "mastersystem",
      title: "Alex Kidd in Miracle World",
      coverUrl: "https://covers.local/alex-kidd-sms.png",
      availability: "available",
      favorite: true,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const { container } = render(<GameCoverTile game={alexKidd} system={sms} active />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.backgroundColor).toBe("rgb(255, 255, 255)");

    const bgImg = screen.getByTestId("cover-bg-template") as HTMLImageElement;
    expect(bgImg.getAttribute("src")).toBe(smsTemplate.backgroundTemplateUrl);
    expect(bgImg.className).toContain("object-cover");
    expect(bgImg.getAttribute("decoding")).toBe("async");

    const artImg = [...container.querySelectorAll("img")].find(
      (i) => i.getAttribute("src") === "https://covers.local/alex-kidd-sms.png",
    )!;
    expect(artImg.className).toContain("object-contain");

    // Even after matching natural dimensions load, art MUST remain object-contain so the grid stays visible
    mockImgDimensions(artImg, 1700, 2400);
    fireEvent.load(artImg);
    expect(artImg.className).toContain("object-contain");
    expect(artImg.className).not.toContain("object-cover");
    expect(screen.getByLabelText("Favorito")).toBeTruthy();

    // PhysicalMedia also layers the grid behind object-contain cover while keeping the cartridge layered in front
    const pm = render(<PhysicalMedia game={alexKidd} system={sms} />);
    const pmBg = pm.getByTestId("physical-media-bg-template") as HTMLImageElement;
    expect(pmBg.getAttribute("src")).toBe(smsTemplate.backgroundTemplateUrl);
    const pmBoxCover = pm.container.querySelector('img[alt="Capa de Alex Kidd in Miracle World"]')!;
    expect(pmBoxCover.className).toContain("object-contain");
    expect(pm.getByText("Capinha + cartucho")).toBeTruthy();
  });

  it("renders high-contrast dark title over Master System grid template when cover art is missing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ type: "standard" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const sms = getSystem("mastersystem")!;
    const smsNoArt: Game = {
      id: "dat-missing-sms-1",
      systemId: "mastersystem",
      title: "Phantasy Star (USA)",
      officialName: "Phantasy Star (USA)",
      availability: "missing",
      favorite: false,
      plays: 0,
      addedAt: "",
    };

    const { container } = render(<GameCoverTile game={smsNoArt} system={sms} active />);
    const boxImg = [...container.querySelectorAll("img")].find((i) =>
      i.getAttribute("src")?.includes("/Named_Boxarts/"),
    )!;
    fireEvent.error(boxImg);

    const titleImg = [...container.querySelectorAll("img")].find((i) =>
      i.getAttribute("src")?.includes("/Named_Titles/"),
    )!;
    fireEvent.error(titleImg);

    const snapImg = [...container.querySelectorAll("img")].find((i) =>
      i.getAttribute("src")?.includes("/Named_Snaps/"),
    )!;
    fireEvent.error(snapImg);

    await waitFor(() => {
      const titleEl = screen.getByText("Phantasy Star");
      expect(titleEl.className).toContain("text-zinc-900");
    });
    expect(screen.getByTestId("cover-bg-template")).toBeTruthy();
  });
});
