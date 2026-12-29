import { useCallback, useEffect, useSyncExternalStore } from "react";

import { DEMO_AGENT_MESSAGE, isDemoModeActive } from "@/lib/demo-mode";

import type { DesktopPlatform, EmulatorSpec } from "@/data/emulators";
import type { SerializedControllerProfilePayload } from "@/lib/controller-mapping";
import type { EmulatorConfigFilePatch } from "@/lib/emulator-config";
import { checkEmulatorUpdate } from "@/lib/emulator-updates";
import type { ScannedRawFile } from "@/lib/rom-folder-scan";

export const AGENT_PORTS = [48720, 48721, 48722, 48723, 48724, 48725] as const;
export const AGENT_PAIRING_STORAGE_KEY = "saudades-agent-pairing-v1";
export const AGENT_LAST_PORT_STORAGE_KEY = "saudades-agent-last-port-v1";
export const AGENT_ROM_PLACEHOLDER = "__SAUDADES_ROM_PATH__";
export const AGENT_OFFLINE_ERROR_MESSAGE = "Agente PC não está aberto neste computador";

const MAX_AUTO_FAILURES_BEFORE_PAUSE = 2;
const BASE_BACKOFF_MS = 3_000;
const MAX_BACKOFF_MS = 60_000;

export type AgentJobPhase =
  | "checking-emulator"
  | "downloading-emulator"
  | "downloading-rom"
  | "launching"
  | "running"
  | "exited"
  | "error";

export interface AgentJobSnapshot {
  jobId: string;
  gameId: string;
  systemId: string;
  title: string;
  phase: AgentJobPhase;
  progress: number;
  receivedBytes: number;
  totalBytes: number;
  message: string;
  localPath?: string | undefined;
  exitCode?: number | null | undefined;
  durationMs?: number | undefined;
  error?: string | undefined;
  startedAt: number;
  finishedAt?: number | undefined;
  restartedToJobId?: string | undefined;
  controlsShortcutAt?: number | undefined;
}

export interface AgentStatusSnapshot {
  connected: boolean;
  port: number | null;
  version: string | null;
  platform: string | null;
  paired: boolean;
  emulators: Record<string, { version: string }>;
  allowedFolderCount: number;
  checking: boolean;
  pairing: boolean;
  waking: boolean;
  lastError: string | null;
}

export interface AgentScannedFile extends ScannedRawFile {
  crc32s: string[];
  headerlessCrc32?: string | undefined;
  skippedReason?: "large-file" | "container" | undefined;
}

export interface AgentScanFolderResponse {
  canceled: boolean;
  folderPath?: string | undefined;
  files: AgentScannedFile[];
}

