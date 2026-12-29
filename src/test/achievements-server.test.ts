import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACHIEVEMENTS_MODEL,
  clearAchievementsRateLimitForTest,
  extractGroundingSourcesFromInteraction,
  handleAchievementsApiRequest,
  type AchievementsGeminiClient,
} from "@/lib/achievements.server";

function makeRequest(body: unknown, method = "POST", ip = "203.0.113.10"): Request {
  const init: RequestInit = {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  };
  return new Request("http://localhost:3000/api/achievements/generate", init);
}

describe("server achievements route (/api/achievements/generate)", () => {
  beforeEach(() => {
    clearAchievementsRateLimitForTest();
  });

  it("rejects non-POST methods and invalid payloads with clear pt-BR errors", async () => {
    const resGet = await handleAchievementsApiRequest(makeRequest({}, "GET"), { apiKey: "k" });
    expect(resGet.status).toBe(405);

    const resMissingTitle = await handleAchievementsApiRequest(
      makeRequest({ gameTitle: "   ", systemName: "SNES" }),
      { apiKey: "k" },
    );
    expect(resMissingTitle.status).toBe(400);
    const jsonMissing = (await resMissingTitle.json()) as { reason?: string };
    expect(jsonMissing.reason).toBe("validation");

    const resBadMode = await handleAchievementsApiRequest(
      makeRequest({ gameTitle: "Super Metroid", mode: "delete-all" }),
      { apiKey: "k" },
    );
    expect(resBadMode.status).toBe(400);
  });

  it("returns 503 not-configured cleanly when GEMINI_API_KEY is absent", async () => {
    const prevEnv = process.env["GEMINI_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    try {
      const res = await handleAchievementsApiRequest(
        makeRequest({ gameTitle: "Chrono Trigger", systemName: "Super Nintendo" }),
        { apiKey: "" },
      );
      expect(res.status).toBe(503);
      const body = (await res.json()) as { ok: boolean; configured: boolean; reason?: string };
      expect(body.ok).toBe(false);
      expect(body.configured).toBe(false);
      expect(body.reason).toBe("not-configured");
    } finally {
      if (prevEnv !== undefined) process.env["GEMINI_API_KEY"] = prevEnv;
    }
  });

  it("calls Interactions API with gemini-4-hydrogen, google_search, store:false and extracts safe citations", async () => {
    const createSpy = vi.fn<AchievementsGeminiClient["interactions"]["create"]>(async () => ({
      output_text: JSON.stringify({
        achievements: [
          {
            title: "Primeiro Chefe da Floresta",
            description: "Derrote o guardião da primeira área de Chrono Trigger.",
            difficulty: "facil",
            category: "progressao",
          },
          {
            title: "Segredo da Era Pré-Histórica",
            description: "Encontre a passagem secreta na caverna.",
            difficulty: "media",
            category: "exploracao",
          },
        ],
      }),
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "text",
              text: "...",
              annotations: [
                {
                  type: "url_citation",
                  url: "https://chrono.fandom.com/wiki/Chrono_Trigger",
                  title: "Chrono Wiki",
                },
                {
                  type: "url_citation",
                  url: "javascript:alert(1)",
                  title: "Unsafe",
                },
                {
                  type: "url_citation",
                  url: "https://chrono.fandom.com/wiki/Chrono_Trigger",
                  title: "Duplicate",
                },
              ],
            },
          ],
        },
      ],
    }));

    let idSeq = 0;
    const res = await handleAchievementsApiRequest(
      makeRequest({
        gameTitle: "Chrono Trigger",
        systemName: "Super Nintendo",
        year: 1995,
        mode: "generate",
      }),
      {
        apiKey: "server-secret-test-key",
        createClient: () => ({ interactions: { create: createSpy } }),
        createId: () => `ach-${++idSeq}`,
      },
    );

    expect(res.status).toBe(200);
    expect(createSpy).toHaveBeenCalledTimes(1);
    const callArg = createSpy.mock.calls[0]![0];
    expect(callArg["model"]).toBe(ACHIEVEMENTS_MODEL);
    expect(callArg["store"]).toBe(false);
    expect(callArg["tools"]).toEqual([{ type: "google_search" }]);
    expect(callArg["response_format"]).toMatchObject({
      type: "text",
      mime_type: "application/json",
    });

    const body = (await res.json()) as {
      ok: boolean;
      achievements: Array<{ id: string; title: string; completed: boolean; source?: string }>;
      sources?: Array<{ url: string; title?: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.achievements).toHaveLength(2);
    expect(body.achievements[0]).toMatchObject({
      id: "ach-1",
      title: "Primeiro Chefe da Floresta",
      completed: false,
      source: "ai",
    });
    expect(body.sources).toEqual([
      { url: "https://chrono.fandom.com/wiki/Chrono_Trigger", title: "Chrono Wiki" },
    ]);
  });

  it("caps existingTitles at 40 and deduplicates returned items in append mode", async () => {
    const createSpy = vi.fn<AchievementsGeminiClient["interactions"]["create"]>(async () => ({
      output_text: JSON.stringify({
        achievements: [
          {
            title: "Existing One",
            description: "Should be filtered out because it already exists.",
            difficulty: "facil",
            category: "progressao",
          },
          {
            title: "Novo Desafio Inédito",
            description: "Complete o modo extra sem usar continues.",
            difficulty: "dificil",
            category: "habilidade",
          },
        ],
      }),
    }));

    const tooManyTitles = Array.from({ length: 55 }, (_, idx) =>
      idx === 0 ? "Existing One" : `Title ${idx}`,
    );

    const res = await handleAchievementsApiRequest(
      makeRequest({
        gameTitle: "Sonic 2",
        systemName: "Mega Drive",
        mode: "append",
        existingTitles: tooManyTitles,
      }),
      {
        apiKey: "server-secret-test-key",
        createClient: () => ({ interactions: { create: createSpy } }),
        createId: () => "new-id-1",
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      achievements: Array<{ title: string }>;
    };
    expect(body.achievements.map((a) => a.title)).toEqual(["Novo Desafio Inédito"]);
    const promptSent = String(createSpy.mock.calls[0]![0]["input"]);
    expect(promptSent).toContain("Title 39");
    expect(promptSent).not.toContain("Title 45");
  });

  it("enforces in-memory rate limiting and never leaks secrets on upstream errors", async () => {
    const createSpy = vi.fn<AchievementsGeminiClient["interactions"]["create"]>(async () => ({
      output_text: JSON.stringify({
        achievements: [
          {
            title: "Meta 1",
            description: "Desc",
            difficulty: "facil",
            category: "progressao",
          },
        ],
      }),
    }));

    const deps = {
      apiKey: "super-secret-xyz",
      createClient: () => ({ interactions: { create: createSpy } }),
      rateLimitMaxRequests: 2,
      rateLimitWindowMs: 60_000,
      now: () => 1_000_000,
    };

    const r1 = await handleAchievementsApiRequest(makeRequest({ gameTitle: "Game A" }), deps);
    const r2 = await handleAchievementsApiRequest(makeRequest({ gameTitle: "Game A" }), deps);
    const r3 = await handleAchievementsApiRequest(makeRequest({ gameTitle: "Game A" }), deps);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);

    clearAchievementsRateLimitForTest();
    const failSpy = vi.fn<AchievementsGeminiClient["interactions"]["create"]>(async () => {
      throw new Error("boom with super-secret-xyz");
    });
    const rErr = await handleAchievementsApiRequest(makeRequest({ gameTitle: "Game A" }), {
      apiKey: "super-secret-xyz",
      createClient: () => ({ interactions: { create: failSpy } }),
    });
    const textErr = await rErr.text();
    expect(rErr.status).toBe(502);
    expect(textErr).not.toContain("super-secret-xyz");
  });

  it("extractGroundingSourcesFromInteraction ignores malformed annotations safely", () => {
    expect(
      extractGroundingSourcesFromInteraction({
        steps: [
          {
            type: "tool_call",
            content: [
              {
                type: "text",
                annotations: [{ type: "url_citation", url: "https://ignored.example" }],
              },
            ],
          },
          {
            type: "model_output",
            content: [
              {
                type: "text",
                annotations: [
                  { type: "url_citation", url: "https://retropie.org.uk/guide", title: "Guide" },
                  { type: "url_citation", url: "ftp://bad.example" },
                ],
              },
            ],
          },
        ],
      }),
    ).toEqual([{ url: "https://retropie.org.uk/guide", title: "Guide" }]);
  });
});
