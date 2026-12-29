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

import { getAllMappedDatSources, getDatSource } from "@/data/dat-sources";
import { buildLibretroArtUrls } from "@/data/seed-art";
import type { DatGameEntry } from "@/lib/dat-parser";
import {
  clearDatCatalogCache,
  fetchOfficialDatCatalog,
  getCachedDatCatalog,
  getOrBuildDatIndexes,
  importManualDatFile,
  listCachedDatSummaries,
  toCatalogSummary,
  type DatCatalogSummary,
  type StoredDatCatalog,
} from "@/lib/dat-storage";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import { downloadDriveFileBytes, getDriveProfile } from "@/lib/google-drive";
import { useLibrary } from "@/lib/library";
import { applyHashVerificationPatch, hasRomFile, type Game } from "@/lib/library-core";
import { hashRomBytes, matchRomHashAgainstDat, type RomHashOutput } from "@/lib/rom-hasher";

export interface BatchDownloadProgress {
  active: boolean;
  current: number;
  total: number;
  systemId: string;
  downloaded: number;
  failed: number;
}

export interface VerificationRunSummary {
  checked: number;
  verified: number;
  unverified: number;
}

export function canAutoFetchOfficialDat(systemId: string): boolean {
  const spec = getDatSource(systemId);
  if (!spec) return false;
  return Boolean(spec.primaryUrl || spec.fallbackUrls.length > 0);
}

export interface DatHydrationSummary {
  hydrated: string[];
  skipped: string[];
  failed: string[];
}

interface DatCatalogContextValue {
  summaries: Record<string, DatCatalogSummary>;
  loadingSystemIds: Record<string, boolean>;
  batchProgress: BatchDownloadProgress | null;
  verifying: boolean;
  getCatalogEntries: (systemId: string) => DatGameEntry[];
  ensureCatalogLoaded: (
    systemId: string,
    opts?: { fetchIfMissing?: boolean | undefined },
  ) => Promise<StoredDatCatalog | null>;
  downloadOfficialCatalog: (systemId: string) => Promise<StoredDatCatalog | null>;
  downloadAllOfficialCatalogs: () => Promise<{ downloaded: number; failed: number }>;
  hydrateMissingCatalogs?: (systemIds: readonly string[]) => Promise<DatHydrationSummary>;
  importManualCatalog: (
    systemId: string,
    file: { name: string; text: () => Promise<string> },
  ) => Promise<StoredDatCatalog | null>;
  clearAllCatalogs: () => Promise<void>;
  verifySingleGame: (
    game: Game,
    opts?: { autoDownloadDat?: boolean | undefined; silent?: boolean | undefined },
  ) => Promise<boolean>;
  verifySystemGames: (
    systemId: string,
    opts?: { autoDownloadDat?: boolean | undefined },
  ) => Promise<VerificationRunSummary>;
  verifyEntireLibrary: () => Promise<VerificationRunSummary>;
}

function countGroupedVariants(entries: readonly DatGameEntry[]): number {
  let total = 0;
  for (const e of entries) {
    total += e.variants && e.variants.length > 0 ? e.variants.length : 1;
  }
  return total;
}

const DatCatalogContext = createContext<DatCatalogContextValue | null>(null);

const datImportListeners = new Set<(catalog: StoredDatCatalog) => void>();

export function subscribeDatCatalogImported(
  listener: (catalog: StoredDatCatalog) => void,
): () => void {
  datImportListeners.add(listener);
  return () => {
    datImportListeners.delete(listener);
  };
}

const MAX_DRIVE_HASH_BYTES = 64 * 1024 * 1024; // 64 MB cap for in-browser Drive ROM download verification

