import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  updateSystemControlBinding,
  type ControllerProfilesState,
} from "@/lib/controller-mapping";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    ...props
  }: {
    children: React.ReactNode;
    to?: string;
    className?: string;
  }) => (
    <a href={props.to ?? "#"} className={props.className}>
      {children}
    </a>
  ),
}));

const {
  mockPreferences,
  mockLaunchViaAgent,
  mockGetAgentJobStatus,
  mockUpdateAgentSessionControls,
  mockFocusAgentEmulator,
  mockRefreshAgent,
  mockAgentRuntimeState,
} = vi.hoisted(() => ({
  mockPreferences: {
    emulatorConfig: {
      global: {
        resolutionScale: "2x" as const,
        graphicsApi: "auto" as const,
        aspectRatio: "4:3" as const,
        vsync: true,
        shaderFilter: "sharp" as const,
        volume: 100,
        muted: false,
        exitShortcut: "start-select" as const,
      },
      perEmulator: {},
    },
    cacheLimitGb: null,
    biosDirectory: "",
    biosLinks: {} as Record<string, string>,
    controllerProfiles: {
      version: 1,
      labelStyle: "auto",
      perSystem: {},
    } as ControllerProfilesState,
  },
  mockLaunchViaAgent: vi.fn(),
  mockGetAgentJobStatus: vi.fn(),
  mockUpdateAgentSessionControls: vi.fn(),
  mockFocusAgentEmulator: vi.fn(),
  mockRefreshAgent: vi.fn(),
  mockAgentRuntimeState: {
    connected: true,
    paired: true,
    readyToExecute: true,
  },
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: mockPreferences,
    updateControllerBinding: vi.fn((systemId, controlId, patch) => {
      mockPreferences.controllerProfiles = updateSystemControlBinding(
        mockPreferences.controllerProfiles,
        systemId,
        controlId,
        patch,
      );
    }),
    resetControllerProfile: vi.fn(),
    copyControllerProfile: vi.fn(),
    setGamepadLabelStyle: vi.fn(),
    upsertGenericGamepadCalibration: vi.fn(),
    removeGenericGamepadCalibration: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-controls", () => ({
  useControls: vi.fn(),
  useInputDevice: () => ({
    inputMode: "gamepad",
    gamepads: [
      {
        index: 0,
        id: "Xbox Series X Controller",
        mapping: "standard",
        buttonsCount: 16,
        axesCount: 4,
      },
    ],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
    activeTokens: [],
  }),
}));

vi.mock("@/lib/agent-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/agent-client")>("@/lib/agent-client");
  return {
    ...actual,
    launchViaAgent: mockLaunchViaAgent,
    getAgentJobStatus: mockGetAgentJobStatus,
    updateAgentSessionControls: mockUpdateAgentSessionControls,
    focusAgentEmulator: mockFocusAgentEmulator,
    stopAgentJob: vi.fn(async () => undefined),
    useDesktopAgent: () => ({
      connected: mockAgentRuntimeState.connected,
      port: mockAgentRuntimeState.connected ? 48720 : null,
      version: mockAgentRuntimeState.connected ? "1.0.0" : null,
      platform: "win32",
      paired: mockAgentRuntimeState.paired,
      emulators: { pcsx2: { version: "2.0.0" } },
      allowedFolderCount: 1,
      checking: false,
      pairing: false,
      waking: false,
      lastError: null,
      readyToExecute: mockAgentRuntimeState.readyToExecute,
      refresh: mockRefreshAgent,
      pair: vi.fn(),
      unpair: vi.fn(),
      wakeAndWait: vi.fn(),
      scanFolder: vi.fn(),
      removeCachedRom: vi.fn(),
    }),
  };
});

const stableCloudSyncMock = {
  activeConflict: null,
  ensureBiosAvailable: vi.fn(async () => ({ status: "not-needed", filesCount: 0 })),
  prepareSaveBeforeLaunch: vi.fn(async () => undefined),
  downloadDriveRomToCache: vi.fn(),
  backupSaveAfterExit: vi.fn(async () => "local-only"),
  prepareAgentSaveBeforeLaunch: vi.fn(async () => undefined),
  backupAgentSaveAfterExit: vi.fn(async () => "local-only"),
};

