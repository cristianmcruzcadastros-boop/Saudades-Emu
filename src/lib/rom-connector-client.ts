import type { VerifiedSource } from "@/data/dat-sources";
import { buildLibretroArtUrls } from "@/data/seed-art";
import { buildDatIndexes, type DatGameEntry } from "@/lib/dat-parser";
import { isQuotaExceededError, RomCacheQuotaError, type DesktopBridge } from "@/lib/desktop-bridge";
import type { Game, ScannedRomBatchMutation } from "@/lib/library-core";
import {
  getAllowedRomExtensions,
  getFileExtension,
  isCompatibleRomFileName,
  isContainerOrCompressedRom,
  isIgnoredNonRomFile,
} from "@/lib/rom-folder-scan";
import {
  buildStrictConnectedMutations,
  byteSourceFromArrayBuffer,
  createStrictConnectorSession,
  finalizeStrictConnectorSession,
  MAX_LIGHTWEIGHT_ZIP_BYTES,
  MAX_LOOSE_HASH_BYTES,
  processStrictConnectorEntry,
  type ByteSource,
  type ConnectedRomMatchItem,
  type ConnectorProgressSnapshot,
  type StrictDatConnectionResult,
} from "@/lib/strict-dat-connector";
import type {
  RomConnectorWorkerFileInput,
  RomConnectorWorkerRequest,
  RomConnectorWorkerResponse,
} from "@/workers/rom-connector.worker";

export const FILE_NOT_READABLE_MESSAGE =
  "O navegador não conseguiu ler este arquivo. Verifique se algum programa ainda está aberto usando o arquivo ou se ele foi movido/alterado no disco, feche o programa e selecione o arquivo novamente.";

export class RomFileNotReadableError extends Error {
  constructor(cause?: unknown) {
    super(FILE_NOT_READABLE_MESSAGE);
    this.name = "NotReadableError";
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export function isFileNotReadableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof RomFileNotReadableError) return true;
  if (typeof err === "object") {
    const maybe = err as { name?: unknown; message?: unknown };
    if (maybe.name === "NotReadableError") return true;
    if (typeof maybe.message === "string") {
      const lower = maybe.message.toLowerCase();
      if (
        lower.includes("notreadableerror") ||
        lower.includes("could not be read") ||
        lower.includes("permission problems that have occurred after a reference") ||
        lower.includes("não conseguiu ler este arquivo")
      ) {
        return true;
      }
    }
  }
  return false;
}

export interface ConnectorPickedInput {
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  payload?: RomConnectorWorkerFileInput | undefined;
  handle?: FileSystemFileHandle | undefined;
}

export interface PickedFolderConnectorResult {
  folderLabel: string;
  entries: ConnectorPickedInput[];
  usedDirectoryHandles: boolean;
}

export class ConnectorCancelledError extends Error {
  constructor() {
    super("Conexão cancelada pelo usuário.");
    this.name = "ConnectorCancelledError";
  }
}

const MAX_FOLDER_DEPTH = 6;
const MAX_FOLDER_FILES = 25_000;

interface DirectoryHandleEntryLike {
  kind: "file" | "directory";
  name: string;
  getFile?: () => Promise<File>;
  values?: () => AsyncIterable<DirectoryHandleEntryLike>;
}

interface DirectoryPickerHandleLike {
  name: string;
  values: () => AsyncIterable<DirectoryHandleEntryLike>;
}

interface OpenFilePickerAcceptTypeLike {
  description?: string;
  accept: Record<string, string[]>;
}

interface OpenFilePickerOptionsLike {
  multiple?: boolean;
  excludeAcceptAllOption?: boolean;
  types?: OpenFilePickerAcceptTypeLike[];
}

interface OpenFileHandleLike {
  name: string;
  getFile: () => Promise<File>;
}

