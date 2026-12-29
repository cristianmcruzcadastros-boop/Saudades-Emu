import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  shell,
  Tray,
  WebContentsView,
} from "electron";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createInflateRaw } from "node:zlib";

import { applyConfigFilePatch, type ConfigFilePatch } from "./config-merge.js";
import { startLocalAgentServer, type LocalAgentController } from "./local-agent.js";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "saudades-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
  "dl.dolphin-emu.org",
  "dolphin-emu.org",
  "buildbot.libretro.com",
  "ppsspp.org",
  "www.ppsspp.org",
]);

const ALLOWED_EXTERNAL_PARTNER_HOSTS = new Set([
  "screenscraper.fr",
  "www.screenscraper.fr",
  "github.com",
  "thegamesdb.net",
  "www.thegamesdb.net",
  "igdb.com",
  "www.igdb.com",
  "dev.twitch.tv",
  "www.libretro.com",
]);

function assertSafeScreenScraperPortalUrl(rawUrl?: string): URL {
  const target = rawUrl?.trim() || "https://www.screenscraper.fr/membreinscription.php";
  const parsed = new URL(target);
  if (parsed.protocol !== "https:") {
    throw new Error("Apenas URLs HTTPS oficiais do ScreenScraper são permitidas.");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "screenscraper.fr" && !host.endsWith(".screenscraper.fr")) {
    throw new Error(`Domínio não permitido no portal ScreenScraper: ${host}`);
  }
  return parsed;
}

function assertSafePartnerExternalUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("Apenas URLs HTTPS oficiais são permitidas.");
  }
  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_EXTERNAL_PARTNER_HOSTS.has(host) || host.endsWith(".screenscraper.fr")) {
    return parsed;
  }
  throw new Error(`Host externo não autorizado: ${host}`);
}

function isAllowedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (ALLOWED_DOWNLOAD_HOSTS.has(lower)) return true;
  if (lower.endsWith(".githubusercontent.com")) return true;
  return false;
}

function assertSafeDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("Apenas URLs HTTPS oficiais são permitidas.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.startsWith("169.254.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("Endereço local ou privado não permitido.");
  }
  if (!isAllowedHost(host)) {
    throw new Error(`Host de download não autorizado: ${host}`);
  }
  return parsed;
}

function resolveInside(baseDir: string, ...segments: string[]): string {
  const base = path.resolve(baseDir);
  const target = path.resolve(base, ...segments);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error("Acesso fora do diretório permitido bloqueado.");
  }
  return target;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_");
}

interface ManifestRecord {
  id: string;
  version: string;
  installDir: string;
  executablePath: string;
  installedAt: string;
  sizeBytes: number;
  downloadUrl: string;
}

interface RomRecord {
  gameId: string;
  systemId: string;
  title: string;
  localPath: string;
  sizeBytes: number;
  lastAccessedAt: string;
}

interface EmulatorsManifest {
  version: 1;
  emulators: Record<string, ManifestRecord>;
  roms: Record<string, RomRecord>;
}

const allowedUserPickedPaths = new Set<string>();
const allowedUserFolders = new Set<string>();

function isPathAllowedForRead(candidate: string): boolean {
  const resolved = path.resolve(candidate);
  const { userData } = getDataPaths();
  if (resolved === userData || resolved.startsWith(userData + path.sep)) return true;
  if (allowedUserPickedPaths.has(resolved)) return true;
  for (const allowedDir of allowedUserPickedPaths) {
    if (resolved.startsWith(allowedDir + path.sep)) return true;
  }
  for (const allowedFolder of allowedUserFolders) {
    if (resolved === allowedFolder || resolved.startsWith(allowedFolder + path.sep)) return true;
  }
  return false;
}

async function loadPersistedAllowedFolders(): Promise<void> {
  const { userData } = getDataPaths();
  const filePath = resolveInside(userData, "agent-allowed-folders.json");
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item.trim()) {
          const resolved = path.resolve(item);
          allowedUserFolders.add(resolved);
          allowedUserPickedPaths.add(resolved);
        }
      }
    }
  } catch {
    // No persisted folders yet.
  }
}

async function registerAllowedFolder(folderPath: string): Promise<void> {
  const resolved = path.resolve(folderPath);
  allowedUserFolders.add(resolved);
  allowedUserPickedPaths.add(resolved);
  const { userData } = getDataPaths();
  await fs.mkdir(userData, { recursive: true });
  const filePath = resolveInside(userData, "agent-allowed-folders.json");
  await fs.writeFile(filePath, JSON.stringify([...allowedUserFolders], null, 2), "utf-8");
}

function getDataPaths() {
  const userData = app.getPath("userData");
  return {
    userData,
    emulatorsDir: path.join(userData, "cache", "emulators"),
    romsDir: path.join(userData, "cache", "roms"),
    mediaCacheDir: path.join(userData, "cache", "media"),
    biosDir: path.join(userData, "bios"),
    savesDir: path.join(userData, "saves"),
    manifestPath: path.join(userData, "emulators-manifest.json"),
    tempDir: path.join(userData, "cache", "_tmp"),
  };
}

async function ensureDirectories() {
  const p = getDataPaths();
  await Promise.all([
    fs.mkdir(p.emulatorsDir, { recursive: true }),
    fs.mkdir(p.romsDir, { recursive: true }),
    fs.mkdir(p.mediaCacheDir, { recursive: true }),
    fs.mkdir(p.biosDir, { recursive: true }),
    fs.mkdir(p.savesDir, { recursive: true }),
    fs.mkdir(p.tempDir, { recursive: true }),
  ]);
}

async function readManifest(): Promise<EmulatorsManifest> {
  const { manifestPath } = getDataPaths();
  try {
    const raw = await fs.readFile(manifestPath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<EmulatorsManifest>;
    return {
      version: 1,
      emulators: parsed.emulators ?? {},
      roms: parsed.roms ?? {},
    };
  } catch {
    return { version: 1, emulators: {}, roms: {} };
  }
}

async function writeManifest(manifest: EmulatorsManifest): Promise<void> {
  const { manifestPath } = getDataPaths();
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
}

async function dirSize(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await dirSize(full);
      } else if (entry.isFile()) {
        const st = await fs.stat(full);
        total += st.size;
      }
    }
  } catch {
    return 0;
  }
  return total;
}

async function copyPreservingExcluded(
  srcDir: string,
  destDir: string,
  preserveSet: Set<string>,
  isRoot = true,
) {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (isRoot && preserveSet.has(entry.name)) {
      const destCandidate = path.join(destDir, entry.name);
      try {
        await fs.access(destCandidate);
        // Existing save/memcard/bios/config folder or file exists: preserve user data.
        continue;
      } catch {
        // Does not exist yet on target, safe to copy initial template.
      }
    }
    const srcPath = resolveInside(srcDir, entry.name);
    const destPath = resolveInside(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyPreservingExcluded(srcPath, destPath, preserveSet, false);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

async function extractArchive(archivePath: string, extractDir: string): Promise<void> {
  await fs.mkdir(extractDir, { recursive: true });
  const lower = archivePath.toLowerCase();

  if (lower.endsWith(".zip")) {
    if (process.platform === "win32") {
      await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force",
          archivePath,
          extractDir,
        ],
        { windowsHide: true },
      );
      return;
    }
    await execFileAsync("unzip", ["-o", archivePath, "-d", extractDir]);
    return;
  }

  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz") || lower.endsWith(".tar.xz")) {
    await execFileAsync("tar", ["-xf", archivePath, "-C", extractDir]);
    return;
  }

  if (lower.endsWith(".7z")) {
    const candidates = process.platform === "win32" ? ["7z.exe", "7za.exe"] : ["7z", "7za"];
    let lastError: unknown = null;
    for (const bin of candidates) {
      try {
        await execFileAsync(bin, ["x", archivePath, `-o${extractDir}`, "-y"], {
          windowsHide: true,
        });
        return;
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(
      `7-Zip (7z/7za) necessário no PATH para extrair pacotes .7z (${String(lastError ?? "")}).`,
    );
  }

  // Single-file binary like .AppImage or .exe
  const fileName = path.basename(archivePath);
  await fs.copyFile(archivePath, resolveInside(extractDir, fileName));
  if (process.platform !== "win32") {
    await fs.chmod(resolveInside(extractDir, fileName), 0o755);
  }
}

async function findExecutable(dir: string, hints: string[]): Promise<string | null> {
  const hintSet = new Set(hints.map((h) => h.toLowerCase()));
  const queue: string[] = [dir];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const entries = await fs.readdir(cur, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isFile() && hintSet.has(entry.name.toLowerCase())) {
        return full;
      }
      if (entry.isDirectory()) {
        queue.push(full);
      }
    }
  }
  return null;
}

async function downloadWithProgress(
  rawUrl: string,
  destPath: string,
  onProgress: (progress: number, receivedBytes: number, totalBytes: number) => void,
) {
  const parsed = assertSafeDownloadUrl(rawUrl);
  const res = await fetch(parsed.toString(), { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`Falha no download (${res.status})`);
  }
  // Verify final redirected URL is still on an allowed HTTPS host.
  if (res.url) assertSafeDownloadUrl(res.url);

  const totalBytes = Number(res.headers.get("content-length") ?? "0") || 0;
  let receivedBytes = 0;

  const webStream = res.body;
  const nodeStream = Readable.fromWeb(
    webStream as unknown as import("node:stream/web").ReadableStream,
  );
  nodeStream.on("data", (chunk: Buffer) => {
    receivedBytes += chunk.length;
    const pct = totalBytes > 0 ? Math.min(95, Math.round((receivedBytes / totalBytes) * 90)) : 45;
    onProgress(pct, receivedBytes, totalBytes);
  });

  await pipeline(nodeStream, createWriteStream(destPath));
}

