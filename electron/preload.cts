import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

contextBridge.exposeInMainWorld("nexoDesktop", {
  isElectron: true,
  platform: process.platform,
  getPaths: () => ipcRenderer.invoke("nexo:get-paths"),
  getManifest: () => ipcRenderer.invoke("nexo:get-manifest"),
  getCacheStats: () => ipcRenderer.invoke("nexo:get-cache-stats"),
  installOrUpdateEmulator: (req: unknown) => ipcRenderer.invoke("nexo:install-emulator", req),
  removeEmulator: (emulatorId: string) => ipcRenderer.invoke("nexo:remove-emulator", emulatorId),
  ensureGameCached: (req: unknown) => ipcRenderer.invoke("nexo:ensure-game-cached", req),
  clearGameCache: (keepSaves = true) => ipcRenderer.invoke("nexo:clear-game-cache", keepSaves),
  pruneCacheToLimit: (limitBytes: number | null) =>
    ipcRenderer.invoke("nexo:prune-cache", limitBytes),
  pickRomFile: (systemId: string, extensions?: string[]) =>
    ipcRenderer.invoke("nexo:pick-rom", { systemId, extensions }),
  listRomParentFolder: (req: { filePath: string; extensions: string[] }) =>
    ipcRenderer.invoke("nexo:list-rom-parent-dir", req),
  pickRomFolder: (req: { systemId?: string; extensions: string[] }) =>
    ipcRenderer.invoke("nexo:pick-rom-folder", req),
  readRomQuickCrc32: (req: { filePath: string; systemId: string; maxHashBytes?: number }) =>
    ipcRenderer.invoke("nexo:read-rom-quick-crc32", req),
  pickBiosFolderOrFile: (systemId?: string) => ipcRenderer.invoke("nexo:pick-bios", systemId),
  hasLocalFile: (filePath: string) => ipcRenderer.invoke("nexo:has-local-file", filePath),
  readLocalFileBytes: (filePath: string) => ipcRenderer.invoke("nexo:read-local-file", filePath),
  hashRomFile: (req: unknown) => ipcRenderer.invoke("nexo:hash-rom-file", req),
  writeCachedRomBytes: (req: unknown) => ipcRenderer.invoke("nexo:write-cached-rom", req),
  checkLocalBios: (req: unknown) => ipcRenderer.invoke("nexo:check-local-bios", req),
  writeBiosFile: (req: unknown) => ipcRenderer.invoke("nexo:write-bios-file", req),
  getLocalSaveMeta: (req: unknown) => ipcRenderer.invoke("nexo:get-local-save-meta", req),
  readLocalSaveBytes: (req: unknown) => ipcRenderer.invoke("nexo:read-local-save", req),
  writeLocalSaveBytes: (req: unknown) => ipcRenderer.invoke("nexo:write-local-save", req),
  backupLocalSave: (req: unknown) => ipcRenderer.invoke("nexo:backup-local-save", req),
  launchEmulator: (req: unknown) => ipcRenderer.invoke("nexo:launch-emulator", req),
  syncEmulatorConfig: (req: unknown) => ipcRenderer.invoke("nexo:sync-emulator-config", req),
  openEmulatorAdvancedConfig: (req: unknown) =>
    ipcRenderer.invoke("nexo:open-emulator-advanced-config", req),
  openScreenScraperPortal: (url?: string) => ipcRenderer.invoke("open-screenscraper-portal", url),
  openExternalUrl: (url: string) => ipcRenderer.invoke("nexo:open-external-url", url),
  getScreenScraperStatus: () => ipcRenderer.invoke("nexo:screenscraper-status"),
  testScreenScraperLogin: (req: unknown) =>
    ipcRenderer.invoke("nexo:test-screenscraper-login", req),
  searchScreenScraperMedia: (req: unknown) =>
    ipcRenderer.invoke("nexo:search-screenscraper-media", req),
  onDownloadProgress: (cb: (ev: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, data: unknown) => cb(data);
    ipcRenderer.on("nexo:download-progress", listener);
    return () => ipcRenderer.removeListener("nexo:download-progress", listener);
  },
  onLaunchStatus: (cb: (ev: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, data: unknown) => cb(data);
    ipcRenderer.on("nexo:launch-status", listener);
    return () => ipcRenderer.removeListener("nexo:launch-status", listener);
  },
});
