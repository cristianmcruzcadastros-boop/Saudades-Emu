import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  EmbeddedWebPlayer,
  type WebPlayerRuntimeHandle,
} from "@/components/nexo/EmbeddedWebPlayer";
import { SaveConflictDialog } from "@/components/nexo/SaveConflictDialog";
import { getSystem } from "@/data/systems";
import { getWebCoreSpec } from "@/data/web-cores";
import {
  mergeCloudPreferencesPayload,
  sanitizeActiveDatSystems,
  sanitizeEmulatorConfigForCloudSync,
  sanitizePreferencesForCloudSync,
} from "@/lib/cloud-preferences";
import { CloudSyncProvider, useCloudSync } from "@/lib/cloud-sync";
import { canAutoFetchOfficialDat, DatCatalogProvider } from "@/lib/dat-catalog";
import { clearDatCatalogCache, saveDatCatalog, type StoredDatCatalog } from "@/lib/dat-storage";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import {
  disconnectGoogleDrive,
  enableDemoDriveMode,
  listDriveSystemSaves,
  readCloudLibraryJson,
  uploadSaveToDrive,
  writeCloudLibraryJson,
} from "@/lib/google-drive";
import { LibraryProvider, useLibrary } from "@/lib/library";
import {
  mergeCloudLibraryMetadata,
  sanitizeGameForCloudSync,
  saveStateFileNameForGame,
  type Game,
} from "@/lib/library-core";
import { PreferencesProvider, usePreferences } from "@/lib/preferences";
import { clearWebSaveState, loadWebSaveState, saveWebSaveState } from "@/lib/web-state-storage";

function AppTestProviders({ children }: { children: ReactNode }) {
  return (
    <PreferencesProvider>
      <LibraryProvider>
        <DatCatalogProvider>
          <CloudSyncProvider>
            {children}
            <SaveConflictDialog />
          </CloudSyncProvider>
        </DatCatalogProvider>
      </LibraryProvider>
    </PreferencesProvider>
  );
}