export interface AgentLaunchRequest {
  gameId: string;
  systemId: string;
  title: string;
  emulatorId: string;
  localPath?: string | undefined;
  driveFile?:
    | {
        fileId: string;
        fileName: string;
        accessToken?: string | undefined;
        sizeBytes?: number | undefined;
      }
    | undefined;
  romUrl?: string | undefined;
  args: string[];
  biosDir?: string | undefined;
  saveFolderId?: string | undefined;
  coreOptions?: Record<string, string> | undefined;
  configPatches?: EmulatorConfigFilePatch[] | undefined;
  controllerProfile?: SerializedControllerProfilePayload | undefined;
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

export interface ProbeDesktopAgentOptions {
  timeoutMs?: number | undefined;
  force?: boolean | undefined;
  preferredPortOnly?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export interface UseDesktopAgentOptions {
  autoProbe?: boolean | undefined;
  onDemand?: boolean | undefined;
  allowInTest?: boolean | undefined;
}

interface StoredPairingData {
  token: string;
  port?: number | undefined;
}

const DEFAULT_SNAPSHOT: AgentStatusSnapshot = {
  connected: false,
  port: null,
  version: null,
  platform: null,
  paired: false,
  emulators: {},
  allowedFolderCount: 0,
  checking: false,
  pairing: false,
  waking: false,
  lastError: null,
};

let currentSnapshot: AgentStatusSnapshot = DEFAULT_SNAPSHOT;
const listeners = new Set<() => void>();
let inFlightProbe: Promise<AgentStatusSnapshot> | null = null;
let consecutiveAutoFailures = 0;
let nextAllowedAutoProbeAt = 0;
let autoProbePausedUntilManual = false;

function emitSnapshot(patch: Partial<AgentStatusSnapshot>) {
  currentSnapshot = { ...currentSnapshot, ...patch };
  for (const cb of listeners) cb();
}

function subscribeSnapshot(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): AgentStatusSnapshot {
  return currentSnapshot;
}

export function resetAgentClientStateForTests() {
  inFlightProbe = null;
  consecutiveAutoFailures = 0;
  nextAllowedAutoProbeAt = 0;
  autoProbePausedUntilManual = false;
  currentSnapshot = DEFAULT_SNAPSHOT;
  for (const cb of listeners) cb();
}

export function getAgentProbeBackoffStateForTests() {
  return {
    consecutiveAutoFailures,
    nextAllowedAutoProbeAt,
    autoProbePausedUntilManual,
  };
}

export function loadStoredAgentPairing(): StoredPairingData | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AGENT_PAIRING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPairingData>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return {
      token: parsed.token,
      port: typeof parsed.port === "number" ? parsed.port : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStoredAgentPairing(data: StoredPairingData): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AGENT_PAIRING_STORAGE_KEY, JSON.stringify(data));
    if (typeof data.port === "number" && data.port > 0) {
      saveLastAgentPort(data.port);
    }
  } catch {
    // Ignore storage quota issues.
  }
}

export function clearStoredAgentPairing(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(AGENT_PAIRING_STORAGE_KEY);
  } catch {
    // Ignore storage issues.
  }
}

export function loadLastAgentPort(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AGENT_LAST_PORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLastAgentPort(port: number): void {
  if (typeof window === "undefined" || !Number.isInteger(port) || port <= 0) return;
  try {
    window.localStorage.setItem(AGENT_LAST_PORT_STORAGE_KEY, String(port));
  } catch {
    // Ignore storage quota issues.
  }
}

function createTimeoutController(timeoutMs: number, externalSignal?: AbortSignal) {
  if (typeof AbortController === "undefined") {
    return {
      signal: externalSignal,
      didTimeout: () => false,
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("Agent request timeout"));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
    },
  };
}

function isConnectionOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") return true;
    const msg = err.message.toLowerCase();
    return (
      msg.includes("failed to fetch") ||
      msg.includes("networkerror") ||
      msg.includes("network error") ||
      msg.includes("econnrefused") ||
      msg.includes("err_connection_refused") ||
      msg.includes("fetch failed") ||
      msg.includes("timeout") ||
      msg.includes("aborted") ||
      msg.includes("não está ativo") ||
      msg.includes("não está aberto")
    );
  }
  return false;
}

