// @vitest-environment node
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_ROM_PLACEHOLDER,
  type AgentEmulatorsManifest,
  type AgentPaths,
  type AgentServerDeps,
  startLocalAgentServer,
} from "../../electron/local-agent";

const ALLOWED_ORIGIN = "https://saudades.app";
const EVIL_ORIGIN = "https://evil.example";

async function collectFilesRecursively(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectFilesRecursively(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe("SAUDADES Local Desktop Agent HTTP Server", () => {
  let tempRoot = "";
  let closeServer: (() => Promise<void>) | null = null;
  let paths: AgentPaths;
  let manifest: AgentEmulatorsManifest;
  let allowedFolders: string[];
  let confirmPairingMock: ReturnType<typeof vi.fn<(origin: string) => Promise<boolean>>>;
  let spawnEmulatorMock: ReturnType<typeof vi.fn<AgentServerDeps["spawnEmulator"]>>;
  let applyConfigPatchesMock: ReturnType<typeof vi.fn<AgentServerDeps["applyConfigPatches"]>>;
  let focusEmulatorMock: ReturnType<typeof vi.fn<NonNullable<AgentServerDeps["focusEmulator"]>>>;
  let shortcutTriggerCb: (() => void) | null = null;
  let shortcutUnregisterMock: ReturnType<typeof vi.fn<() => void>>;
  let fetchDriveStreamMock: ReturnType<
    typeof vi.fn<NonNullable<AgentServerDeps["fetchDriveStream"]>>
  >;
  let exitCallback: ((exitCode: number | null, errorMessage?: string) => void) | null = null;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "saudades-agent-test-"));
    const userData = path.join(tempRoot, "userData");
    const emulatorsDir = path.join(userData, "emulators");
    const romsDir = path.join(userData, "roms");
    const biosDir = path.join(userData, "bios");
    const savesDir = path.join(userData, "saves");
    const tempDir = path.join(userData, "temp");
    paths = { userData, emulatorsDir, romsDir, biosDir, savesDir, tempDir };

    const dummyExe = path.join(emulatorsDir, "pcsx2", "pcsx2-qt.exe");
    await fs.mkdir(path.dirname(dummyExe), { recursive: true });
    await fs.writeFile(dummyExe, "dummy-emu-bin", "utf-8");

    manifest = {
      version: 1,
      emulators: {
        pcsx2: {
          id: "pcsx2",
          version: "2.0.0",
          installDir: path.dirname(dummyExe),
          executablePath: dummyExe,
          installedAt: "2026-01-01T00:00:00.000Z",
          sizeBytes: 13,
          downloadUrl: "https://example.invalid/pcsx2.zip",
        },
      },
      roms: {},
    };
    allowedFolders = [];
    exitCallback = null;

    confirmPairingMock = vi.fn(async () => true);
    applyConfigPatchesMock = vi.fn(async (_dir, patches) =>
      (patches ?? []).map((p) => p.relativePath),
    );
    focusEmulatorMock = vi.fn(async () => true);
    shortcutTriggerCb = null;
    shortcutUnregisterMock = vi.fn();
    spawnEmulatorMock = vi.fn(async (req) => {
      exitCallback = req.onExit;
      return {
        pid: 43210,
        stop: () => {
          req.onExit(0);
        },
      };
    });
    fetchDriveStreamMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      totalBytes: 12,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("ISO_BYTES_OK"));
          controller.close();
        },
      }),
    }));
  });

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  async function bootAgent() {
    const deps: AgentServerDeps = {
      getPaths: () => paths,
      ensureDirectories: async () => {
        await Promise.all([
          fs.mkdir(paths.userData, { recursive: true }),
          fs.mkdir(paths.emulatorsDir, { recursive: true }),
          fs.mkdir(paths.romsDir, { recursive: true }),
          fs.mkdir(paths.biosDir, { recursive: true }),
          fs.mkdir(paths.savesDir, { recursive: true }),
          fs.mkdir(paths.tempDir, { recursive: true }),
        ]);
      },
      readManifest: async () => manifest,
      writeManifest: async (next) => {
        manifest = next;
      },
      isPathAllowedForRead: (candidate) => {
        const resolved = path.resolve(candidate);
        const insideRoms = resolved.startsWith(path.resolve(paths.romsDir) + path.sep);
        const insideAllowed = allowedFolders.some(
          (f) => resolved === path.resolve(f) || resolved.startsWith(path.resolve(f) + path.sep),
        );
        return insideRoms || insideAllowed;
      },
      registerAllowedFolder: async (folder) => {
        const resolved = path.resolve(folder);
        if (!allowedFolders.includes(resolved)) allowedFolders.push(resolved);
      },
      getAllowedFolders: () => [...allowedFolders],
      pickFolderDialog: async () => null,
      scanFolderFlat: async (folderPath, extensions) => {
        const entries = await fs.readdir(folderPath, { withFileTypes: true });
        const files: { path: string; name: string; sizeBytes: number }[] = [];
        for (const e of entries) {
          if (!e.isFile()) continue;
          const ext = path.extname(e.name).toLowerCase();
          if (extensions.length > 0 && !extensions.includes(ext)) continue;
          const full = path.join(folderPath, e.name);
          const st = await fs.stat(full);
          files.push({ path: full, name: e.name, sizeBytes: st.size });
        }
        return { folderPath, files };
      },
      readQuickCrc32: async () => ({ crc32s: ["DEADBEEF"] }),
      applyConfigPatches: applyConfigPatchesMock,
      spawnEmulator: spawnEmulatorMock,
      confirmPairing: confirmPairingMock,
      focusEmulator: focusEmulatorMock,
      registerControlsShortcut: (onTrigger) => {
        shortcutTriggerCb = onTrigger;
        return () => {
          shortcutUnregisterMock();
          shortcutTriggerCb = null;
        };
      },
      fetchDriveStream: fetchDriveStreamMock,
      platform: "win32",
    };

    const started = await startLocalAgentServer(deps, [0]);
    closeServer = started.close;
    const addr = started.server.address();
    const listenAddress = typeof addr === "object" && addr ? addr.address : "";
    return { baseUrl: `http://127.0.0.1:${started.port}`, listenAddress, port: started.port };
  }

  it("binds exclusively to 127.0.0.1, enforces Origin allowlist, and responds to Private Network Access preflight", async () => {
    const { baseUrl, listenAddress } = await bootAgent();
    expect(listenAddress).toBe("127.0.0.1");

    const preflightAllowed = await fetch(`${baseUrl}/launch`, {
      method: "OPTIONS",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    expect(preflightAllowed.status).toBe(204);
    expect(preflightAllowed.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(preflightAllowed.headers.get("access-control-allow-private-network")).toBe("true");

    const evilRes = await fetch(`${baseUrl}/status`, {
      method: "GET",
      headers: { Origin: EVIL_ORIGIN },
    });
    expect(evilRes.status).toBe(403);
    expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("exposes sanitized /status without secrets/paths, requires pairing approval, and supports /unpair rotation", async () => {
    const { baseUrl } = await bootAgent();

    const statusUnpaired = await fetch(`${baseUrl}/status`, {
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(statusUnpaired.status).toBe(200);
    const statusText = await statusUnpaired.text();
    const statusJson = JSON.parse(statusText) as {
      service: string;
      paired: boolean;
      emulators: Record<string, { version: string }>;
    };
    expect(statusJson.service).toBe("saudades-agent");
    expect(statusJson.paired).toBe(false);
    expect(statusJson.emulators["pcsx2"]?.version).toBe("2.0.0");
    expect(statusText).not.toContain(paths.userData);
    expect(statusText).not.toContain("pairingToken");

    // Protected route blocked before pairing
    const unauthScan = await fetch(`${baseUrl}/scan-folder`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ extensions: [".iso"] }),
    });
    expect(unauthScan.status).toBe(401);

    // Denied pairing -> 403
    confirmPairingMock.mockResolvedValueOnce(false);
    const deniedPair = await fetch(`${baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(deniedPair.status).toBe(403);

    // Approved pairing -> returns 64-char hex token
    confirmPairingMock.mockResolvedValueOnce(true);
    const okPair = await fetch(`${baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(okPair.status).toBe(200);
    const pairData = (await okPair.json()) as { paired: boolean; pairingToken: string };
    expect(pairData.paired).toBe(true);
    expect(pairData.pairingToken).toMatch(/^[a-f0-9]{64}$/);

    // Authenticated status reports paired: true
    const statusPaired = await fetch(`${baseUrl}/status`, {
      headers: {
        Origin: ALLOWED_ORIGIN,
        "X-Saudades-Agent-Token": pairData.pairingToken,
      },
    });
    const pairedJson = (await statusPaired.json()) as { paired: boolean };
    expect(pairedJson.paired).toBe(true);

    // Unpair rotates secret and invalidates old token
    const unpairRes = await fetch(`${baseUrl}/unpair`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairData.pairingToken,
      },
      body: JSON.stringify({}),
    });
    expect(unpairRes.status).toBe(200);

    const staleTokenRes = await fetch(`${baseUrl}/scan-folder`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairData.pairingToken,
      },
      body: JSON.stringify({ extensions: [".iso"] }),
    });
    expect(staleTokenRes.status).toBe(401);
  });

  it("scans a PC folder without duplicating ROMs and launches external files in-place", async () => {
    const externalFolder = path.join(tempRoot, "UserExternalRoms");
    await fs.mkdir(externalFolder, { recursive: true });
    const romFile = path.join(externalFolder, "Shadow of the Colossus (USA).iso");
    await fs.writeFile(romFile, "PS2_EXTERNAL_ISO", "utf-8");

    const { baseUrl } = await bootAgent();
    const pairRes = await fetch(`${baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const { pairingToken } = (await pairRes.json()) as { pairingToken: string };

    // Attempting to scan an unregistered folderPath directly is rejected
    const forbiddenScan = await fetch(`${baseUrl}/scan-folder`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({ folderPath: externalFolder, extensions: [".iso"] }),
    });
    expect(forbiddenScan.status).toBe(403);

    // Register folder (simulating native dialog selection) then scan
    allowedFolders.push(externalFolder);
    const scanRes = await fetch(`${baseUrl}/scan-folder`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({ folderPath: externalFolder, extensions: [".iso"], systemId: "ps2" }),
    });
    expect(scanRes.status).toBe(200);
    const scanJson = (await scanRes.json()) as {
      ok: boolean;
      files: { path: string; name: string; crc32s: string[] }[];
    };
    expect(scanJson.files).toHaveLength(1);
    expect(scanJson.files[0]?.path).toBe(romFile);
    expect(scanJson.files[0]?.crc32s).toEqual(["DEADBEEF"]);

    // Verify no copy was created inside agent romsDir
    const cachedFiles = await collectFilesRecursively(paths.romsDir);
    expect(cachedFiles).toHaveLength(0);

    // Launch external ROM in place
    const launchRes = await fetch(`${baseUrl}/launch`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({
        gameId: "ps2-sotc",
        systemId: "ps2",
        title: "Shadow of the Colossus",
        emulatorId: "pcsx2",
        localPath: romFile,
        args: ["-fullscreen", "--", AGENT_ROM_PLACEHOLDER],
      }),
    });
    expect(launchRes.status).toBe(202);
    const { jobId } = (await launchRes.json()) as { jobId: string };

    await vi.waitFor(() => {
      expect(spawnEmulatorMock).toHaveBeenCalledTimes(1);
    });
    const spawnCall = spawnEmulatorMock.mock.calls[0]?.[0];
    expect(spawnCall?.romPath).toBe(romFile);
    expect(spawnCall?.args).toEqual(["-fullscreen", "--", romFile]);

    // Trigger emulator exit
    exitCallback?.(0);
    const jobRes = await fetch(`${baseUrl}/jobs/${jobId}`, {
      headers: { Origin: ALLOWED_ORIGIN, "X-Saudades-Agent-Token": pairingToken },
    });
    const jobJson = (await jobRes.json()) as { job: { phase: string; exitCode: number | null } };
    expect(jobJson.job.phase).toBe("exited");
    expect(jobJson.job.exitCode).toBe(0);

    // Cache removal must preserve user's external library file
    const removeExternal = await fetch(`${baseUrl}/cache/remove`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({ gameId: "ps2-sotc", localPath: romFile }),
    });
    const removeJson = (await removeExternal.json()) as {
      ok: boolean;
      preservedExternalFile: boolean;
    };
    expect(removeJson.ok).toBe(true);
    expect(removeJson.preservedExternalFile).toBe(true);
    expect(existsSync(romFile)).toBe(true);
  });

  it("streams Google Drive ROMs directly to romsDir cache without persisting accessToken and deletes managed cache cleanly", async () => {
    const secretDriveToken = "ya29.SUPER_SECRET_EPHEMERAL_DRIVE_TOKEN";
    const { baseUrl } = await bootAgent();
    const pairRes = await fetch(`${baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const { pairingToken } = (await pairRes.json()) as { pairingToken: string };

    const launchRes = await fetch(`${baseUrl}/launch`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({
        gameId: "ps2-gow",
        systemId: "ps2",
        title: "God of War",
        emulatorId: "pcsx2",
        driveFile: {
          fileId: "drv-gow-123",
          fileName: "God of War (USA).iso",
          accessToken: secretDriveToken,
          sizeBytes: 12,
        },
        args: [AGENT_ROM_PLACEHOLDER],
      }),
    });
    expect(launchRes.status).toBe(202);
    const { jobId } = (await launchRes.json()) as { jobId: string };

    await vi.waitFor(() => {
      expect(spawnEmulatorMock).toHaveBeenCalledTimes(1);
    });

    expect(fetchDriveStreamMock).toHaveBeenCalledWith("drv-gow-123", secretDriveToken);

    const expectedCacheFile = path.join(paths.romsDir, "ps2", "God_of_War__USA_.iso");
    expect(existsSync(expectedCacheFile)).toBe(true);
    expect(manifest.roms["ps2-gow"]?.localPath).toBe(expectedCacheFile);

    // Ensure Google Drive OAuth token never appears in job status, manifest, or userData files
    const jobRes = await fetch(`${baseUrl}/jobs/${jobId}`, {
      headers: { Origin: ALLOWED_ORIGIN, "X-Saudades-Agent-Token": pairingToken },
    });
    const jobText = await jobRes.text();
    expect(jobText).not.toContain(secretDriveToken);
    expect(JSON.stringify(manifest)).not.toContain(secretDriveToken);

    const allUserDataFiles = await collectFilesRecursively(paths.userData);
    for (const file of allUserDataFiles) {
      const content = await fs.readFile(file, "utf-8");
      expect(content).not.toContain(secretDriveToken);
    }

    // Managed cache removal deletes file inside romsDir
    const removeCache = await fetch(`${baseUrl}/cache/remove`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({ gameId: "ps2-gow", localPath: expectedCacheFile }),
    });
    const removeJson = (await removeCache.json()) as {
      ok: boolean;
      freedBytes: number;
      preservedExternalFile: boolean;
    };
    expect(removeJson.ok).toBe(true);
    expect(removeJson.freedBytes).toBe(12);
    expect(removeJson.preservedExternalFile).toBe(false);
    expect(existsSync(expectedCacheFile)).toBe(false);
    expect(manifest.roms["ps2-gow"]).toBeUndefined();
  });

  it("secures /session/update-controls and /session/focus-emulator, updates configs in place or restarts cleanly, and tracks controls shortcut", async () => {
    const externalFolder = path.join(tempRoot, "LiveControlsRoms");
    await fs.mkdir(externalFolder, { recursive: true });
    const romFile = path.join(externalFolder, "God of War (USA).iso");
    await fs.writeFile(romFile, "PS2_ISO", "utf-8");
    allowedFolders.push(externalFolder);

    const { baseUrl } = await bootAgent();

    // Unpaired caller blocked (401) & evil Origin blocked (403)
    const unauthUpdate = await fetch(`${baseUrl}/session/update-controls`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ emulatorId: "pcsx2", configPatches: [] }),
    });
    expect(unauthUpdate.status).toBe(401);

    const evilFocus = await fetch(`${baseUrl}/session/focus-emulator`, {
      method: "POST",
      headers: { Origin: EVIL_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(evilFocus.status).toBe(403);

    const pairRes = await fetch(`${baseUrl}/pair`, {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const { pairingToken } = (await pairRes.json()) as { pairingToken: string };

    // Start active PC session
    const launchRes = await fetch(`${baseUrl}/launch`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({
        gameId: "ps2-gow-live",
        systemId: "ps2",
        title: "God of War",
        emulatorId: "pcsx2",
        localPath: romFile,
        args: ["-fullscreen", "--", AGENT_ROM_PLACEHOLDER],
      }),
    });
    const { jobId } = (await launchRes.json()) as { jobId: string };
    await vi.waitFor(() => {
      expect(spawnEmulatorMock).toHaveBeenCalledTimes(1);
    });

    // Global shortcut trigger stamps controlsShortcutAt onto active job
    expect(shortcutTriggerCb).not.toBeNull();
    shortcutTriggerCb?.();
    const jobAfterShortcut = (await (
      await fetch(`${baseUrl}/jobs/${jobId}`, {
        headers: { Origin: ALLOWED_ORIGIN, "X-Saudades-Agent-Token": pairingToken },
      })
    ).json()) as { job: { controlsShortcutAt?: number } };
    expect(typeof jobAfterShortcut.job.controlsShortcutAt).toBe("number");

    // 1. Focus running emulator via /session/focus-emulator
    const focusRes = await fetch(`${baseUrl}/session/focus-emulator`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({ jobId, emulatorId: "pcsx2" }),
    });
    expect(focusRes.status).toBe(200);
    expect(focusEmulatorMock).toHaveBeenCalledWith({ pid: 43210, emulatorId: "pcsx2" });

    // 2. Save controls for next launch and focus back immediately (restartEmulator: false)
    const saveNextRes = await fetch(`${baseUrl}/session/update-controls`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({
        jobId,
        emulatorId: "pcsx2",
        restartEmulator: false,
        focusAfter: true,
        configPatches: [
          {
            relativePath: "inis/PCSX2.ini",
            format: "ini",
            sections: { Pad1: { Cross: "SDL-0/X" } },
          },
        ],
      }),
    });
    const saveNextJson = (await saveNextRes.json()) as {
      ok: boolean;
      restarted: boolean;
      syncedFiles: string[];
    };
    expect(saveNextJson.ok).toBe(true);
    expect(saveNextJson.restarted).toBe(false);
    expect(saveNextJson.syncedFiles).toEqual(["inis/PCSX2.ini"]);
    expect(spawnEmulatorMock).toHaveBeenCalledTimes(1);

    // 3. Apply immediately by restarting only the emulator on the same game (restartEmulator: true)
    const restartRes = await fetch(`${baseUrl}/session/update-controls`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Content-Type": "application/json",
        "X-Saudades-Agent-Token": pairingToken,
      },
      body: JSON.stringify({
        jobId,
        emulatorId: "pcsx2",
        restartEmulator: true,
        configPatches: [
          {
            relativePath: "inis/PCSX2.ini",
            format: "ini",
            sections: { Pad1: { Cross: "SDL-0/Y" } },
          },
        ],
      }),
    });
    const restartJson = (await restartRes.json()) as {
      ok: boolean;
      restarted: boolean;
      newJobId?: string;
    };
    expect(restartJson.ok).toBe(true);
    expect(restartJson.restarted).toBe(true);
    expect(restartJson.newJobId).toBeTruthy();

    await vi.waitFor(() => {
      expect(spawnEmulatorMock).toHaveBeenCalledTimes(2);
    });
    // Old job reports restartedToJobId so LaunchOverlay follows seamlessly without exiting
    const oldJobAfterRestart = (await (
      await fetch(`${baseUrl}/jobs/${jobId}`, {
        headers: { Origin: ALLOWED_ORIGIN, "X-Saudades-Agent-Token": pairingToken },
      })
    ).json()) as { job: { restartedToJobId?: string } };
    expect(oldJobAfterRestart.job.restartedToJobId).toBe(restartJson.newJobId);

    // Exit replacement emulator -> shortcut unregistered cleanly
    exitCallback?.(0);
    await vi.waitFor(() => {
      expect(shortcutUnregisterMock).toHaveBeenCalledTimes(1);
    });
  });
});