let mainWindow: BrowserWindow | null = null;
let agentTray: Tray | null = null;
let agentController: LocalAgentController | null = null;
let agentServerClose: (() => Promise<void>) | null = null;
let isQuittingApp = false;

function hasSilentAgentLaunchFlag(argv: readonly string[]): boolean {
  if (argv.some((a) => a === "--agent" || a === "--headless")) return true;
  const protoArg = argv.find((a) => a.toLowerCase().startsWith("saudades://"));
  if (protoArg) {
    // Only open full Desktop UI if explicitly requested with saudades://open-ui
    return !protoArg.toLowerCase().startsWith("saudades://open-ui");
  }
  return false;
}

function handleSaudadesProtocolUrl(rawUrl: string) {
  const normalized = rawUrl.trim().toLowerCase();
  if (normalized.startsWith("saudades://open-ui")) {
    showOrCreateMainWindow();
  }
  // For saudades://open, saudades://wake, saudades://launch, agent remains running quietly in Tray
  // without opening a duplicate catalog BrowserWindow.
}

function showOrCreateMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function resolveAppIconPath(): string | undefined {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    path.join(app.getAppPath(), "public", "app-icon.png"),
    path.join(__dirname, "..", "public", "app-icon.png"),
    ...(resourcesPath
      ? [
          path.join(resourcesPath, "public", "app-icon.png"),
          path.join(resourcesPath, "app-icon.png"),
        ]
      : []),
  ];
  return candidates.find((p) => existsSync(p));
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showOrCreateMainWindow();
    return;
  }
  const iconPath = resolveAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: "SAUDADES",
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor: "#161622",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const devUrl = process.env.SAUDADES_DEV_URL ?? process.env.NEXO_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadURL("http://127.0.0.1:3000");
  }
}

function createAgentTray(port: number) {
  if (agentTray) return;
  const iconPath = resolveAppIconPath();
  const baseImage = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  const trayIcon =
    !baseImage.isEmpty() && process.platform === "darwin"
      ? baseImage.resize({ width: 18, height: 18 })
      : !baseImage.isEmpty()
        ? baseImage.resize({ width: 24, height: 24 })
        : baseImage;

  agentTray = new Tray(trayIcon);
  agentTray.setToolTip(`SAUDADES Desktop Agent (127.0.0.1:${port})`);

  const buildMenu = () =>
    Menu.buildFromTemplate([
      {
        label: `Agente PC ativo · 127.0.0.1:${port}`,
        enabled: false,
      },
      { type: "separator" },
      {
        label: "Abrir Catálogo SAUDADES",
        click: () => showOrCreateMainWindow(),
      },
      {
        label: "Revogar pareamentos de navegadores",
        click: () => {
          void agentController?.rotateToken();
        },
      },
      { type: "separator" },
      {
        label: "Sair do SAUDADES",
        click: () => {
          isQuittingApp = true;
          app.quit();
        },
      },
    ]);

  agentTray.setContextMenu(buildMenu());
  agentTray.on("double-click", () => showOrCreateMainWindow());
}

function sendDownloadProgress(payload: unknown) {
  mainWindow?.webContents.send("nexo:download-progress", payload);
}

function sendLaunchStatus(payload: unknown) {
  mainWindow?.webContents.send("nexo:launch-status", payload);
}

const EMULATORS_WITH_NATIVE_ESC_EXIT = new Set([
  "retroarch",
  "duckstation",
  "pcsx2",
  "dolphin",
  "mame",
]);

async function applyEmulatorConfigPatchesOnDisk(
  installDir: string,
  patches: ConfigFilePatch[] | undefined,
): Promise<string[]> {
  if (!patches || patches.length === 0) return [];
  const syncedFiles: string[] = [];

  for (const patch of patches) {
    let targetRel = patch.relativePath;
    if (patch.alternatePaths && patch.alternatePaths.length > 0) {
      const primaryAbs = resolveInside(installDir, patch.relativePath);
      let primaryExists = false;
      try {
        await fs.access(primaryAbs);
        primaryExists = true;
      } catch {
        primaryExists = false;
      }
      if (!primaryExists) {
        for (const alt of patch.alternatePaths) {
          const altAbs = resolveInside(installDir, alt);
          try {
            await fs.access(altAbs);
            targetRel = alt;
            break;
          } catch {
            // Check next alternate path.
          }
        }
      }
    }

    const targetPath = resolveInside(installDir, targetRel);
    let existing = "";
    try {
      existing = await fs.readFile(targetPath, "utf-8");
    } catch {
      existing = "";
    }

    const merged = applyConfigFilePatch(existing, patch);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, merged, "utf-8");
    syncedFiles.push(targetRel);
  }

  return syncedFiles;
}

function restoreNexoWindowFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.setFullScreen(true);
  mainWindow.focus();
  mainWindow.moveTop();
}

async function focusPidWindow(pid: number | undefined): Promise<boolean> {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    if (process.platform === "win32") {
      const psScript = [
        "$targetPid = [int]$args[0]",
        "$proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue",
        "if ($proc -and $proc.MainWindowHandle -ne 0) {",
        '  Add-Type -Namespace Win32 -Name NativeMethods -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);\'',
        "  [Win32.NativeMethods]::ShowWindowAsync($proc.MainWindowHandle, 9) | Out-Null",
        "  [Win32.NativeMethods]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null",
        "  exit 0",
        "}",
        "exit 1",
      ].join("; ");
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript, String(pid)],
        { windowsHide: true },
      );
      return true;
    }
    if (process.platform === "darwin") {
      await execFileAsync("osascript", [
        "-e",
        'on run argv\nset targetPid to (item 1 of argv) as integer\ntell application "System Events" to set frontmost of the first process whose unix id is targetPid to true\nend run',
        String(pid),
      ]);
      return true;
    }
    await execFileAsync("xdotool", ["search", "--pid", String(pid), "windowactivate", "--sync"]);
    return true;
  } catch {
    return false;
  }
}

function terminateChildGracefully(pid: number | undefined, child: ReturnType<typeof spawn>) {
  if (!pid) {
    child.kill();
    return;
  }
  if (process.platform === "win32") {
    void execFileAsync("taskkill", ["/PID", String(pid)], { windowsHide: true }).catch(() => {
      child.kill();
    });
    return;
  }
  child.kill("SIGTERM");
}