export function normalizeAgentErrorMessage(err: unknown, fallback: string): string {
  if (isConnectionOrTimeoutError(err)) {
    return AGENT_OFFLINE_ERROR_MESSAGE;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

function markDisconnectedFromTransportError(err: unknown): void {
  if (!isConnectionOrTimeoutError(err)) return;
  emitSnapshot({
    connected: false,
    port: null,
    version: null,
    platform: null,
    paired: false,
    emulators: {},
    allowedFolderCount: 0,
    checking: false,
    lastError: AGENT_OFFLINE_ERROR_MESSAGE,
  });
}

function getAgentHeaders(token?: string | null, withJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (withJson) headers["Content-Type"] = "application/json";
  if (token) headers["X-Saudades-Agent-Token"] = token;
  return headers;
}

async function fetchStatusOnPort(
  port: number,
  token: string | undefined,
  timeoutMs = 700,
  externalSignal?: AbortSignal,
): Promise<{
  port: number;
  version: string;
  platform: string;
  paired: boolean;
  emulators: Record<string, { version: string }>;
  allowedFolderCount: number;
} | null> {
  const ctl = createTimeoutController(timeoutMs, externalSignal);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, {
      method: "GET",
      headers: getAgentHeaders(token),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      service?: string;
      version?: string;
      port?: number;
      platform?: string;
      paired?: boolean;
      emulators?: Record<string, { version: string }>;
      allowedFolderCount?: number;
    };
    if (!data?.ok || data.service !== "saudades-agent") return null;
    return {
      port: typeof data.port === "number" && data.port > 0 ? data.port : port,
      version: data.version ?? "1.0.0",
      platform: data.platform ?? "desktop",
      paired: data.paired === true,
      emulators: data.emulators ?? {},
      allowedFolderCount: typeof data.allowedFolderCount === "number" ? data.allowedFolderCount : 0,
    };
  } catch {
    return null;
  } finally {
    ctl.cleanup();
  }
}

export async function probeDesktopAgent(
  options?: ProbeDesktopAgentOptions,
): Promise<AgentStatusSnapshot> {
  if (isDemoModeActive()) {
    emitSnapshot({
      connected: false,
      paired: false,
      checking: false,
      lastError: options?.force ? DEMO_AGENT_MESSAGE : null,
    });
    return currentSnapshot;
  }
  if (inFlightProbe) return inFlightProbe;
  if (typeof fetch !== "function") return currentSnapshot;

  const force = options?.force === true;
  if (!force) {
    if (autoProbePausedUntilManual || Date.now() < nextAllowedAutoProbeAt) {
      return currentSnapshot;
    }
  } else {
    autoProbePausedUntilManual = false;
    nextAllowedAutoProbeAt = 0;
  }

  inFlightProbe = (async () => {
    emitSnapshot({ checking: true, lastError: null });
    const stored = loadStoredAgentPairing();
    const lastPort = loadLastAgentPort();
    const rememberedPort = stored?.port ?? currentSnapshot.port ?? lastPort ?? null;

    const candidatePorts: number[] = [];
    if (options?.preferredPortOnly) {
      candidatePorts.push(rememberedPort ?? AGENT_PORTS[0]);
    } else {
      if (rememberedPort && !candidatePorts.includes(rememberedPort)) {
        candidatePorts.push(rememberedPort);
      }
      if (currentSnapshot.port && !candidatePorts.includes(currentSnapshot.port)) {
        candidatePorts.push(currentSnapshot.port);
      }
      for (const p of AGENT_PORTS) {
        if (!candidatePorts.includes(p)) candidatePorts.push(p);
      }
    }

    const timeoutMs = options?.timeoutMs ?? 700;
    for (const port of candidatePorts) {
      if (options?.signal?.aborted) break;
      const hit = await fetchStatusOnPort(port, stored?.token, timeoutMs, options?.signal);
      if (hit) {
        consecutiveAutoFailures = 0;
        nextAllowedAutoProbeAt = 0;
        autoProbePausedUntilManual = false;
        saveLastAgentPort(hit.port);
        if (stored?.token && hit.paired && stored.port !== hit.port) {
          saveStoredAgentPairing({ token: stored.token, port: hit.port });
        }
        emitSnapshot({
          connected: true,
          port: hit.port,
          version: hit.version,
          platform: hit.platform,
          paired: hit.paired,
          emulators: hit.emulators,
          allowedFolderCount: hit.allowedFolderCount,
          checking: false,
          lastError: null,
        });
        return currentSnapshot;
      }
    }

    if (!options?.signal?.aborted) {
      consecutiveAutoFailures += 1;
      const backoffMs = Math.min(
        MAX_BACKOFF_MS,
        BASE_BACKOFF_MS * 2 ** Math.max(0, consecutiveAutoFailures - 1),
      );
      nextAllowedAutoProbeAt = Date.now() + backoffMs;
      if (consecutiveAutoFailures >= MAX_AUTO_FAILURES_BEFORE_PAUSE) {
        autoProbePausedUntilManual = true;
      }
    }

    emitSnapshot({
      connected: false,
      port: null,
      version: null,
      platform: null,
      paired: false,
      emulators: {},
      allowedFolderCount: 0,
      checking: false,
    });
    return currentSnapshot;
  })();

  try {
    return await inFlightProbe;
  } finally {
    inFlightProbe = null;
  }
}

export async function pairDesktopAgent(): Promise<{ paired: boolean; error?: string }> {
  emitSnapshot({ pairing: true, lastError: null });
  try {
    const snap = currentSnapshot.connected
      ? currentSnapshot
      : await probeDesktopAgent({ force: true });
    if (!snap.connected || !snap.port) {
      const err = "SAUDADES Desktop não encontrado rodando neste computador.";
      emitSnapshot({ pairing: false, lastError: err });
      return { paired: false, error: err };
    }

    const ctl = createTimeoutController(15_000);
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${snap.port}/pair`, {
        method: "POST",
        headers: getAgentHeaders(undefined, true),
        body: JSON.stringify({ client: "saudades-web" }),
        ...(ctl.signal ? { signal: ctl.signal } : {}),
      });
    } finally {
      ctl.cleanup();
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      paired?: boolean;
      pairingToken?: string;
      error?: string;
    };

    if (!res.ok || !data.paired || !data.pairingToken) {
      const err = data.error ?? "Pareamento recusado ou cancelado no PC.";
      emitSnapshot({ pairing: false, paired: false, lastError: err });
      return { paired: false, error: err };
    }

    saveStoredAgentPairing({ token: data.pairingToken, port: snap.port });
    await probeDesktopAgent({ force: true, preferredPortOnly: true });
    emitSnapshot({ pairing: false, paired: true, lastError: null });
    return { paired: true };
  } catch (err) {
    const msg = normalizeAgentErrorMessage(err, "Erro ao parear com o SAUDADES Desktop.");
    emitSnapshot({ pairing: false, lastError: msg });
    return { paired: false, error: msg };
  }
}

export async function unpairDesktopAgent(): Promise<void> {
  const stored = loadStoredAgentPairing();
  if (currentSnapshot.connected && currentSnapshot.port && stored?.token) {
    const ctl = createTimeoutController(2_500);
    try {
      await fetch(`http://127.0.0.1:${currentSnapshot.port}/unpair`, {
        method: "POST",
        headers: getAgentHeaders(stored.token, true),
        body: JSON.stringify({}),
        ...(ctl.signal ? { signal: ctl.signal } : {}),
      });
    } catch {
      // Clear local token even if server already exited.
    } finally {
      ctl.cleanup();
    }
  }
  clearStoredAgentPairing();
  emitSnapshot({ paired: false });
  if (currentSnapshot.connected) {
    await probeDesktopAgent({ force: true, preferredPortOnly: true });
  }
}