vi.mock("@/lib/cloud-sync", () => ({
  useCloudSync: () => stableCloudSyncMock,
}));

const stableEmulatorManagerMock = {
  manifest: { version: 1, emulators: { retroarch: { version: "1.19.1" } }, roms: {} },
  installOrUpdate: vi.fn(async () => true),
  activeDownloads: {},
  refreshState: vi.fn(async () => undefined),
};

vi.mock("@/lib/emulator-manager", () => ({
  useEmulatorManager: () => stableEmulatorManagerMock,
}));

import { LaunchOverlay } from "@/components/nexo/LaunchOverlay";
import { getSystem } from "@/data/systems";
import type { Game } from "@/lib/library-core";

describe("LaunchOverlay live PC controls integration", () => {
  const ps2 = getSystem("ps2")!;
  const ps2Game: Game = {
    id: "ps2-sotc",
    systemId: "ps2",
    title: "Shadow of the Colossus",
    romFileName: "Shadow of the Colossus (USA).iso",
    localRomPath: "C:\\Roms\\PS2\\Shadow of the Colossus (USA).iso",
    romPath: "C:\\Roms\\PS2\\Shadow of the Colossus (USA).iso",
    source: "local",
    availability: "available",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPreferences.controllerProfiles = { ...DEFAULT_CONTROLLER_PROFILES_STATE, perSystem: {} };
    mockFocusAgentEmulator.mockResolvedValue({ ok: true, focused: true });
    mockAgentRuntimeState.connected = true;
    mockAgentRuntimeState.paired = true;
    mockAgentRuntimeState.readyToExecute = true;
  });

  it("sends controllerProfile + Pad1 patches to PC Agent, supports focus back and live apply prompt (restart vs next launch)", async () => {
    mockLaunchViaAgent.mockResolvedValueOnce({ jobId: "job-1" });
    mockGetAgentJobStatus.mockImplementation(async (id: string) => ({
      jobId: id,
      gameId: ps2Game.id,
      systemId: "ps2",
      title: ps2Game.title,
      phase: "running",
      progress: 100,
      receivedBytes: 0,
      totalBytes: 0,
      message: "Jogando no PC...",
      startedAt: 1000,
    }));
    mockUpdateAgentSessionControls
      .mockResolvedValueOnce({
        ok: true,
        syncedFiles: ["inis/PCSX2.ini"],
        restarted: false,
      })
      .mockResolvedValueOnce({
        ok: true,
        syncedFiles: ["inis/PCSX2.ini"],
        restarted: true,
        newJobId: "job-2",
      });

    const { rerender } = render(
      <LaunchOverlay game={ps2Game} system={ps2} viaAgent onDone={vi.fn()} />,
    );

    await waitFor(() => {
      expect(mockLaunchViaAgent).toHaveBeenCalledTimes(1);
    });

    const launchPayload = mockLaunchViaAgent.mock.calls[0]?.[0];
    expect(launchPayload.controllerProfile?.systemId).toBe("ps2");
    expect(launchPayload.configPatches?.[0]?.sections?.Pad1?.Type).toBe("DualShock2");

    // Live buttons appear while PC emulator is running
    const editBtn = await screen.findByTestId("agent-edit-controls-btn");
    const focusBtn = screen.getByTestId("agent-focus-emulator-btn");

    // Focus button brings running emulator back to front
    fireEvent.click(focusBtn);
    await waitFor(() => {
      expect(mockFocusAgentEmulator).toHaveBeenCalledWith({
        jobId: "job-1",
        emulatorId: "pcsx2",
      });
    });

    // Open live ControllerConfigModal -> edit key -> close -> choose "Salvar para a próxima abertura..."
    fireEvent.click(editBtn);
    expect(await screen.findByTestId("controller-config-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("bind-kb-a"));
    fireEvent.keyDown(window, { code: "KeyV", key: "v" });

    rerender(<LaunchOverlay game={ps2Game} system={ps2} viaAgent onDone={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /^Voltar$/i }));

    const prompt = await screen.findByTestId("agent-controls-apply-prompt");
    expect(prompt).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("agent-apply-next-focus-btn"));
    await waitFor(() => {
      expect(mockUpdateAgentSessionControls).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          jobId: "job-1",
          emulatorId: "pcsx2",
          restartEmulator: false,
          focusAfter: true,
        }),
      );
    });
    expect(screen.queryByTestId("agent-controls-apply-prompt")).not.toBeInTheDocument();

    // Edit again and choose "Aplicar agora e voltar pro jogo" (restarts emulator with job-2)
    fireEvent.click(screen.getByTestId("agent-edit-controls-btn"));
    expect(await screen.findByTestId("controller-config-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("bind-kb-a"));
    fireEvent.keyDown(window, { code: "KeyB", key: "b" });
    rerender(<LaunchOverlay game={ps2Game} system={ps2} viaAgent onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Voltar$/i }));

    await screen.findByTestId("agent-controls-apply-prompt");
    fireEvent.click(screen.getByTestId("agent-apply-restart-btn"));

    await waitFor(() => {
      expect(mockUpdateAgentSessionControls).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          jobId: "job-1",
          emulatorId: "pcsx2",
          restartEmulator: true,
          focusAfter: false,
        }),
      );
    });

    await waitFor(() => {
      expect(mockGetAgentJobStatus).toHaveBeenCalledWith("job-2");
    });
  });

  it("skips BIOS check instantaneously for NES under React StrictMode and never freezes on Verificando BIOS", async () => {
    const nes = getSystem("nes")!;
    const smb3: Game = {
      id: "nes-smb3",
      systemId: "nes",
      title: "Super Mario Bros. 3",
      source: "local",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };

    render(
      <StrictMode>
        <LaunchOverlay game={smb3} system={nes} viaAgent={false} onDone={vi.fn()} />
      </StrictMode>,
    );

    expect(await screen.findByText(/Nenhum arquivo ROM ou ISO vinculado/i)).toBeInTheDocument();
    expect(stableCloudSyncMock.ensureBiosAvailable).not.toHaveBeenCalled();
  });

  it("shows friendly offline error with Jogar no Navegador, Tentar novamente, and Cancelar when PC Agent is offline", async () => {
    const nes = getSystem("nes")!;
    const smb3Drive: Game = {
      id: "nes-smb3-drive",
      systemId: "nes",
      title: "Super Mario Bros. 3",
      romFileName: "Super Mario Bros. 3 (USA).nes",
      driveFileId: "drv-smb3",
      source: "drive",
      availability: "available",
      favorite: false,
      plays: 0,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    mockAgentRuntimeState.connected = false;
    mockAgentRuntimeState.paired = false;
    mockAgentRuntimeState.readyToExecute = false;
    mockRefreshAgent.mockResolvedValue({
      connected: false,
      paired: false,
      port: null,
    });
    const onPlayInBrowser = vi.fn();

    render(
      <StrictMode>
        <LaunchOverlay
          game={smb3Drive}
          system={nes}
          viaAgent={true}
          onPlayInBrowser={onPlayInBrowser}
          onDone={vi.fn()}
        />
      </StrictMode>,
    );

    expect(
      await screen.findByText(/Agente PC não está aberto neste computador/i),
    ).toBeInTheDocument();

    const browserBtn = screen.getByTestId("launch-fallback-browser-btn");
    expect(browserBtn).toHaveTextContent(/Jogar no Navegador/i);
    expect(screen.getByTestId("launch-retry-btn")).toHaveTextContent(/Tentar novamente/i);
    expect(screen.getByTestId("launch-cancel-btn")).toHaveTextContent(/Cancelar/i);

    fireEvent.click(browserBtn);
    expect(onPlayInBrowser).toHaveBeenCalledTimes(1);
  });
});