async function installEmulatorPackage(
  req: {
    emulatorId: string;
    version: string;
    downloadUrl: string;
    preserveSubdirs: string[];
    executableHints: string[];
  },
  onProgress?: (pct: number, receivedBytes: number, totalBytes: number, message: string) => void,
): Promise<ManifestRecord> {
  await ensureDirectories();
  const paths = getDataPaths();
  const safeId = sanitizeId(req.emulatorId);
  const installDir = resolveInside(paths.emulatorsDir, safeId);
  const stagingDir = resolveInside(paths.tempDir, `${safeId}-${Date.now()}`);
  const urlObj = assertSafeDownloadUrl(req.downloadUrl);
  const archiveName = path.basename(urlObj.pathname) || `${safeId}.zip`;
  const archivePath = resolveInside(
    paths.tempDir,
    `${safeId}-${Date.now()}-${sanitizeId(archiveName)}`,
  );

  try {
    await downloadWithProgress(
      req.downloadUrl,
      archivePath,
      (progress, receivedBytes, totalBytes) => {
        const message = `Baixando ${safeId} (${req.version})...`;
        onProgress?.(progress, receivedBytes, totalBytes, message);
        sendDownloadProgress({
          targetId: req.emulatorId,
          kind: "emulator",
          phase: "downloading",
          progress,
          receivedBytes,
          totalBytes,
          message,
        });
      },
    );

    const extractMsg = "Extraindo pacote preservando saves, memcards e BIOS...";
    onProgress?.(92, 0, 0, extractMsg);
    sendDownloadProgress({
      targetId: req.emulatorId,
      kind: "emulator",
      phase: "extracting",
      progress: 92,
      receivedBytes: 0,
      totalBytes: 0,
      message: extractMsg,
    });

    await extractArchive(archivePath, stagingDir);

    let sourceRoot = stagingDir;
    const topEntries = await fs.readdir(stagingDir, { withFileTypes: true });
    if (topEntries.length === 1 && topEntries[0]?.isDirectory()) {
      sourceRoot = resolveInside(stagingDir, topEntries[0].name);
    }

    const preserveSet = new Set(req.preserveSubdirs);
    await copyPreservingExcluded(sourceRoot, installDir, preserveSet, true);

    const foundExe = await findExecutable(installDir, req.executableHints);
    const executablePath = foundExe ?? resolveInside(installDir, req.executableHints[0] ?? safeId);
    const sizeBytes = await dirSize(installDir);

    const manifest = await readManifest();
    const record: ManifestRecord = {
      id: req.emulatorId,
      version: req.version,
      installDir,
      executablePath,
      installedAt: new Date().toISOString(),
      sizeBytes,
      downloadUrl: req.downloadUrl,
    };
    manifest.emulators[req.emulatorId] = record;
    await writeManifest(manifest);

    onProgress?.(100, sizeBytes, sizeBytes, `${safeId} pronto.`);
    sendDownloadProgress({
      targetId: req.emulatorId,
      kind: "emulator",
      phase: "done",
      progress: 100,
      receivedBytes: sizeBytes,
      totalBytes: sizeBytes,
    });

    return record;
  } finally {
    await fs.rm(archivePath, { force: true }).catch(() => {});
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function prepareRuntimeLaunchArgs(req: {
  emulatorId: string;
  systemId: string;
  installDir: string;
  args: string[];
  biosDir?: string;
  saveFolderId?: string;
  coreOptions?: Record<string, string>;
}): Promise<{ finalArgs: string[]; cleanupTempCfg: () => void }> {
  const paths = getDataPaths();
  let finalArgs = [...req.args];
  let tempCfgPath: string | null = null;

  if (req.emulatorId === "retroarch") {
    const saveDir = resolveInside(paths.savesDir, sanitizeId(req.saveFolderId || req.systemId));
    await fs.mkdir(saveDir, { recursive: true });

    let resolvedBiosDir = resolveInside(paths.biosDir, sanitizeId(req.systemId));
    if (req.biosDir) {
      if (isPathAllowedForRead(req.biosDir)) {
        const candidate = path.resolve(req.biosDir);
        try {
          const st = await fs.stat(candidate);
          resolvedBiosDir = st.isDirectory() ? candidate : path.dirname(candidate);
        } catch {
          resolvedBiosDir = resolveInside(paths.biosDir, sanitizeId(req.biosDir));
        }
      } else {
        resolvedBiosDir = resolveInside(paths.biosDir, sanitizeId(req.biosDir));
      }
    }
    await fs.mkdir(resolvedBiosDir, { recursive: true });

    if (req.coreOptions && Object.keys(req.coreOptions).length > 0) {
      const optDir = resolveInside(req.installDir, "config", "FinalBurn Neo");
      await fs.mkdir(optDir, { recursive: true });
      const optPath = resolveInside(optDir, "FinalBurn Neo.opt");
      let existingLines: string[] = [];
      try {
        const raw = await fs.readFile(optPath, "utf-8");
        existingLines = raw.split(/\r?\n/).filter(Boolean);
      } catch {
        // Core option file does not exist yet.
      }
      const optionMap = new Map<string, string>();
      for (const line of existingLines) {
        const eqIdx = line.indexOf("=");
        if (eqIdx > 0) {
          const k = line.slice(0, eqIdx).trim();
          const v = line.slice(eqIdx + 1).trim();
          optionMap.set(k, v);
        }
      }
      for (const [k, v] of Object.entries(req.coreOptions)) {
        const safeKey = k.replace(/[^a-zA-Z0-9_-]/g, "");
        const safeVal = v.replace(/["\r\n]/g, "");
        if (safeKey) optionMap.set(safeKey, `"${safeVal}"`);
      }
      const nextOptContent = [...optionMap.entries()].map(([k, v]) => `${k} = ${v}`).join("\n");
      await fs.writeFile(optPath, `${nextOptContent}\n`, "utf-8");
    }

    await ensureDirectories();
    const cfgEsc = (p: string) => p.replace(/\\/g, "/");
    tempCfgPath = resolveInside(
      paths.tempDir,
      `retroarch-${sanitizeId(req.systemId)}-${Date.now()}.cfg`,
    );
    const cfgLines = [
      `system_directory = "${cfgEsc(resolvedBiosDir)}"`,
      `savefile_directory = "${cfgEsc(saveDir)}"`,
      `savestate_directory = "${cfgEsc(saveDir)}"`,
    ];
    await fs.writeFile(tempCfgPath, `${cfgLines.join("\n")}\n`, "utf-8");
    finalArgs = ["--appendconfig", tempCfgPath, ...finalArgs];
  }

  return {
    finalArgs,
    cleanupTempCfg: () => {
      if (tempCfgPath) {
        void fs.rm(tempCfgPath, { force: true }).catch(() => {});
        tempCfgPath = null;
      }
    },
  };
}

function registerIpcHandlers() {
  ipcMain.handle("nexo:get-paths", async () => {
    await ensureDirectories();
    const p = getDataPaths();
    return {
      userData: p.userData,
      emulatorsDir: p.emulatorsDir,
      romsDir: p.romsDir,
      biosDir: p.biosDir,
      savesDir: p.savesDir,
      manifestPath: p.manifestPath,
    };
  });

  ipcMain.handle("nexo:get-manifest", async () => {
    await ensureDirectories();
    return readManifest();
  });

  ipcMain.handle("nexo:get-cache-stats", async () => {
    await ensureDirectories();
    const p = getDataPaths();
    const manifest = await readManifest();
    const [emulatorsBytes, romsBytes, biosBytes] = await Promise.all([
      dirSize(p.emulatorsDir),
      dirSize(p.romsDir),
      dirSize(p.biosDir),
    ]);
    return {
      emulatorsBytes,
      romsBytes,
      biosBytes,
      totalBytes: emulatorsBytes + romsBytes + biosBytes,
      emulatorCount: Object.keys(manifest.emulators).length,
      romCount: Object.keys(manifest.roms).length,
    };
  });

  ipcMain.handle(
    "nexo:install-emulator",
    async (
      _ev,
      req: {
        emulatorId: string;
        version: string;
        downloadUrl: string;
        preserveSubdirs: string[];
        executableHints: string[];
      },
    ) => installEmulatorPackage(req),
  );

  ipcMain.handle("nexo:remove-emulator", async (_ev, emulatorId: string) => {
    const paths = getDataPaths();
    const safeId = sanitizeId(emulatorId);
    const installDir = resolveInside(paths.emulatorsDir, safeId);
    await fs.rm(installDir, { recursive: true, force: true });
    const manifest = await readManifest();
    delete manifest.emulators[emulatorId];
    await writeManifest(manifest);
  });

  ipcMain.handle(
    "nexo:ensure-game-cached",
    async (
      _ev,
      req: {
        gameId: string;
        systemId: string;
        title: string;
        romPath?: string;
        romUrl?: string;
        cacheLimitBytes?: number | null;
      },
    ) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const manifest = await readManifest();

      if (req.romPath) {
        const st = await fs.stat(req.romPath);
        manifest.roms[req.gameId] = {
          gameId: req.gameId,
          systemId: req.systemId,
          title: req.title,
          localPath: req.romPath,
          sizeBytes: st.size,
          lastAccessedAt: new Date().toISOString(),
        };
        await writeManifest(manifest);
        return { localPath: req.romPath, bytes: st.size };
      }

      if (!req.romUrl) {
        throw new Error("Nenhuma ROM ou URL informada para este jogo.");
      }

      const urlObj = assertSafeDownloadUrl(req.romUrl);
      const ext = path.extname(urlObj.pathname) || ".rom";
      const systemDir = resolveInside(paths.romsDir, sanitizeId(req.systemId));
      await fs.mkdir(systemDir, { recursive: true });
      const destPath = resolveInside(systemDir, `${sanitizeId(req.gameId)}${sanitizeId(ext)}`);

      let bytes = 0;
      try {
        const existing = await fs.stat(destPath);
        bytes = existing.size;
      } catch {
        await downloadWithProgress(req.romUrl, destPath, (progress, receivedBytes, totalBytes) => {
          sendDownloadProgress({
            targetId: req.gameId,
            kind: "rom",
            phase: "downloading",
            progress,
            receivedBytes,
            totalBytes,
            message: `Baixando ${req.title} para o cache...`,
          });
        });
        bytes = (await fs.stat(destPath)).size;
      }

      manifest.roms[req.gameId] = {
        gameId: req.gameId,
        systemId: req.systemId,
        title: req.title,
        localPath: destPath,
        sizeBytes: bytes,
        lastAccessedAt: new Date().toISOString(),
      };
      await writeManifest(manifest);

      sendDownloadProgress({
        targetId: req.gameId,
        kind: "rom",
        phase: "done",
        progress: 100,
        receivedBytes: bytes,
        totalBytes: bytes,
      });

      return { localPath: destPath, bytes };
    },
  );

  ipcMain.handle("nexo:clear-game-cache", async () => {
    const paths = getDataPaths();
    const freedBytes = await dirSize(paths.romsDir);
    await fs.rm(paths.romsDir, { recursive: true, force: true });
    await fs.mkdir(paths.romsDir, { recursive: true });
    const manifest = await readManifest();
    manifest.roms = {};
    await writeManifest(manifest);
    return { freedBytes };
  });

  ipcMain.handle("nexo:prune-cache", async (_ev, limitBytes: number | null) => {
    if (limitBytes === null) return { freedBytes: 0 };
    const paths = getDataPaths();
    const manifest = await readManifest();
    let total = (await dirSize(paths.emulatorsDir)) + (await dirSize(paths.romsDir));
    if (total <= limitBytes) return { freedBytes: 0 };

    let freedBytes = 0;
    const sorted = Object.values(manifest.roms).sort((a, b) =>
      a.lastAccessedAt.localeCompare(b.lastAccessedAt),
    );
    for (const rom of sorted) {
      if (total <= limitBytes) break;
      const insideCache = rom.localPath.startsWith(paths.romsDir + path.sep);
      if (insideCache) {
        await fs.rm(rom.localPath, { force: true }).catch(() => {});
        total -= rom.sizeBytes;
        freedBytes += rom.sizeBytes;
      }
      delete manifest.roms[rom.gameId];
    }
    await writeManifest(manifest);
    return { freedBytes };
  });

  ipcMain.handle(
    "nexo:pick-rom",
    async (
      _ev,
      systemIdOrReq?: string | { systemId?: string; extensions?: string[] },
      maybeExtensions?: string[],
    ) => {
      const reqExtensions =
        typeof systemIdOrReq === "object" && systemIdOrReq !== null
          ? systemIdOrReq.extensions
          : maybeExtensions;
      const sanitizedExts = (reqExtensions ?? [])
        .map((e) => e.replace(/^\./, "").trim().toLowerCase())
        .filter((e) => /^[a-z0-9]{1,10}$/.test(e));

      const extensions =
        sanitizedExts.length > 0
          ? sanitizedExts
          : [
              "zip",
              "7z",
              "iso",
              "chd",
              "bin",
              "cue",
              "gdi",
              "nes",
              "sfc",
              "smc",
              "gba",
              "gbc",
              "gb",
              "z64",
              "n64",
              "nds",
              "3ds",
              "cso",
              "rvz",
              "nsp",
              "xci",
              "rom",
            ];

      const res = await dialog.showOpenDialog({
        title: "Selecionar arquivo ROM ou ISO",
        properties: ["openFile"],
        filters: [
          {
            name: "ROMs compatíveis",
            extensions,
          },
          { name: "Todos os arquivos", extensions: ["*"] },
        ],
      });
      const filePath = res.filePaths[0];
      if (res.canceled || !filePath) return null;
      const resolved = path.resolve(filePath);
      allowedUserPickedPaths.add(resolved);
      const st = await fs.stat(resolved);
      return { path: resolved, name: path.basename(resolved), sizeBytes: st.size };
    },
  );

  ipcMain.handle(
    "nexo:list-rom-parent-dir",
    async (_ev, req: { filePath: string; extensions: string[] }) => {
      const resolvedFile = path.resolve(req.filePath);
      if (!isPathAllowedForRead(resolvedFile)) {
        throw new Error("Acesso à pasta da ROM não autorizado.");
      }
      const parentDir = path.dirname(resolvedFile);
      return readCompatibleRomFolderFlat(parentDir, req.extensions);
    },
  );

  ipcMain.handle(
    "nexo:pick-rom-folder",
    async (_ev, req: { systemId?: string; extensions: string[] }) => {
      const res = await dialog.showOpenDialog({
        title: req.systemId
          ? `Selecionar pasta de ROMs (${req.systemId})`
          : "Selecionar pasta de ROMs",
        properties: ["openDirectory"],
      });
      const chosenDir = res.filePaths[0];
      if (res.canceled || !chosenDir) return null;
      const resolvedDir = path.resolve(chosenDir);
      await registerAllowedFolder(resolvedDir);
      return readCompatibleRomFolderFlat(resolvedDir, req.extensions);
    },
  );

  ipcMain.handle(
    "nexo:read-rom-quick-crc32",
    async (_ev, req: { filePath: string; systemId: string; maxHashBytes?: number }) => {
      const resolved = path.resolve(req.filePath);
      if (!isPathAllowedForRead(resolved)) {
        throw new Error("Acesso ao arquivo local não autorizado.");
      }
      return readNodeRomQuickCrc32(resolved, req.systemId, req.maxHashBytes);
    },
  );

  ipcMain.handle("nexo:pick-bios", async (_ev, systemId?: string) => {
    const res = await dialog.showOpenDialog({
      title: systemId ? `Selecionar BIOS para ${systemId}` : "Selecionar pasta de BIOS",
      properties: systemId ? ["openFile", "openDirectory"] : ["openDirectory"],
    });
    const chosen = res.filePaths[0];
    if (res.canceled || !chosen) return null;
    const resolved = path.resolve(chosen);
    allowedUserPickedPaths.add(resolved);
    const st = await fs.stat(resolved);
    return { path: resolved, name: path.basename(resolved), isDirectory: st.isDirectory() };
  });

  ipcMain.handle("nexo:has-local-file", async (_ev, filePath: string) => {
    try {
      if (!filePath || !isPathAllowedForRead(filePath)) return false;
      const st = await fs.stat(path.resolve(filePath));
      return st.isFile();
    } catch {
      return false;
    }
  });

  ipcMain.handle("nexo:read-local-file", async (_ev, filePath: string) => {
    const resolved = path.resolve(filePath);
    if (!isPathAllowedForRead(resolved)) {
      throw new Error("Acesso ao arquivo local não autorizado.");
    }
    const buf = await fs.readFile(resolved);
    return new Uint8Array(buf);
  });

  ipcMain.handle("nexo:hash-rom-file", async (_ev, req: { filePath: string; systemId: string }) => {
    const resolved = path.resolve(req.filePath);
    if (!isPathAllowedForRead(resolved)) {
      throw new Error("Acesso ao arquivo local não autorizado.");
    }
    return hashLocalRomStreaming(resolved, req.systemId);
  });

  ipcMain.handle(
    "nexo:write-cached-rom",
    async (
      _ev,
      req: {
        gameId: string;
        systemId: string;
        title: string;
        fileName: string;
        bytes: Uint8Array;
        cacheLimitBytes?: number | null;
      },
    ) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const sysDir = resolveInside(paths.romsDir, sanitizeId(req.systemId));
      await fs.mkdir(sysDir, { recursive: true });
      const dest = resolveInside(sysDir, sanitizeId(req.fileName));
      await fs.writeFile(dest, Buffer.from(req.bytes));

      const manifest = await readManifest();
      manifest.roms[req.gameId] = {
        gameId: req.gameId,
        systemId: req.systemId,
        title: req.title,
        localPath: dest,
        sizeBytes: req.bytes.byteLength,
        lastAccessedAt: new Date().toISOString(),
      };
      await writeManifest(manifest);

      return { localPath: dest, bytes: req.bytes.byteLength };
    },
  );

  ipcMain.handle(
    "nexo:check-local-bios",
    async (_ev, req: { systemId: string; biosPathOverride?: string | null }) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const files: { name: string; path: string; sizeBytes: number }[] = [];

      const scanDir = async (dir: string) => {
        try {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isFile()) continue;
            const full = resolveInside(dir, entry.name);
            const st = await fs.stat(full);
            files.push({ name: entry.name, path: full, sizeBytes: st.size });
          }
        } catch {
          // Directory may not exist yet.
        }
      };

      if (req.biosPathOverride && isPathAllowedForRead(req.biosPathOverride)) {
        try {
          const resolved = path.resolve(req.biosPathOverride);
          const st = await fs.stat(resolved);
          if (st.isFile()) {
            files.push({ name: path.basename(resolved), path: resolved, sizeBytes: st.size });
          } else if (st.isDirectory()) {
            await scanDir(resolved);
          }
        } catch {
          // Ignore missing override.
        }
      }

      const sysBiosDir = resolveInside(paths.biosDir, sanitizeId(req.systemId));
      await scanDir(sysBiosDir);
      if (files.length === 0) {
        await scanDir(paths.biosDir);
      }

      return { present: files.length > 0, files };
    },
  );

  ipcMain.handle(
    "nexo:write-bios-file",
    async (_ev, req: { systemId: string; fileName: string; bytes: Uint8Array }) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const safeSys = sanitizeId(req.systemId);
      const safeName = sanitizeId(req.fileName);
      const sysDir = resolveInside(paths.biosDir, safeSys);
      await fs.mkdir(sysDir, { recursive: true });
      const dest = resolveInside(sysDir, safeName);
      await fs.writeFile(dest, Buffer.from(req.bytes));
      return { path: dest, sizeBytes: req.bytes.byteLength };
    },
  );

  ipcMain.handle(
    "nexo:get-local-save-meta",
    async (_ev, req: { systemId: string; fileName: string }) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(req.systemId));
      const savePath = resolveInside(saveDir, sanitizeId(req.fileName));
      try {
        const st = await fs.stat(savePath);
        if (!st.isFile()) return null;
        return {
          fileName: path.basename(savePath),
          path: savePath,
          modifiedTime: st.mtime.toISOString(),
          sizeBytes: st.size,
        };
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle(
    "nexo:read-local-save",
    async (_ev, req: { systemId: string; fileName: string }) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(req.systemId));
      const savePath = resolveInside(saveDir, sanitizeId(req.fileName));
      const buf = await fs.readFile(savePath);
      return new Uint8Array(buf);
    },
  );

  ipcMain.handle(
    "nexo:write-local-save",
    async (
      _ev,
      req: { systemId: string; fileName: string; bytes: Uint8Array; createBak?: boolean },
    ) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(req.systemId));
      await fs.mkdir(saveDir, { recursive: true });
      const safeName = sanitizeId(req.fileName);
      const savePath = resolveInside(saveDir, safeName);

      let backupPath: string | null = null;
      if (req.createBak) {
        try {
          await fs.access(savePath);
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          backupPath = resolveInside(saveDir, `${safeName}.${stamp}.bak`);
          await fs.copyFile(savePath, backupPath);
        } catch {
          // No previous save to back up.
        }
      }

      await fs.writeFile(savePath, Buffer.from(req.bytes));
      const st = await fs.stat(savePath);
      return {
        fileName: safeName,
        path: savePath,
        modifiedTime: st.mtime.toISOString(),
        sizeBytes: st.size,
        backupPath,
      };
    },
  );

  ipcMain.handle(
    "nexo:backup-local-save",
    async (_ev, req: { systemId: string; fileName: string }) => {
      await ensureDirectories();
      const paths = getDataPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(req.systemId));
      const safeName = sanitizeId(req.fileName);
      const savePath = resolveInside(saveDir, safeName);
      try {
        await fs.access(savePath);
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const backupPath = resolveInside(saveDir, `${safeName}.${stamp}.bak`);
        await fs.copyFile(savePath, backupPath);
        return { backupPath };
      } catch {
        return { backupPath: null };
      }
    },
  );

  ipcMain.handle(
    "nexo:sync-emulator-config",
    async (_ev, req: { emulatorId: string; configPatches: ConfigFilePatch[] }) => {
      const manifest = await readManifest();
      const emu = manifest.emulators[req.emulatorId];
      if (!emu) return { syncedFiles: [] };
      const syncedFiles = await applyEmulatorConfigPatchesOnDisk(emu.installDir, req.configPatches);
      return { syncedFiles };
    },
  );

  ipcMain.handle(
    "nexo:open-emulator-advanced-config",
    async (
      _ev,
      req: { emulatorId: string; args?: string[]; configPatches?: ConfigFilePatch[] },
    ) => {
      const paths = getDataPaths();
      const manifest = await readManifest();
      const emu = manifest.emulators[req.emulatorId];
      if (!emu) {
        return { opened: false, reason: "not-installed" };
      }

      await applyEmulatorConfigPatchesOnDisk(emu.installDir, req.configPatches);

      const resolvedExe = resolveInside(
        paths.emulatorsDir,
        path.relative(paths.emulatorsDir, emu.executablePath),
      );
      const child = spawn(resolvedExe, req.args ?? [], {
        cwd: emu.installDir,
        shell: false,
        stdio: "ignore",
      });

      child.on("close", () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });

      return { opened: true };
    },
  );

  ipcMain.handle(
    "nexo:launch-emulator",
    async (
      _ev,
      req: {
        emulatorId: string;
        systemId: string;
        romPath: string;
        args: string[];
        biosDir?: string;
        saveFolderId?: string;
        coreOptions?: Record<string, string>;
        configPatches?: ConfigFilePatch[];
        exitShortcut?: string;
      },
    ) => {
      const paths = getDataPaths();
      const manifest = await readManifest();
      const emu = manifest.emulators[req.emulatorId];
      if (!emu) throw new Error(`Emulador ${req.emulatorId} não está instalado no cache.`);

      await applyEmulatorConfigPatchesOnDisk(emu.installDir, req.configPatches);

      const resolvedExe = resolveInside(
        paths.emulatorsDir,
        path.relative(paths.emulatorsDir, emu.executablePath),
      );
      const startedAt = Date.now();
      sendLaunchStatus({ gameId: req.romPath, status: "running" });

      const { finalArgs, cleanupTempCfg } = await prepareRuntimeLaunchArgs({
        emulatorId: req.emulatorId,
        systemId: req.systemId,
        installDir: emu.installDir,
        args: req.args,
        biosDir: req.biosDir,
        saveFolderId: req.saveFolderId,
        coreOptions: req.coreOptions,
      });

      return new Promise<{ exitCode: number | null; durationMs: number }>((resolve, reject) => {
        const child = spawn(resolvedExe, finalArgs, {
          cwd: emu.installDir,
          shell: false,
          stdio: "ignore",
        });

        let registeredEscape = false;
        if (req.exitShortcut === "esc" && !EMULATORS_WITH_NATIVE_ESC_EXIT.has(req.emulatorId)) {
          try {
            registeredEscape = globalShortcut.register("Escape", () => {
              terminateChildGracefully(child.pid, child);
            });
          } catch {
            registeredEscape = false;
          }
        }

        const cleanupSession = () => {
          cleanupTempCfg();
          if (registeredEscape) {
            try {
              globalShortcut.unregister("Escape");
            } catch {
              // Ignore unregister errors.
            }
            registeredEscape = false;
          }
          restoreNexoWindowFullscreen();
        };

        child.on("error", (err) => {
          cleanupSession();
          sendLaunchStatus({ gameId: req.romPath, status: "error", message: err.message });
          reject(err);
        });
        child.on("close", (code) => {
          cleanupSession();
          sendLaunchStatus({ gameId: req.romPath, status: "exited" });
          resolve({ exitCode: code, durationMs: Date.now() - startedAt });
        });
      });
    },
  );

  let screenScraperPortalWin: BrowserWindow | null = null;
  let screenScraperContentLoad: ((targetUrl: string) => void) | null = null;

  ipcMain.handle("open-screenscraper-portal", async (_ev, rawUrl?: string) => {
    const safeUrl = assertSafeScreenScraperPortalUrl(rawUrl);
    const targetUrl = safeUrl.toString();

    if (screenScraperPortalWin && !screenScraperPortalWin.isDestroyed()) {
      screenScraperContentLoad?.(targetUrl);
      screenScraperPortalWin.focus();
      return { opened: true, url: targetUrl };
    }

    const portalWin = new BrowserWindow({
      width: 1120,
      height: 780,
      minWidth: 820,
      minHeight: 580,
      parent: mainWindow ?? undefined,
      modal: Boolean(mainWindow),
      title: `ScreenScraper — Site Oficial (${targetUrl})`,
      backgroundColor: "#0b1222",
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    screenScraperPortalWin = portalWin;

    portalWin.on("closed", () => {
      if (screenScraperPortalWin === portalWin) {
        screenScraperPortalWin = null;
        screenScraperContentLoad = null;
      }
    });

    if (typeof WebContentsView === "function") {
      const BAR_HEIGHT = 56;
      const topBarHtml = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
  body { background: #0b152b; color: #f8fafc; height: 56px; display: flex; align-items: center; gap: 10px; padding: 0 14px; border-bottom: 1px solid rgba(59,130,246,0.35); }
  .badge { background: rgba(37,99,235,0.22); border: 1px solid rgba(250,204,21,0.55); color: #fde047; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; white-space: nowrap; }
  .url { flex: 1; min-width: 0; background: #070d1b; border: 1px solid rgba(148,163,184,0.25); color: #93c5fd; font-size: 12px; padding: 6px 10px; border-radius: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  a.btn { text-decoration: none; font-size: 12px; font-weight: 600; padding: 6px 11px; border-radius: 8px; white-space: nowrap; border: 1px solid rgba(59,130,246,0.45); color: #e2e8f0; background: rgba(30,58,138,0.45); }
  a.btn:hover { background: rgba(37,99,235,0.65); }
  a.btn-close { border-color: rgba(250,204,21,0.55); background: rgba(245,158,11,0.18); color: #fde68a; }
  a.btn-close:hover { background: rgba(245,158,11,0.32); }
</style>
</head>
<body>
  <span class="badge">Site Oficial: screenscraper.fr</span>
  <div id="addr" class="url"></div>
  <a class="btn" href="nexo-portal://home">Início (screenscraper.fr)</a>
  <a class="btn" href="nexo-portal://register">Cadastro</a>
  <a class="btn btn-close" href="nexo-portal://close">Voltar ao SAUDADES</a>
</body>
</html>`;

      const barView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const contentView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          partition: "persist:screenscraper",
        },
      });

      portalWin.contentView.addChildView(barView);
      portalWin.contentView.addChildView(contentView);

      const layoutViews = () => {
        if (portalWin.isDestroyed()) return;
        const [w, h] = portalWin.getContentSize();
        barView.setBounds({ x: 0, y: 0, width: w, height: BAR_HEIGHT });
        contentView.setBounds({
          x: 0,
          y: BAR_HEIGHT,
          width: w,
          height: Math.max(100, h - BAR_HEIGHT),
        });
      };
      layoutViews();
      portalWin.on("resize", layoutViews);

      const syncAddressBar = (currentUrl: string) => {
        if (portalWin.isDestroyed()) return;
        portalWin.setTitle(`ScreenScraper — Site Oficial (${currentUrl})`);
        void barView.webContents
          .executeJavaScript(
            `(() => { const el = document.getElementById("addr"); if (el) el.textContent = ${JSON.stringify(currentUrl)}; })()`,
          )
          .catch(() => {});
      };

      screenScraperContentLoad = (nextUrl: string) => {
        syncAddressBar(nextUrl);
        void contentView.webContents.loadURL(nextUrl);
      };

      barView.webContents.on("will-navigate", (event, navUrl) => {
        if (navUrl.startsWith("nexo-portal://")) {
          event.preventDefault();
          if (navUrl === "nexo-portal://home") {
            screenScraperContentLoad?.("https://www.screenscraper.fr");
          } else if (navUrl === "nexo-portal://register") {
            screenScraperContentLoad?.("https://www.screenscraper.fr/membreinscription.php");
          } else if (navUrl === "nexo-portal://close") {
            if (!portalWin.isDestroyed()) portalWin.close();
          }
        }
      });

      contentView.webContents.on("did-navigate", (_e, navUrl) => {
        syncAddressBar(navUrl);
      });
      contentView.webContents.on("did-navigate-in-page", (_e, navUrl) => {
        syncAddressBar(navUrl);
      });
      contentView.webContents.setWindowOpenHandler(({ url }) => {
        try {
          const parsed = new URL(url);
          if (
            parsed.protocol === "https:" &&
            (parsed.hostname === "screenscraper.fr" ||
              parsed.hostname.endsWith(".screenscraper.fr"))
          ) {
            screenScraperContentLoad?.(parsed.toString());
          }
        } catch {
          // Ignore malformed popup URL.
        }
        return { action: "deny" };
      });

      await barView.webContents.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(topBarHtml)}`,
      );
      screenScraperContentLoad(targetUrl);
    } else {
      screenScraperContentLoad = (nextUrl: string) => {
        portalWin.setTitle(`ScreenScraper — Site Oficial (${nextUrl})`);
        void portalWin.loadURL(nextUrl);
      };
      portalWin.webContents.on("did-navigate", (_e, navUrl) => {
        portalWin.setTitle(`ScreenScraper — Site Oficial (${navUrl})`);
      });
      screenScraperContentLoad(targetUrl);
    }

    return { opened: true, url: targetUrl };
  });

  ipcMain.handle("nexo:open-external-url", async (_ev, rawUrl: string) => {
    const safeUrl = assertSafePartnerExternalUrl(rawUrl);
    await shell.openExternal(safeUrl.toString());
    return { opened: true };
  });

  ipcMain.handle("nexo:screenscraper-status", async () => {
    const devId = process.env.SCREENSCRAPER_DEVID?.trim();
    const devPassword = process.env.SCREENSCRAPER_DEVPASSWORD?.trim();
    return { configured: Boolean(devId && devPassword) };
  });

  ipcMain.handle(
    "nexo:test-screenscraper-login",
    async (_ev, req: { username: string; password: string }) => {
      const devId = process.env.SCREENSCRAPER_DEVID?.trim();
      const devPassword = process.env.SCREENSCRAPER_DEVPASSWORD?.trim();
      const softName = process.env.SCREENSCRAPER_SOFTNAME?.trim() || "SAUDADES";
      if (!devId || !devPassword) {
        return {
          statusCode: 200,
          configured: false,
          reason: "dev-not-configured",
          json: null,
        };
      }

      const search = new URLSearchParams({
        devid: devId,
        devpassword: devPassword,
        ssid: req.username.trim(),
        sspassword: req.password,
        softname: softName,
        output: "json",
      });

      const res = await fetch(
        `https://api.screenscraper.fr/api2/ssuserInfos.php?${search.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json", "User-Agent": `${softName}-Frontend/1.0` },
        },
      );
      const rawText = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(rawText);
      } catch {
        json = null;
      }
      return {
        statusCode: res.status,
        configured: true,
        json,
        rawText: json ? undefined : rawText.slice(0, 400),
      };
    },
  );

  ipcMain.handle(
    "nexo:search-screenscraper-media",
    async (
      _ev,
      req: {
        username: string;
        password: string;
        crc32?: string;
        sha1?: string;
        md5?: string;
        romName?: string;
        systemIdNumber?: number;
      },
    ) => {
      const devId = process.env.SCREENSCRAPER_DEVID?.trim();
      const devPassword = process.env.SCREENSCRAPER_DEVPASSWORD?.trim();
      const softName = process.env.SCREENSCRAPER_SOFTNAME?.trim() || "SAUDADES";
      if (!devId || !devPassword) {
        return {
          ok: false,
          configured: false,
          reason: "dev-not-configured",
          message:
            "A integração de desenvolvedor do ScreenScraper ainda não foi configurada neste aplicativo. O Libretro Thumbnails continua funcionando normalmente.",
        };
      }

      const search = new URLSearchParams({
        devid: devId,
        devpassword: devPassword,
        ssid: req.username.trim(),
        sspassword: req.password,
        softname: softName,
        output: "json",
      });
      if (req.crc32 && /^[0-9a-f]{8}$/i.test(req.crc32.trim())) {
        search.set("crc", req.crc32.trim().toLowerCase());
      }
      if (req.sha1 && /^[0-9a-f]{40}$/i.test(req.sha1.trim())) {
        search.set("sha1", req.sha1.trim().toLowerCase());
      }
      if (req.md5 && /^[0-9a-f]{32}$/i.test(req.md5.trim())) {
        search.set("md5", req.md5.trim().toLowerCase());
      }
      if (req.romName) search.set("romnom", req.romName.trim().slice(0, 260));
      if (
        typeof req.systemIdNumber === "number" &&
        Number.isInteger(req.systemIdNumber) &&
        req.systemIdNumber > 0
      ) {
        search.set("systemeid", String(req.systemIdNumber));
      }

      const res = await fetch(
        `https://api.screenscraper.fr/api2/jeuInfos.php?${search.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json", "User-Agent": `${softName}-Frontend/1.0` },
        },
      );
      if (
        res.status === 401 ||
        res.status === 403 ||
        res.status === 429 ||
        res.status === 430 ||
        res.status === 431
      ) {
        const reason =
          res.status === 429
            ? "rate-limit"
            : res.status === 430
              ? "threads-exceeded"
              : res.status === 431
                ? "api-closed"
                : "invalid-credentials";
        const message =
          res.status === 429
            ? "Limite de requisições ou cota diária do ScreenScraper atingido (HTTP 429)."
            : res.status === 430
              ? "Limite de threads simultâneas excedido no ScreenScraper (HTTP 430)."
              : res.status === 431
                ? "API do ScreenScraper temporariamente fechada (HTTP 431)."
                : "Credenciais do ScreenScraper recusadas.";
        return {
          ok: false,
          configured: true,
          reason,
          errorCode: res.status,
          message,
        };
      }

      const rawText = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = null;
      }

      const responseObj =
        parsed && typeof parsed.response === "object" && parsed.response
          ? (parsed.response as Record<string, unknown>)
          : null;
      const jeu =
        responseObj && typeof responseObj.jeu === "object" && responseObj.jeu
          ? (responseObj.jeu as Record<string, unknown>)
          : null;

      if (!jeu) {
        return {
          ok: false,
          configured: true,
          reason: "not-found",
          errorCode: res.status === 404 ? 404 : undefined,
          message: "Jogo não localizado no ScreenScraper pelos dados informados.",
        };
      }

      const regionPriority = ["br", "us", "wor", "eu", "jp", "ss"];
      const titleRegionPriority = ["br", "pt", "us", "wor", "ss", "eu", "jp"];
      const rankRegion = (r: unknown, prio: string[]) => {
        const s = typeof r === "string" ? r.trim().toLowerCase() : "";
        const i = prio.indexOf(s);
        return i >= 0 ? i : prio.length;
      };
      const pickLocalized = (arr: unknown, prio: string[], key: "region" | "langue") => {
        if (!Array.isArray(arr)) return undefined;
        let best: string | undefined;
        let bestRank = Infinity;
        for (const item of arr as Record<string, unknown>[]) {
          const text = typeof item?.text === "string" ? item.text.trim() : "";
          if (!text) continue;
          const rk = rankRegion(item[key], prio);
          if (rk < bestRank) {
            bestRank = rk;
            best = text;
          }
        }
        return best;
      };

      const jeuid = sanitizeId(typeof jeu.id === "string" ? jeu.id : "0");
      const sysObj =
        jeu.systeme && typeof jeu.systeme === "object"
          ? (jeu.systeme as Record<string, unknown>)
          : null;
      const sysNum =
        typeof sysObj?.id === "string" ? Number.parseInt(sysObj.id, 10) : (req.systemIdNumber ?? 0);
      const title = pickLocalized(jeu.noms, titleRegionPriority, "region");
      const synopsis = pickLocalized(jeu.synopsis, ["pt", "pt-br", "br", "en", "es"], "langue");
      const dateStr = pickLocalized(jeu.dates, regionPriority, "region");
      const yearMatch = dateStr?.match(/(19\d\d|20\d\d)/);
      const year = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : undefined;
      const genresArr = Array.isArray(jeu.genres) ? (jeu.genres as Record<string, unknown>[]) : [];
      const genreNames = genresArr
        .map((g) => pickLocalized(g.noms, ["pt", "br", "en", "es"], "langue"))
        .filter((x): x is string => Boolean(x))
        .slice(0, 2);
      const genre = genreNames.length > 0 ? genreNames.join(" / ") : undefined;
      const devObj =
        jeu.developpeur && typeof jeu.developpeur === "object"
          ? (jeu.developpeur as Record<string, unknown>)
          : null;
      const pubObj =
        jeu.editeur && typeof jeu.editeur === "object"
          ? (jeu.editeur as Record<string, unknown>)
          : null;
      const playersObj =
        jeu.joueurs && typeof jeu.joueurs === "object"
          ? (jeu.joueurs as Record<string, unknown>)
          : null;
      const developer = typeof devObj?.text === "string" ? devObj.text.trim() : undefined;
      const publisher = typeof pubObj?.text === "string" ? pubObj.text.trim() : undefined;
      const players = typeof playersObj?.text === "string" ? playersObj.text.trim() : undefined;

      const medias = Array.isArray(jeu.medias) ? (jeu.medias as Record<string, unknown>[]) : [];
      const validMedias = medias.filter((m) => {
        if (!m || typeof m.url !== "string") return false;
        try {
          const parsedUrl = new URL(m.url);
          const host = parsedUrl.hostname.toLowerCase();
          return (
            parsedUrl.protocol === "https:" &&
            (host === "screenscraper.fr" || host.endsWith(".screenscraper.fr"))
          );
        } catch {
          return false;
        }
      });

      const pickMediaItem = (types: string[]) => {
        for (const t of types) {
          const list = validMedias
            .filter((m) => m.type === t)
            .sort(
              (a, b) => rankRegion(a.region, regionPriority) - rankRegion(b.region, regionPriority),
            );
          if (list[0]) return list[0];
        }
        return undefined;
      };

      const { mediaCacheDir } = getDataPaths();
      const cacheGameMedia = async (
        item: Record<string, unknown> | undefined,
        slotName: string,
      ): Promise<string | undefined> => {
        if (!item || typeof item.url !== "string") return undefined;
        try {
          const imgRes = await fetch(item.url, {
            method: "GET",
            headers: { "User-Agent": `${softName}-Frontend/1.0` },
          });
          if (!imgRes.ok) return undefined;
          const ct = (imgRes.headers.get("content-type") ?? "").toLowerCase();
          if (!ct.startsWith("image/")) return undefined;
          const ext = ct.includes("webp")
            ? "webp"
            : ct.includes("jpeg") || ct.includes("jpg")
              ? "jpg"
              : "png";
          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) return undefined;

          const subDir = resolveInside(
            mediaCacheDir,
            sanitizeId(String(sysNum || "0")),
            sanitizeId(jeuid || "0"),
          );
          await fs.mkdir(subDir, { recursive: true });
          const fileName = `${sanitizeId(slotName)}.${ext}`;
          await fs.writeFile(resolveInside(subDir, fileName), buf);
          return `saudades-media://cache/${sanitizeId(String(sysNum || "0"))}/${sanitizeId(jeuid || "0")}/${fileName}`;
        } catch {
          return undefined;
        }
      };

      const coverItem = pickMediaItem(["box-2D", "box-3D", "flyer"]);
      const mediaItem = pickMediaItem(["support-2D", "wheel-hd", "wheel"]);
      const titleShotItem = pickMediaItem(["sstitle"]);
      const gameplayItems = validMedias
        .filter((m) => m.type === "ss")
        .sort((a, b) => rankRegion(a.region, regionPriority) - rankRegion(b.region, regionPriority))
        .slice(0, 4);

      const [coverUrl, mediaUrl, titleShotUrl, ...gameplayUrls] = await Promise.all([
        cacheGameMedia(coverItem, "cover"),
        cacheGameMedia(mediaItem, "media"),
        cacheGameMedia(titleShotItem, "sstitle"),
        ...gameplayItems.map((it, i) => cacheGameMedia(it, `ss-${i + 1}`)),
      ]);

      const screenshots: string[] = [];
      const cleanGameplay = gameplayUrls.filter((u): u is string => Boolean(u));
      if (titleShotUrl || cleanGameplay.length > 0) {
        screenshots.push(titleShotUrl ?? "", ...cleanGameplay);
        while (screenshots.length > 0 && !screenshots[screenshots.length - 1]) {
          screenshots.pop();
        }
      }

      return {
        ok: true,
        configured: true,
        jeuid,
        systemIdNumber: sysNum > 0 ? sysNum : req.systemIdNumber,
        title,
        synopsis,
        year,
        genre,
        developer,
        publisher,
        players,
        coverUrl,
        mediaUrl,
        screenshots: screenshots.length > 0 ? screenshots : undefined,
      };
    },
  );
}

// Preserve existing local data if the user already ran an earlier build under previous app names.
const currentUserDataDir = app.getPath("userData");
if (!existsSync(path.join(currentUserDataDir, "emulators-manifest.json"))) {
  const appDataRoot = app.getPath("appData");
  for (const legacyName of ["tanstack_start_ts", "NEXO"]) {
    const legacyDir = path.join(appDataRoot, legacyName);
    if (legacyDir !== currentUserDataDir && existsSync(legacyDir)) {
      app.setPath("userData", legacyDir);
      break;
    }
  }
}

// Register saudades:// custom protocol for waking Desktop Agent silently from browsers.
const electronProcess = process as NodeJS.Process & { defaultApp?: boolean };
if (electronProcess.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient("saudades", process.execPath, [path.resolve(process.argv[1]!)]);
  }
} else {
  app.setAsDefaultProtocolClient("saudades");
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event: unknown, argv: string[]) => {
    const protoArg = argv.find((a) => a.toLowerCase().startsWith("saudades://"));
    if (protoArg) {
      handleSaudadesProtocolUrl(protoArg);
      return;
    }
    if (!hasSilentAgentLaunchFlag(argv)) {
      showOrCreateMainWindow();
    }
  });

  app.on("open-url", (event: { preventDefault: () => void }, url: string) => {
    event.preventDefault();
    handleSaudadesProtocolUrl(url);
  });

  app.whenReady().then(async () => {
    protocol.handle("saudades-media", async (request: { url: string }) => {
      try {
        const parsed = new URL(request.url);
        if (parsed.hostname !== "cache") {
          return new Response("Invalid media host", { status: 400 });
        }
        const segments = parsed.pathname.split("/").filter(Boolean).map(sanitizeId);
        if (segments.length < 3 || segments.length > 4) {
          return new Response("Invalid media path", { status: 400 });
        }
        const { mediaCacheDir } = getDataPaths();
        const targetPath = resolveInside(mediaCacheDir, ...segments);
        return net.fetch(pathToFileURL(targetPath).toString());
      } catch {
        return new Response("Not Found", { status: 404 });
      }
    });

    await ensureDirectories();
    await loadPersistedAllowedFolders();
    registerIpcHandlers();

    try {
      const started = await startLocalAgentServer({
        getPaths: getDataPaths,
        ensureDirectories,
        readManifest,
        writeManifest,
        isPathAllowedForRead,
        registerAllowedFolder,
        getAllowedFolders: () => [...allowedUserFolders],
        pickFolderDialog: async (systemId) => {
          const res = await dialog.showOpenDialog({
            title: systemId
              ? `Selecionar pasta de ROMs no PC (${systemId})`
              : "Selecionar pasta de ROMs no PC",
            properties: ["openDirectory"],
          });
          return res.canceled || !res.filePaths[0] ? null : path.resolve(res.filePaths[0]);
        },
        scanFolderFlat: readCompatibleRomFolderFlat,
        readQuickCrc32: readNodeRomQuickCrc32,
        installEmulator: installEmulatorPackage,
        applyConfigPatches: applyEmulatorConfigPatchesOnDisk,
        downloadExternalRom: async (url, destPath, onProgress) =>
          downloadWithProgress(url, destPath, onProgress),
        confirmPairing: async (origin) => {
          const result = await dialog.showMessageBox({
            type: "question",
            title: "Parear navegador com SAUDADES Desktop",
            message: "Um navegador solicitou permissão para executar jogos e ler pastas no seu PC.",
            detail: `Origem: ${origin}\n\nPermitir apenas se você iniciou este pareamento na sua biblioteca SAUDADES.`,
            buttons: ["Permitir pareamento", "Recusar"],
            defaultId: 0,
            cancelId: 1,
            noLink: true,
          });
          return result.response === 0;
        },
        focusApp: () => showOrCreateMainWindow(),
        focusEmulator: async ({ pid }) => focusPidWindow(pid),
        registerControlsShortcut: (onTrigger) => {
          const accelerator = "CommandOrControl+Shift+M";
          let registered = false;
          try {
            registered = globalShortcut.register(accelerator, () => {
              onTrigger();
              if (mainWindow && !mainWindow.isDestroyed()) {
                if (mainWindow.isMinimized()) mainWindow.restore();
                mainWindow.show();
                mainWindow.focus();
              }
            });
          } catch {
            registered = false;
          }
          return () => {
            if (!registered) return;
            try {
              globalShortcut.unregister(accelerator);
            } catch {
              // Ignore unregister errors.
            }
            registered = false;
          };
        },
        spawnEmulator: async ({
          emulatorId,
          systemId,
          installDir,
          executablePath,
          args,
          biosDir,
          saveFolderId,
          coreOptions,
          exitShortcut,
          onExit,
        }) => {
          const { finalArgs, cleanupTempCfg } = await prepareRuntimeLaunchArgs({
            emulatorId,
            systemId,
            installDir,
            args,
            biosDir,
            saveFolderId,
            coreOptions,
          });

          const child = spawn(executablePath, finalArgs, {
            cwd: installDir,
            shell: false,
            stdio: "ignore",
          });

          let registeredEscape = false;
          if (exitShortcut === "esc" && !EMULATORS_WITH_NATIVE_ESC_EXIT.has(emulatorId)) {
            try {
              registeredEscape = globalShortcut.register("Escape", () => {
                terminateChildGracefully(child.pid, child);
              });
            } catch {
              registeredEscape = false;
            }
          }

          const cleanup = () => {
            cleanupTempCfg();
            if (registeredEscape) {
              try {
                globalShortcut.unregister("Escape");
              } catch {
                // Ignore unregister errors.
              }
              registeredEscape = false;
            }
          };

          child.on("error", (err) => {
            cleanup();
            onExit(null, err.message);
          });
          child.on("close", (code) => {
            cleanup();
            onExit(code);
          });

          return {
            pid: child.pid,
            stop: () => terminateChildGracefully(child.pid, child),
          };
        },
      });

      agentController = started.controller;
      agentServerClose = started.close;
      createAgentTray(started.port);
    } catch {
      // Non-fatal if localhost ports are temporarily unavailable; desktop UI still opens.
    }

    if (!hasSilentAgentLaunchFlag(process.argv)) {
      createWindow();
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && !hasSilentAgentLaunchFlag(process.argv)) {
        createWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    // Keep desktop agent alive in System Tray until user clicks "Sair do SAUDADES".
    if (!agentTray && process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    isQuittingApp = true;
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    void agentServerClose?.();
    if (isQuittingApp && agentTray) {
      agentTray.destroy();
      agentTray = null;
    }
  });
}

const NODE_CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  NODE_CRC32_TABLE[i] = c >>> 0;
}