export function triggerProtocolSchemeUrl(protocolUrl = "saudades://open"): void {
  if (typeof document === "undefined") return;
  const link = document.createElement("a");
  link.href = protocolUrl;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function wakeDesktopAgentAndWait(options?: {
  protocolUrl?: string | undefined;
  timeoutMs?: number | undefined;
  pollIntervalMs?: number | undefined;
  dispatchProtocol?: ((url: string) => void) | undefined;
  signal?: AbortSignal | undefined;
}): Promise<AgentStatusSnapshot> {
  const protocolUrl = options?.protocolUrl ?? "saudades://open";
  const timeoutMs = options?.timeoutMs ?? 15000;
  const pollIntervalMs = options?.pollIntervalMs ?? 850;
  const dispatch = options?.dispatchProtocol ?? triggerProtocolSchemeUrl;

  emitSnapshot({ waking: true, lastError: null });
  dispatch(protocolUrl);

  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() <= deadline) {
      if (options?.signal?.aborted) break;
      const snap = await probeDesktopAgent({
        timeoutMs: 650,
        force: true,
        signal: options?.signal,
      });
      if (snap.connected) {
        emitSnapshot({ waking: false });
        return snap;
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    emitSnapshot({
      waking: false,
      lastError:
        "Não foi possível detectar o SAUDADES Desktop ativo. Abra o app instalado neste PC e tente novamente.",
    });
    return currentSnapshot;
  } catch {
    emitSnapshot({ waking: false });
    return currentSnapshot;
  }
}

async function requirePairedAgentPort(options?: {
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
}): Promise<{ port: number; token: string }> {
  const stored = loadStoredAgentPairing();
  if (!stored?.token) {
    throw new Error("Navegador ainda não pareado com este PC. Clique em 'Parear PC'.");
  }
  const snap = currentSnapshot.connected
    ? currentSnapshot
    : await probeDesktopAgent({
        force: true,
        preferredPortOnly: Boolean(stored.port || loadLastAgentPort()),
        timeoutMs: options?.timeoutMs ?? 900,
        signal: options?.signal,
      });
  if (!snap.connected || !snap.port) {
    throw new Error(AGENT_OFFLINE_ERROR_MESSAGE);
  }
  if (!snap.paired) {
    throw new Error("Navegador ainda não pareado com este PC. Clique em 'Parear PC'.");
  }
  return { port: snap.port, token: stored.token };
}

export async function scanFolderViaAgent(req: {
  systemId?: string | undefined;
  extensions: string[];
  folderPath?: string | undefined;
}): Promise<AgentScanFolderResponse> {
  const { port, token } = await requirePairedAgentPort();
  const timeoutMs = req.folderPath ? 30_000 : 120_000;
  const ctl = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/scan-folder`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      canceled?: boolean;
      folderPath?: string;
      files?: AgentScannedFile[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error ?? "Falha ao escanear pasta no PC.");
    }
    await probeDesktopAgent({ force: true, preferredPortOnly: true });
    return {
      canceled: data.canceled === true,
      folderPath: data.folderPath,
      files: data.files ?? [],
    };
  } catch (err) {
    markDisconnectedFromTransportError(err);
    throw new Error(normalizeAgentErrorMessage(err, "Falha ao escanear pasta no PC."));
  } finally {
    ctl.cleanup();
  }
}

export async function launchViaAgent(
  req: AgentLaunchRequest,
  options?: { signal?: AbortSignal | undefined; timeoutMs?: number | undefined },
): Promise<{ jobId: string }> {
  const { port, token } = await requirePairedAgentPort({
    signal: options?.signal,
    timeoutMs: 1_500,
  });
  const ctl = createTimeoutController(options?.timeoutMs ?? 3_500, options?.signal);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/launch`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      jobId?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.jobId) {
      throw new Error(data.error ?? "Falha ao iniciar execução no PC Agent.");
    }
    return { jobId: data.jobId };
  } catch (err) {
    markDisconnectedFromTransportError(err);
    throw new Error(normalizeAgentErrorMessage(err, "Falha ao iniciar execução no PC Agent."));
  } finally {
    ctl.cleanup();
  }
}

