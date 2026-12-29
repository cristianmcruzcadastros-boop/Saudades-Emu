// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GameGallery } from "@/components/nexo/GameGallery";
import { getSystem } from "@/data/systems";
import type { Game } from "@/lib/library-core";

function mockImgWidth(img: HTMLImageElement, naturalWidth: number) {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: naturalWidth });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: 224 });
}

describe("GameGallery", () => {
  const snes = getSystem("snes")!;

  it("fills frame with blurred backdrop, shows clean game title in top-left, and activates pixelated for <=480px", () => {
    const game: Game = {
      id: "g-fzero",
      systemId: "snes",
      title: "F-Zero (USA) (Rev 1)",
      screenshots: [
        "https://img.local/fzero-menu.png",
        "https://img.local/fzero-play1.png",
        "",
        "",
        "",
        "",
      ],
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const { container } = render(<GameGallery game={game} system={snes} />);

    const imgs = [...container.querySelectorAll("img")];
    expect(imgs).toHaveLength(2);

    const backdropImg = imgs[0]!;
    const mainImg = imgs[1]!;

    expect(backdropImg.getAttribute("src")).toBe("https://img.local/fzero-menu.png");
    expect(backdropImg.className).toContain("blur-2xl");
    expect(backdropImg.className).toContain("object-cover");
    expect(backdropImg.className).toContain("brightness-[0.45]");

    expect(mainImg.getAttribute("src")).toBe("https://img.local/fzero-menu.png");
    expect(mainImg.className).toContain("object-contain");
    expect(mainImg.className).toContain("max-h-[96%]");

    // Retro 8/16-bit screenshot (<= 480px wide) enables pixelated rendering
    mockImgWidth(mainImg, 256);
    fireEvent.load(mainImg);
    expect(mainImg.className).toContain("[image-rendering:pixelated]");

    // Clean game title in top-left & counter top-right
    const caption = container.querySelector("figcaption");
    expect(caption?.textContent).toBe("F-Zero");
    expect(caption?.className).toContain("break-words");
    expect(caption?.className).not.toContain("truncate");
    expect(screen.getByText("1 / 2")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Próxima tela"));
    expect(container.querySelector("figcaption")?.textContent).toBe("F-Zero");
    expect(screen.getByText("2 / 2")).toBeTruthy();
  });

  it("displays clean game title on fallback showcase when game has no screenshots", () => {
    const game: Game = {
      id: "g-long",
      systemId: "snes",
      title: "International Superstar Soccer Deluxe (Europe) (En,Fr,De)",
      screenshots: ["", "", "", "", "", ""],
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const { container } = render(<GameGallery game={game} system={snes} />);
    const caption = container.querySelector("figcaption");
    expect(caption?.textContent).toBe("International Superstar Soccer Deluxe");
    expect(caption?.className).toContain("break-words");
  });

  it("renders ONLY the 4 existing screenshot pills out of 10 slots and removes broken images dynamically", () => {
    const game: Game = {
      id: "g-four",
      systemId: "snes",
      title: "Super Metroid (USA)",
      screenshots: [
        "https://img.local/sm-menu.png",
        "https://img.local/sm-gp1.png",
        "https://img.local/sm-gp2.png",
        "https://img.local/sm-gp3.png",
        "",
        "",
        "",
        "",
        "",
        "",
      ],
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    const { container } = render(<GameGallery game={game} system={snes} />);

    // Top-right counter shows 1 / 4 (not 1 / 10)
    expect(screen.getByText("1 / 4")).toBeInTheDocument();

    // Only 4 slot pills exist (Menu, 1, 2, 3) and NO disabled placeholder pills
    const pills = [...container.querySelectorAll("button[aria-current]")];
    expect(pills).toHaveLength(4);
    expect(pills.map((p) => p.textContent)).toEqual(["Menu", "1", "2", "3"]);
    expect(pills.some((p) => (p as HTMLButtonElement).disabled)).toBe(false);

    // If the active screenshot errors out, it disappears and counter updates to 1 / 3
    const imgs = [...container.querySelectorAll("img")];
    fireEvent.error(imgs[1]!);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    const updatedPills = [...container.querySelectorAll("button[aria-current]")];
    expect(updatedPills).toHaveLength(3);
  });

  it("opens fullscreen lightbox on double-click of screenshot stage, navigates with arrows/keys, and closes cleanly", () => {
    const onFullscreenChange = vi.fn();
    const game: Game = {
      id: "g-dk",
      systemId: "snes",
      title: "Donkey Kong Country (USA)",
      screenshots: [
        "https://img.local/dk-menu.png",
        "https://img.local/dk-gp1.png",
        "https://img.local/dk-gp2.png",
      ],
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    render(<GameGallery game={game} system={snes} onFullscreenChange={onFullscreenChange} />);

    // Rapid double-clicking internal nav arrow or pill does NOT trigger fullscreen
    fireEvent.dblClick(screen.getByLabelText("Próxima tela"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.dblClick(screen.getByLabelText("Menu"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Stage uses normal default cursor (no zoom-in cursor) while still opening fullscreen on double-click
    const stage = screen.getByTestId("gallery-stage");
    expect(stage.className).toContain("cursor-default");
    expect(stage.className).not.toContain("cursor-zoom-in");

    // Double-clicking the center screenshot stage opens fullscreen viewer
    fireEvent.dblClick(stage);
    const dialog = screen.getByRole("dialog", {
      name: /Visualização ampliada: Donkey Kong Country/i,
    });
    expect(dialog).toBeInTheDocument();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    // Standardized large fullscreen stage (w-[90vw] h-[84vh]) with blurred backdrop & full-fill object-contain
    const fsStage = screen.getByTestId("gallery-fullscreen-stage");
    expect(fsStage.className).toContain("w-[90vw]");
    expect(fsStage.className).toContain("h-[84vh]");
    const fsBackdrop = fsStage.querySelector("img[aria-hidden='true']");
    expect(fsBackdrop?.className).toContain("blur-3xl");
    expect(fsBackdrop?.className).toContain("object-cover");

    // Fullscreen image fills standardized stage proportionally with default cursor & respects <= 480px pixelated rendering
    const fsImg = screen.getByAltText(/tela cheia/i) as HTMLImageElement;
    expect(fsImg.className).toContain("w-full");
    expect(fsImg.className).toContain("h-full");
    expect(fsImg.className).toContain("object-contain");
    expect(fsImg.className).toContain("cursor-default");
    expect(fsImg.className).not.toContain("cursor-zoom-out");
    mockImgWidth(fsImg, 256);
    fireEvent.load(fsImg);
    expect(fsImg.className).toContain("[image-rendering:pixelated]");

    // Navigate inside fullscreen using ArrowRight and on-screen arrow (HD 1280px screenshot disables pixelated while keeping same large stage)
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getAllByText("2 / 3").length).toBeGreaterThanOrEqual(1);
    const fsImgHd = screen.getByAltText(/tela cheia/i) as HTMLImageElement;
    expect(fsImgHd.className).toContain("w-full");
    expect(fsImgHd.className).toContain("h-full");
    mockImgWidth(fsImgHd, 1280);
    fireEvent.load(fsImgHd);
    expect(fsImgHd.className).not.toContain("[image-rendering:pixelated]");

    fireEvent.click(screen.getByLabelText("Próxima tela (tela cheia)"));
    expect(screen.getAllByText("3 / 3").length).toBeGreaterThanOrEqual(1);

    // Escape closes fullscreen viewer without leaking
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);

    // Re-open and close via double-click on fullscreen image, close button, and dark backdrop
    fireEvent.dblClick(screen.getByTestId("gallery-stage"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.dblClick(screen.getByAltText(/tela cheia/i));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.dblClick(screen.getByTestId("gallery-stage"));
    fireEvent.click(screen.getByLabelText("Fechar tela cheia"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.dblClick(screen.getByTestId("gallery-stage"));
    fireEvent.click(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