describe("Expanded Google Drive Cloud Sync", () => {
  const snes = getSystem("snes")!;
  const snesCore = getWebCoreSpec("snes");

  const sampleGame: Game = {
    id: "cloud-snes-smw",
    systemId: "snes",
    title: "Super Mario World",
    romFileName: "Super Mario World (USA).sfc",
    source: "drive",
    driveFileId: "drv-smw-01",
    availability: "available",
    favorite: false,
    plays: 0,
    addedAt: "2026-01-01T00:00:00.000Z",
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await disconnectGoogleDrive();
    await getDesktopBridge().clearGameCache();
    await clearWebSaveState(sampleGame.id);
    await clearDatCatalogCache();
  });

  describe("1. Web Save State (.state) cloud restore & conflict policy", () => {
    it("restores .state from Google Drive when missing locally in EmbeddedWebPlayer", async () => {
      enableDemoDriveMode();
      const driveBytes = new Uint8Array([9, 8, 7, 6, 5, 4]);
      const stateFileName = saveStateFileNameForGame(sampleGame);
      const uploaded = await uploadSaveToDrive("snes", stateFileName, driveBytes);

      const loadStateSpy = vi.fn(async () => undefined);
      const runtimeAdapter = vi.fn(async (): Promise<WebPlayerRuntimeHandle> => ({
        pause: vi.fn(),
        resume: vi.fn(),
        restart: vi.fn(),
        saveState: vi.fn(async () => null),
        loadState: loadStateSpy,
        setVolume: vi.fn(),
        destroy: vi.fn(),
      }));

      render(
        <AppTestProviders>
          <EmbeddedWebPlayer
            game={sampleGame}
            system={snes}
            webCore={snesCore}
            romBytes={new Uint8Array([0x01, 0x02, 0x03])}
            romFileName="Super Mario World (USA).sfc"
            runtimeAdapter={runtimeAdapter}
            onExit={vi.fn()}
          />
        </AppTestProviders>,
      );

      await waitFor(() => expect(runtimeAdapter).toHaveBeenCalledTimes(1));

      // Open Pause Menu (Esc)
      fireEvent.keyDown(window, { key: "Escape" });

      const loadStateBtn = await screen.findByRole("button", { name: /carregar state/i });
      // Enabled purely because Drive has the .state even though local IndexedDB is empty
      await waitFor(() => expect(loadStateBtn).not.toBeDisabled());

      fireEvent.click(loadStateBtn);

      await waitFor(() => expect(loadStateSpy).toHaveBeenCalledTimes(1));
      expect(loadStateSpy).toHaveBeenCalledWith(driveBytes);

      const persistedLocally = await loadWebSaveState(sampleGame.id);
      expect(persistedLocally).not.toBeNull();
      expect(persistedLocally!.bytes).toEqual(driveBytes);
      expect(persistedLocally!.updatedAt).toBe(uploaded.modifiedTime);
    });

    it("prompts on divergent local vs Drive .state when policy is 'ask' and respects keeping or updating", async () => {
      enableDemoDriveMode();
      const stateFileName = saveStateFileNameForGame(sampleGame);
      const driveBytes = new Uint8Array([10, 20, 30, 40]);
      const localBytes = new Uint8Array([1, 2, 3]);

      await uploadSaveToDrive("snes", stateFileName, driveBytes);
      // Local state is strictly older (by >1 hour) so compareSaveVersions detects newer-on-drive
      await saveWebSaveState(
        sampleGame.id,
        sampleGame.systemId,
        localBytes,
        "2025-01-01T00:00:00.000Z",
      );

      const loadStateSpy = vi.fn(async () => undefined);
      const runtimeAdapter = vi.fn(async (): Promise<WebPlayerRuntimeHandle> => ({
        pause: vi.fn(),
        resume: vi.fn(),
        restart: vi.fn(),
        saveState: vi.fn(async () => null),
        loadState: loadStateSpy,
        setVolume: vi.fn(),
        destroy: vi.fn(),
      }));

      render(
        <AppTestProviders>
          <EmbeddedWebPlayer
            game={sampleGame}
            system={snes}
            webCore={snesCore}
            romBytes={new Uint8Array([0x01, 0x02, 0x03])}
            romFileName="Super Mario World (USA).sfc"
            runtimeAdapter={runtimeAdapter}
            onExit={vi.fn()}
          />
        </AppTestProviders>,
      );

      await waitFor(() => expect(runtimeAdapter).toHaveBeenCalledTimes(1));
      fireEvent.keyDown(window, { key: "Escape" });

      const loadStateBtn = await screen.findByRole("button", { name: /carregar state/i });
      fireEvent.click(loadStateBtn);

      // SaveConflictDialog opens in state mode
      expect(await screen.findByText(/Save State mais recente detectado/i)).toBeInTheDocument();

      // Choosing "Manter atual" preserves local state without overwriting IndexedDB
      fireEvent.click(screen.getByRole("button", { name: /manter atual/i }));

      await waitFor(() => expect(loadStateSpy).toHaveBeenCalledTimes(1));
      expect(loadStateSpy).toHaveBeenLastCalledWith(localBytes);
      expect((await loadWebSaveState(sampleGame.id))!.bytes).toEqual(localBytes);

      // Re-open Pause Menu and choose "Atualizar com o mais recente" -> downloads Drive state
      fireEvent.keyDown(window, { key: "Escape" });
      const loadAgainBtn = await screen.findByRole("button", { name: /carregar state/i });
      fireEvent.click(loadAgainBtn);

      expect(await screen.findByText(/Save State mais recente detectado/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /atualizar com o mais recente/i }));

      await waitFor(() => expect(loadStateSpy).toHaveBeenCalledTimes(2));
      expect(loadStateSpy).toHaveBeenLastCalledWith(driveBytes);
      expect((await loadWebSaveState(sampleGame.id))!.bytes).toEqual(driveBytes);
    });

    it("automatically downloads newer Drive .state when saveConflictPolicy is 'auto-newest'", async () => {
      enableDemoDriveMode();
      window.localStorage.setItem(
        "nexo-preferences-v1",
        JSON.stringify({
          updatedAt: "2026-01-01T00:00:00.000Z",
          favoriteSystemIds: [],
          recentSystemIds: [],
          settings: {
            saveConflictPolicy: "auto-newest",
          },
        }),
      );

      const stateFileName = saveStateFileNameForGame(sampleGame);
      const driveBytes = new Uint8Array([77, 88, 99]);
      await uploadSaveToDrive("snes", stateFileName, driveBytes);
      await saveWebSaveState(
        sampleGame.id,
        sampleGame.systemId,
        new Uint8Array([1, 1, 1]),
        "2025-01-01T00:00:00.000Z",
      );

      let syncApi: ReturnType<typeof useCloudSync> | null = null;
      function Probe() {
        syncApi = useCloudSync();
        return null;
      }

      render(
        <AppTestProviders>
          <Probe />
        </AppTestProviders>,
      );

      await waitFor(() => expect(syncApi?.restoreWebSaveStateFromCloud).toBeDefined());
      const res = await syncApi!.restoreWebSaveStateFromCloud!(sampleGame);
      expect(res?.source).toBe("drive");
      expect(res?.bytes).toEqual(driveBytes);
      expect(syncApi!.activeConflict).toBeNull();
    });
  });

  describe("2. Strict allowlist sanitization & collection state sync", () => {
    it("sanitizes portable preferences and strictly excludes credentials, local paths, agent, and FPS keys", () => {
      const sanitized = sanitizePreferencesForCloudSync({
        updatedAt: "2026-03-10T12:00:00.000Z",
        favoriteSystemIds: ["snes", "neogeo", "snes"],
        recentSystemIds: ["ps1", "gba"],
        settings: {
          animations: false,
          confirmExit: false,
          unifiedBackground: true,
          catalog1G1R: false,
          autoEnrichMetadata: true,
          saveConflictPolicy: "auto-newest",
          cacheLimitGb: 100,
          autoSyncDrive: true,
          driveFolderPath: "C:\\Users\\Gamer\\SAUDADES",
          emulatorConfig: {
            global: {
              resolutionScale: "3x",
              graphicsApi: "vulkan",
              aspectRatio: "16:9",
              vsync: false,
              shaderFilter: "crt",
              volume: 42,
              muted: true,
              exitShortcut: "l3-r3",
              executablePath: "C:\\Emulators\\retroarch.exe",
            },
            perEmulator: {
              pcsx2: {
                useGlobal: false,
                resolutionScale: "4x",
                biosPath: "D:\\BIOS\\ps2.bin",
              },
              unknownEmu: { useGlobal: false },
            },
          },
          // Sensitive / machine-local fields that MUST NEVER leave the device:
          screenScraper: {
            devId: "secret-dev-id",
            devPassword: "secret-dev-password",
            username: "secret-user",
            password: "secret-password",
          },
          pcLocalFolders: [
            {
              systemId: "snes",
              folderPath: "D:\\ROMs\\SNES",
              fileCount: 40,
              scannedAt: "2026-01-01",
            },
          ],
          biosDirectory: "C:\\BIOS",
          biosLinks: { ps1: "D:\\BIOS\\scph1001.bin" },
          executionMode: "pc",
          preferPcAgentForWebGames: true,
          gameExecutionOverrides: { "game-1": "pc" },
          driveDemoEnabled: true,
          agentPairingToken: "pairing-secret",
          fpsHistory: { snes: [60, 59.8] },
        },
      });

      expect(sanitized.favoriteSystemIds).toEqual(["snes", "neogeo-aes"]);
      expect(sanitized.recentSystemIds).toEqual(["ps1", "gba"]);
      expect(sanitized.animations).toBe(false);
      expect(sanitized.catalog1G1R).toBe(false);
      expect(sanitized.saveConflictPolicy).toBe("auto-newest");
      // Windows drive path stripped even from driveFolderPath
      expect(sanitized.driveFolderPath).toBeNull();
      expect(sanitized.emulatorConfig.global.shaderFilter).toBe("crt");
      expect(sanitized.emulatorConfig.perEmulator.pcsx2?.resolutionScale).toBe("4x");
      expect(
        (sanitized.emulatorConfig.perEmulator as Record<string, unknown>)["unknownEmu"],
      ).toBeUndefined();

      const serialized = JSON.stringify(sanitized);
      expect(serialized).not.toContain("secret-dev-id");
      expect(serialized).not.toContain("secret-user");
      expect(serialized).not.toContain("screenScraper");
      expect(serialized).not.toContain("pcLocalFolders");
      expect(serialized).not.toContain("biosDirectory");
      expect(serialized).not.toContain("biosLinks");
      expect(serialized).not.toContain("executionMode");
      expect(serialized).not.toContain("gameExecutionOverrides");
      expect(serialized).not.toContain("retroarch.exe");
      expect(serialized).not.toContain("D:\\\\ROMs");
      expect(serialized).not.toContain("pairing-secret");
      expect(serialized).not.toContain("fpsHistory");
    });

    it("strips localRomPath and romPath from games (including variants) when writing library.json", async () => {
      enableDemoDriveMode();
      const dirtyGame: Game = {
        ...sampleGame,
        source: "both",
        localRomPath: "D:\\Jogos\\SNES\\Super Mario World (USA).sfc",
        romPath: "D:\\Jogos\\SNES\\Super Mario World (USA).sfc",
        preferredVariantName: "Super Mario World (USA)",
        variantRoms: {
          "Super Mario World (USA)": {
            variantName: "Super Mario World (USA)",
            romFileName: "Super Mario World (USA).sfc",
            localRomPath: "D:\\Jogos\\SNES\\Super Mario World (USA).sfc",
            driveFileId: "drv-smw-01",
            source: "both",
          },
        },
      };

      const sanitizedGame = sanitizeGameForCloudSync(dirtyGame);
      expect(sanitizedGame.localRomPath).toBeUndefined();
      expect(sanitizedGame.romPath).toBeUndefined();
      expect(sanitizedGame.romFileName).toBe("Super Mario World (USA).sfc");
      expect(sanitizedGame.variantRoms?.["Super Mario World (USA)"]?.localRomPath).toBeUndefined();

      await writeCloudLibraryJson([dirtyGame], undefined, {
        seededSystems: ["snes", "nes"],
        preferredVariants: { "snes::smw": "Super Mario World (USA)" },
        activeDatSystems: ["snes", "nes"],
      });

      const cloud = await readCloudLibraryJson();
      expect(cloud).not.toBeNull();
      const cloudJson = JSON.stringify(cloud);
      expect(cloudJson).not.toContain("D:\\\\Jogos");
      expect(cloud?.seededSystems).toEqual(["nes", "snes"]);
      expect(cloud?.preferredVariants).toEqual({ "snes::smw": "Super Mario World (USA)" });
      expect(cloud?.activeDatSystems).toEqual(["nes", "snes"]);
    });

    it("prevents deleted seed-* sample games from resurrecting on a new device via cloudSeededSystems", () => {
      const freshDeviceLocalGames: Game[] = [
        {
          id: "seed-snes-smw",
          systemId: "snes",
          title: "Super Mario World",
          source: "local",
          availability: "available",
          favorite: false,
          plays: 0,
          addedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "seed-nes-smb",
          systemId: "nes",
          title: "Super Mario Bros.",
          source: "local",
          availability: "available",
          favorite: false,
          plays: 0,
          addedAt: "2026-01-01T00:00:00.000Z",
        },
      ];

      // Cloud deleted seed-snes-smw (snes is in cloudSeededSystems, seed-snes-smw is absent from cloudGames)
      const cloudGames: Game[] = [
        {
          id: "seed-nes-smb",
          systemId: "nes",
          title: "Super Mario Bros.",
          source: "local",
          availability: "available",
          favorite: true,
          plays: 5,
          addedAt: "2026-01-01T00:00:00.000Z",
        },
      ];

      const merged = mergeCloudLibraryMetadata(freshDeviceLocalGames, cloudGames, {
        cloudSeededSystems: ["snes", "nes"],
      });

      expect(merged.some((g) => g.id === "seed-snes-smw")).toBe(false);
      expect(merged.some((g) => g.id === "seed-nes-smb")).toBe(true);
      expect(merged.find((g) => g.id === "seed-nes-smb")?.favorite).toBe(true);
    });

    it("merges portable preferences on a fresh device (updatedAt === null) while preserving local-only settings", () => {
      const cloudPrefs = sanitizePreferencesForCloudSync({
        updatedAt: "2026-03-10T10:00:00.000Z",
        favoriteSystemIds: ["snes", "megadrive"],
        recentSystemIds: ["snes"],
        settings: {
          animations: false,
          saveConflictPolicy: "auto-newest",
          emulatorConfig: sanitizeEmulatorConfigForCloudSync({
            global: { shaderFilter: "crt", aspectRatio: "16:9", volume: 55 },
          }),
        },
      });

      const merged = mergeCloudPreferencesPayload(
        {
          updatedAt: null,
          favoriteSystemIds: [],
          recentSystemIds: [],
          settings: {
            animations: true,
            saveConflictPolicy: "ask",
            biosDirectory: "C:\\LocalBios",
            screenScraper: { devId: "local", devPassword: "p", username: "u", password: "pw" },
          },
        },
        cloudPrefs,
      );

      expect(merged.changed).toBe(true);
      expect(merged.favoriteSystemIds).toEqual(["snes", "megadrive"]);
      expect((merged.settings as { animations: boolean }).animations).toBe(false);
      expect((merged.settings as { saveConflictPolicy: string }).saveConflictPolicy).toBe(
        "auto-newest",
      );
      expect((merged.settings as { biosDirectory: string }).biosDirectory).toBe("C:\\LocalBios");
      expect(
        (merged.settings as { screenScraper: { username: string } }).screenScraper.username,
      ).toBe("u");
    });

    it("syncs preferences, seededSystems, and preferredVariants round-trip via CloudSyncProvider", async () => {
      enableDemoDriveMode();
      await writeCloudLibraryJson([], undefined, {
        preferences: sanitizePreferencesForCloudSync({
          updatedAt: "2026-03-15T10:00:00.000Z",
          favoriteSystemIds: ["gba", "ps1"],
          recentSystemIds: ["gba"],
          settings: {
            animations: false,
            catalog1G1R: false,
            saveConflictPolicy: "auto-newest",
          },
        }),
        seededSystems: ["snes", "nes"],
        preferredVariants: { "snes::chrono trigger": "Chrono Trigger (USA)" },
      });

      let syncRef: ReturnType<typeof useCloudSync> | null = null;
      let prefsRef: ReturnType<typeof usePreferences> | null = null;
      let libRef: ReturnType<typeof useLibrary> | null = null;

      function Harness() {
        syncRef = useCloudSync();
        prefsRef = usePreferences();
        libRef = useLibrary();
        return null;
      }

      render(
        <AppTestProviders>
          <Harness />
        </AppTestProviders>,
      );

      await waitFor(() => expect(prefsRef?.ready).toBe(true));
      await waitFor(() => expect(libRef?.ready).toBe(true));

      await act(async () => {
        await syncRef!.syncLibraryNow({ silent: true });
      });

      expect(prefsRef!.favoriteSystemIds).toEqual(["gba", "ps1"]);
      expect(prefsRef!.settings.animations).toBe(false);
      expect(prefsRef!.settings.catalog1G1R).toBe(false);
      expect(prefsRef!.settings.saveConflictPolicy).toBe("auto-newest");
      expect(libRef!.preferredVariants).toEqual({
        "snes::chrono trigger": "Chrono Trigger (USA)",
      });
      // Seeded SNES games were absent from cloudGames while "snes" was in cloud seededSystems -> not resurrected
      expect(libRef!.games.some((g) => g.id.startsWith("seed-snes-"))).toBe(false);
    });

    it("syncs globalTurbo keyboard and gamepad shortcuts through Google Drive library.json", async () => {
      enableDemoDriveMode();
      await writeCloudLibraryJson(
        [],
        {
          version: 1,
          labelStyle: "auto",
          perSystem: {},
          globalTurbo: {
            keyboard: "KeyG",
            gamepad: "btn:5",
            updatedAt: "2026-06-01T10:00:00.000Z",
          },
        },
        {
          preferences: sanitizePreferencesForCloudSync({
            updatedAt: "2026-06-01T10:00:00.000Z",
            favoriteSystemIds: [],
            recentSystemIds: [],
            settings: {},
          }),
        },
      );

      let syncRef: ReturnType<typeof useCloudSync> | null = null;
      let prefsRef: ReturnType<typeof usePreferences> | null = null;

      function Harness() {
        syncRef = useCloudSync();
        prefsRef = usePreferences();
        return null;
      }

      render(
        <AppTestProviders>
          <Harness />
        </AppTestProviders>,
      );

      await waitFor(() => expect(prefsRef?.ready).toBe(true));

      await act(async () => {
        await syncRef!.syncLibraryNow({ silent: true });
      });

      expect(prefsRef!.settings.controllerProfiles.globalTurbo).toMatchObject({
        keyboard: "KeyG",
        gamepad: "btn:5",
      });
    });

    it("strips base64 data: URLs from library.json while restoring public art and metadata on an empty device", async () => {
      enableDemoDriveMode();
      const cloudGame: Game = {
        id: "cloud-restore-snes-ct",
        systemId: "snes",
        title: "Chrono Trigger",
        year: 1995,
        genre: "RPG",
        synopsis: "Uma viagem no tempo pelo destino do mundo.",
        developer: "Square",
        publisher: "Square",
        coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/ct.jpg",
        mediaUrl: "data:image/png;base64,AAAA_HUGE_BASE64",
        screenshots: [
          "data:image/png;base64,BBBB_HUGE_TITLE",
          "https://raw.githubusercontent.com/libretro-thumbnails/example/play.png",
        ],
        favorite: true,
        plays: 12,
        playTimeSeconds: 7200,
        lastPlayed: "2026-08-10T18:00:00.000Z",
        achievements: [
          {
            id: "ach-1",
            title: "Primeiro Portal",
            description: "Viaje pela primeira vez no tempo.",
            completed: true,
            difficulty: "facil",
            completedAt: Date.parse("2026-08-10T17:00:00.000Z"),
          },
        ],
        speedrun: {
          mode: "free",
          activeCategoryId: "any-pct",
          categories: [
            {
              id: "any-pct",
              name: "Any%",
              splits: ["Millennial Fair"],
              pbTotalMs: 123456,
              bestSegmentsMs: [45000],
              attempts: 3,
              completedRuns: 1,
            },
          ],
          history: [],
        },
        driveFileId: "drv-ct-01",
        romFileName: "Chrono Trigger (USA).sfc",
        source: "drive",
        addedAt: "2026-08-01T00:00:00.000Z",
      };

      const sanitized = sanitizeGameForCloudSync({
        ...cloudGame,
        coverUrl: "data:image/png;base64,SHOULD_BE_STRIPPED",
      });
      expect(sanitized.coverUrl).toBeUndefined();
      expect(sanitized.mediaUrl).toBeUndefined();
      expect(sanitized.screenshots?.[0]).toBe("");
      expect(sanitized.screenshots?.[1]).toBe(
        "https://raw.githubusercontent.com/libretro-thumbnails/example/play.png",
      );

      await writeCloudLibraryJson([cloudGame], undefined, {
        preferences: sanitizePreferencesForCloudSync({
          updatedAt: "2026-08-10T18:00:00.000Z",
          favoriteSystemIds: ["snes"],
          recentSystemIds: ["snes", "gba"],
          settings: {},
        }),
      });

      const persistedBefore = await readCloudLibraryJson();
      expect(persistedBefore?.games[0]?.mediaUrl).toBeUndefined();
      expect(persistedBefore?.games[0]?.screenshots?.[0]).toBe("");
      expect(persistedBefore?.games[0]?.screenshots?.[1]).toBe(
        "https://raw.githubusercontent.com/libretro-thumbnails/example/play.png",
      );

      let syncRef: ReturnType<typeof useCloudSync> | null = null;
      let libRef: ReturnType<typeof useLibrary> | null = null;
      let prefsRef: ReturnType<typeof usePreferences> | null = null;

      function Harness() {
        syncRef = useCloudSync();
        libRef = useLibrary();
        prefsRef = usePreferences();
        return null;
      }

      render(
        <AppTestProviders>
          <Harness />
        </AppTestProviders>,
      );

      await waitFor(() => expect(libRef?.ready).toBe(true));
      await waitFor(() => expect(prefsRef?.ready).toBe(true));
      // Auto-sync runs on mount when connected on an empty device, restoring the cloud library immediately.
      await waitFor(() => expect(libRef!.libraryMode).toBe("user"));
      await act(async () => {
        await syncRef!.syncLibraryNow({ silent: true });
      });

      expect(libRef!.libraryMode).toBe("user");
      const restored = libRef!.games.find((g) => g.id === "cloud-restore-snes-ct");
      expect(restored).toBeDefined();
      expect(restored?.title).toBe("Chrono Trigger");
      expect(restored?.year).toBe(1995);
      expect(restored?.genre).toBe("RPG");
      expect(restored?.synopsis).toBe("Uma viagem no tempo pelo destino do mundo.");
      expect(restored?.developer).toBe("Square");
      expect(restored?.publisher).toBe("Square");
      expect(restored?.coverUrl).toBe(
        "https://images.igdb.com/igdb/image/upload/t_cover_big/ct.jpg",
      );
      expect(restored?.mediaUrl).toBeUndefined();
      expect(restored?.screenshots?.[0]).toBe("");
      expect(restored?.screenshots?.[1]).toBe(
        "https://raw.githubusercontent.com/libretro-thumbnails/example/play.png",
      );
      expect(restored?.favorite).toBe(true);
      expect(restored?.plays).toBe(12);
      expect(restored?.playTimeSeconds).toBe(7200);
      expect(restored?.lastPlayed).toBe("2026-08-10T18:00:00.000Z");
      expect(restored?.achievements).toHaveLength(1);
      expect(restored?.speedrun?.categories[0]?.pbTotalMs).toBe(123456);
      expect(prefsRef!.favoriteSystemIds).toEqual(["snes"]);
      expect(prefsRef!.recentSystemIds).toEqual(["snes", "gba"]);

      const persistedAfter = await readCloudLibraryJson();
      expect(persistedAfter?.games.some((g) => g.id === "cloud-restore-snes-ct")).toBe(true);
      expect(JSON.stringify(persistedAfter)).not.toContain("data:image/");
    });
  });

  describe("3. Smart background .dat re-hydration without uploading .dat blobs", () => {
    it("only hydrates public systems in activeDatSystems that are missing from local IndexedDB", async () => {
      enableDemoDriveMode();

      // Pre-seed "nes" locally so it MUST be skipped (no redundant fetch)
      const cachedNes: StoredDatCatalog = {
        systemId: "nes",
        standard: "no-intro",
        verifiedSource: "dat-o-matic",
        catalogName: "Nintendo - NES (No-Intro)",
        fileName: "nes.dat",
        updatedAt: "2026-03-01T00:00:00.000Z",
        entryCount: 1,
        isManualImport: false,
        entries: [
          {
            name: "Super Mario Bros. (World)",
            description: "Super Mario Bros. (World)",
            baseTitle: "Super Mario Bros.",
            romName: "Super Mario Bros. (World).nes",
            crc32: "3337ec46",
            region: "World",
            regions: ["World"],
            releaseTypes: ["Retail"],
            roms: [{ name: "Super Mario Bros. (World).nes", crc32: "3337ec46" }],
          },
        ],
      };
      await saveDatCatalog(cachedNes);

      // Verify sanitizeActiveDatSystems drops unknown / non-auto-fetch systems
      expect(
        sanitizeActiveDatSystems(["snes", "nes", "nonexistent-system"], canAutoFetchOfficialDat),
      ).toEqual(["nes", "snes"]);

      await writeCloudLibraryJson([], undefined, {
        activeDatSystems: ["nes", "snes"],
      });

      const fetchedUrls: string[] = [];
      const minimalSnesDat = `<?xml version="1.0"?>
<datafile>
  <header><name>Nintendo - SNES</name><version>2026</version></header>
  <game name="Chrono Trigger (USA)">
    <description>Chrono Trigger (USA)</description>
    <rom name="Chrono Trigger (USA).sfc" size="4194304" crc="2d206bf7"/>
  </game>
</datafile>`;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(minimalSnesDat, {
          status: 200,
          headers: { "Content-Type": "application/xml" },
        });
      });

      let syncRef: ReturnType<typeof useCloudSync> | null = null;
      function Probe() {
        syncRef = useCloudSync();
        return null;
      }

      render(
        <AppTestProviders>
          <Probe />
        </AppTestProviders>,
      );

      await waitFor(() => expect(syncRef).not.toBeNull());

      await act(async () => {
        await syncRef!.syncLibraryNow({ silent: true });
      });

      // Wait for non-blocking background hydration of "snes" to complete
      await waitFor(() => {
        expect(fetchedUrls.length).toBeGreaterThan(0);
      });

      // Should fetch SNES only, never re-fetch NES which was already in IndexedDB
      expect(
        fetchedUrls.every(
          (u) => !u.toLowerCase().includes("nintendo%20-%20nintendo%20entertainment%20system"),
        ),
      ).toBe(true);

      // Ensure library.json itself contains ONLY the lightweight system ID list, never .dat XML or game entries
      const cloudLib = await readCloudLibraryJson();
      expect(cloudLib?.activeDatSystems).toEqual(["nes", "snes"]);
      expect(JSON.stringify(cloudLib)).not.toContain("<datafile>");
      expect(JSON.stringify(cloudLib)).not.toContain("2d206bf7");

      // Double check Drive saves directory wasn't touched by DAT hydration
      const snesSaves = await listDriveSystemSaves("snes");
      expect(snesSaves).toEqual([]);
    });
  });
});