function updateNodeCrc32(crc: number, buf: Uint8Array): number {
  let c = crc;
  for (let i = 0; i < buf.length; i += 1) {
    c = NODE_CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return c;
}

function finishNodeCrc32(crc: number): string {
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

interface NodeRomHashCandidate {
  crc32: string;
  sha1: string;
  size: number;
  entryName?: string;
  headerlessCrc32?: string;
  headerlessSha1?: string;
  headerlessSize?: number;
}

async function hashNodeStream(
  stream: NodeJS.ReadableStream,
  systemId: string,
  entryName?: string,
): Promise<NodeRomHashCandidate> {
  let crc = 0xffffffff;
  const sha = createHash("sha1");
  let headerlessCrc = 0xffffffff;
  const headerlessSha = createHash("sha1");
  let totalSize = 0;
  let isNesHeadered: boolean | null = systemId === "nes" ? null : false;
  let headBuf = Buffer.alloc(0);

  for await (const rawChunk of stream) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    if (chunk.length === 0) continue;
    crc = updateNodeCrc32(crc, chunk);
    sha.update(chunk);

    if (isNesHeadered === null) {
      headBuf = Buffer.concat([headBuf, chunk]);
      if (headBuf.length >= 16) {
        isNesHeadered =
          headBuf[0] === 0x4e && headBuf[1] === 0x45 && headBuf[2] === 0x53 && headBuf[3] === 0x1a;
        if (isNesHeadered && headBuf.length > 16) {
          const rest = headBuf.subarray(16);
          headerlessCrc = updateNodeCrc32(headerlessCrc, rest);
          headerlessSha.update(rest);
        }
        headBuf = Buffer.alloc(0);
      }
    } else if (isNesHeadered) {
      headerlessCrc = updateNodeCrc32(headerlessCrc, chunk);
      headerlessSha.update(chunk);
    }

    totalSize += chunk.length;
  }

  const out: NodeRomHashCandidate = {
    crc32: finishNodeCrc32(crc),
    sha1: sha.digest("hex"),
    size: totalSize,
    entryName,
  };
  if (isNesHeadered && totalSize > 16) {
    out.headerlessCrc32 = finishNodeCrc32(headerlessCrc);
    out.headerlessSha1 = headerlessSha.digest("hex");
    out.headerlessSize = totalSize - 16;
  }
  return out;
}

async function hashLocalRomStreaming(
  filePath: string,
  systemId: string,
): Promise<{ primary: NodeRomHashCandidate; entries: NodeRomHashCandidate[] }> {
  const st = await fs.stat(filePath);
  const lower = filePath.toLowerCase();

  if (lower.endsWith(".zip")) {
    const fh = await fs.open(filePath, "r");
    try {
      const tailLen = Math.min(st.size, 65557);
      const tailBuf = Buffer.alloc(tailLen);
      await fh.read(tailBuf, 0, tailLen, st.size - tailLen);
      let eocd = -1;
      for (let i = tailBuf.length - 22; i >= 0; i -= 1) {
        if (
          tailBuf[i] === 0x50 &&
          tailBuf[i + 1] === 0x4b &&
          tailBuf[i + 2] === 0x05 &&
          tailBuf[i + 3] === 0x06
        ) {
          eocd = i;
          break;
        }
      }
      if (eocd >= 0) {
        const totalEntries = tailBuf.readUInt16LE(eocd + 10);
        const cdSize = tailBuf.readUInt32LE(eocd + 12);
        const cdOffset = tailBuf.readUInt32LE(eocd + 16);
        const cdBuf = Buffer.alloc(cdSize);
        await fh.read(cdBuf, 0, cdSize, cdOffset);

        const entries: NodeRomHashCandidate[] = [];
        let pos = 0;
        for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i += 1) {
          if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
          const method = cdBuf.readUInt16LE(pos + 10);
          const compSize = cdBuf.readUInt32LE(pos + 20);
          const nameLen = cdBuf.readUInt16LE(pos + 28);
          const extraLen = cdBuf.readUInt16LE(pos + 30);
          const commentLen = cdBuf.readUInt16LE(pos + 32);
          const localOffset = cdBuf.readUInt32LE(pos + 42);
          const name = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf-8");
          pos += 46 + nameLen + extraLen + commentLen;

          if (name.endsWith("/") || (method !== 0 && method !== 8) || compSize === 0) continue;

          const lfh = Buffer.alloc(30);
          await fh.read(lfh, 0, 30, localOffset);
          if (lfh.readUInt32LE(0) !== 0x04034b50) continue;
          const lNameLen = lfh.readUInt16LE(26);
          const lExtraLen = lfh.readUInt16LE(28);
          const dataStart = localOffset + 30 + lNameLen + lExtraLen;
          const rawStream = createReadStream(filePath, {
            start: dataStart,
            end: dataStart + compSize - 1,
          });
          const romStream = method === 8 ? rawStream.pipe(createInflateRaw()) : rawStream;
          entries.push(await hashNodeStream(romStream, systemId, name));
        }

        if (entries.length > 0) {
          return { primary: entries[0]!, entries };
        }
      }
    } finally {
      await fh.close();
    }
  }

  const candidate = await hashNodeStream(
    createReadStream(filePath),
    systemId,
    path.basename(filePath),
  );
  return { primary: candidate, entries: [candidate] };
}