export async function getAgentJobStatus(
  jobId: string,
  options?: { signal?: AbortSignal | undefined; timeoutMs?: number | undefined },
): Promise<AgentJobSnapshot> {
  const { port, token } = await requirePairedAgentPort({
    signal: options?.signal,
    timeoutMs: 1_500,
  });
  const ctl = createTimeoutController(options?.timeoutMs ?? 3_000, options?.signal);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/jobs/${encodeURIComponent(jobId)}`, {
      method: "GET",
      headers: getAgentHeaders(token),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      job?: AgentJobSnapshot;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.job) {
      throw new Error(data.error ?? "Não foi possível consultar o progresso no PC.");
    }
    return data.job;
  } catch (err) {
    markDisconnectedFromTransportError(err);
    throw new Error(
      normalizeAgentErrorMessage(err, "Não foi possível consultar o progresso no PC."),
    );
  } finally {
    ctl.cleanup();
  }
}

export async function stopAgentJob(jobId: string): Promise<void> {
  const { port, token } = await requirePairedAgentPort();
  const ctl = createTimeoutController(2_500);
  try {
    await fetch(`http://127.0.0.1:${port}/jobs/${encodeURIComponent(jobId)}/stop`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify({}),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
  } catch {
    // Ignore stop transport failures if agent already closed.
  } finally {
    ctl.cleanup();
  }
}

