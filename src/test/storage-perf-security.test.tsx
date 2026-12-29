import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONTROLLER_PROFILES_STORAGE_KEY } from "@/lib/controller-mapping";
import { LibraryProvider, useLibrary } from "@/lib/library";
import { PreferencesProvider, usePreferences } from "@/lib/preferences";
import { isAllowedAgentOrigin } from "../../electron/local-agent";

function LibraryWrapper({ children }: { children: ReactNode }) {
  return <LibraryProvider>{children}</LibraryProvider>;
}

function PreferencesWrapper({ children }: { children: ReactNode }) {
  return <PreferencesProvider>{children}</PreferencesProvider>;
}

describe("storage debounce, single-source controller profiles & security hardening", () => {
  const origAllowedOrigins = process.env["SAUDADES_ALLOWED_ORIGINS"];

  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    delete process.env["SAUDADES_ALLOWED_ORIGINS"];
  });

  afterEach(() => {
    vi.useRealTimers();
    if (origAllowedOrigins === undefined) {
      delete process.env["SAUDADES_ALLOWED_ORIGINS"];
    } else {
      process.env["SAUDADES_ALLOWED_ORIGINS"] = origAllowedOrigins;
    }
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  it("debounces LibraryProvider writes and flushes synchronously on pagehide", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() => useLibrary(), { wrapper: LibraryWrapper });

    act(() => {
      result.current.addGame("snes", { title: "Chrono Trigger" });
    });
    // Debounce has not elapsed yet
    expect(setItemSpy.mock.calls.filter(([k]) => k === "nexo-library-v1").length).toBe(0);

    // Synchronous flush on pagehide
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    const savedRaw = window.localStorage.getItem("nexo-library-v1");
    expect(savedRaw).toBeTruthy();
    expect(savedRaw).toContain("Chrono Trigger");
    setItemSpy.mockRestore();
  });

  it("flushes LibraryProvider writes on visibilitychange when hidden", () => {
    const { result } = renderHook(() => useLibrary(), { wrapper: LibraryWrapper });

    act(() => {
      result.current.addGame("snes", { title: "Super Metroid" });
    });
    expect(window.localStorage.getItem("nexo-library-v1")).toBeNull();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    const savedRaw = window.localStorage.getItem("nexo-library-v1");
    expect(savedRaw).toBeTruthy();
    expect(savedRaw).toContain("Super Metroid");
  });

  it("keeps ScreenScraper password out of localStorage and avoids duplicating controllerProfiles", () => {
    const { result } = renderHook(() => usePreferences(), { wrapper: PreferencesWrapper });

    act(() => {
      result.current.setScreenScraperAccount({
        username: "retrofan",
        password: "super-secret-password",
        connectionStatus: "verified",
      });
      result.current.updateControllerBinding("snes", "a", { keyboard: "KeyZ" });
    });

    // Trigger pagehide flush immediately
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    // In-memory session keeps password active
    expect(result.current.settings.screenScraper.password).toBe("super-secret-password");
    expect(result.current.settings.screenScraper.username).toBe("retrofan");

    // localStorage MUST NOT contain the password or duplicate controllerProfiles
    const prefsRaw = window.localStorage.getItem("nexo-preferences-v1") ?? "";
    expect(prefsRaw).not.toContain("super-secret-password");
    const parsedPrefs = JSON.parse(prefsRaw) as {
      settings?: {
        screenScraper?: { username?: string; password?: string };
        controllerProfiles?: unknown;
      };
    };
    expect(parsedPrefs.settings?.screenScraper?.username).toBe("retrofan");
    expect(parsedPrefs.settings?.screenScraper?.password ?? "").toBe("");
    expect(parsedPrefs.settings?.controllerProfiles).toBeUndefined();

    // controllerProfiles lives exclusively under CONTROLLER_PROFILES_STORAGE_KEY
    const profilesRaw = window.localStorage.getItem(CONTROLLER_PROFILES_STORAGE_KEY) ?? "";
    expect(profilesRaw).toContain("KeyZ");
  });

  it("restricts local-agent CORS origins to explicit hosts, env list, and paired origins", () => {
    expect(isAllowedAgentOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedAgentOrigin("http://127.0.0.1:4173")).toBe(true);
    expect(isAllowedAgentOrigin("https://saudades.app")).toBe(true);
    expect(isAllowedAgentOrigin("https://beta.saudades.app")).toBe(true);

    // Open cloud hosting wildcards must be rejected by default
    expect(isAllowedAgentOrigin("https://attacker.run.app")).toBe(false);
    expect(isAllowedAgentOrigin("https://evil.lovable.app")).toBe(false);
    expect(isAllowedAgentOrigin("https://evil.lovableproject.com")).toBe(false);
    expect(isAllowedAgentOrigin("https://evil.googleusercontent.com")).toBe(false);

    // Exact env allowlist works
    process.env["SAUDADES_ALLOWED_ORIGINS"] = "https://my-app.run.app";
    expect(isAllowedAgentOrigin("https://my-app.run.app")).toBe(true);
    expect(isAllowedAgentOrigin("https://other-app.run.app")).toBe(false);

    // Explicitly paired origin works
    expect(isAllowedAgentOrigin("https://paired.lovable.app", ["https://paired.lovable.app"])).toBe(
      true,
    );
  });
});
