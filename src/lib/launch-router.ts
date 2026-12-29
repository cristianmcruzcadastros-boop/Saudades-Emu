import { getWebCoreSpec, type WebCoreLoadProfile } from "@/data/web-cores";
import { isPcFilesystemPath, type Game } from "@/lib/library-core";

export type ExecutionPreferenceMode = "auto" | "prefer-browser" | "prefer-pc";

export const LARGE_BROWSER_ROM_BYTES = 100 * 1024 * 1024;
export const LOW_FPS_THRESHOLD = 48;
export const FPS_HISTORY_STORAGE_KEY = "saudades-web-fps-history-v1";

export interface SystemFpsSample {
  avgFps: number;
  samples: number;
  updatedAt: string;
}

export interface LaunchRoutingInput {
  game: Pick<
    Game,
    | "id"
    | "systemId"
    | "fileSize"
    | "romSizeBytes"
    | "localRomPath"
    | "romPath"
    | "driveFileId"
    | "romUrl"
  >;
  executionMode: ExecutionPreferenceMode;
  agentConnected: boolean;
  isElectron?: boolean | undefined;
  overrideTarget?: "browser" | "pc" | undefined;
  measuredSystemFps?: number | null | undefined;
  hasBrowserCache?: boolean | undefined;
  hardwareThreads?: number | null | undefined;
  deviceMemoryGb?: number | null | undefined;
}

export interface LaunchRoutingDecision {
  target: "browser" | "pc";
  requiresAgentDialog: boolean;
  loadProfile: WebCoreLoadProfile;
  reasonLabel: string;
  shortBadge: "Rodará no Navegador" | "Rodará no PC";
  lowPerformanceWarning: string | null;
  canOverride: boolean;
  fileSizeBytes: number;
  hasPcLocalOnlyPath: boolean;
}

export function normalizeExecutionMode(
  mode: unknown,
  legacyPreferPcAgent?: boolean,
): ExecutionPreferenceMode {
  if (mode === "auto" || mode === "prefer-browser" || mode === "prefer-pc") {
    return mode;
  }
  return legacyPreferPcAgent ? "prefer-pc" : "auto";
}

export function readBrowserHardwareProfile(): {
  hardwareThreads: number | null;
  deviceMemoryGb: number | null;
} {
  if (typeof navigator === "undefined") {
    return { hardwareThreads: null, deviceMemoryGb: null };
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const threads =
    typeof nav.hardwareConcurrency === "number" && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;
  const mem =
    typeof nav.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  return { hardwareThreads: threads, deviceMemoryGb: mem };
}

export function loadFpsHistoryMap(): Record<string, SystemFpsSample> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(FPS_HISTORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, SystemFpsSample>;
  } catch {
    return {};
  }
}

export function readSystemFpsAverage(systemId: string): number | null {
  const map = loadFpsHistoryMap();
  const entry = map[systemId];
  if (!entry || typeof entry.avgFps !== "number" || !Number.isFinite(entry.avgFps)) {
    return null;
  }
  return entry.avgFps;
}

export function recordSystemFpsSample(systemId: string, fps: number): SystemFpsSample | null {
  if (!systemId || !Number.isFinite(fps) || fps <= 0) return null;
  const clamped = Math.round(Math.min(120, Math.max(5, fps)) * 10) / 10;
  const map = loadFpsHistoryMap();
  const prev = map[systemId];
  // Exponential moving average emphasizing recent measurements cleanly
  const avgFps = prev ? Math.round((prev.avgFps * 0.4 + clamped * 0.6) * 10) / 10 : clamped;
  const next: SystemFpsSample = {
    avgFps,
    samples: (prev?.samples ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  map[systemId] = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FPS_HISTORY_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage quota issues.
    }
  }
  return next;
}