function isIgnoredOrNonRomCandidate(fileName: string, systemId: string): boolean {
  const ext = getFileExtension(fileName);
  if (ext === "rar") return true;
  if (ext === "zip") return false;
  return isIgnoredNonRomFile(fileName, systemId) || !isCompatibleRomFileName(fileName, systemId);
}

export async function readBlobAsArrayBufferStrict(blob: Blob): Promise<ArrayBuffer> {
  try {
    if (typeof blob.arrayBuffer === "function") {
      return await blob.arrayBuffer();
    }
    if (typeof FileReader !== "undefined") {
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) {
            resolve(reader.result);
          } else {
            reject(new Error("Falha ao ler arquivo selecionado como ArrayBuffer."));
          }
        };
        reader.onerror = () =>
          reject(reader.error ?? new Error("Erro ao ler arquivo selecionado."));
        reader.readAsArrayBuffer(blob);
      });
    }
    throw new Error("Leitura de arquivo indisponível neste navegador.");
  } catch (err) {
    if (isFileNotReadableError(err)) {
      throw new RomFileNotReadableError(err);
    }
    throw err;
  }
}

export async function readFileToWorkerPayload(
  file: File,
  relativePath: string,
  hasFileHandle: boolean,
  systemId: string,
): Promise<RomConnectorWorkerFileInput> {
  if (isIgnoredOrNonRomCandidate(file.name, systemId)) {
    return {
      kind: "ignored-meta",
      fileName: file.name,
      relativePath,
      sizeBytes: file.size,
      hasFileHandle,
    };
  }

  const ext = getFileExtension(file.name);
  if (ext === "zip" && file.size > MAX_LIGHTWEIGHT_ZIP_BYTES) {
    // Do not load giant compressed multi-game packs into memory.
    return {
      kind: "ignored-meta",
      fileName: file.name,
      relativePath,
      sizeBytes: file.size,
      hasFileHandle,
    };
  }

  if (
    hasFileHandle &&
    (isContainerOrCompressedRom(file.name) || (ext !== "zip" && file.size > MAX_LOOSE_HASH_BYTES))
  ) {
    // Large disc ISOs / compressed containers (.chd, .rvz, .cso) keep their handle on disk
    // and match cleanly by name/metadata without loading gigabytes into RAM.
    return {
      kind: "handle-meta",
      fileName: file.name,
      relativePath,
      sizeBytes: file.size,
      hasFileHandle: true,
    };
  }

  const buffer = await readBlobAsArrayBufferStrict(file);
  return {
    kind: "buffer",
    buffer,
    fileName: file.name,
    relativePath,
    sizeBytes: file.size,
    hasFileHandle,
  };
}

function collectPayloadTransferables(payload: RomConnectorWorkerFileInput): Transferable[] {
  if (payload.kind === "buffer") {
    return [payload.buffer];
  }
  return [];
}

function workerPayloadToByteSource(payload: RomConnectorWorkerFileInput): ByteSource {
  if (payload.kind === "buffer") {
    return byteSourceFromArrayBuffer(payload.fileName, payload.buffer);
  }
  return {
    name: payload.fileName,
    size: payload.sizeBytes,
    async slice() {
      return new Uint8Array(0);
    },
  };
}

async function readPickedInputToPayload(
  item: ConnectorPickedInput,
  systemId: string,
): Promise<RomConnectorWorkerFileInput> {
  if (item.payload) {
    return item.payload;
  }

  if (isIgnoredOrNonRomCandidate(item.fileName, systemId)) {
    return {
      kind: "ignored-meta",
      fileName: item.fileName,
      relativePath: item.relativePath,
      sizeBytes: item.sizeBytes,
      hasFileHandle: Boolean(item.handle),
    };
  }

  if (!item.handle) {
    throw new RomFileNotReadableError();
  }

  let file: File;
  try {
    file = await item.handle.getFile();
  } catch (err) {
    if (isFileNotReadableError(err)) {
      throw new RomFileNotReadableError(err);
    }
    throw err;
  }

  return await readFileToWorkerPayload(file, item.relativePath, true, systemId);
}