const NODE_CONTAINER_EXTENSIONS = new Set([
  "7z",
  "chd",
  "cso",
  "rvz",
  "gcz",
  "ciso",
  "wia",
  "wbfs",
  "pbp",
  "wux",
  "wud",
  "wua",
  "nsp",
  "xci",
  "nsz",
  "xcz",
  "vpk",
  "pkg",
  "cia",
  "3ds",
  "cci",
  "cxi",
  "god",
  "xiso",
]);

function parseNodeDiscReferences(fileName: string, content: string): string[] {
  const ext = path.extname(fileName).replace(/^\./, "").toLowerCase();
  const refs: string[] = [];
  const pushRef = (raw: string | undefined) => {
    const cleaned = raw?.trim().replace(/^["']|["']$/g, "");
    if (!cleaned) return;
    const base = path.basename(cleaned);
    if (base) refs.push(base);
  };

  if (ext === "cue" || ext === "ccd") {
    const fileLineRe = /^\s*FILE\s+(?:"([^"]+)"|'([^']+)'|(\S+))/gim;
    let m: RegExpExecArray | null;
    while ((m = fileLineRe.exec(content)) !== null) {
      pushRef(m[1] ?? m[2] ?? m[3]);
    }
  } else if (ext === "gdi") {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const quoted = /"([^"]+)"/.exec(trimmed);
      if (quoted?.[1]) {
        pushRef(quoted[1]);
        continue;
      }
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 5 && /^\d+$/.test(parts[0]!)) {
        pushRef(parts[4]);
      }
    }
  } else if (ext === "m3u") {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      pushRef(trimmed);
    }
  }

  return [...new Set(refs)];
}