export function clearSystemFpsHistory(systemId?: string): void {
  if (typeof window === "undefined") return;
  try {
    if (!systemId) {
      window.localStorage.removeItem(FPS_HISTORY_STORAGE_KEY);
      return;
    }
    const map = loadFpsHistoryMap();
    delete map[systemId];
    window.localStorage.setItem(FPS_HISTORY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage issues.
  }
}

export function decideLaunchRoute(input: LaunchRoutingInput): LaunchRoutingDecision {
  const spec = getWebCoreSpec(input.game.systemId);
  const loadProfile = spec.loadProfile;
  const localCandidate = input.game.localRomPath ?? input.game.romPath;
  const hasPcPath = isPcFilesystemPath(localCandidate);
  const hasBrowserCache =
    input.hasBrowserCache !== undefined
      ? input.hasBrowserCache
      : Boolean(localCandidate) && !hasPcPath;
  const hasPcLocalOnlyPath = hasPcPath && !hasBrowserCache;
  const hasRemoteOrBrowserFallback =
    hasBrowserCache || Boolean(input.game.driveFileId) || Boolean(input.game.romUrl);
  const fileSizeBytes = input.game.fileSize ?? input.game.romSizeBytes ?? 0;
  const isLargeFile = fileSizeBytes > LARGE_BROWSER_ROM_BYTES;

  const measuredFps =
    typeof input.measuredSystemFps === "number" &&
    Number.isFinite(input.measuredSystemFps) &&
    input.measuredSystemFps > 0
      ? input.measuredSystemFps
      : null;
  const hasLowFpsHistory = measuredFps !== null && measuredFps < LOW_FPS_THRESHOLD;

  const weakHardware =
    (typeof input.hardwareThreads === "number" &&
      input.hardwareThreads > 0 &&
      input.hardwareThreads <= 4) ||
    (typeof input.deviceMemoryGb === "number" &&
      input.deviceMemoryGb > 0 &&
      input.deviceMemoryGb <= 4);

  if (input.isElectron) {
    return {
      target: "pc",
      requiresAgentDialog: false,
      loadProfile,
      reasonLabel: "App Desktop · Execução nativa",
      shortBadge: "Rodará no PC",
      lowPerformanceWarning: null,
      canOverride: false,
      fileSizeBytes,
      hasPcLocalOnlyPath,
    };
  }

  if (loadProfile === "desktop-only") {
    return {
      target: "pc",
      requiresAgentDialog: !input.agentConnected,
      loadProfile,
      reasonLabel: input.agentConnected
        ? "Agente PC · Console exclusivo de desktop"
        : "App Desktop · Requer execução nativa no PC",
      shortBadge: "Rodará no PC",
      lowPerformanceWarning: null,
      canOverride: false,
      fileSizeBytes,
      hasPcLocalOnlyPath,
    };
  }

  const canRunInBrowser = !(hasPcLocalOnlyPath && !hasRemoteOrBrowserFallback);
  const canOverride = canRunInBrowser;

  const buildBrowserPerformanceWarning = (): string | null => {
    if (input.agentConnected) return null;
    if (hasLowFpsHistory && measuredFps !== null) {
      return `Desempenho reduzido detectado (${Math.round(measuredFps)} FPS) neste console no navegador — conecte o Agente PC para 60 FPS estáveis.`;
    }
    if (weakHardware && loadProfile === "heavy-browser") {
      return "Hardware limitado para este console no navegador — conecte o Agente PC para máxima fluidez.";
    }
    return null;
  };

  let target: "browser" | "pc" = "browser";
  let reasonLabel = "Navegador · Instantâneo e leve";
  let requiresAgentDialog = false;

  if (input.overrideTarget === "pc") {
    target = "pc";
    requiresAgentDialog = !input.agentConnected;
    reasonLabel = input.agentConnected
      ? "Agente PC · Escolha manual neste jogo"
      : "Agente PC · Conecte este computador";
  } else if (input.overrideTarget === "browser" && canRunInBrowser) {
    target = "browser";
    requiresAgentDialog = false;
    reasonLabel = "Navegador · Escolha manual neste jogo";
  } else if (!canRunInBrowser) {
    target = "pc";
    requiresAgentDialog = !input.agentConnected;
    reasonLabel = input.agentConnected
      ? "Agente PC · Arquivo em pasta local do PC"
      : "Pasta do PC · Conecte o Agente PC";
  } else if (input.executionMode === "prefer-pc") {
    if (input.agentConnected) {
      target = "pc";
      requiresAgentDialog = false;
      reasonLabel = "Agente PC · Preferência pelo emulador do PC";
    } else {
      target = "browser";
      requiresAgentDialog = false;
      reasonLabel = "Navegador · Agente PC desconectado";
    }
  } else if (input.executionMode === "prefer-browser") {
    target = "browser";
    requiresAgentDialog = false;
    reasonLabel = "Navegador · Preferência pelo player integrado";
  } else {
    // executionMode === "auto"
    if (input.agentConnected) {
      if (loadProfile === "heavy-browser") {
        target = "pc";
        reasonLabel = "Agente PC · Melhor desempenho 3D";
      } else if (hasPcLocalOnlyPath) {
        target = "pc";
        reasonLabel = "Agente PC · Arquivo na pasta do PC sem cópia";
      } else if (isLargeFile) {
        target = "pc";
        reasonLabel = "Agente PC · Arquivo grande (> 100 MB)";
      } else if (hasLowFpsHistory) {
        target = "pc";
        reasonLabel = "Agente PC · FPS histórico abaixo de 48 no navegador";
      } else {
        target = "browser";
        reasonLabel = "Navegador · Instantâneo e leve";
      }
    } else {
      target = "browser";
      reasonLabel =
        loadProfile === "heavy-browser"
          ? "Navegador · WebAssembly (Agente PC offline)"
          : "Navegador · Instantâneo e leve";
    }
  }

  return {
    target,
    requiresAgentDialog,
    loadProfile,
    reasonLabel,
    shortBadge: target === "pc" ? "Rodará no PC" : "Rodará no Navegador",
    lowPerformanceWarning: target === "browser" ? buildBrowserPerformanceWarning() : null,
    canOverride,
    fileSizeBytes,
    hasPcLocalOnlyPath,
  };
}
