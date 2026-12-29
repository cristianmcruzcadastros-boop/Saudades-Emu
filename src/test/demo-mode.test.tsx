// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DemoModeBadge } from "@/components/nexo/DemoModeBadge";
import { makeSeedGames } from "@/data/seed-games";
import { requestGameAchievements } from "@/lib/achievements-client";
import {
  DEMO_ACHIEVEMENTS_MESSAGE,
  DEMO_FAVORITE_SYSTEM_IDS,
  DEMO_HISTORY_SEEDS,
  DEMO_RECENT_SYSTEM_IDS,
  applyDemoShowcaseToGames,
  getDemoInitialFavoriteSystemIds,
  getDemoInitialRecentSystemIds,
  isDemoModeEnv,
} from "@/lib/demo-mode";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Demo mode (VITE_DEMO_MODE)", () => {
  it("detects VITE_DEMO_MODE flag strictly and keeps real mode untouched by default", () => {
    expect(isDemoModeEnv("true")).toBe(true);
    expect(isDemoModeEnv(" TRUE ")).toBe(true);
    expect(isDemoModeEnv(true)).toBe(true);
    expect(isDemoModeEnv("false")).toBe(false);
    expect(isDemoModeEnv("")).toBe(false);
    expect(isDemoModeEnv(undefined)).toBe(false);

    expect(getDemoInitialFavoriteSystemIds(false)).toEqual([]);
    expect(getDemoInitialRecentSystemIds(false)).toEqual([]);
    expect(getDemoInitialFavoriteSystemIds(true)).toEqual([...DEMO_FAVORITE_SYSTEM_IDS]);
    expect(getDemoInitialRecentSystemIds(true)).toEqual([...DEMO_RECENT_SYSTEM_IDS]);
  });

  it("populates showcase history and favorite consoles on empty seed library without overwriting existing history", () => {
    const seeds = makeSeedGames();
    const realResult = applyDemoShowcaseToGames(seeds, {
      demoMode: false,
      nowMs: 1_700_000_000_000,
    });
    expect(realResult.every((g) => g.plays === 0 && !g.lastPlayed)).toBe(true);

    const demoResult = applyDemoShowcaseToGames(seeds, {
      demoMode: true,
      nowMs: 1_700_000_000_000,
    });
    const played = demoResult.filter((g) => g.plays > 0 && Boolean(g.lastPlayed));
    expect(played.length).toBe(DEMO_HISTORY_SEEDS.length);
    for (const entry of DEMO_HISTORY_SEEDS) {
      expect(demoResult.some((g) => g.id === entry.gameId && g.plays === entry.plays)).toBe(true);
    }

    // Existing visitor history must never be overwritten.
    const visitorGames = seeds.map((g, idx) =>
      idx === 0 ? { ...g, plays: 9, lastPlayed: "2026-05-01T12:00:00.000Z" } : g,
    );
    const preserved = applyDemoShowcaseToGames(visitorGames, { demoMode: true });
    expect(preserved).toBe(visitorGames);
    expect(preserved[0]?.plays).toBe(9);
  });

  it("skips paid achievements API fetch when demo mode is active", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await requestGameAchievements(
      { gameTitle: "Super Mario World", systemName: "Super Nintendo", mode: "generate" },
      { demoMode: true },
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      configured: false,
      reason: "demo-mode",
      message: DEMO_ACHIEVEMENTS_MESSAGE,
    });
  });

  it("routes Google Drive sign-in straight to local demo mode without OAuth popup when VITE_DEMO_MODE=true", async () => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
    const drive = await import("@/lib/google-drive");

    expect(drive.hasFirebaseOAuthConfig()).toBe(false);
    const profile = await drive.signInWithGoogleDrive();
    expect(profile.mode).toBe("demo");
    expect(profile.displayName).toBe("Modo Demonstração Local");
    expect(drive.getGoogleDriveAccessToken()).toBeNull();
  });

  it("skips localhost PC Agent and external API media checks when VITE_DEMO_MODE=true", async () => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const agentClient = await import("@/lib/agent-client");
    const status = await agentClient.probeDesktopAgent({ force: true });
    expect(status.connected).toBe(false);
    expect(status.paired).toBe(false);

    const screenscraper = await import("@/lib/screenscraper");
    expect(await screenscraper.getScreenScraperStatus()).toEqual({ configured: false });
    const ssTest = await screenscraper.testScreenScraperCredentials({
      username: "demo",
      password: "secret",
    });
    expect(ssTest.ok).toBe(false);

    const enricher = await import("@/lib/media-enricher");
    const srcStatus = await enricher.getMediaSourcesStatus();
    expect(srcStatus.igdb.configured).toBe(false);
    expect(srcStatus.thegamesdb.configured).toBe(false);
    expect(srcStatus.screenscraper.configured).toBe(false);
    expect(srcStatus.libretro).toBe(true);
    expect(srcStatus.wikipedia).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders DemoModeBadge only when active", () => {
    const { rerender } = render(<DemoModeBadge active={false} />);
    expect(screen.queryByTestId("demo-mode-badge")).toBeNull();

    rerender(<DemoModeBadge active />);
    expect(screen.getByTestId("demo-mode-badge").textContent).toContain("Modo Demonstração");
  });
});
