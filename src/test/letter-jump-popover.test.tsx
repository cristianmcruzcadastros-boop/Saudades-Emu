// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { LetterJumpPopover } from "@/components/nexo/LetterJumpPopover";
import { buildLetterIndex } from "@/lib/letter-index";

describe("LetterJumpPopover", () => {
  const sampleGames = [
    { title: "007 GoldenEye" },
    { title: "Chrono Trigger" },
    { title: "F-Zero" },
    { title: "Final Fantasy VI" },
    { title: "Super Mario World" },
  ];
  const letterIndex = buildLetterIndex(sampleGames);

  it("opens # and A-Z grid, disables empty letters, jumps on click, blurs focus, and returns to covers", () => {
    const onSelect = vi.fn();
    const onStep = vi.fn();
    const onReturnToCovers = vi.fn();

    function Wrapper() {
      const [open, setOpen] = useState(false);
      return (
        <LetterJumpPopover
          open={open}
          onOpenChange={setOpen}
          activeBucket="F"
          letterIndex={letterIndex}
          onSelectBucket={(bucket, firstIndex) => onSelect(bucket, firstIndex)}
          onStepBucket={onStep}
          onReturnToCovers={onReturnToCovers}
        />
      );
    }

    render(<Wrapper />);

    const trigger = screen.getByRole("button", { name: /Pular para letra inicial: F/i });
    expect(trigger.textContent).toContain("F");

    // Mouse wheel over closed trigger cycles letter bucket and returns focus to covers
    trigger.focus();
    fireEvent.wheel(trigger, { deltaY: 100 });
    expect(onStep).toHaveBeenCalledWith(1);
    expect(onReturnToCovers).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(trigger);

    // Click opens popover upward with # and A-Z
    fireEvent.click(trigger);
    const grid = screen.getByRole("grid", { name: /Índice alfabético/i });
    expect(grid).toBeTruthy();
    expect(grid.closest("[data-letter-popover]")?.getAttribute("data-side")).toBe("top");

    const activeF = screen.getByRole("button", { name: /Letra F \(2 jogos\)/i });
    expect(activeF.getAttribute("aria-pressed")).toBe("true");

    const disabledB = screen.getByRole("button", { name: /Letra B \(indisponível\)/i });
    expect((disabledB as HTMLButtonElement).disabled).toBe(true);

    const btnS = screen.getByRole("button", { name: /Letra S \(1 jogo\)/i });
    btnS.focus();
    fireEvent.click(btnS);
    expect(onSelect).toHaveBeenCalledWith("S", 4);
    expect(screen.queryByRole("grid", { name: /Índice alfabético/i })).toBeNull();
    expect(document.activeElement).not.toBe(trigger);
    expect(document.activeElement).not.toBe(btnS);
    expect(onReturnToCovers).toHaveBeenCalledTimes(2);
  });
});
