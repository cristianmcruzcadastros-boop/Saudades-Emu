// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RomFolderScanDialog } from "@/components/nexo/RomFolderScanDialog";
import { getSystem } from "@/data/systems";
import type { Game } from "@/lib/library-core";
import type { FolderScanMatchSummary } from "@/lib/rom-folder-scan";

describe("RomFolderScanDialog", () => {
  const snes = getSystem("snes")!;
  const targetGame: Game = {
    id: "dat-missing-snes-smw",
    systemId: "snes",
    title: "Super Mario World",
    officialName: "Super Mario World (USA)",
    availability: "missing",
    favorite: false,
    plays: 0,
    addedAt: "",
  };

  it("renders Web chooser with single file and full folder scan actions", () => {
    const onWebPickSingleFile = vi.fn();
    const onWebPickFolder = vi.fn();

    render(
      <RomFolderScanDialog
        state={{ step: "web-chooser", targetGame }}
        system={snes}
        onClose={vi.fn()}
        onWebPickSingleFile={onWebPickSingleFile}
        onWebPickFolder={onWebPickFolder}
        onConfirmSingle={vi.fn()}
        onConfirmBatch={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText("Selecionar arquivo deste jogo"));
    expect(onWebPickSingleFile).toHaveBeenCalledWith(targetGame);

    fireEvent.click(screen.getByText("Escanear pasta inteira"));
    expect(onWebPickFolder).toHaveBeenCalledWith(targetGame);
  });

  it("renders preview breakdown with dynamic batch count and single vs batch actions", () => {
    const summary: FolderScanMatchSummary = {
      clickedTargetFileMatch: {
        kind: "catalog",
        file: {
          path: "/roms/snes/Super Mario World (USA).sfc",
          name: "Super Mario World (USA).sfc",
          sizeBytes: 524288,
          crc32s: ["b19ed489"],
        },
        displayTitle: "Super Mario World",
        officialName: "Super Mario World (USA)",
        matchedBy: "crc32",
        verified: true,
        crc32: "b19ed489",
      },
      recognized: [
        {
          kind: "catalog",
          file: {
            path: "/roms/snes/Chrono Trigger (USA).sfc",
            name: "Chrono Trigger (USA).sfc",
            sizeBytes: 4194304,
            crc32s: ["2d206bf7"],
          },
          displayTitle: "Chrono Trigger",
          officialName: "Chrono Trigger (USA)",
          matchedBy: "crc32",
          verified: true,
          crc32: "2d206bf7",
        },
      ],
      uncataloged: [
        {
          kind: "uncataloged",
          file: {
            path: "/roms/snes/Super Mario World (Hack).sfc",
            name: "Super Mario World (Hack).sfc",
            sizeBytes: 524288,
            crc32s: ["deadbeef"],
          },
          displayTitle: "Super Mario World",
          isLikelyHack: true,
        },
      ],
      totalCompatible: 3,
    };

    const onConfirmSingle = vi.fn();
    const onConfirmBatch = vi.fn();

    render(
      <RomFolderScanDialog
        state={{
          step: "preview",
          targetGame,
          folderPath: "/roms/snes",
          summary,
        }}
        system={snes}
        onClose={vi.fn()}
        onWebPickSingleFile={vi.fn()}
        onWebPickFolder={vi.fn()}
        onConfirmSingle={onConfirmSingle}
        onConfirmBatch={onConfirmBatch}
      />,
    );

    // Initially only clicked + recognized = 2
    expect(screen.getByRole("button", { name: /Vincular todos da pasta \(2\)/i })).toBeTruthy();

    // Check uncataloged option -> count updates to 3
    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(screen.getByRole("button", { name: /Vincular todos da pasta \(3\)/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Vincular somente este jogo/i }));
    expect(onConfirmSingle).toHaveBeenCalledWith(targetGame, summary);

    fireEvent.click(screen.getByRole("button", { name: /Vincular todos da pasta \(3\)/i }));
    expect(onConfirmBatch).toHaveBeenCalledWith(targetGame, summary, true);
  });
});
