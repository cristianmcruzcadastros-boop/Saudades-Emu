import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPreferences, mockAgent, mockSetGameExecutionOverride } = vi.hoisted(() => ({
  mockPreferences: {
    executionMode: "auto" as "auto" | "prefer-browser" | "prefer-pc",
    preferPcAgentForWebGames: false,
    gameExecutionOverrides: {} as Record<string, "browser" | "pc">,
    screenScraper: { username: "", password: "" },
  },
  mockAgent: {
    connected: true,
    port: 48720 as number | null,
    version: "1.0.0",
    platform: "win32",
    paired: true,
    readyToExecute: true,
    emulators: {},
    allowedFolderCount: 1,
    checking: false,
    pairing: false,
    waking: false,
    lastError: null as string | null,
  },
  mockSetGameExecutionOverride: vi.fn(),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: mockPreferences,
    setGameExecutionOverride: mockSetGameExecutionOverride,
  }),
}));

vi.mock("@/lib/agent-client", () => ({
  useDesktopAgent: () => ({
    ...mockAgent,
    refresh: vi.fn(),
    pair: vi.fn(),
    unpair: vi.fn(),
    wakeAndWait: vi.fn(),
    scanFolder: vi.fn(),
    removeCachedRom: vi.fn(),
  }),
}));

vi.mock("@/lib/desktop-bridge", () => ({
  getDesktopBridge: () => ({
    isElectron: false,
    platform: "web",
  }),
}));

vi.mock("@/lib/enrichment-orchestrator", () => ({
  useOptionalEnrichment: () => null,
}));

