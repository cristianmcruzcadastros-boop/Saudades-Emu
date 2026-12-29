import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ContextualTourProvider,
  TOUR_STORAGE_KEY,
  TourHelpButton,
  useContextualTour,
} from "@/components/nexo/ContextualTour";
import { buildWebPlayerIframeHtml } from "@/components/nexo/EmbeddedWebPlayer";
import { DEFAULT_CONTROLLER_PROFILES_STATE } from "@/lib/controller-mapping";
import { buildVirtualGamepadSpec } from "@/lib/virtual-gamepad-shim";
import { isDemoModeActive, writeRuntimeDemoFlag } from "@/lib/demo-mode";
import { LibraryProvider, useLibrary, type LibraryUserBackup } from "@/lib/library";

const LIBRARY_KEY = "nexo-library-v1";

function libraryWrapper({ children }: { children: ReactNode }) {
  return <LibraryProvider>{children}</LibraryProvider>;
}

describe("Runtime clean start & demo switching", () => {
  beforeEach(() => {
    window.localStorage.clear();
    writeRuntimeDemoFlag(false);
  });

  it("starts empty on first visit and does not resurrect seeds on reload", async () => {
    const first = renderHook(() => useLibrary(), { wrapper: libraryWrapper });
    await act(async () => {
      await Promise.resolve();
    });

    expect(first.result.current.ready).toBe(true);
    expect(first.result.current.libraryMode).toBe("empty");
    expect(first.result.current.games).toHaveLength(0);
    expect(isDemoModeActive()).toBe(false);

    // Simulate persisted empty library reload
    window.localStorage.setItem(
      LIBRARY_KEY,
      JSON.stringify({
        version: 8,
        libraryMode: "empty",
        games: [],
        seededSystems: [],
        preferredVariants: {},
      }),
    );

    const second = renderHook(() => useLibrary(), { wrapper: libraryWrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(second.result.current.libraryMode).toBe("empty");
    expect(second.result.current.games).toHaveLength(0);
  });

  it("backs up user library on enterDemoMode and restores it cleanly on exitDemoMode", async () => {
    const { result } = renderHook(() => useLibrary(), { wrapper: libraryWrapper });
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      result.current.addGame("snes", {
        title: "Meu Jogo Real",
        romPath: "meu-jogo.sfc",
        year: 1995,
      });
    });

    expect(result.current.libraryMode).toBe("user");
    expect(result.current.games).toHaveLength(1);
    const savedId = result.current.games[0]!.id;

    await act(async () => {
      await result.current.enterDemoMode({
        favoriteSystemIds: ["snes", "ps1"],
        recentSystemIds: ["snes"],
      });
    });

    expect(result.current.libraryMode).toBe("demo");
    expect(result.current.isDemoActive).toBe(true);
    expect(result.current.hasUserBackup).toBe(true);
    expect(result.current.games.length).toBeGreaterThanOrEqual(180);
    expect(isDemoModeActive()).toBe(true);

    let restored: LibraryUserBackup | null = null;
    act(() => {
      restored = result.current.exitDemoMode();
    });

    expect(result.current.libraryMode).toBe("user");
    expect(result.current.isDemoActive).toBe(false);
    expect(result.current.hasUserBackup).toBe(false);
    expect(result.current.games).toHaveLength(1);
    expect(result.current.games[0]!.id).toBe(savedId);
    expect(result.current.games[0]!.title).toBe("Meu Jogo Real");
    expect((restored as LibraryUserBackup | null)?.favoriteSystemIds).toEqual(["snes", "ps1"]);
    expect((restored as LibraryUserBackup | null)?.recentSystemIds).toEqual(["snes"]);
    expect(isDemoModeActive()).toBe(false);
  });
});

function TourTestHarness() {
  const tour = useContextualTour();
  return (
    <div>
      <button type="button" onClick={() => tour.maybeStartTour("home")}>
        start-home
      </button>
      <button type="button" onClick={() => tour.maybeStartTour("console")}>
        start-console
      </button>
      <TourHelpButton screenId="home" />
    </div>
  );
}

describe("ContextualTourProvider", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("opens once per screen, respects skipAllTours, and reopens via help button", () => {
    render(
      <ContextualTourProvider>
        <TourTestHarness />
      </ContextualTourProvider>,
    );

    fireEvent.click(screen.getByText("start-home"));
    expect(screen.getByTestId("contextual-tour-overlay")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("tour-skip-btn"));
    expect(screen.queryByTestId("contextual-tour-overlay")).not.toBeInTheDocument();

    // Seen screen does not auto-open again
    fireEvent.click(screen.getByText("start-home"));
    expect(screen.queryByTestId("contextual-tour-overlay")).not.toBeInTheDocument();

    // Help button forces reopen
    fireEvent.click(screen.getByTestId("tour-help-btn"));
    expect(screen.getByTestId("contextual-tour-overlay")).toBeInTheDocument();

    // Skip all persists flag and blocks unseen screens
    fireEvent.click(screen.getByTestId("tour-skip-all-btn"));
    expect(screen.queryByTestId("contextual-tour-overlay")).not.toBeInTheDocument();

    const stored = JSON.parse(window.localStorage.getItem(TOUR_STORAGE_KEY) ?? "{}");
    expect(stored.skipAllTours).toBe(true);

    fireEvent.click(screen.getByText("start-console"));
    expect(screen.queryByTestId("contextual-tour-overlay")).not.toBeInTheDocument();
  });
});

describe("EmbeddedWebPlayer mobile touch controls HTML", () => {
  const baseConfig = {
    channel: "saudades-web-player",
    sessionId: "test-session",
    parentOrigin: "http://localhost:3000",
    cdnBase: "https://cdn.emulatorjs.org/stable/data/",
    ejsSystem: "snes",
    coreName: "snes9x",
    gameTitle: "Test Game",
    romUrl: "blob:test-rom",
    biosUrl: null,
    accentColor: "#38bdf8",
    volume01: 0.8,
    defaultOptions: {},
    defaultControls: { 0: {}, 1: {}, 2: {}, 3: {} },
    virtualGamepadSpec: buildVirtualGamepadSpec("snes", DEFAULT_CONTROLLER_PROFILES_STATE),
    timeoutMs: 15000,
    maxAttempts: 2,
    retryDelayMs: 500,
  };

  it("includes mobile viewport meta and leaves virtual gamepad visible when enabled", () => {
    const html = buildWebPlayerIframeHtml({
      ...baseConfig,
      touchControlsEnabled: true,
    });
    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />',
    );
    expect(html).toContain("touch-action: none;");
    expect(html).toContain('<style id="saudades-touch-style"></style>');
    expect(html).toContain("virtual-gamepad");
  });

  it("hides EmulatorJS virtual gamepad CSS when touchControlsEnabled is false", () => {
    const html = buildWebPlayerIframeHtml({
      ...baseConfig,
      touchControlsEnabled: false,
    });
    expect(html).toContain(".ejs_virtual_gamepad");
    expect(html).toContain("display: none !important;");
  });
});
