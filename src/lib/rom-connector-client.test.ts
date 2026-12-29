import { zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FILE_NOT_READABLE_MESSAGE,
  pickSingleRomFileForConnector,
  readFileToWorkerPayload,
  RomFileNotReadableError,
  startStrictDatConnectorJob,
  type ConnectorPickedInput,
} from "@/lib/rom-connector-client";
import type {
  RomConnectorWorkerRequest,
  RomConnectorWorkerResponse,
} from "@/workers/rom-connector.worker";

function containsFileObject(value: unknown, seen = new Set<unknown>()): boolean {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (typeof File !== "undefined" && value instanceof File) return true;
  if (Array.isArray(value)) return value.some((item) => containsFileObject(item, seen));
  for (const v of Object.values(value as Record<string, unknown>)) {
    if (containsFileObject(v, seen)) return true;
  }
  return false;
}

describe("rom-connector-client main-thread buffer reading & transfer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reads ROM and individual .zip bytes into an ArrayBuffer on the main thread and transfers them without sending any File to Worker", async () => {
    const zipBytes = zipSync({ "mslug.bin": new Uint8Array([0x01, 0x02, 0x03, 0x04]) });
    const zipFile = new File([zipBytes], "mslug.zip", { type: "application/zip" });

    const payload = await readFileToWorkerPayload(zipFile, "mslug.zip", false, "arcade");
    expect(payload.kind).toBe("buffer");
    if (payload.kind !== "buffer") throw new Error("expected buffer payload");
    expect(payload.buffer).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(payload.buffer)).toEqual(zipBytes);

    const postedMessages: { data: RomConnectorWorkerRequest; transfer: Transferable[] }[] = [];

    class MockWorker {
      onmessage: ((ev: MessageEvent<RomConnectorWorkerResponse>) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      terminate = vi.fn();

      postMessage = vi.fn((data: RomConnectorWorkerRequest, transfer: Transferable[] = []) => {
        postedMessages.push({ data, transfer });
        queueMicrotask(() => {
          this.onmessage?.({
            data: {
              type: "done",
              result: {
                matched: [],
                filesRead: 1,
                ignoredCount: 0,
                rarIgnoredCount: 0,
                ignoredNames: [],
              },
            },
          } as unknown as MessageEvent<RomConnectorWorkerResponse>);
        });
      });
    }

    vi.stubGlobal("Worker", MockWorker);

    const inputs: ConnectorPickedInput[] = [
      {
        fileName: "mslug.zip",
        relativePath: "mslug.zip",
        sizeBytes: zipBytes.byteLength,
        payload,
      },
    ];

    const job = startStrictDatConnectorJob({
      systemId: "arcade",
      datEntries: [],
      inputs,
      keepFolderHandlesWithoutCopying: false,
    });

    const res = await job.promise;
    expect(res.filesRead).toBe(1);
    expect(postedMessages).toHaveLength(1);
    expect(postedMessages[0]!.data.type).toBe("start");
    expect(containsFileObject(postedMessages[0]!.data)).toBe(false);
    expect(postedMessages[0]!.transfer).toEqual([payload.buffer]);
  });

  it("ignores .rar files and skips loading huge container files into RAM when a folder handle is present", async () => {
    const rarFile = new File([new Uint8Array([0x52, 0x61, 0x72, 0x21])], "pack.rar");
    const rarPayload = await readFileToWorkerPayload(rarFile, "pack.rar", true, "snes");
    expect(rarPayload.kind).toBe("ignored-meta");

    const chdFile = new File([new Uint8Array([0x4d, 0x43, 0x48, 0x44])], "Tekken 3 (USA).chd");
    const chdPayload = await readFileToWorkerPayload(chdFile, "Tekken 3 (USA).chd", true, "ps1");
    expect(chdPayload.kind).toBe("handle-meta");
  });

  it("reads folder FileSystemFileHandle entries one file at a time into ArrayBuffers without raw File in Worker messages", async () => {
    const romBytes = new Uint8Array([0x10, 0x20, 0x30, 0x40]);
    const readmeGetFile = vi.fn(async () => new File([new Uint8Array([1, 2])], "readme.txt"));
    const rarGetFile = vi.fn(async () => new File([new Uint8Array([1, 2])], "ignored.rar"));
    const romGetFile = vi.fn(async () => new File([romBytes], "Chrono Trigger (USA).sfc"));

    const posted: { data: RomConnectorWorkerRequest; transfer: Transferable[] }[] = [];

    class StreamingMockWorker {
      onmessage: ((ev: MessageEvent<RomConnectorWorkerResponse>) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      terminate = vi.fn();

      postMessage = vi.fn((data: RomConnectorWorkerRequest, transfer: Transferable[] = []) => {
        posted.push({ data, transfer });
        queueMicrotask(() => {
          if (data.type === "init") {
            this.onmessage?.({
              data: { type: "ready" },
            } as unknown as MessageEvent<RomConnectorWorkerResponse>);
          } else if (data.type === "process-item") {
            this.onmessage?.({
              data: { type: "item-done", itemIndex: data.itemIndex },
            } as unknown as MessageEvent<RomConnectorWorkerResponse>);
          } else if (data.type === "finish") {
            this.onmessage?.({
              data: {
                type: "done",
                result: {
                  matched: [],
                  filesRead: 3,
                  ignoredCount: 2,
                  rarIgnoredCount: 1,
                  ignoredNames: [
                    "readme.txt",
                    "ignored.rar (.rar não suportado — descompacte na pasta)",
                  ],
                },
              },
            } as unknown as MessageEvent<RomConnectorWorkerResponse>);
          }
        });
      });
    }

    vi.stubGlobal("Worker", StreamingMockWorker);

    const inputs: ConnectorPickedInput[] = [
      {
        fileName: "readme.txt",
        relativePath: "readme.txt",
        sizeBytes: 2,
        handle: { getFile: readmeGetFile } as unknown as FileSystemFileHandle,
      },
      {
        fileName: "ignored.rar",
        relativePath: "ignored.rar",
        sizeBytes: 2,
        handle: { getFile: rarGetFile } as unknown as FileSystemFileHandle,
      },
      {
        fileName: "Chrono Trigger (USA).sfc",
        relativePath: "Chrono Trigger (USA).sfc",
        sizeBytes: romBytes.byteLength,
        handle: { getFile: romGetFile } as unknown as FileSystemFileHandle,
      },
    ];

    const job = startStrictDatConnectorJob({
      systemId: "snes",
      datEntries: [],
      inputs,
      keepFolderHandlesWithoutCopying: true,
    });

    await job.promise;

    expect(readmeGetFile).not.toHaveBeenCalled();
    expect(rarGetFile).not.toHaveBeenCalled();
    expect(romGetFile).toHaveBeenCalledTimes(1);
    expect(posted.map((p) => p.data.type)).toEqual([
      "init",
      "process-item",
      "process-item",
      "process-item",
      "finish",
    ]);
    for (const p of posted) {
      expect(containsFileObject(p.data)).toBe(false);
    }
    const romMsg = posted[3]!;
    expect(romMsg.data.type).toBe("process-item");
    if (romMsg.data.type === "process-item") {
      expect(romMsg.data.file.kind).toBe("buffer");
      if (romMsg.data.file.kind === "buffer") {
        expect(romMsg.transfer).toEqual([romMsg.data.file.buffer]);
      }
    }
  });

  it("captures NotReadableError on the main thread and converts it into a clear Portuguese locked-file message", async () => {
    const lockedRom = new File([new Uint8Array([1, 2, 3])], "locked.sfc");
    Object.defineProperty(lockedRom, "arrayBuffer", {
      value: vi.fn(async () => {
        throw new DOMException(
          "The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.",
          "NotReadableError",
        );
      }),
    });

    await expect(
      readFileToWorkerPayload(lockedRom, "locked.sfc", false, "snes"),
    ).rejects.toMatchObject({
      name: "NotReadableError",
      message: FILE_NOT_READABLE_MESSAGE,
    });

    // Also test single ROM picker onchange flow propagating RomFileNotReadableError
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName) as HTMLInputElement;
      if (tagName.toLowerCase() === "input") {
        el.click = () => {
          Object.defineProperty(el, "files", {
            configurable: true,
            value: [lockedRom],
          });
          el.onchange?.(new Event("change"));
        };
      }
      return el;
    }) as typeof document.createElement);

    await expect(pickSingleRomFileForConnector("snes")).rejects.toBeInstanceOf(
      RomFileNotReadableError,
    );
  });
});