async function walkDirectoryHandleRecursive(
  dirHandle: DirectoryPickerHandleLike,
  prefix: string,
  depth: number,
  out: ConnectorPickedInput[],
): Promise<void> {
  if (depth > MAX_FOLDER_DEPTH || out.length >= MAX_FOLDER_FILES) return;
  for await (const entry of dirHandle.values()) {
    if (out.length >= MAX_FOLDER_FILES) break;
    if (!entry.name || entry.name.startsWith(".")) continue;
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file" && typeof entry.getFile === "function") {
      // Keep only the handle reference; compatible files are read one-by-one on the main thread
      // immediately before transferring each ArrayBuffer to the Web Worker.
      out.push({
        fileName: entry.name,
        relativePath: relPath,
        sizeBytes: 0,
        handle: entry as unknown as FileSystemFileHandle,
      });
    } else if (entry.kind === "directory" && typeof entry.values === "function") {
      await walkDirectoryHandleRecursive(
        entry as unknown as DirectoryPickerHandleLike,
        relPath,
        depth + 1,
        out,
      );
    }
  }
}

export async function pickFolderEntriesForConnector(
  systemId: string,
): Promise<PickedFolderConnectorResult | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  const pickerFn = (
    window as unknown as {
      showDirectoryPicker?: (opts?: {
        mode?: "read" | "readwrite";
      }) => Promise<DirectoryPickerHandleLike>;
    }
  ).showDirectoryPicker;

  if (typeof pickerFn === "function") {
    try {
      const rootHandle = await pickerFn({ mode: "read" });
      const entries: ConnectorPickedInput[] = [];
      await walkDirectoryHandleRecursive(rootHandle, "", 0, entries);
      return {
        folderLabel: rootHandle.name || systemId,
        entries,
        usedDirectoryHandles: true,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return null;
      }
      // Fall through to <input webkitdirectory> (e.g. SecurityError inside iframe or unsupported browser)
    }
  }

  return await new Promise<PickedFolderConnectorResult | null>((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    let settled = false;
    let onchangeStarted = false;

    const finish = (val: PickedFolderConnectorResult | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    input.onchange = () => {
      onchangeStarted = true;
      const files = Array.from(input.files ?? []);
      if (files.length === 0) return finish(null);

      void (async () => {
        const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
        const folderLabel = firstRel?.split("/")[0] || systemId;
        const slice = files.slice(0, MAX_FOLDER_FILES);
        const entries: ConnectorPickedInput[] = [];

        for (const file of slice) {
          const rel =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
          const strippedRel = rel.includes("/") ? rel.slice(rel.indexOf("/") + 1) : rel;
          const safeRel = strippedRel || file.name;
          const payload = await readFileToWorkerPayload(file, safeRel, false, systemId);
          entries.push({
            fileName: file.name,
            relativePath: safeRel,
            sizeBytes: file.size,
            payload,
          });
        }

        finish({
          folderLabel,
          entries,
          usedDirectoryHandles: false,
        });
      })().catch((err) => {
        fail(isFileNotReadableError(err) ? new RomFileNotReadableError(err) : err);
      });
    };

    window.addEventListener(
      "focus",
      () =>
        setTimeout(() => {
          if (!onchangeStarted) finish(null);
        }, 450),
      { once: true },
    );
    input.click();
  });
}