async function readCompatibleRomFolderFlat(folderPath: string, rawExtensions: string[]) {
  const allowedExts = new Set(
    rawExtensions
      .map((e) => e.replace(/^\./, "").trim().toLowerCase())
      .filter((e) => /^[a-z0-9]{1,10}$/.test(e)),
  );
  const dirents = await fs.readdir(folderPath, { withFileTypes: true });
  const files: {
    path: string;
    name: string;
    sizeBytes: number;
    referencedTrackFiles?: string[];
  }[] = [];

  for (const dirent of dirents) {
    if (!dirent.isFile()) continue;
    const ext = path.extname(dirent.name).replace(/^\./, "").toLowerCase();
    if (allowedExts.size > 0 && !allowedExts.has(ext)) continue;

    const fullPath = resolveInside(folderPath, dirent.name);
    let st;
    try {
      st = await fs.stat(fullPath);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;

    allowedUserPickedPaths.add(fullPath);

    let referencedTrackFiles: string[] | undefined;
    if ((ext === "cue" || ext === "gdi" || ext === "ccd" || ext === "m3u") && st.size <= 262144) {
      try {
        const text = await fs.readFile(fullPath, "utf-8");
        const refs = parseNodeDiscReferences(dirent.name, text);
        if (refs.length > 0) referencedTrackFiles = refs;
      } catch {
        // Ignore unreadable descriptor
      }
    }

    files.push({
      path: fullPath,
      name: dirent.name,
      sizeBytes: st.size,
      ...(referencedTrackFiles ? { referencedTrackFiles } : {}),
    });
  }

  return { folderPath, files };
}

async function readNodeZipCentralDirCrc32s(filePath: string, fileSize: number): Promise<string[]> {
  const fh = await fs.open(filePath, "r");
  try {
    const tailLen = Math.min(fileSize, 65557);
    if (tailLen < 22) return [];
    const tailBuf = Buffer.alloc(tailLen);
    await fh.read(tailBuf, 0, tailLen, fileSize - tailLen);
    let eocd = -1;
    for (let i = tailBuf.length - 22; i >= 0; i -= 1) {
      if (
        tailBuf[i] === 0x50 &&
        tailBuf[i + 1] === 0x4b &&
        tailBuf[i + 2] === 0x05 &&
        tailBuf[i + 3] === 0x06
      ) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return [];
    const totalEntries = tailBuf.readUInt16LE(eocd + 10);
    const cdSize = tailBuf.readUInt32LE(eocd + 12);
    const cdOffset = tailBuf.readUInt32LE(eocd + 16);
    if (
      totalEntries === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff ||
      cdSize === 0 ||
      cdOffset + cdSize > fileSize
    ) {
      return [];
    }

    const cdBuf = Buffer.alloc(cdSize);
    await fh.read(cdBuf, 0, cdSize, cdOffset);
    const crc32s: string[] = [];
    let pos = 0;
    for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i += 1) {
      if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
      const crcVal = cdBuf.readUInt32LE(pos + 16);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const entryName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf-8");
      pos += 46 + nameLen + extraLen + commentLen;
      if (!entryName || entryName.endsWith("/")) continue;
      crc32s.push((crcVal >>> 0).toString(16).padStart(8, "0").toLowerCase());
    }
    return crc32s;
  } finally {
    await fh.close();
  }
}

async function readNodeRomQuickCrc32(
  filePath: string,
  systemId: string,
  maxHashBytes = 128 * 1024 * 1024,
): Promise<{
  crc32s: string[];
  headerlessCrc32?: string;
  skippedReason?: "large-file" | "container";
}> {
  const st = await fs.stat(filePath);
  const ext = path.extname(filePath).replace(/^\./, "").toLowerCase();

  if (ext === "zip") {
    try {
      const crc32s = await readNodeZipCentralDirCrc32s(filePath, st.size);
      if (systemId === "nes" && st.size <= 8 * 1024 * 1024) {
        const hashed = await hashLocalRomStreaming(filePath, systemId);
        return {
          crc32s: crc32s.length > 0 ? crc32s : [hashed.primary.crc32],
          ...(hashed.primary.headerlessCrc32
            ? { headerlessCrc32: hashed.primary.headerlessCrc32 }
            : {}),
        };
      }
      return { crc32s };
    } catch {
      return { crc32s: [] };
    }
  }

  if (NODE_CONTAINER_EXTENSIONS.has(ext)) {
    return { crc32s: [], skippedReason: "container" };
  }

  if (st.size > maxHashBytes) {
    return { crc32s: [], skippedReason: "large-file" };
  }

  let crc = 0xffffffff;
  let headerlessCrc = 0xffffffff;
  let isNesHeadered: boolean | null = systemId === "nes" ? null : false;
  let headBuf = Buffer.alloc(0);
  let totalSize = 0;

  for await (const rawChunk of createReadStream(filePath)) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    if (chunk.length === 0) continue;
    crc = updateNodeCrc32(crc, chunk);
    if (isNesHeadered === null) {
      headBuf = Buffer.concat([headBuf, chunk]);
      if (headBuf.length >= 16) {
        isNesHeadered =
          headBuf[0] === 0x4e && headBuf[1] === 0x45 && headBuf[2] === 0x53 && headBuf[3] === 0x1a;
        if (isNesHeadered && headBuf.length > 16) {
          headerlessCrc = updateNodeCrc32(headerlessCrc, headBuf.subarray(16));
        }
        headBuf = Buffer.alloc(0);
      }
    } else if (isNesHeadered) {
      headerlessCrc = updateNodeCrc32(headerlessCrc, chunk);
    }
    totalSize += chunk.length;
  }

  return {
    crc32s: [finishNodeCrc32(crc)],
    ...(isNesHeadered && totalSize > 16 ? { headerlessCrc32: finishNodeCrc32(headerlessCrc) } : {}),
  };
}