import { GameInfoModal } from "@/components/nexo/GameInfoModal";
import { getSystem } from "@/data/systems";
import { getWebSystemLoadProfile } from "@/data/web-cores";
import {
  clearSystemFpsHistory,
  decideLaunchRoute,
  LARGE_BROWSER_ROM_BYTES,
  normalizeExecutionMode,
  readSystemFpsAverage,
  recordSystemFpsSample,
} from "@/lib/launch-router";
import type { Game } from "@/lib/library-core";

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "game-1",
    systemId: "snes",
    title: "Super Mario World",
    romFileName: "Super Mario World (USA).sfc",
    localRomPath: "cache/roms/snes/smw.sfc",
    romPath: "cache/roms/snes/smw.sfc",
    source: "local",
    availability: "available",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("Smart Efficiency Launch Router", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSystemFpsHistory();
    mockPreferences.executionMode = "auto";
    mockPreferences.preferPcAgentForWebGames = false;
    mockPreferences.gameExecutionOverrides = {};
    mockAgent.connected = true;
    mockAgent.paired = true;
    mockAgent.readyToExecute = true;
  });

  it("classifies consoles into light-2d, heavy-browser, and desktop-only load profiles", () => {
    expect(getWebSystemLoadProfile("atari2600")).toBe("light-2d");
    expect(getWebSystemLoadProfile("nes")).toBe("light-2d");
    expect(getWebSystemLoadProfile("megadrive")).toBe("light-2d");
    expect(getWebSystemLoadProfile("snes")).toBe("light-2d");
    expect(getWebSystemLoadProfile("gba")).toBe("light-2d");
    expect(getWebSystemLoadProfile("pcengine")).toBe("light-2d");

    expect(getWebSystemLoadProfile("ps1")).toBe("heavy-browser");
    expect(getWebSystemLoadProfile("n64")).toBe("heavy-browser");
    expect(getWebSystemLoadProfile("nds")).toBe("heavy-browser");
    expect(getWebSystemLoadProfile("segacd")).toBe("heavy-browser");
    expect(getWebSystemLoadProfile("pcecd")).toBe("heavy-browser");

    expect(getWebSystemLoadProfile("ps2")).toBe("desktop-only");
    expect(getWebSystemLoadProfile("gamecube")).toBe("desktop-only");
    expect(getWebSystemLoadProfile("psp")).toBe("desktop-only");
  });

  it("routes light-2d to Browser and heavy-browser to PC Agent in auto mode when agent is connected", () => {
    const snesDecision = decideLaunchRoute({
      game: makeGame({ systemId: "snes" }),
      executionMode: "auto",
      agentConnected: true,
    });
    expect(snesDecision.target).toBe("browser");
    expect(snesDecision.shortBadge).toBe("Rodará no Navegador");
    expect(snesDecision.requiresAgentDialog).toBe(false);

    const ps1Decision = decideLaunchRoute({
      game: makeGame({ id: "ps1-1", systemId: "ps1", romFileName: "MGS.chd" }),
      executionMode: "auto",
      agentConnected: true,
    });
    expect(ps1Decision.target).toBe("pc");
    expect(ps1Decision.shortBadge).toBe("Rodará no PC");
    expect(ps1Decision.requiresAgentDialog).toBe(false);
    expect(ps1Decision.reasonLabel).toContain("3D");
  });

  it("routes desktop-only systems always to PC and requires agent dialog when offline", () => {
    const offline = decideLaunchRoute({
      game: makeGame({ id: "ps2-1", systemId: "ps2", romFileName: "GOW.iso" }),
      executionMode: "prefer-browser",
      agentConnected: false,
    });
    expect(offline.target).toBe("pc");
    expect(offline.requiresAgentDialog).toBe(true);
    expect(offline.canOverride).toBe(false);

    const online = decideLaunchRoute({
      game: makeGame({ id: "ps2-1", systemId: "ps2", romFileName: "GOW.iso" }),
      executionMode: "auto",
      agentConnected: true,
    });
    expect(online.target).toBe("pc");
    expect(online.requiresAgentDialog).toBe(false);
  });

  it("routes heavy/large files (> 100 MB) and PC-local-only paths to PC Agent in auto mode", () => {
    const bigRom = decideLaunchRoute({
      game: makeGame({ systemId: "snes", fileSize: LARGE_BROWSER_ROM_BYTES + 1024 }),
      executionMode: "auto",
      agentConnected: true,
    });
    expect(bigRom.target).toBe("pc");
    expect(bigRom.reasonLabel).toContain("100 MB");

    const pcLocalOnlyOnline = decideLaunchRoute({
      game: makeGame({
        systemId: "snes",
        localRomPath: "D:\\ROMs\\SNES\\Chrono.sfc",
        romPath: "D:\\ROMs\\SNES\\Chrono.sfc",
      }),
      executionMode: "auto",
      agentConnected: true,
    });
    expect(pcLocalOnlyOnline.target).toBe("pc");
    expect(pcLocalOnlyOnline.canOverride).toBe(false);

    const pcLocalOnlyOffline = decideLaunchRoute({
      game: makeGame({
        systemId: "snes",
        localRomPath: "D:\\ROMs\\SNES\\Chrono.sfc",
        romPath: "D:\\ROMs\\SNES\\Chrono.sfc",
      }),
      executionMode: "auto",
      agentConnected: false,
    });
    expect(pcLocalOnlyOffline.target).toBe("pc");
    expect(pcLocalOnlyOffline.requiresAgentDialog).toBe(true);
  });

  it("tracks measured FPS per system and redirects low FPS (< 48) to PC Agent or emits subtle warning offline", () => {
    recordSystemFpsSample("snes", 38);
    const avg = readSystemFpsAverage("snes");
    expect(avg).toBe(38);

    const lowFpsOnline = decideLaunchRoute({
      game: makeGame({ systemId: "snes" }),
      executionMode: "auto",
      agentConnected: true,
      measuredSystemFps: avg,
    });
    expect(lowFpsOnline.target).toBe("pc");
    expect(lowFpsOnline.reasonLabel).toContain("48");

    const lowFpsOffline = decideLaunchRoute({
      game: makeGame({ systemId: "snes" }),
      executionMode: "auto",
      agentConnected: false,
      measuredSystemFps: avg,
    });
    expect(lowFpsOffline.target).toBe("browser");
    expect(lowFpsOffline.lowPerformanceWarning).toContain("38 FPS");
  });

  it("respects all 3 preference modes and per-game manual overrides", () => {
    expect(normalizeExecutionMode(undefined, true)).toBe("prefer-pc");
    expect(normalizeExecutionMode(undefined, false)).toBe("auto");

    const preferBrowserPs1 = decideLaunchRoute({
      game: makeGame({ id: "ps1-1", systemId: "ps1" }),
      executionMode: "prefer-browser",
      agentConnected: true,
    });
    expect(preferBrowserPs1.target).toBe("browser");

    const preferPcSnes = decideLaunchRoute({
      game: makeGame({ systemId: "snes" }),
      executionMode: "prefer-pc",
      agentConnected: true,
    });
    expect(preferPcSnes.target).toBe("pc");

    const perGameOverride = decideLaunchRoute({
      game: makeGame({ systemId: "snes" }),
      executionMode: "auto",
      agentConnected: true,
      overrideTarget: "pc",
    });
    expect(perGameOverride.target).toBe("pc");
    expect(perGameOverride.reasonLabel).toContain("Escolha manual");
  });

  it("displays 'Rodará no Navegador' / 'Rodará no PC' inside GameInfoModal and toggles per-game override", () => {
    const snes = getSystem("snes")!;
    const game = makeGame({ systemId: "snes" });

    const { rerender } = render(
      <GameInfoModal
        open
        onOpenChange={vi.fn()}
        game={game}
        system={snes}
        allGamesInSystem={[game]}
        datEntries={[]}
        preferredVariants={{}}
        onPlayPrincipal={vi.fn()}
        onPlayVariant={vi.fn()}
        onSetPrincipalVariant={vi.fn()}
        onToggleFavorite={vi.fn()}
        onApplyMedia={vi.fn()}
      />,
    );

    const banner = screen.getByTestId("game-info-routing-banner");
    expect(banner).toHaveTextContent("Rodará no Navegador");

    fireEvent.click(screen.getByRole("button", { name: /Alternar para PC/i }));
    expect(mockSetGameExecutionOverride).toHaveBeenCalledWith("game-1", "pc");

    // Simulate updated preference override -> now shows "Rodará no PC" & "Alternar para Navegador"
    mockPreferences.gameExecutionOverrides = { "game-1": "pc" };
    rerender(
      <GameInfoModal
        open
        onOpenChange={vi.fn()}
        game={game}
        system={snes}
        allGamesInSystem={[game]}
        datEntries={[]}
        preferredVariants={{}}
        onPlayPrincipal={vi.fn()}
        onPlayVariant={vi.fn()}
        onSetPrincipalVariant={vi.fn()}
        onToggleFavorite={vi.fn()}
        onApplyMedia={vi.fn()}
      />,
    );

    expect(screen.getByTestId("game-info-routing-banner")).toHaveTextContent("Rodará no PC");
    fireEvent.click(screen.getByRole("button", { name: /Alternar para Navegador/i }));
    expect(mockSetGameExecutionOverride).toHaveBeenCalledWith("game-1", "browser");
  });
});
