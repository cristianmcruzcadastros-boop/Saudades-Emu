import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { EMULATORS, getEmulatorById, type EmulatorId } from "@/data/emulators";
import {
  getDesktopBridge,
  type CacheStats,
  type DesktopPaths,
  type DownloadProgressEvent,
  type EmulatorsManifest,
} from "@/lib/desktop-bridge";
import {
  checkAllEmulatorUpdates,
  checkEmulatorUpdate,
  detectHostPlatform,
  type EmulatorUpdateInfo,
} from "@/lib/emulator-updates";
import { usePreferences } from "@/lib/preferences";

interface EmulatorManagerValue {
  isElectron: boolean;
  paths: DesktopPaths | null;
  manifest: EmulatorsManifest;
  cacheStats: CacheStats;
  updates: Partial<Record<EmulatorId, EmulatorUpdateInfo>>;
  activeDownloads: Partial<Record<string, DownloadProgressEvent>>;
  checkingUpdates: boolean;
  lastCheckedAt: string | null;
  rateLimitRemaining: number | null;
  updatableCount: number;
  refreshState: () => Promise<void>;
  checkForUpdates: (force?: boolean) => Promise<void>;
  installOrUpdate: (emulatorId: EmulatorId) => Promise<boolean>;
  removeEmulator: (emulatorId: EmulatorId) => Promise<void>;
  clearGameCache: () => Promise<number>;
  pruneToLimit: (limitGb: number | null) => Promise<number>;
}

const EmulatorManagerContext = createContext<EmulatorManagerValue | null>(null);

const EMPTY_STATS: CacheStats = {
  emulatorsBytes: 0,
  romsBytes: 0,
  biosBytes: 0,
  totalBytes: 0,
  emulatorCount: 0,
  romCount: 0,
};

