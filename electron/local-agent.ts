import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { ConfigFilePatch } from "./config-merge.js";

export const DEFAULT_AGENT_PORTS = [48720, 48721, 48722, 48723, 48724, 48725] as const;
export const AGENT_PROTOCOL_VERSION = "1.0.0";
export const AGENT_ROM_PLACEHOLDER = "__SAUDADES_ROM_PATH__";

const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;
const MAX_SAVE_WRITE_BYTES = 64 * 1024 * 1024;

export type AgentJobPhase =
  | "checking-emulator"
  | "downloading-emulator"
  | "downloading-rom"
  | "launching"
  | "running"
  | "exited"
  | "error";

export interface AgentJobState {
  jobId: string;
  gameId: string;
  systemId: string;
  title: string;
  phase: AgentJobPhase;
  progress: number;
  receivedBytes: number;
  totalBytes: number;
  message: string;
  localPath?: string;
  exitCode?: number | null;
  durationMs?: number;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  restartedToJobId?: string;
  controlsShortcutAt?: number;
}

export interface AgentManifestEmulatorRecord {
  id: string;
  version: string;
  installDir: string;
  executablePath: string;
  installedAt: string;
  sizeBytes: number;
  downloadUrl: string;
}

export interface AgentManifestRomRecord {
  gameId: string;
  systemId: string;
  title: string;
  localPath: string;
  sizeBytes: number;
  lastAccessedAt: string;
}

export interface AgentEmulatorsManifest {
  version: 1;
  emulators: Record<string, AgentManifestEmulatorRecord>;
  roms: Record<string, AgentManifestRomRecord>;
}

export interface AgentPaths {
  userData: string;
  emulatorsDir: string;
  romsDir: string;
  biosDir: string;
  savesDir: string;
  tempDir: string;
}

export interface AgentScannedFile {
  path: string;
  name: string;
  sizeBytes: number;
  crc32s: string[];
  headerlessCrc32?: string;
  referencedTrackFiles?: string[];
  skippedReason?: "large-file" | "container";
}

export interface AgentServerDeps {
  getPaths: () => AgentPaths;
  ensureDirectories: () => Promise<void>;
  readManifest: () => Promise<AgentEmulatorsManifest>;
  writeManifest: (manifest: AgentEmulatorsManifest) => Promise<void>;
  isPathAllowedForRead: (candidate: string) => boolean;
  registerAllowedFolder: (folderPath: string) => Promise<void>;
  getAllowedFolders: () => string[];
  pickFolderDialog: (systemId?: string) => Promise<string | null>;
  scanFolderFlat: (
    folderPath: string,
    extensions: string[],
  ) => Promise<{
    folderPath: string;
    files: {
      path: string;
      name: string;
      sizeBytes: number;
      referencedTrackFiles?: string[];
    }[];
  }>;
  readQuickCrc32: (
    filePath: string,
    systemId: string,
  ) => Promise<{
    crc32s: string[];
    headerlessCrc32?: string;
    skippedReason?: "large-file" | "container";
  }>;
  installEmulator?: (
    req: {
      emulatorId: string;
      version: string;
      downloadUrl: string;
      preserveSubdirs: string[];
      executableHints: string[];
    },
    onProgress?: (pct: number, receivedBytes: number, totalBytes: number, message: string) => void,
  ) => Promise<AgentManifestEmulatorRecord>;
  applyConfigPatches: (
    installDir: string,
    patches: ConfigFilePatch[] | undefined,
  ) => Promise<string[]>;
  spawnEmulator: (req: {
    emulatorId: string;
    systemId: string;
    romPath: string;
    executablePath: string;
    installDir: string;
    args: string[];
    biosDir?: string | undefined;
    saveFolderId?: string | undefined;
    coreOptions?: Record<string, string> | undefined;
    exitShortcut?: string | undefined;
    onExit: (exitCode: number | null, errorMessage?: string) => void;
  }) => Promise<{ pid?: number; stop: () => void }>;
  confirmPairing: (origin: string) => Promise<boolean>;
  focusApp?: () => void;
  focusEmulator?: (opts: {
    pid?: number | undefined;
    emulatorId?: string | undefined;
  }) => Promise<boolean>;
  registerControlsShortcut?: (onTrigger: () => void) => () => void;
  downloadExternalRom?: (
    url: string,
    destPath: string,
    onProgress: (pct: number, receivedBytes: number, totalBytes: number) => void,
  ) => Promise<void>;
  fetchDriveStream?: (
    fileId: string,
    accessToken: string,
  ) => Promise<{
    ok: boolean;
    status: number;
    totalBytes: number;
    body: ReadableStream<Uint8Array> | null;
  }>;
  platform?: string;
}

interface PairingStoreData {
  version: 1;
  token: string;
  createdAt: string;
  approvedOrigins: string[];
}