export async function updateAgentSessionControls(req: {
  jobId?: string | undefined;
  emulatorId: string;
  configPatches: EmulatorConfigFilePatch[];
  controllerProfile?: SerializedControllerProfilePayload | undefined;
  restartEmulator?: boolean | undefined;
  focusAfter?: boolean | undefined;
}): Promise<{
  ok: boolean;
  syncedFiles: string[];
  restarted: boolean;
  newJobId?: string | undefined;
}> {
  const { port, token } = await requirePairedAgentPort();
  const ctl = createTimeoutController(4_000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/session/update-controls`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      syncedFiles?: string[];
      restarted?: boolean;
      newJobId?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error ?? "Falha ao atualizar controles no PC Agent.");
    }
    return {
      ok: true,
      syncedFiles: data.syncedFiles ?? [],
      restarted: data.restarted === true,
      newJobId: data.newJobId,
    };
  } catch (err) {
    markDisconnectedFromTransportError(err);
    throw new Error(normalizeAgentErrorMessage(err, "Falha ao atualizar controles no PC Agent."));
  } finally {
    ctl.cleanup();
  }
}

export async function focusAgentEmulator(req?: {
  jobId?: string | undefined;
  emulatorId?: string | undefined;
}): Promise<{ ok: boolean; focused: boolean }> {
  const { port, token } = await requirePairedAgentPort();
  const ctl = createTimeoutController(3_000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/session/focus-emulator`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req ?? {}),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      focused?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error ?? "Não foi possível focar o emulador no PC.");
    }
    return {
      ok: true,
      focused: data.focused === true,
    };
  } catch (err) {
    markDisconnectedFromTransportError(err);
    throw new Error(normalizeAgentErrorMessage(err, "Não foi possível focar o emulador no PC."));
  } finally {
    ctl.cleanup();
  }
}

export async function removeAgentCachedRom(req: {
  gameId: string;
  localPath?: string | undefined;
}): Promise<{ freedBytes: number; preservedExternalFile: boolean }> {
  const { port, token } = await requirePairedAgentPort();
  const ctl = createTimeoutController(4_000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/cache/remove`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      freedBytes?: number;
      preservedExternalFile?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error ?? "Falha ao remover cópia do cache do PC.");
    }
    return {
      freedBytes: data.freedBytes ?? 0,
      preservedExternalFile: data.preservedExternalFile === true,
    };
  } finally {
    ctl.cleanup();
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function getAgentSaveMeta(req: {
  systemId: string;
  fileName: string;
}): Promise<{ fileName: string; path: string; modifiedTime: string; sizeBytes: number } | null> {
  const { port, token } = await requirePairedAgentPort({ timeoutMs: 900 });
  const ctl = createTimeoutController(2_500);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/saves/meta`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      meta?: { fileName: string; path: string; modifiedTime: string; sizeBytes: number } | null;
    };
    return data.ok ? (data.meta ?? null) : null;
  } finally {
    ctl.cleanup();
  }
}

