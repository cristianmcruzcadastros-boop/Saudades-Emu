import { buildDatIndexes, type DatGameEntry } from "@/lib/dat-parser";
import {
  byteSourceFromArrayBuffer,
  createStrictConnectorSession,
  finalizeStrictConnectorSession,
  processStrictConnectorEntry,
  runStrictDatConnectionCore,
  type ByteSource,
  type ConnectorProgressSnapshot,
  type StrictConnectorSession,
  type StrictDatConnectionResult,
} from "@/lib/strict-dat-connector";

export type RomConnectorWorkerFileInput =
  | {
      kind: "buffer";
      buffer: ArrayBuffer;
      fileName: string;
      relativePath: string;
      sizeBytes: number;
      hasFileHandle: boolean;
    }
  | {
      kind: "handle-meta";
      fileName: string;
      relativePath: string;
      sizeBytes: number;
      hasFileHandle: true;
    }
  | {
      kind: "ignored-meta";
      fileName: string;
      relativePath: string;
      sizeBytes: number;
      hasFileHandle?: boolean;
    };

export type RomConnectorWorkerRequest =
  | {
      type: "start";
      systemId: string;
      datEntries: DatGameEntry[];
      files: RomConnectorWorkerFileInput[];
      keepFolderHandlesWithoutCopying: boolean;
    }
  | {
      type: "init";
      systemId: string;
      datEntries: DatGameEntry[];
      keepFolderHandlesWithoutCopying: boolean;
    }
  | {
      type: "process-item";
      itemIndex: number;
      file: RomConnectorWorkerFileInput;
    }
  | {
      type: "finish";
    };

export type RomConnectorWorkerResponse =
  | { type: "ready" }
  | { type: "progress"; progress: ConnectorProgressSnapshot }
  | { type: "item-done"; itemIndex: number }
  | { type: "done"; result: StrictDatConnectionResult }
  | { type: "error"; error: string };

const workerScope = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<RomConnectorWorkerRequest>) => void) | null;
  postMessage: (msg: RomConnectorWorkerResponse, transfer?: Transferable[]) => void;
};

function toByteSource(item: RomConnectorWorkerFileInput): ByteSource {
  if (item.kind === "buffer") {
    return byteSourceFromArrayBuffer(item.fileName, item.buffer);
  }
  return {
    name: item.fileName,
    size: item.sizeBytes,
    async slice() {
      return new Uint8Array(0);
    },
  };
}

function collectTransferBuffers(result: StrictDatConnectionResult): Transferable[] {
  const unique = new Set<ArrayBuffer>();
  for (const m of result.matched) {
    if (
      m.bytes &&
      m.bytes.byteOffset === 0 &&
      m.bytes.byteLength === m.bytes.buffer.byteLength &&
      m.bytes.buffer instanceof ArrayBuffer
    ) {
      unique.add(m.bytes.buffer);
    }
  }
  return Array.from(unique);
}

let activeSession: StrictConnectorSession | null = null;
let messageQueue: Promise<void> = Promise.resolve();

async function handleWorkerMessage(msg: RomConnectorWorkerRequest | undefined): Promise<void> {
  if (!msg) return;

  if (msg.type === "start") {
    activeSession = null;
    const datIndexes = buildDatIndexes(msg.datEntries);
    const entries = msg.files.map((item) => ({
      source: toByteSource(item),
      relativePath: item.relativePath,
      hasFileHandle: Boolean(item.hasFileHandle),
    }));

    const result = await runStrictDatConnectionCore({
      entries,
      systemId: msg.systemId,
      datEntries: msg.datEntries,
      datIndexes,
      keepFolderHandlesWithoutCopying: msg.keepFolderHandlesWithoutCopying,
      onProgress: (progress) => {
        workerScope.postMessage({ type: "progress", progress });
      },
    });

    workerScope.postMessage({ type: "done", result }, collectTransferBuffers(result));
    return;
  }

  if (msg.type === "init") {
    const datIndexes = buildDatIndexes(msg.datEntries);
    activeSession = createStrictConnectorSession({
      systemId: msg.systemId,
      datEntries: msg.datEntries,
      datIndexes,
      keepFolderHandlesWithoutCopying: msg.keepFolderHandlesWithoutCopying,
      onProgress: (progress) => {
        workerScope.postMessage({ type: "progress", progress });
      },
    });
    workerScope.postMessage({ type: "ready" });
    return;
  }

  if (msg.type === "process-item") {
    if (!activeSession) {
      throw new Error("Sessão do conector não inicializada no Web Worker.");
    }
    if (!activeSession.state.abortedReason) {
      await processStrictConnectorEntry(
        activeSession,
        {
          source: toByteSource(msg.file),
          relativePath: msg.file.relativePath,
          hasFileHandle: Boolean(msg.file.hasFileHandle),
        },
        msg.itemIndex,
      );
    }
    workerScope.postMessage({ type: "item-done", itemIndex: msg.itemIndex });
    return;
  }

  if (msg.type === "finish") {
    if (!activeSession) {
      throw new Error("Sessão do conector não inicializada no Web Worker.");
    }
    const result = finalizeStrictConnectorSession(activeSession);
    activeSession = null;
    workerScope.postMessage({ type: "done", result }, collectTransferBuffers(result));
  }
}

workerScope.onmessage = (ev: MessageEvent<RomConnectorWorkerRequest>) => {
  messageQueue = messageQueue
    .then(() => handleWorkerMessage(ev.data))
    .catch((err) => {
      activeSession = null;
      workerScope.postMessage({
        type: "error",
        error: err instanceof Error ? err.message : "Erro ao processar arquivos no Web Worker.",
      });
    });
};