async function pickAndReadFilesWithBrowserPickerOrInput(params: {
  accept: string;
  description: string;
  extensions: string[];
  systemId: string;
}): Promise<ConnectorPickedInput[] | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const showOpenFilePicker = (
    window as unknown as {
      showOpenFilePicker?: (opts?: OpenFilePickerOptionsLike) => Promise<OpenFileHandleLike[]>;
    }
  ).showOpenFilePicker;

  if (typeof showOpenFilePicker === "function") {
    try {
      const normalizedExts = params.extensions
        .map((ext) => (ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`))
        .filter((ext) => /^\.[a-z0-9]+$/.test(ext));
      const handles = await showOpenFilePicker({
        multiple: false,
        excludeAcceptAllOption: false,
        ...(normalizedExts.length > 0
          ? {
              types: [
                {
                  description: params.description,
                  accept: { "application/octet-stream": normalizedExts },
                },
              ],
            }
          : {}),
      });
      if (!handles || handles.length === 0) return null;

      const results: ConnectorPickedInput[] = [];
      for (const handle of handles) {
        let file: File;
        try {
          file = await handle.getFile();
        } catch (err) {
          if (isFileNotReadableError(err)) {
            throw new RomFileNotReadableError(err);
          }
          throw err;
        }
        const payload = await readFileToWorkerPayload(file, file.name, false, params.systemId);
        results.push({
          fileName: file.name,
          relativePath: file.name,
          sizeBytes: file.size,
          payload,
        });
      }
      return results.length > 0 ? results : null;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return null;
      }
      if (isFileNotReadableError(err)) {
        throw err instanceof RomFileNotReadableError ? err : new RomFileNotReadableError(err);
      }
      // Fall through to <input type="file"> on SecurityError / iframe / unsupported filter
    }
  }

  return await new Promise<ConnectorPickedInput[] | null>((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = params.accept;
    input.multiple = false;
    let settled = false;
    let onchangeStarted = false;

    const finish = (val: ConnectorPickedInput[] | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    input.onchange = () => {
      onchangeStarted = true;
      const files = Array.from(input.files ?? []);
      if (files.length === 0) return finish(null);

      // Read bytes immediately inside onchange on the main thread before resolving.
      void (async () => {
        const picked: ConnectorPickedInput[] = [];
        for (const file of files) {
          const payload = await readFileToWorkerPayload(file, file.name, false, params.systemId);
          picked.push({
            fileName: file.name,
            relativePath: file.name,
            sizeBytes: file.size,
            payload,
          });
        }
        finish(picked.length > 0 ? picked : null);
      })().catch((err) => {
        fail(isFileNotReadableError(err) ? new RomFileNotReadableError(err) : err);
      });
    };

    window.addEventListener(
      "focus",
      () =>
        setTimeout(() => {
          if (!onchangeStarted) finish(null);
        }, 450),
      { once: true },
    );
    input.click();
  });
}

export async function pickSingleRomFileForConnector(
  systemId: string,
): Promise<ConnectorPickedInput[] | null> {
  const allowed = getAllowedRomExtensions(systemId).filter((ext) => ext !== "rar" && ext !== "7z");
  const exts = Array.from(new Set(allowed)).map((ext) => (ext.startsWith(".") ? ext : `.${ext}`));
  return await pickAndReadFilesWithBrowserPickerOrInput({
    accept: exts.join(","),
    description: "Arquivos de ROM",
    extensions: exts,
    systemId,
  });
}

export interface ConnectorWorkerJob {
  promise: Promise<StrictDatConnectionResult>;
  cancel: () => void;
}

export function startStrictDatConnectorJob(params: {
  systemId: string;
  datEntries: DatGameEntry[];
  inputs: readonly ConnectorPickedInput[];
  keepFolderHandlesWithoutCopying: boolean;
  onProgress?: ((snap: ConnectorProgressSnapshot) => void) | undefined;
}): ConnectorWorkerJob {
  const { systemId, datEntries, inputs, keepFolderHandlesWithoutCopying, onProgress } = params;
  let cancelled = false;
  let activeWorker: Worker | null = null;
  let rejectFn: ((reason?: unknown) => void) | null = null;

  const cancel = () => {
    cancelled = true;
    if (activeWorker) {
      activeWorker.terminate();
      activeWorker = null;
    }
    rejectFn?.(new ConnectorCancelledError());
  };

  const hasUnbufferedHandles = inputs.some((item) => !item.payload);

  const promise = new Promise<StrictDatConnectionResult>((resolve, reject) => {
    rejectFn = reject;

    if (typeof Worker !== "undefined") {
      try {
        const worker = new Worker(new URL("../workers/rom-connector.worker.ts", import.meta.url), {
          type: "module",
        });
        activeWorker = worker;

        let resolveReady: (() => void) | null = null;
        let resolveItemDone: ((itemIndex: number) => void) | null = null;

        worker.onmessage = (ev: MessageEvent<RomConnectorWorkerResponse>) => {
          if (cancelled) return;
          const msg = ev.data;
          if (!msg) return;
          if (msg.type === "ready") {
            resolveReady?.();
            resolveReady = null;
          } else if (msg.type === "item-done") {
            resolveItemDone?.(msg.itemIndex);
            resolveItemDone = null;
          } else if (msg.type === "progress") {
            onProgress?.(msg.progress);
          } else if (msg.type === "done") {
            worker.terminate();
            activeWorker = null;
            resolve(msg.result);
          } else if (msg.type === "error") {
            worker.terminate();
            activeWorker = null;
            const errMsg = msg.error;
            if (isFileNotReadableError({ message: errMsg })) {
              reject(new RomFileNotReadableError());
            } else {
              reject(new Error(errMsg));
            }
          }
        };

        worker.onerror = (ev) => {
          worker.terminate();
          activeWorker = null;
          if (!cancelled) {
            const errMsg = ev.message || "Falha inesperada no Web Worker.";
            if (isFileNotReadableError({ message: errMsg })) {
              reject(new RomFileNotReadableError());
            } else {
              reject(new Error(errMsg));
            }
          }
        };

        if (!hasUnbufferedHandles) {
          const files: RomConnectorWorkerFileInput[] = inputs.map((item) => item.payload!);
          const transferables = files.flatMap(collectPayloadTransferables);
          const payload: RomConnectorWorkerRequest = {
            type: "start",
            systemId,
            datEntries,
            files,
            keepFolderHandlesWithoutCopying,
          };
          worker.postMessage(payload, transferables);
          return;
        }

        // Handle-backed folder scan: read and transfer ONE file ArrayBuffer at a time
        void (async () => {
          await new Promise<void>((res) => {
            resolveReady = res;
            const initMsg: RomConnectorWorkerRequest = {
              type: "init",
              systemId,
              datEntries,
              keepFolderHandlesWithoutCopying,
            };
            worker.postMessage(initMsg);
          });

          for (let i = 0; i < inputs.length; i += 1) {
            if (cancelled) return;
            const item = inputs[i]!;
            const filePayload = await readPickedInputToPayload(item, systemId);
            if (cancelled) return;
            const transfers = collectPayloadTransferables(filePayload);

            await new Promise<void>((res) => {
              resolveItemDone = () => res();
              const itemMsg: RomConnectorWorkerRequest = {
                type: "process-item",
                itemIndex: i,
                file: filePayload,
              };
              worker.postMessage(itemMsg, transfers);
            });
          }

          if (cancelled) return;
          const finishMsg: RomConnectorWorkerRequest = { type: "finish" };
          worker.postMessage(finishMsg);
        })().catch((err) => {
          worker.terminate();
          activeWorker = null;
          if (!cancelled) {
            reject(isFileNotReadableError(err) ? new RomFileNotReadableError(err) : err);
          }
        });
        return;
      } catch {
        // Fallback to direct execution below if Worker construction fails (e.g. restrictive CSP/env)
      }
    }

    const datIndexes = buildDatIndexes(datEntries);
    const session = createStrictConnectorSession({
      systemId,
      datEntries,
      datIndexes,
      keepFolderHandlesWithoutCopying,
      isCancelled: () => cancelled,
      onProgress,
    });

    void (async () => {
      for (let i = 0; i < inputs.length; i += 1) {
        if (cancelled || session.state.abortedReason) break;
        const item = inputs[i]!;
        const payload = await readPickedInputToPayload(item, systemId);
        if (cancelled) break;
        await processStrictConnectorEntry(
          session,
          {
            source: workerPayloadToByteSource(payload),
            relativePath: payload.relativePath,
            hasFileHandle: Boolean(payload.hasFileHandle),
          },
          i,
        );
      }
      if (!cancelled) {
        resolve(finalizeStrictConnectorSession(session));
      }
    })().catch((err) => {
      if (!cancelled) {
        reject(isFileNotReadableError(err) ? new RomFileNotReadableError(err) : err);
      }
    });
  });

  return { promise, cancel };
}

function sanitizeLocalPathSegment(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/\.\./g, "")
    .replace(/^\/+/, "")
    .replace(/[#?<>:*|"']/g, "_")
    .trim();
}

export interface PersistConnectedRomsResult {
  mutations: ScannedRomBatchMutation[];
  connectedCount: number;
  quotaError?: string | undefined;
}

export async function persistStrictConnectedRoms(params: {
  matched: readonly ConnectedRomMatchItem[];
  inputs: readonly ConnectorPickedInput[];
  systemId: string;
  libraryGames: readonly Game[];
  verifiedSource: VerifiedSource;
  cacheLimitBytes: number | null;
  bridge: DesktopBridge;
}): Promise<PersistConnectedRomsResult> {
  const { matched, inputs, systemId, libraryGames, verifiedSource, cacheLimitBytes, bridge } =
    params;

  const persisted: (ConnectedRomMatchItem & { localRomPath: string })[] = [];
  let quotaError: string | undefined;

  for (const item of matched) {
    if (
      item.sourceFileIndex !== undefined &&
      inputs[item.sourceFileIndex]?.handle &&
      bridge.writeWebRomHandle
    ) {
      const picked = inputs[item.sourceFileIndex]!;
      const rel = sanitizeLocalPathSegment(
        item.zipEntryName ? `${picked.relativePath}/${item.zipEntryName}` : picked.relativePath,
      );
      const localPath = `handle/${systemId}/${rel}`;
      try {
        await bridge.writeWebRomHandle({
          gameId: "",
          systemId,
          localPath,
          handle: picked.handle!,
          zipEntryName: item.zipEntryName,
          fileName: item.fileName,
          sizeBytes: item.sizeBytes,
        });
        persisted.push({ ...item, localRomPath: localPath });
      } catch (err) {
        if (err instanceof RomCacheQuotaError || isQuotaExceededError(err)) {
          quotaError = err instanceof Error ? err.message : new RomCacheQuotaError().message;
          break;
        }
        throw err;
      }
      continue;
    }

    if (item.bytes) {
      const safeRel = sanitizeLocalPathSegment(item.originPath || item.fileName);
      const localPathOverride = `cache/roms/${systemId}/${safeRel}`;
      try {
        if (bridge.writeCachedRomBytesStrict) {
          const saved = await bridge.writeCachedRomBytesStrict({
            gameId: item.id,
            systemId,
            title: item.displayTitle,
            fileName: item.fileName,
            localPathOverride,
            bytes: item.bytes,
            cacheLimitBytes,
          });
          persisted.push({ ...item, localRomPath: saved.localPath });
        } else {
          const saved = await bridge.writeCachedRomBytes({
            gameId: item.id,
            systemId,
            title: item.displayTitle,
            fileName: item.fileName,
            bytes: item.bytes,
            cacheLimitBytes,
          });
          persisted.push({ ...item, localRomPath: saved.localPath });
        }
      } catch (err) {
        if (err instanceof RomCacheQuotaError || isQuotaExceededError(err)) {
          quotaError = err instanceof Error ? err.message : new RomCacheQuotaError().message;
          break;
        }
        throw err;
      }
    }
  }

  const mutations = buildStrictConnectedMutations({
    matched: persisted,
    systemId,
    libraryGames,
    verifiedSource,
    artResolver: (officialName) => buildLibretroArtUrls(systemId, officialName),
  });

  return {
    mutations,
    connectedCount: persisted.length,
    quotaError,
  };
}
