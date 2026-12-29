import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConnectRomsModal } from "@/components/nexo/ConnectRomsModal";
import { getSystem } from "@/data/systems";
import type { DesktopBridge } from "@/lib/desktop-bridge";
import * as romConnectorClient from "@/lib/rom-connector-client";

vi.mock("@/hooks/use-controls", () => ({
  useControls: vi.fn(),
}));

describe("ConnectRomsModal", () => {
  const snes = getSystem("snes")!;
  const stubBridge = {
    isElectron: false,
    platform: "web",
  } as unknown as DesktopBridge;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("warns and offers 1-click .dat download when no .dat catalog is loaded yet", () => {
    const onDownloadDat = vi.fn(async () => null);
    const onImportDatClick = vi.fn();

    render(
      <ConnectRomsModal
        open={true}
        onOpenChange={vi.fn()}
        system={snes}
        hasDatCatalog={false}
        datCatalogCount={0}
        verifiedSource="dat-o-matic"
        datLoading={false}
        datEntries={[]}
        libraryGames={[]}
        cacheLimitBytes={null}
        bridge={stubBridge}
        onDownloadDat={onDownloadDat}
        onImportDatClick={onImportDatClick}
        onApplyBatch={vi.fn(() => ({ addedCount: 0, updatedCount: 0 }))}
        onNavigateToAvailable={vi.fn()}
      />,
    );

    expect(screen.getByText(/Catálogo \.dat ainda não carregado/i)).toBeInTheDocument();

    const dlBtn = screen.getByRole("button", { name: /Baixar \.dat de SNES/i });
    fireEvent.click(dlBtn);
    expect(onDownloadDat).toHaveBeenCalledTimes(1);

    const impBtn = screen.getByRole("button", { name: /Importar \.dat/i });
    fireEvent.click(impBtn);
    expect(onImportDatClick).toHaveBeenCalledTimes(1);

    expect(screen.queryByRole("button", { name: /Conectar Pasta/i })).not.toBeInTheDocument();
  });

  it("shows ONLY the 2 simplified options (Conectar Pasta and Conectar Jogo Avulso) once a .dat catalog is loaded", () => {
    render(
      <ConnectRomsModal
        open={true}
        onOpenChange={vi.fn()}
        system={snes}
        hasDatCatalog={true}
        datCatalogCount={1840}
        verifiedSource="dat-o-matic"
        datLoading={false}
        datEntries={[]}
        libraryGames={[]}
        cacheLimitBytes={null}
        bridge={stubBridge}
        onDownloadDat={vi.fn(async () => null)}
        onImportDatClick={vi.fn()}
        onApplyBatch={vi.fn(() => ({ addedCount: 0, updatedCount: 0 }))}
        onNavigateToAvailable={vi.fn()}
      />,
    );

    expect(screen.getByText(/1\.840/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Conectar Pasta/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Conectar Jogo Avulso/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Conectar Pacote/i })).not.toBeInTheDocument();
  });

  it("renders a clear Portuguese alert inside the modal when Chrome throws NotReadableError while reading a selected file", async () => {
    vi.spyOn(romConnectorClient, "pickSingleRomFileForConnector").mockRejectedValueOnce(
      new DOMException(
        "The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.",
        "NotReadableError",
      ),
    );

    render(
      <ConnectRomsModal
        open={true}
        onOpenChange={vi.fn()}
        system={snes}
        hasDatCatalog={true}
        datCatalogCount={1840}
        verifiedSource="dat-o-matic"
        datLoading={false}
        datEntries={[]}
        libraryGames={[]}
        cacheLimitBytes={null}
        bridge={stubBridge}
        onDownloadDat={vi.fn(async () => null)}
        onImportDatClick={vi.fn()}
        onApplyBatch={vi.fn(() => ({ addedCount: 0, updatedCount: 0 }))}
        onNavigateToAvailable={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Conectar Jogo Avulso/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(romConnectorClient.FILE_NOT_READABLE_MESSAGE);
    });
  });

  it("closes modal and invokes onSingleRomConnected immediately when a single ROM validates and connects cleanly", async () => {
    const connectedGame = {
      id: "game-smw",
      systemId: "snes",
      title: "Super Mario World",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
      availability: "available" as const,
      source: "local" as const,
    };

    vi.spyOn(romConnectorClient, "pickSingleRomFileForConnector").mockResolvedValueOnce([
      {
        fileName: "Super Mario World (USA).sfc",
        relativePath: "Super Mario World (USA).sfc",
        sizeBytes: 512,
      },
    ]);
    vi.spyOn(romConnectorClient, "startStrictDatConnectorJob").mockReturnValueOnce({
      promise: Promise.resolve({
        filesRead: 1,
        matched: [
          {
            id: "match-smw",
            displayTitle: "Super Mario World",
            officialName: "Super Mario World (USA)",
            fileName: "Super Mario World (USA).sfc",
            originPath: "Super Mario World (USA).sfc",
            sizeBytes: 512,
            crc32: "b19ed489",
            verified: true,
            matchedBy: "crc32",
            datEntry: {
              name: "Super Mario World (USA)",
              baseTitle: "Super Mario World",
              description: "Super Mario World (USA)",
              romName: "Super Mario World (USA).sfc",
              region: "USA",
              regions: ["USA"],
              roms: [],
            },
            matchedVariant: {
              name: "Super Mario World (USA)",
              description: "Super Mario World (USA)",
              romName: "Super Mario World (USA).sfc",
              size: 512,
              crc32: "b19ed489",
              region: "USA",
              regions: ["USA"],
              releaseTypes: ["Retail"],
              roms: [],
            },
          },
        ],
        ignoredCount: 0,
        rarIgnoredCount: 0,
        ignoredNames: [],
      }),
      cancel: vi.fn(),
    });
    vi.spyOn(romConnectorClient, "persistStrictConnectedRoms").mockResolvedValueOnce({
      connectedCount: 1,
      mutations: [
        {
          targetGameId: "game-smw",
          patch: { romFileName: "Super Mario World (USA).sfc", availability: "available" },
          draft: {
            title: "Super Mario World",
            romFileName: "Super Mario World (USA).sfc",
            source: "local",
            availability: "available",
          },
        },
      ],
    });

    const onOpenChange = vi.fn();
    const onSingleRomConnected = vi.fn();

    render(
      <ConnectRomsModal
        open={true}
        onOpenChange={onOpenChange}
        system={snes}
        hasDatCatalog={true}
        datCatalogCount={1840}
        verifiedSource="dat-o-matic"
        datLoading={false}
        datEntries={[]}
        libraryGames={[]}
        cacheLimitBytes={null}
        bridge={stubBridge}
        onDownloadDat={vi.fn(async () => null)}
        onImportDatClick={vi.fn()}
        onApplyBatch={vi.fn(() => ({ addedCount: 0, updatedCount: 1, primaryGame: connectedGame }))}
        onNavigateToAvailable={vi.fn()}
        onSingleRomConnected={onSingleRomConnected}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Conectar Jogo Avulso/i }));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onSingleRomConnected).toHaveBeenCalledWith(connectedGame);
    });
  });

  it("keeps the warning summary visible without launching when a single ROM is rejected by .dat", async () => {
    vi.spyOn(romConnectorClient, "pickSingleRomFileForConnector").mockResolvedValueOnce([
      { fileName: "UnknownHack.sfc", relativePath: "UnknownHack.sfc", sizeBytes: 512 },
    ]);
    vi.spyOn(romConnectorClient, "startStrictDatConnectorJob").mockReturnValueOnce({
      promise: Promise.resolve({
        filesRead: 1,
        matched: [],
        ignoredCount: 1,
        rarIgnoredCount: 0,
        ignoredNames: ["UnknownHack.sfc"],
      }),
      cancel: vi.fn(),
    });
    vi.spyOn(romConnectorClient, "persistStrictConnectedRoms").mockResolvedValueOnce({
      connectedCount: 0,
      mutations: [],
    });

    const onOpenChange = vi.fn();
    const onSingleRomConnected = vi.fn();

    render(
      <ConnectRomsModal
        open={true}
        onOpenChange={onOpenChange}
        system={snes}
        hasDatCatalog={true}
        datCatalogCount={1840}
        verifiedSource="dat-o-matic"
        datLoading={false}
        datEntries={[]}
        libraryGames={[]}
        cacheLimitBytes={null}
        bridge={stubBridge}
        onDownloadDat={vi.fn(async () => null)}
        onImportDatClick={vi.fn()}
        onApplyBatch={vi.fn(() => ({ addedCount: 0, updatedCount: 0 }))}
        onNavigateToAvailable={vi.fn()}
        onSingleRomConnected={onSingleRomConnected}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Conectar Jogo Avulso/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Nenhuma ROM compatível encontrada/i);
    });
    expect(onSingleRomConnected).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
