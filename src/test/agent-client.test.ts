import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_OFFLINE_ERROR_MESSAGE,
  AGENT_PAIRING_STORAGE_KEY,
  AGENT_ROM_PLACEHOLDER,
  getAgentProbeBackoffStateForTests,
  launchViaAgent,
  pairDesktopAgent,
  probeDesktopAgent,
  removeAgentCachedRom,
  resetAgentClientStateForTests,
  saveStoredAgentPairing,
  scanFolderViaAgent,
  unpairDesktopAgent,
  useDesktopAgent,
  wakeDesktopAgentAndWait,
} from "@/lib/agent-client";

function AgentHookHarness(props: { autoProbe?: boolean; onDemand?: boolean }) {
  const agent = useDesktopAgent({
    autoProbe: props.autoProbe,
    onDemand: props.onDemand,
    allowInTest: true,
  });
  return createElement("div", { "data-testid": "agent-connected" }, String(agent.connected));
}

describe("Desktop Agent Client", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    localStorage.clear();
    resetAgentClientStateForTests();
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back across ports 48720..48725 during probeDesktopAgent", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:48720/")) {
        throw new Error("ECONNREFUSED");
      }
      if (url.startsWith("http://127.0.0.1:48721/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "saudades-agent",
            version: "1.0.0",
            port: 48721,
            platform: "win32",
            paired: false,
            emulators: { pcsx2: { version: "2.0" } },
            allowedFolderCount: 2,
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });

    const snap = await probeDesktopAgent({ timeoutMs: 250 });
    expect(snap.connected).toBe(true);
    expect(snap.port).toBe(48721);
    expect(snap.paired).toBe(false);
    expect(snap.emulators["pcsx2"]?.version).toBe("2.0");
    expect(snap.allowedFolderCount).toBe(2);
  });

  it("does NOT fire background polling to 48720..48725 when no PC Agent pairing exists, unless onDemand is true", () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const { rerender } = render(
      createElement(AgentHookHarness, { autoProbe: true, onDemand: false }),
    );
    expect(fetchMock).not.toHaveBeenCalled();

    rerender(createElement(AgentHookHarness, { autoProbe: true, onDemand: true }));
    expect(fetchMock).toHaveBeenCalled();
  });

  it("uses remembered port only on background probes and pauses after consecutive offline failures", async () => {
    saveStoredAgentPairing({ token: "t".repeat(64), port: 48722 });
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    // 1st background failure: probes ONLY port 48722
    await probeDesktopAgent({ preferredPortOnly: true, timeoutMs: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://127.0.0.1:48722/status");

    // Immediate 2nd non-forced call is blocked by exponential backoff
    await probeDesktopAgent({ preferredPortOnly: true, timeoutMs: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Force probe #2 trips pause threshold -> auto-probes stay paused
    await probeDesktopAgent({ force: true, preferredPortOnly: true, timeoutMs: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getAgentProbeBackoffStateForTests().autoProbePausedUntilManual).toBe(true);

    await probeDesktopAgent({ preferredPortOnly: true, timeoutMs: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("normalizes connection refused on launchViaAgent into a friendly offline error", async () => {
    saveStoredAgentPairing({ token: "b".repeat(64), port: 48720 });
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "saudades-agent",
            version: "1.0.0",
            port: 48720,
            platform: "win32",
            paired: true,
            emulators: {},
            allowedFolderCount: 0,
          }),
          { status: 200 },
        );
      }
      throw new TypeError("Failed to fetch");
    });

    await expect(
      launchViaAgent({
        gameId: "nes-smb3",
        systemId: "nes",
        title: "Super Mario Bros. 3",
        emulatorId: "retroarch",
        args: [AGENT_ROM_PLACEHOLDER],
      }),
    ).rejects.toThrow(AGENT_OFFLINE_ERROR_MESSAGE);
  });

  it("pairs with user confirmation, persists token in localStorage, sends token on calls, and clears on unpair", async () => {
    const expectedToken = "a".repeat(64);

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url === "http://127.0.0.1:48720/status") {
        const hasToken = headers["X-Saudades-Agent-Token"] === expectedToken;
        return new Response(
          JSON.stringify({
            ok: true,
            service: "saudades-agent",
            version: "1.0.0",
            port: 48720,
            platform: "linux",
            paired: hasToken,
            emulators: {},
            allowedFolderCount: 1,
          }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:48720/pair") {
        return new Response(
          JSON.stringify({ ok: true, paired: true, pairingToken: expectedToken }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:48720/scan-folder") {
        expect(headers["X-Saudades-Agent-Token"]).toBe(expectedToken);
        return new Response(
          JSON.stringify({
            ok: true,
            canceled: false,
            folderPath: "/home/user/ROMs/PS2",
            files: [
              {
                path: "/home/user/ROMs/PS2/GOW.iso",
                name: "GOW.iso",
                sizeBytes: 4096,
                crc32s: ["1234ABCD"],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:48720/launch") {
        expect(headers["X-Saudades-Agent-Token"]).toBe(expectedToken);
        return new Response(JSON.stringify({ ok: true, jobId: "job-77" }), { status: 202 });
      }
      if (url === "http://127.0.0.1:48720/cache/remove") {
        expect(headers["X-Saudades-Agent-Token"]).toBe(expectedToken);
        return new Response(
          JSON.stringify({ ok: true, freedBytes: 1024, preservedExternalFile: false }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:48720/unpair") {
        expect(headers["X-Saudades-Agent-Token"]).toBe(expectedToken);
        return new Response(JSON.stringify({ ok: true, paired: false }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });

    const pairRes = await pairDesktopAgent();
    expect(pairRes.paired).toBe(true);
    expect(localStorage.getItem(AGENT_PAIRING_STORAGE_KEY)).toContain(expectedToken);

    const scanRes = await scanFolderViaAgent({ systemId: "ps2", extensions: [".iso"] });
    expect(scanRes.folderPath).toBe("/home/user/ROMs/PS2");
    expect(scanRes.files).toHaveLength(1);

    const launchRes = await launchViaAgent({
      gameId: "ps2-gow",
      systemId: "ps2",
      title: "God of War",
      emulatorId: "pcsx2",
      args: [AGENT_ROM_PLACEHOLDER],
    });
    expect(launchRes.jobId).toBe("job-77");

    const removeRes = await removeAgentCachedRom({ gameId: "ps2-gow" });
    expect(removeRes.freedBytes).toBe(1024);

    await unpairDesktopAgent();
    expect(localStorage.getItem(AGENT_PAIRING_STORAGE_KEY)).toBeNull();
  });

  it("wakes SAUDADES Desktop via saudades://open and polls until connected", async () => {
    let attempts = 0;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "http://127.0.0.1:48720/status") {
        attempts += 1;
        if (attempts >= 2) {
          return new Response(
            JSON.stringify({
              ok: true,
              service: "saudades-agent",
              version: "1.0.0",
              port: 48720,
              platform: "win32",
              paired: true,
              emulators: {},
              allowedFolderCount: 0,
            }),
            { status: 200 },
          );
        }
      }
      throw new Error("still waking");
    });

    const dispatchProtocol = vi.fn();
    const snap = await wakeDesktopAgentAndWait({
      protocolUrl: "saudades://open",
      pollIntervalMs: 5,
      timeoutMs: 500,
      dispatchProtocol,
    });

    expect(dispatchProtocol).toHaveBeenCalledWith("saudades://open");
    expect(snap.connected).toBe(true);
    expect(snap.paired).toBe(true);
  });
});