export function isAllowedAgentOrigin(
  origin: string | undefined,
  approvedOrigins?: readonly string[],
): boolean {
  if (!origin || typeof origin !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();

  if (parsed.protocol === "http:") {
    return host === "localhost" || host === "127.0.0.1";
  }

  if (parsed.protocol === "https:") {
    if (
      host === "saudades.app" ||
      host.endsWith(".saudades.app") ||
      host === "localhost" ||
      host === "127.0.0.1"
    ) {
      return true;
    }
  }

  const extra = process.env["SAUDADES_ALLOWED_ORIGINS"] ?? "";
  if (extra.trim()) {
    for (const rawItem of extra.split(",")) {
      const candidate = rawItem.trim();
      if (candidate && candidate === parsed.origin) {
        return true;
      }
    }
  }

  if (approvedOrigins && approvedOrigins.includes(parsed.origin)) {
    return true;
  }

  return false;
}

export function getAgentCorsHeaders(
  origin: string | undefined,
  requestedPrivateNetwork?: string | string[],
  approvedOrigins?: readonly string[],
): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: "Origin, Access-Control-Request-Private-Network",
    "Cache-Control": "no-store",
  };
  if (origin && isAllowedAgentOrigin(origin, approvedOrigins)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-Saudades-Agent-Token";
    headers["Access-Control-Max-Age"] = "600";
    if (requestedPrivateNetwork === "true" || Array.isArray(requestedPrivateNetwork)) {
      headers["Access-Control-Allow-Private-Network"] = "true";
    }
  }
  return headers;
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

function isValidDriveFileId(fileId: string): boolean {
  return /^[a-zA-Z0-9._-]{3,220}$/.test(fileId);
}

export async function loadOrCreatePairingSecret(userDataDir: string): Promise<PairingStoreData> {
  const filePath = resolveInside(userDataDir, "agent-pairing.json");
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<PairingStoreData>;
    if (typeof parsed.token === "string" && parsed.token.length >= 32) {
      return {
        version: 1,
        token: parsed.token,
        createdAt:
          typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
        approvedOrigins: Array.isArray(parsed.approvedOrigins)
          ? parsed.approvedOrigins.filter((x): x is string => typeof x === "string")
          : [],
      };
    }
  } catch {
    // Missing or invalid pairing file: generate a new secret below.
  }

  const fresh: PairingStoreData = {
    version: 1,
    token: randomBytes(32).toString("hex"),
    createdAt: new Date().toISOString(),
    approvedOrigins: [],
  };
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(fresh, null, 2), { encoding: "utf-8", mode: 0o600 });
  return fresh;
}

export async function rotatePairingSecret(userDataDir: string): Promise<PairingStoreData> {
  const filePath = resolveInside(userDataDir, "agent-pairing.json");
  const fresh: PairingStoreData = {
    version: 1,
    token: randomBytes(32).toString("hex"),
    createdAt: new Date().toISOString(),
    approvedOrigins: [],
  };
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(fresh, null, 2), { encoding: "utf-8", mode: 0o600 });
  return fresh;
}

export function verifyPairingToken(
  provided: string | string[] | undefined,
  expected: string,
): boolean {
  if (typeof provided !== "string" || !provided || !expected) return false;
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const raw of req) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new Error("Payload excedeu o limite máximo permitido.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf-8").trim();
  if (!text) return {};
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Corpo JSON inválido.");
  }
  return parsed as Record<string, unknown>;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  corsHeaders: Record<string, string>,
) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    ...corsHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload, "utf-8"),
  });
  res.end(payload);
}

export interface LocalAgentController {
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  getPort: () => number;
  setPort: (port: number) => void;
  rotateToken: () => Promise<string>;
  getActiveJobsCount: () => number;
}