export function DatCatalogProvider({ children }: { children: ReactNode }) {
  const { games, setGameFields } = useLibrary();
  const bridge = useMemo(() => getDesktopBridge(), []);
  const [summaries, setSummaries] = useState<Record<string, DatCatalogSummary>>({});
  const [catalogsBySystem, setCatalogsBySystem] = useState<Record<string, StoredDatCatalog>>({});
  const [loadingSystemIds, setLoadingSystemIds] = useState<Record<string, boolean>>({});
  const [batchProgress, setBatchProgress] = useState<BatchDownloadProgress | null>(null);
  const [verifying, setVerifying] = useState(false);

  const catalogsRef = useRef(catalogsBySystem);
  catalogsRef.current = catalogsBySystem;
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const hydratingSystemsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    void listCachedDatSummaries().then((list) => {
      const next: Record<string, DatCatalogSummary> = {};
      for (const s of list) next[s.systemId] = s;
      setSummaries(next);
    });
  }, []);

  const setLoadedCatalog = useCallback((catalog: StoredDatCatalog, notifyImport = false) => {
    setCatalogsBySystem((prev) => ({ ...prev, [catalog.systemId]: catalog }));
    setSummaries((prev) => ({ ...prev, [catalog.systemId]: toCatalogSummary(catalog) }));
    if (notifyImport) {
      for (const listener of datImportListeners) {
        try {
          listener(catalog);
        } catch {
          // Isolate listener errors so catalog loading never fails.
        }
      }
    }
  }, []);

  const setSystemLoading = useCallback((systemId: string, loading: boolean) => {
    setLoadingSystemIds((prev) => {
      if (!loading) {
        const copy = { ...prev };
        delete copy[systemId];
        return copy;
      }
      return { ...prev, [systemId]: true };
    });
  }, []);

  const downloadOfficialCatalog = useCallback(
    async (systemId: string): Promise<StoredDatCatalog | null> => {
      setSystemLoading(systemId, true);
      try {
        const catalog = await fetchOfficialDatCatalog(systemId);
        setLoadedCatalog(catalog, true);
        const totalVersions = countGroupedVariants(catalog.entries);
        toast("Catálogo importado", {
          description: `${catalog.entryCount.toLocaleString("pt-BR")} jogos (${totalVersions.toLocaleString("pt-BR")} versões agrupadas) · ${catalog.catalogName}`,
        });
        return catalog;
      } catch (err) {
        toast.error("Erro ao baixar .dat", {
          description: err instanceof Error ? err.message : "Falha na conexão com GitHub.",
        });
        return null;
      } finally {
        setSystemLoading(systemId, false);
      }
    },
    [setLoadedCatalog, setSystemLoading],
  );

  const ensureCatalogLoaded = useCallback(
    async (
      systemId: string,
      opts?: { fetchIfMissing?: boolean | undefined },
    ): Promise<StoredDatCatalog | null> => {
      const inMemory = catalogsRef.current[systemId];
      if (inMemory) return inMemory;

      setSystemLoading(systemId, true);
      try {
        const cached = await getCachedDatCatalog(systemId);
        if (cached) {
          setLoadedCatalog(cached, false);
          return cached;
        }
        if (opts?.fetchIfMissing) {
          const fetched = await fetchOfficialDatCatalog(systemId);
          setLoadedCatalog(fetched, true);
          return fetched;
        }
        return null;
      } catch {
        return null;
      } finally {
        setSystemLoading(systemId, false);
      }
    },
    [setLoadedCatalog, setSystemLoading],
  );

  const importManualCatalog = useCallback(
    async (
      systemId: string,
      file: { name: string; text: () => Promise<string> },
    ): Promise<StoredDatCatalog | null> => {
      setSystemLoading(systemId, true);
      try {
        const catalog = await importManualDatFile(systemId, file);
        setLoadedCatalog(catalog, true);
        const totalVersions = countGroupedVariants(catalog.entries);
        toast("Catálogo importado", {
          description: `${catalog.entryCount.toLocaleString("pt-BR")} jogos (${totalVersions.toLocaleString("pt-BR")} versões agrupadas) · ${catalog.catalogName}`,
        });
        return catalog;
      } catch (err) {
        toast.error("Erro ao importar .dat", {
          description: err instanceof Error ? err.message : "Formato XML/.dat inválido.",
        });
        return null;
      } finally {
        setSystemLoading(systemId, false);
      }
    },
    [setLoadedCatalog, setSystemLoading],
  );

  const downloadAllOfficialCatalogs = useCallback(async () => {
    const sources = getAllMappedDatSources();
    let downloaded = 0;
    let failed = 0;
    const total = sources.length;

    setBatchProgress({
      active: true,
      current: 0,
      total,
      systemId: sources[0]?.systemId ?? "",
      downloaded: 0,
      failed: 0,
    });

    for (let i = 0; i < sources.length; i += 1) {
      const spec = sources[i]!;
      try {
        const catalog = await fetchOfficialDatCatalog(spec.systemId);
        setLoadedCatalog(catalog, true);
        downloaded += 1;
      } catch {
        failed += 1;
      }
      setBatchProgress({
        active: true,
        current: i + 1,
        total,
        systemId: spec.systemId,
        downloaded,
        failed,
      });
    }

    setBatchProgress(null);
    toast("Atualização de catálogos concluída", {
      description: `${downloaded} baixado(s)${failed > 0 ? ` · ${failed} exigem importação manual` : ""}.`,
    });
    return { downloaded, failed };
  }, [setLoadedCatalog]);

  const hydrateMissingCatalogs = useCallback(
    async (systemIds: readonly string[]): Promise<DatHydrationSummary> => {
      const candidates = [
        ...new Set(systemIds.map((id) => id.trim()).filter((id) => canAutoFetchOfficialDat(id))),
      ];
      if (candidates.length === 0) {
        return { hydrated: [], skipped: [], failed: [] };
      }

      const cachedList = await listCachedDatSummaries().catch(() => []);
      const cachedSet = new Set(cachedList.map((s) => s.systemId));
      for (const memId of Object.keys(catalogsRef.current)) {
        cachedSet.add(memId);
      }

      const hydrated: string[] = [];
      const skipped: string[] = [];
      const failed: string[] = [];

      for (const sysId of candidates) {
        if (cachedSet.has(sysId) || hydratingSystemsRef.current.has(sysId)) {
          skipped.push(sysId);
          continue;
        }
        hydratingSystemsRef.current.add(sysId);
        setSystemLoading(sysId, true);
        try {
          const catalog = await fetchOfficialDatCatalog(sysId);
          setLoadedCatalog(catalog, true);
          hydrated.push(sysId);
        } catch {
          failed.push(sysId);
        } finally {
          hydratingSystemsRef.current.delete(sysId);
          setSystemLoading(sysId, false);
        }
      }

      return { hydrated, skipped, failed };
    },
    [setLoadedCatalog, setSystemLoading],
  );

  const clearAllCatalogs = useCallback(async () => {
    await clearDatCatalogCache();
    setCatalogsBySystem({});
    setSummaries({});
    toast("Cache de catálogos .dat limpo", {
      description: "Todos os índices no IndexedDB foram removidos.",
    });
  }, []);

  const computeHashForGame = useCallback(
    async (game: Game): Promise<RomHashOutput | null> => {
      const localPath = game.localRomPath ?? game.romPath;
      if (localPath) {
        try {
          const hashed = await bridge.hashRomFile({ filePath: localPath, systemId: game.systemId });
          if (hashed) return hashed;
        } catch {
          // Fall through to Drive or existing hashes if local file isn't readable in preview.
        }
      }

      if (
        game.driveFileId &&
        getDriveProfile().hasToken &&
        (game.fileSize ?? 0) <= MAX_DRIVE_HASH_BYTES
      ) {
        try {
          const bytes = await downloadDriveFileBytes(game.driveFileId);
          return await hashRomBytes(bytes, game.romFileName || game.title, game.systemId);
        } catch {
          // Ignore unreadable Drive blob.
        }
      }

      if (game.crc32 || game.sha1) {
        const candidate = {
          crc32: game.crc32 ?? "",
          sha1: game.sha1 ?? "",
          size: game.fileSize ?? game.romSizeBytes ?? 0,
          entryName: game.romFileName,
        };
        return { primary: candidate, entries: [candidate] };
      }

      return null;
    },
    [bridge],
  );

  const verifySingleGame = useCallback(
    async (
      game: Game,
      opts?: { autoDownloadDat?: boolean | undefined; silent?: boolean | undefined },
    ): Promise<boolean> => {
      if (!hasRomFile(game)) return false;
      const catalog = await ensureCatalogLoaded(game.systemId, {
        fetchIfMissing: opts?.autoDownloadDat,
      });
      if (!catalog) return false;

      const hashOut = await computeHashForGame(game);
      if (!hashOut) return false;

      const indexes = getOrBuildDatIndexes(catalog);
      const match = matchRomHashAgainstDat(hashOut, indexes, game.romFileName);
      const source =
        catalog.verifiedSource ?? getDatSource(game.systemId)?.verifiedSource ?? "dat-o-matic";
      const patch = applyHashVerificationPatch(game, match, source, (officialName) =>
        buildLibretroArtUrls(game.systemId, officialName),
      );
      setGameFields(game.id, patch);

      if (!opts?.silent) {
        if (match.matched) {
          toast("Verificado Dat-o-Matic", {
            description: `${match.matchedVariant.name} (CRC32: ${match.crc32.toUpperCase()})`,
          });
        } else {
          toast("ROM não encontrada no .dat oficial", {
            description: `${game.title} — marcada como não verificada / Hack.`,
          });
        }
      }
      return match.matched;
    },
    [computeHashForGame, ensureCatalogLoaded, setGameFields],
  );

  const verifyGamesBatch = useCallback(
    async (targetGames: Game[], autoDownloadDat = false): Promise<VerificationRunSummary> => {
      setVerifying(true);
      let checked = 0;
      let verified = 0;
      let unverified = 0;
      try {
        for (const g of targetGames) {
          if (!hasRomFile(g)) continue;
          const catalog = await ensureCatalogLoaded(g.systemId, {
            fetchIfMissing: autoDownloadDat,
          });
          if (!catalog) continue;

          const hashOut = await computeHashForGame(g);
          if (!hashOut) continue;

          checked += 1;
          const indexes = getOrBuildDatIndexes(catalog);
          const match = matchRomHashAgainstDat(hashOut, indexes, g.romFileName);
          const source =
            catalog.verifiedSource ?? getDatSource(g.systemId)?.verifiedSource ?? "dat-o-matic";
          const patch = applyHashVerificationPatch(g, match, source, (officialName) =>
            buildLibretroArtUrls(g.systemId, officialName),
          );
          setGameFields(g.id, patch);
          if (match.matched) verified += 1;
          else unverified += 1;
        }
        return { checked, verified, unverified };
      } finally {
        setVerifying(false);
      }
    },
    [computeHashForGame, ensureCatalogLoaded, setGameFields],
  );

  const verifySystemGames = useCallback(
    async (
      systemId: string,
      opts?: { autoDownloadDat?: boolean | undefined },
    ): Promise<VerificationRunSummary> => {
      const targets = gamesRef.current.filter((g) => g.systemId === systemId && hasRomFile(g));
      const summary = await verifyGamesBatch(targets, opts?.autoDownloadDat ?? true);
      toast("Verificação de integridade concluída", {
        description: `${summary.verified} verificado(s) · ${summary.unverified} hack/não oficial(is) de ${summary.checked} analisado(s).`,
      });
      return summary;
    },
    [verifyGamesBatch],
  );

  const verifyEntireLibrary = useCallback(async (): Promise<VerificationRunSummary> => {
    const targets = gamesRef.current.filter((g) => hasRomFile(g));
    const summary = await verifyGamesBatch(targets, true);
    toast("Biblioteca verificada no Dat-o-Matic", {
      description: `${summary.verified} verificado(s) · ${summary.unverified} não verificado(s)/hack(s) de ${summary.checked} arquivo(s).`,
    });
    return summary;
  }, [verifyGamesBatch]);

  const getCatalogEntries = useCallback(
    (systemId: string) => catalogsBySystem[systemId]?.entries ?? [],
    [catalogsBySystem],
  );

  const value = useMemo<DatCatalogContextValue>(
    () => ({
      summaries,
      loadingSystemIds,
      batchProgress,
      verifying,
      getCatalogEntries,
      ensureCatalogLoaded,
      downloadOfficialCatalog,
      downloadAllOfficialCatalogs,
      hydrateMissingCatalogs,
      importManualCatalog,
      clearAllCatalogs,
      verifySingleGame,
      verifySystemGames,
      verifyEntireLibrary,
    }),
    [
      summaries,
      loadingSystemIds,
      batchProgress,
      verifying,
      getCatalogEntries,
      ensureCatalogLoaded,
      downloadOfficialCatalog,
      downloadAllOfficialCatalogs,
      hydrateMissingCatalogs,
      importManualCatalog,
      clearAllCatalogs,
      verifySingleGame,
      verifySystemGames,
      verifyEntireLibrary,
    ],
  );

  return <DatCatalogContext.Provider value={value}>{children}</DatCatalogContext.Provider>;
}

export function useOptionalDatCatalog() {
  return useContext(DatCatalogContext);
}

export function useDatCatalog() {
  const ctx = useContext(DatCatalogContext);
  if (!ctx) throw new Error("useDatCatalog must be used inside DatCatalogProvider");
  return ctx;
}