export function EmulatorManagerProvider({ children }: { children: ReactNode }) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { settings } = usePreferences();

  const [paths, setPaths] = useState<DesktopPaths | null>(null);
  const [manifest, setManifest] = useState<EmulatorsManifest>({
    version: 1,
    emulators: {},
    roms: {},
  });
  const [cacheStats, setCacheStats] = useState<CacheStats>(EMPTY_STATS);
  const [updates, setUpdates] = useState<Partial<Record<EmulatorId, EmulatorUpdateInfo>>>({});
  const [activeDownloads, setActiveDownloads] = useState<
    Partial<Record<string, DownloadProgressEvent>>
  >({});
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [rateLimitRemaining, setRateLimitRemaining] = useState<number | null>(null);
  const notifiedUpdatesRef = useRef(false);

  const refreshState = useCallback(async () => {
    const [nextPaths, nextManifest, nextStats] = await Promise.all([
      bridge.getPaths(),
      bridge.getManifest(),
      bridge.getCacheStats(),
    ]);
    setPaths(nextPaths);
    setManifest(nextManifest);
    setCacheStats(nextStats);
    return;
  }, [bridge]);

  const runUpdateCheck = useCallback(
    async (currentManifest: EmulatorsManifest, force = false) => {
      setCheckingUpdates(true);
      try {
        const installedVersions: Partial<Record<EmulatorId, string>> = {};
        for (const emu of EMULATORS) {
          const rec = currentManifest.emulators[emu.id];
          if (rec?.version) installedVersions[emu.id] = rec.version;
        }
        const { results, rateLimitRemaining: rem } = await checkAllEmulatorUpdates(
          installedVersions,
          bridge.platform,
          { force },
        );
        setUpdates(results);
        setRateLimitRemaining(rem);
        setLastCheckedAt(new Date().toISOString());

        const available = Object.values(results).filter((u) => u.status === "update-available");
        if (available.length > 0 && !notifiedUpdatesRef.current) {
          notifiedUpdatesRef.current = true;
          const names = available
            .map((u) => getEmulatorById(u.emulatorId)?.name ?? u.emulatorId)
            .slice(0, 2)
            .join(", ");
          toast(
            available.length === 1
              ? `Atualização disponível: ${names}`
              : `${available.length} atualizações de emuladores disponíveis`,
            {
              description: "Abra Configurações → Emuladores para atualizar com 1 clique.",
            },
          );
        }
      } finally {
        setCheckingUpdates(false);
      }
    },
    [bridge.platform],
  );

  // Initial load + automatic update check (respecting 6h local cache)
  useEffect(() => {
    let active = true;
    (async () => {
      const [nextPaths, nextManifest, nextStats] = await Promise.all([
        bridge.getPaths(),
        bridge.getManifest(),
        bridge.getCacheStats(),
      ]);
      if (!active) return;
      setPaths(nextPaths);
      setManifest(nextManifest);
      setCacheStats(nextStats);
      await runUpdateCheck(nextManifest, false);
    })();
    return () => {
      active = false;
    };
  }, [bridge, runUpdateCheck]);

  // Listen to real-time download progress events
  useEffect(() => {
    return bridge.onDownloadProgress((ev) => {
      setActiveDownloads((prev) => {
        if (ev.phase === "done" || ev.phase === "error") {
          const copy = { ...prev };
          delete copy[ev.targetId];
          return copy;
        }
        return { ...prev, [ev.targetId]: ev };
      });
    });
  }, [bridge]);

  const checkForUpdates = useCallback(
    async (force = true) => {
      const freshManifest = await bridge.getManifest();
      setManifest(freshManifest);
      await runUpdateCheck(freshManifest, force);
    },
    [bridge, runUpdateCheck],
  );

  const installOrUpdate = useCallback(
    async (emulatorId: EmulatorId) => {
      const spec = getEmulatorById(emulatorId);
      if (!spec) return false;

      let info = updates[emulatorId];
      if (!info || !info.latestVersion) {
        const installedVer = manifest.emulators[emulatorId]?.version ?? null;
        info = await checkEmulatorUpdate(spec, installedVer, bridge.platform, { force: true });
        setUpdates((prev) => ({ ...prev, [emulatorId]: info! }));
      }

      const targetVersion = info.latestVersion ?? "latest";
      const host = detectHostPlatform(bridge.platform);
      const downloadUrl = info.downloadUrl ?? spec.officialUrl;
      const hints = spec.executableHints[host] ?? spec.executableHints.win32 ?? [];

      try {
        await bridge.installOrUpdateEmulator({
          emulatorId,
          version: targetVersion,
          downloadUrl,
          preserveSubdirs: spec.preserveSubdirs,
          executableHints: hints,
        });

        if (settings.cacheLimitGb !== null) {
          await bridge.pruneCacheToLimit(settings.cacheLimitGb * 1024 ** 3);
        }

        const [nextManifest, nextStats] = await Promise.all([
          bridge.getManifest(),
          bridge.getCacheStats(),
        ]);
        setManifest(nextManifest);
        setCacheStats(nextStats);

        setUpdates((prev) => ({
          ...prev,
          [emulatorId]: {
            ...(info ?? {
              emulatorId,
              latestVersion: targetVersion,
              downloadUrl,
              releaseUrl: spec.officialUrl,
              publishedAt: null,
              checkedAt: new Date().toISOString(),
              fromCache: false,
            }),
            status: "up-to-date",
            installedVersion: targetVersion,
          },
        }));

        toast(`${spec.name} pronto`, {
          description: `Versão ${targetVersion} instalada no cache local.`,
        });
        return true;
      } catch (err) {
        toast(`Falha ao instalar ${spec.name}`, {
          description: err instanceof Error ? err.message : "Erro desconhecido",
        });
        return false;
      }
    },
    [bridge, manifest.emulators, settings.cacheLimitGb, updates],
  );

  const removeEmulator = useCallback(
    async (emulatorId: EmulatorId) => {
      await bridge.removeEmulator(emulatorId);
      await refreshState();
      setUpdates((prev) => {
        const cur = prev[emulatorId];
        if (!cur) return prev;
        return {
          ...prev,
          [emulatorId]: { ...cur, installedVersion: null, status: "not-installed" },
        };
      });
    },
    [bridge, refreshState],
  );

  const clearGameCache = useCallback(async () => {
    const res = await bridge.clearGameCache(true);
    await refreshState();
    return res.freedBytes;
  }, [bridge, refreshState]);

  const pruneToLimit = useCallback(
    async (limitGb: number | null) => {
      const res = await bridge.pruneCacheToLimit(limitGb === null ? null : limitGb * 1024 ** 3);
      await refreshState();
      return res.freedBytes;
    },
    [bridge, refreshState],
  );

  const updatableCount = useMemo(
    () => Object.values(updates).filter((u) => u?.status === "update-available").length,
    [updates],
  );

  const value = useMemo<EmulatorManagerValue>(
    () => ({
      isElectron: bridge.isElectron,
      paths,
      manifest,
      cacheStats,
      updates,
      activeDownloads,
      checkingUpdates,
      lastCheckedAt,
      rateLimitRemaining,
      updatableCount,
      refreshState,
      checkForUpdates,
      installOrUpdate,
      removeEmulator,
      clearGameCache,
      pruneToLimit,
    }),
    [
      bridge.isElectron,
      paths,
      manifest,
      cacheStats,
      updates,
      activeDownloads,
      checkingUpdates,
      lastCheckedAt,
      rateLimitRemaining,
      updatableCount,
      refreshState,
      checkForUpdates,
      installOrUpdate,
      removeEmulator,
      clearGameCache,
      pruneToLimit,
    ],
  );

  return (
    <EmulatorManagerContext.Provider value={value}>{children}</EmulatorManagerContext.Provider>
  );
}

export function useEmulatorManager() {
  const ctx = useContext(EmulatorManagerContext);
  if (!ctx) throw new Error("useEmulatorManager must be used inside EmulatorManagerProvider");
  return ctx;
}