export function createLocalAgentController(
  deps: AgentServerDeps,
  initialPairing: PairingStoreData,
): LocalAgentController {
  let pairing = initialPairing;
  let boundPort = 0;
  const jobs = new Map<string, AgentJobState>();
  const activeRunners = new Map<string, { pid?: number | undefined; stop: () => void }>();
  const launchPayloads = new Map<string, LaunchJobPayload>();
  const exitWaiters = new Map<string, (() => void)[]>();
  const replacedJobs = new Set<string>();
  let pendingControlsRestarts = 0;
  let unregisterControlsShortcut: (() => void) | null = null;

  interface LaunchJobPayload {
    gameId: string;
    systemId: string;
    title: string;
    emulatorId: string;
    localPath?: string | undefined;
    driveFile?:
      | {
          fileId: string;
          fileName: string;
          sizeBytes?: number | undefined;
        }
      | undefined;
    romUrl?: string | undefined;
    args: string[];
    biosDir?: string | undefined;
    saveFolderId?: string | undefined;
    coreOptions?: Record<string, string> | undefined;
    configPatches?: ConfigFilePatch[] | undefined;
    exitShortcut?: string | undefined;
    emulatorInstallReq?:
      | {
          emulatorId: string;
          version: string;
          downloadUrl: string;
          preserveSubdirs: string[];
          executableHints: string[];
        }
      | undefined;
  }

  function syncControlsShortcutRegistration() {
    if (activeRunners.size > 0 || pendingControlsRestarts > 0) {
      if (!unregisterControlsShortcut && deps.registerControlsShortcut) {
        unregisterControlsShortcut = deps.registerControlsShortcut(() => {
          const ts = Date.now();
          for (const activeJobId of activeRunners.keys()) {
            const existing = jobs.get(activeJobId);
            if (existing) {
              jobs.set(activeJobId, { ...existing, controlsShortcutAt: ts });
            }
          }
        });
      }
    } else if (unregisterControlsShortcut) {
      try {
        unregisterControlsShortcut();
      } catch {
        // Ignore unregister errors.
      }
      unregisterControlsShortcut = null;
    }
  }

  function notifyJobExited(jobId: string) {
    const waiters = exitWaiters.get(jobId);
    if (!waiters) return;
    exitWaiters.delete(jobId);
    for (const resolve of waiters) resolve();
  }

  function stopJobAndAwaitExit(jobId: string, timeoutMs = 1500): Promise<void> {
    const runner = activeRunners.get(jobId);
    if (!runner) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      const list = exitWaiters.get(jobId) ?? [];
      list.push(done);
      exitWaiters.set(jobId, list);
      runner.stop();
    });
  }

  const defaultFetchDriveStream: NonNullable<AgentServerDeps["fetchDriveStream"]> = async (
    fileId,
    accessToken,
  ) => {
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await fetch(driveUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: "follow",
    });
    const totalBytes = Number(response.headers.get("content-length") ?? "0") || 0;
    return {
      ok: response.ok,
      status: response.status,
      totalBytes,
      body: response.body,
    };
  };

  async function savePairingStore(next: PairingStoreData) {
    pairing = next;
    const { userData } = deps.getPaths();
    await fs.mkdir(userData, { recursive: true });
    await fs.writeFile(
      resolveInside(userData, "agent-pairing.json"),
      JSON.stringify(next, null, 2),
      { encoding: "utf-8", mode: 0o600 },
    );
  }

  async function runLaunchJob(
    jobId: string,
    payload: LaunchJobPayload,
    inMemoryDriveToken: string | undefined,
    focusAfterLaunch = false,
    isControlsRestart = false,
  ) {
    launchPayloads.set(jobId, payload);
    const updateJob = (patch: Partial<AgentJobState>) => {
      const existing = jobs.get(jobId);
      if (!existing) return;
      jobs.set(jobId, { ...existing, ...patch });
    };

    try {
      await deps.ensureDirectories();
      const paths = deps.getPaths();
      let manifest = await deps.readManifest();

      // 1. Check / install emulator if missing
      let emu = manifest.emulators[payload.emulatorId];
      if (!emu) {
        if (payload.emulatorInstallReq && deps.installEmulator) {
          updateJob({
            phase: "downloading-emulator",
            progress: 5,
            message: `Instalando ${payload.emulatorId} no PC...`,
          });
          emu = await deps.installEmulator(
            payload.emulatorInstallReq,
            (pct, receivedBytes, totalBytes, message) => {
              updateJob({
                phase: "downloading-emulator",
                progress: pct,
                receivedBytes,
                totalBytes,
                message,
              });
            },
          );
          manifest = await deps.readManifest();
        } else {
          throw new Error(
            `Emulador ${payload.emulatorId} ainda não está instalado no SAUDADES Desktop.`,
          );
        }
      }

      // 2. Resolve ROM in place (PC folder or existing cache) OR stream directly from Google Drive / URL
      let resolvedRomPath: string | undefined;

      if (payload.localPath) {
        const candidate = path.resolve(payload.localPath);
        if (deps.isPathAllowedForRead(candidate) && existsSync(candidate)) {
          const st = await fs.stat(candidate);
          if (st.isFile()) {
            resolvedRomPath = candidate;
          }
        }
      }

      if (!resolvedRomPath) {
        const existingCache = manifest.roms[payload.gameId];
        if (
          existingCache?.localPath &&
          deps.isPathAllowedForRead(existingCache.localPath) &&
          existsSync(existingCache.localPath)
        ) {
          resolvedRomPath = existingCache.localPath;
          existingCache.lastAccessedAt = new Date().toISOString();
          await deps.writeManifest(manifest);
        }
      }

      if (!resolvedRomPath && payload.driveFile) {
        const { fileId, fileName, sizeBytes: expectedSize } = payload.driveFile;
        if (!isValidDriveFileId(fileId)) {
          throw new Error("Identificador de arquivo do Google Drive inválido.");
        }
        const safeSys = sanitizeId(payload.systemId || "roms");
        const sysDir = resolveInside(paths.romsDir, safeSys);
        await fs.mkdir(sysDir, { recursive: true });
        const safeFileName = sanitizeId(fileName || `${payload.gameId}.rom`);
        const destPath = resolveInside(sysDir, safeFileName);

        let alreadyOnDisk = false;
        try {
          const st = await fs.stat(destPath);
          if (st.isFile() && st.size > 0) {
            alreadyOnDisk = true;
            resolvedRomPath = destPath;
          }
        } catch {
          alreadyOnDisk = false;
        }

        if (!alreadyOnDisk) {
          if (!inMemoryDriveToken) {
            throw new Error(
              "Sessão do Google Drive expirada. Reconecte sua conta no navegador para baixar no PC.",
            );
          }

          updateJob({
            phase: "downloading-rom",
            progress: 1,
            receivedBytes: 0,
            totalBytes: expectedSize ?? 0,
            message: `Baixando "${payload.title}" direto para o cache do PC...`,
          });

          const driveFetcher = deps.fetchDriveStream ?? defaultFetchDriveStream;
          const driveRes = await driveFetcher(fileId, inMemoryDriveToken);
          // Scrub token parameter from local scope reference as soon as request starts.
          inMemoryDriveToken = undefined;

          if (!driveRes.ok || !driveRes.body) {
            throw new Error(`Falha ao baixar ROM do Google Drive (HTTP ${driveRes.status}).`);
          }

          const totalBytes = driveRes.totalBytes || expectedSize || 0;
          let receivedBytes = 0;
          const tempDest = `${destPath}.part-${Date.now()}`;
          const nodeStream = Readable.fromWeb(
            driveRes.body as unknown as import("node:stream/web").ReadableStream,
          );
          nodeStream.on("data", (chunk: Buffer) => {
            receivedBytes += chunk.length;
            const pct =
              totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 50;
            updateJob({
              phase: "downloading-rom",
              progress: pct,
              receivedBytes,
              totalBytes,
              message: `Baixando no PC (${pct}%)...`,
            });
          });

          try {
            await pipeline(nodeStream, createWriteStream(tempDest));
            await fs.rename(tempDest, destPath);
          } catch (streamErr) {
            await fs.rm(tempDest, { force: true }).catch(() => {});
            throw streamErr;
          }

          const finalStat = await fs.stat(destPath);
          manifest.roms[payload.gameId] = {
            gameId: payload.gameId,
            systemId: payload.systemId,
            title: payload.title,
            localPath: destPath,
            sizeBytes: finalStat.size,
            lastAccessedAt: new Date().toISOString(),
          };
          await deps.writeManifest(manifest);
          resolvedRomPath = destPath;
        }
      } else if (!resolvedRomPath && payload.romUrl && deps.downloadExternalRom) {
        const safeSys = sanitizeId(payload.systemId || "roms");
        const sysDir = resolveInside(paths.romsDir, safeSys);
        await fs.mkdir(sysDir, { recursive: true });
        const ext = path.extname(new URL(payload.romUrl).pathname) || ".rom";
        const destPath = resolveInside(sysDir, `${sanitizeId(payload.gameId)}${sanitizeId(ext)}`);

        updateJob({
          phase: "downloading-rom",
          progress: 5,
          receivedBytes: 0,
          totalBytes: 0,
          message: `Baixando "${payload.title}" no PC...`,
        });

        await deps.downloadExternalRom(
          payload.romUrl,
          destPath,
          (pct, receivedBytes, totalBytes) => {
            updateJob({
              phase: "downloading-rom",
              progress: pct,
              receivedBytes,
              totalBytes,
              message: `Baixando no PC (${pct}%)...`,
            });
          },
        );

        const st = await fs.stat(destPath);
        manifest.roms[payload.gameId] = {
          gameId: payload.gameId,
          systemId: payload.systemId,
          title: payload.title,
          localPath: destPath,
          sizeBytes: st.size,
          lastAccessedAt: new Date().toISOString(),
        };
        await deps.writeManifest(manifest);
        resolvedRomPath = destPath;
      }

      if (!resolvedRomPath) {
        throw new Error("Arquivo ROM/ISO não encontrado no PC nem disponível para download.");
      }

      // 3. Apply emulator config patches on disk and prepare launch args
      updateJob({
        phase: "launching",
        progress: 100,
        localPath: resolvedRomPath,
        message: "Aplicando configurações e abrindo emulador em tela cheia...",
      });

      await deps.applyConfigPatches(emu.installDir, payload.configPatches);

      const finalArgs = payload.args.map((arg) =>
        arg.includes(AGENT_ROM_PLACEHOLDER)
          ? arg.split(AGENT_ROM_PLACEHOLDER).join(resolvedRomPath!)
          : arg,
      );

      const resolvedExe = resolveInside(
        paths.emulatorsDir,
        path.relative(paths.emulatorsDir, emu.executablePath),
      );

      const startedAt = Date.now();
      updateJob({
        phase: "running",
        localPath: resolvedRomPath,
        message: "Jogando no PC...",
      });

      const runner = await deps.spawnEmulator({
        emulatorId: payload.emulatorId,
        systemId: payload.systemId,
        romPath: resolvedRomPath,
        executablePath: resolvedExe,
        installDir: emu.installDir,
        args: finalArgs,
        biosDir: payload.biosDir,
        saveFolderId: payload.saveFolderId,
        coreOptions: payload.coreOptions,
        exitShortcut: payload.exitShortcut,
        onExit: (exitCode, errorMessage) => {
          activeRunners.delete(jobId);
          syncControlsShortcutRegistration();
          notifyJobExited(jobId);
          const durationMs = Date.now() - startedAt;
          if (replacedJobs.has(jobId)) {
            replacedJobs.delete(jobId);
            updateJob({
              phase: "exited",
              exitCode,
              durationMs,
              message: "Reiniciando emulador com novos controles...",
              finishedAt: Date.now(),
            });
            return;
          }
          if (errorMessage) {
            updateJob({
              phase: "error",
              exitCode,
              durationMs,
              error: errorMessage,
              message: errorMessage,
              finishedAt: Date.now(),
            });
            return;
          }
          updateJob({
            phase: "exited",
            exitCode,
            durationMs,
            message: "Emulador encerrado.",
            finishedAt: Date.now(),
          });
        },
      });

      // Avoid keeping runner registered if onExit already ran synchronously during tests
      const curJob = jobs.get(jobId);
      if (curJob && curJob.phase === "running") {
        activeRunners.set(jobId, runner);
      }
      if (isControlsRestart) {
        pendingControlsRestarts = Math.max(0, pendingControlsRestarts - 1);
      }
      syncControlsShortcutRegistration();
      if (focusAfterLaunch) {
        void deps.focusEmulator?.({ pid: runner.pid, emulatorId: payload.emulatorId });
      }
    } catch (err) {
      activeRunners.delete(jobId);
      if (isControlsRestart) {
        pendingControlsRestarts = Math.max(0, pendingControlsRestarts - 1);
      }
      syncControlsShortcutRegistration();
      notifyJobExited(jobId);
      const msg = err instanceof Error ? err.message : "Erro ao iniciar emulador no PC.";
      updateJob({
        phase: "error",
        error: msg,
        message: msg,
        finishedAt: Date.now(),
      });
    }
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    const requestedPna = req.headers["access-control-request-private-network"];
    const corsHeaders = getAgentCorsHeaders(origin, requestedPna, pairing.approvedOrigins);

    if (!isAllowedAgentOrigin(origin, pairing.approvedOrigins)) {
      sendJson(
        res,
        403,
        { ok: false, error: "Origem não autorizada a acessar o SAUDADES Desktop Agent." },
        corsHeaders,
      );
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;
    const tokenHeader = req.headers["x-saudades-agent-token"];
    const isPairedCaller = verifyPairingToken(tokenHeader, pairing.token);

    if (req.method === "GET" && pathname === "/status") {
      const manifest = await deps.readManifest();
      const installedEmulators: Record<string, { version: string }> = {};
      for (const [id, rec] of Object.entries(manifest.emulators)) {
        installedEmulators[id] = { version: rec.version };
      }
      sendJson(
        res,
        200,
        {
          ok: true,
          service: "saudades-agent",
          version: AGENT_PROTOCOL_VERSION,
          port: boundPort,
          platform: deps.platform ?? process.platform,
          paired: isPairedCaller,
          emulators: installedEmulators,
          allowedFolderCount: deps.getAllowedFolders().length,
        },
        corsHeaders,
      );
      return;
    }

    if (req.method === "POST" && pathname === "/pair") {
      const approved = await deps.confirmPairing(origin!);
      if (!approved) {
        sendJson(
          res,
          403,
          { ok: false, paired: false, error: "Pareamento recusado no computador." },
          corsHeaders,
        );
        return;
      }

      if (!pairing.approvedOrigins.includes(origin!)) {
        await savePairingStore({
          ...pairing,
          approvedOrigins: [...pairing.approvedOrigins, origin!].slice(-20),
        });
      }

      sendJson(
        res,
        200,
        {
          ok: true,
          paired: true,
          pairingToken: pairing.token,
        },
        corsHeaders,
      );
      return;
    }

    // All endpoints below require valid pairing token.
    if (!isPairedCaller) {
      sendJson(
        res,
        401,
        { ok: false, error: "Pareamento obrigatório antes de executar ações no PC." },
        corsHeaders,
      );
      return;
    }

    if (req.method === "POST" && pathname === "/unpair") {
      const { userData } = deps.getPaths();
      pairing = await rotatePairingSecret(userData);
      sendJson(res, 200, { ok: true, paired: false }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname === "/focus") {
      deps.focusApp?.();
      sendJson(res, 200, { ok: true }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname === "/scan-folder") {
      const body = await readJsonBody(req);
      const systemId = typeof body["systemId"] === "string" ? body["systemId"] : undefined;
      const rawExtensions = body["extensions"];
      const extensions = Array.isArray(rawExtensions)
        ? rawExtensions.filter((x): x is string => typeof x === "string")
        : [];

      let targetFolder: string | null = null;
      const rawFolderPath = body["folderPath"];
      if (typeof rawFolderPath === "string" && rawFolderPath.trim()) {
        const requested = path.resolve(rawFolderPath.trim());
        const isKnownFolder = deps.getAllowedFolders().some((f) => path.resolve(f) === requested);
        if (!isKnownFolder) {
          sendJson(
            res,
            403,
            { ok: false, error: "Pasta não autorizada anteriormente para reescaneamento." },
            corsHeaders,
          );
          return;
        }
        targetFolder = requested;
      } else {
        targetFolder = await deps.pickFolderDialog(systemId);
      }

      if (!targetFolder) {
        sendJson(res, 200, { ok: true, canceled: true }, corsHeaders);
        return;
      }

      await deps.registerAllowedFolder(targetFolder);
      const scanned = await deps.scanFolderFlat(targetFolder, extensions);
      const files: AgentScannedFile[] = [];
      for (const f of scanned.files) {
        let crc32s: string[] = [];
        let headerlessCrc32: string | undefined;
        let skippedReason: "large-file" | "container" | undefined;
        try {
          const quick = await deps.readQuickCrc32(f.path, systemId ?? "generic");
          crc32s = quick.crc32s;
          headerlessCrc32 = quick.headerlessCrc32;
          skippedReason = quick.skippedReason;
        } catch {
          // Non-fatal; allow title matching without hash.
        }
        files.push({
          path: f.path,
          name: f.name,
          sizeBytes: f.sizeBytes,
          crc32s,
          ...(headerlessCrc32 ? { headerlessCrc32 } : {}),
          ...(f.referencedTrackFiles ? { referencedTrackFiles: f.referencedTrackFiles } : {}),
          ...(skippedReason ? { skippedReason } : {}),
        });
      }

      sendJson(
        res,
        200,
        {
          ok: true,
          canceled: false,
          folderPath: scanned.folderPath,
          files,
        },
        corsHeaders,
      );
      return;
    }

    if (req.method === "POST" && pathname === "/launch") {
      const body = await readJsonBody(req);
      const gameId = typeof body["gameId"] === "string" ? body["gameId"] : "";
      const systemId = typeof body["systemId"] === "string" ? body["systemId"] : "";
      const title = typeof body["title"] === "string" ? body["title"] : gameId;
      const emulatorId = typeof body["emulatorId"] === "string" ? body["emulatorId"] : "";

      if (!gameId || !systemId || !emulatorId) {
        sendJson(
          res,
          400,
          { ok: false, error: "Campos gameId, systemId e emulatorId são obrigatórios." },
          corsHeaders,
        );
        return;
      }

      const rawDriveField = body["driveFile"];
      const rawDrive =
        rawDriveField && typeof rawDriveField === "object"
          ? (rawDriveField as Record<string, unknown>)
          : null;
      const rawDriveToken = rawDrive ? rawDrive["accessToken"] : undefined;
      const inMemoryDriveToken =
        typeof rawDriveToken === "string" && rawDriveToken.trim()
          ? rawDriveToken.trim()
          : undefined;

      const rawDriveId = rawDrive ? rawDrive["fileId"] : undefined;
      const rawDriveName = rawDrive ? rawDrive["fileName"] : undefined;
      const rawDriveSize = rawDrive ? rawDrive["sizeBytes"] : undefined;
      const driveFile =
        typeof rawDriveId === "string" && rawDriveId.trim()
          ? {
              fileId: rawDriveId.trim(),
              fileName:
                typeof rawDriveName === "string" && rawDriveName.trim()
                  ? rawDriveName.trim()
                  : `${gameId}.rom`,
              sizeBytes: typeof rawDriveSize === "number" ? rawDriveSize : undefined,
            }
          : undefined;

      const rawArgs = body["args"];
      const args = Array.isArray(rawArgs)
        ? rawArgs.filter((x): x is string => typeof x === "string")
        : [];
      const rawPatches = body["configPatches"];
      const configPatches = Array.isArray(rawPatches)
        ? (rawPatches as ConfigFilePatch[])
        : undefined;
      const rawCoreOptions = body["coreOptions"];
      const coreOptions =
        rawCoreOptions && typeof rawCoreOptions === "object"
          ? (rawCoreOptions as Record<string, string>)
          : undefined;

      const rawEmuInstallField = body["emulatorInstallReq"];
      const rawEmuInstall =
        rawEmuInstallField && typeof rawEmuInstallField === "object"
          ? (rawEmuInstallField as Record<string, unknown>)
          : null;
      const emulatorInstallReq =
        rawEmuInstall &&
        typeof rawEmuInstall["emulatorId"] === "string" &&
        typeof rawEmuInstall["version"] === "string" &&
        typeof rawEmuInstall["downloadUrl"] === "string"
          ? {
              emulatorId: rawEmuInstall["emulatorId"],
              version: rawEmuInstall["version"],
              downloadUrl: rawEmuInstall["downloadUrl"],
              preserveSubdirs: Array.isArray(rawEmuInstall["preserveSubdirs"])
                ? rawEmuInstall["preserveSubdirs"].filter((x): x is string => typeof x === "string")
                : [],
              executableHints: Array.isArray(rawEmuInstall["executableHints"])
                ? rawEmuInstall["executableHints"].filter((x): x is string => typeof x === "string")
                : [],
            }
          : undefined;

      const jobId = randomUUID();
      jobs.set(jobId, {
        jobId,
        gameId,
        systemId,
        title,
        phase: "checking-emulator",
        progress: 0,
        receivedBytes: 0,
        totalBytes: 0,
        message: "Preparando execução no PC...",
        startedAt: Date.now(),
      });

      void runLaunchJob(
        jobId,
        {
          gameId,
          systemId,
          title,
          emulatorId,
          localPath: typeof body["localPath"] === "string" ? body["localPath"] : undefined,
          driveFile,
          romUrl: typeof body["romUrl"] === "string" ? body["romUrl"] : undefined,
          args,
          biosDir: typeof body["biosDir"] === "string" ? body["biosDir"] : undefined,
          saveFolderId: typeof body["saveFolderId"] === "string" ? body["saveFolderId"] : undefined,
          coreOptions,
          configPatches,
          exitShortcut: typeof body["exitShortcut"] === "string" ? body["exitShortcut"] : undefined,
          emulatorInstallReq,
        },
        inMemoryDriveToken,
      );

      sendJson(res, 202, { ok: true, jobId }, corsHeaders);
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/jobs/")) {
      const jobId = pathname.slice("/jobs/".length);
      const job = jobs.get(jobId);
      if (!job) {
        sendJson(res, 404, { ok: false, error: "Job não encontrado." }, corsHeaders);
        return;
      }
      sendJson(res, 200, { ok: true, job }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname.startsWith("/jobs/") && pathname.endsWith("/stop")) {
      const jobId = pathname.slice("/jobs/".length, -"/stop".length);
      const runner = activeRunners.get(jobId);
      if (!runner) {
        sendJson(res, 200, { ok: true, stopped: false }, corsHeaders);
        return;
      }
      runner.stop();
      sendJson(res, 200, { ok: true, stopped: true }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname === "/session/update-controls") {
      const body = await readJsonBody(req);
      const jobId = typeof body["jobId"] === "string" ? body["jobId"].trim() : undefined;
      const requestedEmulatorId =
        typeof body["emulatorId"] === "string" ? body["emulatorId"].trim() : "";
      const restartEmulator = body["restartEmulator"] === true;
      const focusAfter = body["focusAfter"] === true;
      const rawPatches = body["configPatches"];
      const configPatches = Array.isArray(rawPatches)
        ? (rawPatches as ConfigFilePatch[])
        : undefined;

      const existingJob = jobId ? jobs.get(jobId) : undefined;
      const storedPayload = jobId ? launchPayloads.get(jobId) : undefined;
      const emulatorId = requestedEmulatorId || storedPayload?.emulatorId || "";

      if (!emulatorId) {
        sendJson(
          res,
          400,
          { ok: false, error: "Campo emulatorId obrigatório para atualizar controles." },
          corsHeaders,
        );
        return;
      }

      const manifest = await deps.readManifest();
      const emu = manifest.emulators[emulatorId];
      if (!emu) {
        sendJson(
          res,
          404,
          { ok: false, error: `Emulador ${emulatorId} não está instalado no PC.` },
          corsHeaders,
        );
        return;
      }

      const syncedFiles = await deps.applyConfigPatches(emu.installDir, configPatches);

      if (storedPayload && configPatches) {
        launchPayloads.set(jobId!, {
          ...storedPayload,
          configPatches,
        });
      }

      if (restartEmulator && jobId && storedPayload) {
        const newJobId = randomUUID();
        const resolvedLocalPath = existingJob?.localPath ?? storedPayload.localPath;
        const nextPayload: LaunchJobPayload = {
          ...storedPayload,
          ...(resolvedLocalPath ? { localPath: resolvedLocalPath } : {}),
          ...(configPatches ? { configPatches } : {}),
        };
        jobs.set(newJobId, {
          jobId: newJobId,
          gameId: nextPayload.gameId,
          systemId: nextPayload.systemId,
          title: nextPayload.title,
          phase: "launching",
          progress: 100,
          receivedBytes: 0,
          totalBytes: 0,
          message: "Aplicando controles e reiniciando emulador em tela cheia...",
          ...(resolvedLocalPath ? { localPath: resolvedLocalPath } : {}),
          startedAt: Date.now(),
        });

        pendingControlsRestarts += 1;
        if (activeRunners.has(jobId)) {
          replacedJobs.add(jobId);
          if (existingJob) {
            jobs.set(jobId, { ...existingJob, restartedToJobId: newJobId });
          }
          await stopJobAndAwaitExit(jobId);
        } else if (existingJob) {
          jobs.set(jobId, { ...existingJob, restartedToJobId: newJobId });
        }

        void runLaunchJob(newJobId, nextPayload, undefined, true, true);
        sendJson(
          res,
          200,
          {
            ok: true,
            syncedFiles,
            restarted: true,
            newJobId,
          },
          corsHeaders,
        );
        return;
      }

      if (focusAfter) {
        const activeRunner = jobId ? activeRunners.get(jobId) : undefined;
        await deps.focusEmulator?.({ pid: activeRunner?.pid, emulatorId });
      }

      sendJson(
        res,
        200,
        {
          ok: true,
          syncedFiles,
          restarted: false,
        },
        corsHeaders,
      );
      return;
    }

    if (req.method === "POST" && pathname === "/session/focus-emulator") {
      const body = await readJsonBody(req);
      const jobId = typeof body["jobId"] === "string" ? body["jobId"].trim() : undefined;
      const requestedEmulatorId =
        typeof body["emulatorId"] === "string" ? body["emulatorId"].trim() : undefined;

      let runnerEntry = jobId ? activeRunners.get(jobId) : undefined;
      let resolvedEmulatorId =
        requestedEmulatorId ?? (jobId ? launchPayloads.get(jobId)?.emulatorId : undefined);

      if (!runnerEntry && activeRunners.size > 0) {
        const firstEntry = activeRunners.entries().next().value as
          [string, { pid?: number | undefined; stop: () => void }] | undefined;
        if (firstEntry) {
          runnerEntry = firstEntry[1];
          resolvedEmulatorId = resolvedEmulatorId ?? launchPayloads.get(firstEntry[0])?.emulatorId;
        }
      }

      const focused =
        (await deps.focusEmulator?.({
          pid: runnerEntry?.pid,
          emulatorId: resolvedEmulatorId,
        })) ?? false;

      sendJson(res, 200, { ok: true, focused }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname === "/cache/remove") {
      const body = await readJsonBody(req);
      const gameId = typeof body["gameId"] === "string" ? body["gameId"] : "";
      const requestedLocalPath =
        typeof body["localPath"] === "string" ? body["localPath"] : undefined;
      if (!gameId) {
        sendJson(res, 400, { ok: false, error: "gameId obrigatório." }, corsHeaders);
        return;
      }

      const paths = deps.getPaths();
      const manifest = await deps.readManifest();
      const existing = manifest.roms[gameId];
      const candidatePath = existing?.localPath ?? requestedLocalPath;
      const romsCacheBase = path.resolve(paths.romsDir);

      let freedBytes = 0;
      let preservedExternalFile = false;

      if (candidatePath) {
        const resolvedCandidate = path.resolve(candidatePath);
        if (resolvedCandidate.startsWith(romsCacheBase + path.sep)) {
          try {
            const st = await fs.stat(resolvedCandidate);
            freedBytes = st.size;
          } catch {
            freedBytes = existing?.sizeBytes ?? 0;
          }
          await fs.rm(resolvedCandidate, { force: true }).catch(() => {});
        } else {
          // Never delete ROMs from user's external PC library folders!
          preservedExternalFile = true;
        }
      }

      if (manifest.roms[gameId]) {
        delete manifest.roms[gameId];
        await deps.writeManifest(manifest);
      }

      sendJson(res, 200, { ok: true, freedBytes, preservedExternalFile }, corsHeaders);
      return;
    }

    if (req.method === "POST" && pathname === "/saves/meta") {
      const body = await readJsonBody(req);
      const systemId = typeof body["systemId"] === "string" ? body["systemId"] : "";
      const fileName = typeof body["fileName"] === "string" ? body["fileName"] : "";
      if (!systemId || !fileName) {
        sendJson(res, 400, { ok: false, error: "systemId e fileName obrigatórios." }, corsHeaders);
        return;
      }
      await deps.ensureDirectories();
      const paths = deps.getPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(systemId));
      const savePath = resolveInside(saveDir, sanitizeId(fileName));
      try {
        const st = await fs.stat(savePath);
        if (!st.isFile()) {
          sendJson(res, 200, { ok: true, meta: null }, corsHeaders);
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            meta: {
              fileName: path.basename(savePath),
              path: savePath,
              modifiedTime: st.mtime.toISOString(),
              sizeBytes: st.size,
            },
          },
          corsHeaders,
        );
      } catch {
        sendJson(res, 200, { ok: true, meta: null }, corsHeaders);
      }
      return;
    }

    if (req.method === "POST" && pathname === "/saves/read") {
      const body = await readJsonBody(req);
      const systemId = typeof body["systemId"] === "string" ? body["systemId"] : "";
      const fileName = typeof body["fileName"] === "string" ? body["fileName"] : "";
      if (!systemId || !fileName) {
        sendJson(res, 400, { ok: false, error: "systemId e fileName obrigatórios." }, corsHeaders);
        return;
      }
      await deps.ensureDirectories();
      const paths = deps.getPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(systemId));
      const savePath = resolveInside(saveDir, sanitizeId(fileName));
      try {
        const buf = await fs.readFile(savePath);
        sendJson(
          res,
          200,
          { ok: true, contentBase64: buf.toString("base64"), sizeBytes: buf.byteLength },
          corsHeaders,
        );
      } catch {
        sendJson(res, 404, { ok: false, error: "Save não encontrado no PC." }, corsHeaders);
      }
      return;
    }

    if (req.method === "POST" && pathname === "/saves/write") {
      const body = await readJsonBody(req);
      const systemId = typeof body["systemId"] === "string" ? body["systemId"] : "";
      const fileName = typeof body["fileName"] === "string" ? body["fileName"] : "";
      const contentBase64 = typeof body["contentBase64"] === "string" ? body["contentBase64"] : "";
      const createBak = body["createBak"] === true;
      if (!systemId || !fileName || !contentBase64) {
        sendJson(
          res,
          400,
          { ok: false, error: "systemId, fileName e contentBase64 são obrigatórios." },
          corsHeaders,
        );
        return;
      }
      const bytes = Buffer.from(contentBase64, "base64");
      if (bytes.byteLength > MAX_SAVE_WRITE_BYTES) {
        sendJson(res, 413, { ok: false, error: "Arquivo de save muito grande." }, corsHeaders);
        return;
      }
      await deps.ensureDirectories();
      const paths = deps.getPaths();
      const saveDir = resolveInside(paths.savesDir, sanitizeId(systemId));
      await fs.mkdir(saveDir, { recursive: true });
      const safeName = sanitizeId(fileName);
      const savePath = resolveInside(saveDir, safeName);

      let backupPath: string | null = null;
      if (createBak) {
        try {
          await fs.access(savePath);
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          backupPath = resolveInside(saveDir, `${safeName}.${stamp}.bak`);
          await fs.copyFile(savePath, backupPath);
        } catch {
          // No prior save on PC.
        }
      }

      await fs.writeFile(savePath, bytes);
      const st = await fs.stat(savePath);
      sendJson(
        res,
        200,
        {
          ok: true,
          meta: {
            fileName: safeName,
            path: savePath,
            modifiedTime: st.mtime.toISOString(),
            sizeBytes: st.size,
            backupPath,
          },
        },
        corsHeaders,
      );
      return;
    }

    sendJson(res, 404, { ok: false, error: "Rota não encontrada no agente." }, corsHeaders);
  };

  return {
    handler,
    getPort: () => boundPort,
    setPort: (port) => {
      boundPort = port;
    },
    rotateToken: async () => {
      const { userData } = deps.getPaths();
      pairing = await rotatePairingSecret(userData);
      return pairing.token;
    },
    getActiveJobsCount: () => activeRunners.size,
  };
}

export async function startLocalAgentServer(
  deps: AgentServerDeps,
  ports: readonly number[] = DEFAULT_AGENT_PORTS,
): Promise<{
  server: http.Server;
  port: number;
  controller: LocalAgentController;
  close: () => Promise<void>;
}> {
  await deps.ensureDirectories();
  const { userData } = deps.getPaths();
  const pairing = await loadOrCreatePairingSecret(userData);
  const controller = createLocalAgentController(deps, pairing);

  const server = http.createServer((req, res) => {
    void controller.handler(req, res).catch((err) => {
      const cors = getAgentCorsHeaders(
        req.headers.origin,
        req.headers["access-control-request-private-network"],
        pairing.approvedOrigins,
      );
      if (!res.headersSent) {
        sendJson(
          res,
          500,
          { ok: false, error: err instanceof Error ? err.message : "Erro interno no agente." },
          cors,
        );
      }
    });
  });

  let boundPort = 0;
  let lastError: unknown = null;

  for (const candidate of ports) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          server.off("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        // Bind strictly to loopback 127.0.0.1 (never 0.0.0.0).
        server.listen(candidate, "127.0.0.1");
      });
      const addr = server.address();
      boundPort = typeof addr === "object" && addr ? addr.port : candidate;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!boundPort) {
    throw new Error(
      `Não foi possível iniciar o agente local em 127.0.0.1 (${String(lastError ?? "portas ocupadas")}).`,
    );
  }

  controller.setPort(boundPort);

  return {
    server,
    port: boundPort,
    controller,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