export async function readAgentSaveBytes(req: {
  systemId: string;
  fileName: string;
}): Promise<Uint8Array | null> {
  const { port, token } = await requirePairedAgentPort({ timeoutMs: 900 });
  const ctl = createTimeoutController(4_000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/saves/read`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify(req),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      contentBase64?: string;
    };
    if (!data.ok || typeof data.contentBase64 !== "string") return null;
    return base64ToUint8(data.contentBase64);
  } finally {
    ctl.cleanup();
  }
}

export async function writeAgentSaveBytes(req: {
  systemId: string;
  fileName: string;
  bytes: Uint8Array;
  createBak?: boolean | undefined;
}): Promise<{ fileName: string; path: string; modifiedTime: string; sizeBytes: number } | null> {
  const { port, token } = await requirePairedAgentPort({ timeoutMs: 900 });
  const ctl = createTimeoutController(4_000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/saves/write`, {
      method: "POST",
      headers: getAgentHeaders(token, true),
      body: JSON.stringify({
        systemId: req.systemId,
        fileName: req.fileName,
        contentBase64: uint8ToBase64(req.bytes),
        createBak: req.createBak,
      }),
      ...(ctl.signal ? { signal: ctl.signal } : {}),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      meta?: { fileName: string; path: string; modifiedTime: string; sizeBytes: number };
    };
    return data.ok ? (data.meta ?? null) : null;
  } finally {
    ctl.cleanup();
  }
}

export async function resolveAgentEmulatorInstallSpec(
  spec: EmulatorSpec,
  platform?: string | null,
): Promise<AgentLaunchRequest["emulatorInstallReq"]> {
  const plat: DesktopPlatform =
    platform === "linux" || platform === "darwin" || platform === "win32" ? platform : "win32";
  try {
    const release = await checkEmulatorUpdate(spec, null, plat);
    if (!release.downloadUrl || !release.latestVersion) return undefined;
    return {
      emulatorId: spec.id,
      version: release.latestVersion,
      downloadUrl: release.downloadUrl,
      preserveSubdirs: spec.preserveSubdirs,
      executableHints: spec.executableHints[plat] ?? spec.executableHints.win32 ?? [],
    };
  } catch {
    return undefined;
  }
}

export function useDesktopAgent(options: boolean | UseDesktopAgentOptions = true) {
  const autoProbe = typeof options === "boolean" ? options : (options.autoProbe ?? true);
  const onDemand = typeof options === "object" ? options.onDemand === true : false;
  const allowInTest = typeof options === "object" ? options.allowInTest === true : false;
  const snapshot = useSyncExternalStore(subscribeSnapshot, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!autoProbe && !onDemand) return;
    if (typeof window === "undefined") return;
    if (window.nexoDesktop?.isElectron) return;
    const isTestEnv =
      typeof import.meta !== "undefined" &&
      (import.meta as { env?: { MODE?: string } }).env?.MODE === "test";
    if (isTestEnv && !allowInTest) return;

    if (isDemoModeActive()) return;
    if (onDemand) {
      // Explicit on-demand check (e.g. PC Agent modal or Desktop-Required dialog opened)
      void probeDesktopAgent({ force: true, preferredPortOnly: false });
      return;
    }

    // Background auto-probe ONLY runs if the user has paired a PC Agent previously,
    // and only tests the remembered port with exponential backoff/pause on offline.
    const storedPairing = loadStoredAgentPairing();
    if (!storedPairing) return;
    void probeDesktopAgent({ preferredPortOnly: true });
  }, [allowInTest, autoProbe, onDemand]);

  const refresh = useCallback(
    (probeOpts?: ProbeDesktopAgentOptions) =>
      probeDesktopAgent({
        ...probeOpts,
        force: probeOpts?.force ?? true,
      }),
    [],
  );
  const pair = useCallback(() => pairDesktopAgent(), []);
  const unpair = useCallback(() => unpairDesktopAgent(), []);
  const wakeAndWait = useCallback(
    (protocolUrl?: string) => wakeDesktopAgentAndWait({ protocolUrl }),
    [],
  );

  return {
    ...snapshot,
    readyToExecute: snapshot.connected && snapshot.paired,
    refresh,
    pair,
    unpair,
    wakeAndWait,
    scanFolder: scanFolderViaAgent,
    removeCachedRom: removeAgentCachedRom,
  };
}
