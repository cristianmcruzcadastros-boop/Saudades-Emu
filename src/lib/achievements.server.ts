import { GoogleGenAI } from "@google/genai";

import {
  sanitizeAchievementSources,
  sanitizeHttpUrl,
  type AchievementCategory,
  type AchievementDifficulty,
  type GameAchievement,
  type GameAchievementSource,
} from "@/lib/library-core";

export const ACHIEVEMENTS_MODEL = "gemini-4-hydrogen";
const MAX_BODY_BYTES = 32_768;
const MAX_TITLE_LENGTH = 160;
const MAX_SYSTEM_LENGTH = 80;
const MAX_EXISTING_TITLES = 40;
const MAX_SOURCES_RETURNED = 6;
const DEFAULT_RATE_WINDOW_MS = 60_000;
const DEFAULT_RATE_MAX_REQUESTS = 6;

export interface AchievementsRequestPayload {
  gameTitle: string;
  systemName?: string | undefined;
  officialName?: string | undefined;
  year?: number | undefined;
  mode?: "generate" | "append" | undefined;
  existingTitles?: string[] | undefined;
}

export interface AchievementsApiResponse {
  ok: boolean;
  configured: boolean;
  mode?: "generate" | "append" | undefined;
  achievements?: GameAchievement[] | undefined;
  sources?: GameAchievementSource[] | undefined;
  reason?: "validation" | "not-configured" | "rate-limit" | "auth" | "server" | undefined;
  message?: string | undefined;
}

export interface GeminiInteractionStepBlock {
  type?: string | undefined;
  annotations?:
    | Array<{
        type?: string | undefined;
        url?: string | undefined;
        title?: string | undefined;
      }>
    | undefined;
  text?: string | undefined;
}

export interface GeminiInteractionStep {
  type?: string | undefined;
  content?: GeminiInteractionStepBlock[] | undefined;
}

export interface GeminiInteractionResult {
  output_text?: string | undefined;
  steps?: GeminiInteractionStep[] | undefined;
}

export interface AchievementsGeminiClient {
  interactions: {
    create: (params: Record<string, unknown>) => Promise<GeminiInteractionResult>;
  };
}

export interface AchievementsServerDeps {
  apiKey?: string | undefined;
  createClient?: ((apiKey: string) => AchievementsGeminiClient) | undefined;
  now?: (() => number) | undefined;
  createId?: (() => string) | undefined;
  rateLimitWindowMs?: number | undefined;
  rateLimitMaxRequests?: number | undefined;
}

const rateBuckets = new Map<string, number[]>();

export function clearAchievementsRateLimitForTest(): void {
  rateBuckets.clear();
}

function defaultCreateClient(apiKey: string): AchievementsGeminiClient {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
  return ai as unknown as AchievementsGeminiClient;
}

const ACHIEVEMENTS_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    achievements: {
      type: "array",
      description:
        "Lista de conquistas e desafios equilibrados para o jogo em português do Brasil.",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "Nome curto e memorável da conquista em português (máximo 8 palavras).",
          },
          description: {
            type: "string",
            description:
              "Objetivo claro e específico baseado em fases, chefes, itens ou modos reais do jogo.",
          },
          difficulty: {
            type: "string",
            enum: ["facil", "media", "dificil"],
            description: "Dificuldade justa: facil, media ou dificil.",
          },
          category: {
            type: "string",
            enum: ["progressao", "exploracao", "habilidade", "colecao"],
            description: "Categoria do desafio.",
          },
        },
        required: ["title", "description", "difficulty", "category"],
      },
    },
  },
  required: ["achievements"],
} as const;

function jsonResponse(body: AchievementsApiResponse, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function extractClientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 64);
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "local-client";
}

function checkRateLimit(
  clientKey: string,
  nowMs: number,
  windowMs: number,
  maxRequests: number,
): boolean {
  const cutoff = nowMs - windowMs;
  const previous = (rateBuckets.get(clientKey) ?? []).filter((ts) => ts > cutoff);
  if (previous.length >= maxRequests) {
    rateBuckets.set(clientKey, previous);
    return false;
  }
  previous.push(nowMs);
  rateBuckets.set(clientKey, previous);
  return true;
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function sanitizeExistingTitles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (clean.length >= MAX_EXISTING_TITLES) break;
    const text = sanitizeText(item, MAX_TITLE_LENGTH);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(text);
  }
  return clean;
}

function normalizeDifficulty(raw: unknown): AchievementDifficulty {
  if (raw === "facil" || raw === "media" || raw === "dificil") return raw;
  return "media";
}

function normalizeCategory(raw: unknown): AchievementCategory | undefined {
  if (raw === "progressao" || raw === "exploracao" || raw === "habilidade" || raw === "colecao") {
    return raw;
  }
  return undefined;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1]?.trim() || trimmed;
}

function extractOutputText(interaction: GeminiInteractionResult): string {
  if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (!Array.isArray(interaction.steps)) return "";
  const chunks: string[] = [];
  for (const step of interaction.steps) {
    if (step?.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const block of step.content) {
      if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) {
        chunks.push(block.text.trim());
      }
    }
  }
  return chunks.join("\n").trim();
}

export function extractGroundingSourcesFromInteraction(
  interaction: GeminiInteractionResult,
): GameAchievementSource[] | undefined {
  if (!Array.isArray(interaction.steps)) return undefined;
  const collected: GameAchievementSource[] = [];
  for (const step of interaction.steps) {
    if (step?.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const block of step.content) {
      if (block?.type !== "text" || !Array.isArray(block.annotations)) continue;
      for (const ann of block.annotations) {
        if (ann?.type !== "url_citation" || typeof ann.url !== "string") continue;
        const safeUrl = sanitizeHttpUrl(ann.url);
        if (!safeUrl) continue;
        const title =
          typeof ann.title === "string"
            ? ann.title.replace(/\s+/g, " ").trim().slice(0, 140)
            : undefined;
        collected.push({
          url: safeUrl,
          ...(title ? { title } : {}),
        });
      }
    }
  }
  const deduped = sanitizeAchievementSources(collected);
  return deduped ? deduped.slice(0, MAX_SOURCES_RETURNED) : undefined;
}

function buildAchievementsPrompts(input: {
  gameTitle: string;
  systemName: string;
  officialName?: string | undefined;
  year?: number | undefined;
  mode: "generate" | "append";
  existingTitles: string[];
}): { systemInstruction: string; userPrompt: string } {
  const systemInstruction = [
    "Você cria listas de conquistas e desafios para entusiastas de videogames clássicos em português do Brasil.",
    "Use obrigatoriamente a busca na web para consultar fatos reais deste jogo: fases, mundos, chefes, segredos, colecionáveis, desbloqueáveis e modos de jogo.",
    "Regras de qualidade:",
    "- Nunca invente fases, chefes ou mecânicas que não existam no jogo.",
    "- Crie desafios divertidos, claros e alcançáveis por jogadores dedicados (evite metas absurdas como zerar sem levar dano de olhos vendados).",
    "- Equilibre dificuldade: conquistas 'facil' (início/progressão inicial), 'media' (exploração, segredos ou domínio intermediário) e 'dificil' (chefes finais, conclusão completa ou desafios justos de habilidade).",
    "- Responda exclusivamente em JSON válido seguindo o schema solicitado.",
  ].join("\n");

  const metaParts = [
    `Jogo: "${input.gameTitle}"`,
    `Plataforma: "${input.systemName}"`,
    input.officialName && input.officialName !== input.gameTitle
      ? `Título de catálogo: "${input.officialName}"`
      : null,
    input.year ? `Ano aproximado: ${input.year}` : null,
  ].filter(Boolean);

  if (input.mode === "append") {
    const existingBlock =
      input.existingTitles.length > 0
        ? `\nConquistas já existentes na lista (NÃO repita nenhum destes títulos nem objetivos equivalentes):\n${input.existingTitles.map((t) => `- ${t}`).join("\n")}`
        : "";
    return {
      systemInstruction,
      userPrompt: [
        ...metaParts,
        "",
        "Pesquise detalhes reais do jogo e crie exatamente 4 NOVAS conquistas inéditas e complementares.",
        "Varie entre facil, media e dificil conforme o que ainda falta explorar no jogo.",
        existingBlock,
      ]
        .filter((line) => line !== "")
        .join("\n"),
    };
  }

  return {
    systemInstruction,
    userPrompt: [
      ...metaParts,
      "",
      "Pesquise os detalhes reais deste jogo na internet e crie uma lista com 8 conquistas equilibradas e específicas:",
      "- 3 conquistas de dificuldade 'facil' (primeiras fases, mecânicas básicas ou primeiros chefes).",
      "- 3 ou 4 conquistas de dificuldade 'media' (exploração, segredos, áreas opcionais ou objetivos de habilidade moderada).",
      "- 1 ou 2 conquistas de dificuldade 'dificil' (concluir o jogo, derrotar chefe final/secreto ou desafio justo de maestria).",
    ].join("\n"),
  };
}

function classifyUpstreamError(error: unknown): {
  status: number;
  reason: "rate-limit" | "auth" | "server";
  configured: boolean;
  message: string;
} {
  const record = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const status = typeof record["status"] === "number" ? record["status"] : undefined;
  const msg = typeof record["message"] === "string" ? record["message"].toLowerCase() : "";

  if (status === 429 || msg.includes("429") || msg.includes("rate") || msg.includes("quota")) {
    return {
      status: 429,
      reason: "rate-limit",
      configured: true,
      message: "Muitas solicitações no momento. Aguarde alguns segundos e tente novamente.",
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    msg.includes("api key") ||
    msg.includes("unauthorized") ||
    msg.includes("permission")
  ) {
    return {
      status: 503,
      reason: "auth",
      configured: false,
      message: "O serviço de busca de conquistas está indisponível nesta configuração do servidor.",
    };
  }

  return {
    status: 502,
    reason: "server",
    configured: true,
    message:
      "Não foi possível consultar as informações deste jogo agora. Tente novamente em instantes.",
  };
}

export async function generateAchievementsOnServer(
  rawInput: AchievementsRequestPayload,
  deps?: AchievementsServerDeps,
): Promise<{ status: number; body: AchievementsApiResponse }> {
  const apiKey = (deps?.apiKey ?? process.env["GEMINI_API_KEY"] ?? "").trim();
  if (!apiKey) {
    return {
      status: 503,
      body: {
        ok: false,
        configured: false,
        reason: "not-configured",
        message:
          "A geração automática de conquistas com busca na web ainda não está ativa neste servidor. Você ainda pode criar suas conquistas manualmente.",
      },
    };
  }

  const gameTitle = sanitizeText(rawInput.gameTitle, MAX_TITLE_LENGTH);
  if (!gameTitle) {
    return {
      status: 400,
      body: {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Informe o título do jogo para gerar conquistas.",
      },
    };
  }

  const systemName = sanitizeText(rawInput.systemName, MAX_SYSTEM_LENGTH) || "Console Clássico";
  const officialName = sanitizeText(rawInput.officialName, MAX_TITLE_LENGTH) || undefined;
  const mode: "generate" | "append" = rawInput.mode === "append" ? "append" : "generate";
  const existingTitles = sanitizeExistingTitles(rawInput.existingTitles);
  const year =
    typeof rawInput.year === "number" &&
    Number.isInteger(rawInput.year) &&
    rawInput.year >= 1950 &&
    rawInput.year <= 2100
      ? rawInput.year
      : undefined;

  const { systemInstruction, userPrompt } = buildAchievementsPrompts({
    gameTitle,
    systemName,
    officialName,
    year,
    mode,
    existingTitles,
  });

  try {
    const client = (deps?.createClient ?? defaultCreateClient)(apiKey);
    const interaction = await client.interactions.create({
      model: ACHIEVEMENTS_MODEL,
      input: userPrompt,
      system_instruction: systemInstruction,
      tools: [{ type: "google_search" }],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: ACHIEVEMENTS_RESPONSE_SCHEMA,
      },
      store: false,
    });

    const rawText = extractOutputText(interaction);
    if (!rawText) {
      return {
        status: 502,
        body: {
          ok: false,
          configured: true,
          reason: "server",
          message: "O serviço não retornou conquistas para este título. Tente novamente.",
        },
      };
    }

    const parsed = JSON.parse(stripJsonCodeFences(rawText)) as {
      achievements?: unknown;
    };

    if (!Array.isArray(parsed?.achievements)) {
      return {
        status: 502,
        body: {
          ok: false,
          configured: true,
          reason: "server",
          message: "Resposta em formato inesperado ao montar as conquistas. Tente novamente.",
        },
      };
    }

    const blockedTitles = new Set(
      mode === "append" ? existingTitles.map((t) => t.toLowerCase()) : [],
    );
    const seenBatchTitles = new Set<string>();
    const createId = deps?.createId ?? (() => crypto.randomUUID());
    const achievements: GameAchievement[] = [];

    for (const rawItem of parsed.achievements) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
      const item = rawItem as Record<string, unknown>;
      const title = sanitizeText(item["title"], 140);
      const description = sanitizeText(item["description"], 400);
      if (!title || !description) continue;
      const key = title.toLowerCase();
      if (blockedTitles.has(key) || seenBatchTitles.has(key)) continue;
      seenBatchTitles.add(key);

      const category = normalizeCategory(item["category"]);
      achievements.push({
        id: createId(),
        title,
        description,
        difficulty: normalizeDifficulty(item["difficulty"]),
        ...(category ? { category } : {}),
        completed: false,
        source: "ai",
      });
    }

    if (achievements.length === 0) {
      return {
        status: 502,
        body: {
          ok: false,
          configured: true,
          reason: "server",
          message:
            mode === "append"
              ? "Não foi possível gerar novos desafios inéditos além dos que já existem."
              : "Nenhuma conquista válida pôde ser gerada para este jogo agora.",
        },
      };
    }

    const sources = extractGroundingSourcesFromInteraction(interaction);

    return {
      status: 200,
      body: {
        ok: true,
        configured: true,
        mode,
        achievements,
        ...(sources ? { sources } : {}),
      },
    };
  } catch (error) {
    const classified = classifyUpstreamError(error);
    return {
      status: classified.status,
      body: {
        ok: false,
        configured: classified.configured,
        reason: classified.reason,
        message: classified.message,
      },
    };
  }
}

export async function handleAchievementsApiRequest(
  request: Request,
  deps?: AchievementsServerDeps,
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Método não permitido. Utilize POST.",
      },
      405,
    );
  }

  let bodyText = "";
  try {
    bodyText = await request.text();
  } catch {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Não foi possível ler os dados enviados.",
      },
      400,
    );
  }

  if (bodyText.length > MAX_BODY_BYTES) {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Solicitação grande demais para processamento.",
      },
      413,
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Conteúdo JSON inválido.",
      },
      400,
    );
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Formato de solicitação inválido.",
      },
      400,
    );
  }

  const raw = parsedBody as Record<string, unknown>;
  const rawMode = raw["mode"];
  if (rawMode !== undefined && rawMode !== "generate" && rawMode !== "append") {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Modo de geração inválido.",
      },
      400,
    );
  }

  const gameTitle = sanitizeText(raw["gameTitle"], MAX_TITLE_LENGTH);
  if (!gameTitle) {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "validation",
        message: "Informe o nome do jogo para criar as conquistas.",
      },
      400,
    );
  }

  const nowMs = (deps?.now ?? Date.now)();
  const windowMs = deps?.rateLimitWindowMs ?? DEFAULT_RATE_WINDOW_MS;
  const maxRequests = deps?.rateLimitMaxRequests ?? DEFAULT_RATE_MAX_REQUESTS;
  const clientKey = extractClientKey(request);

  if (!checkRateLimit(clientKey, nowMs, windowMs, maxRequests)) {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        reason: "rate-limit",
        message:
          "Muitas tentativas em sequência. Aguarde alguns instantes antes de tentar novamente.",
      },
      429,
    );
  }

  const rawExisting = raw["existingTitles"];
  const result = await generateAchievementsOnServer(
    {
      gameTitle,
      systemName: typeof raw["systemName"] === "string" ? raw["systemName"] : undefined,
      officialName: typeof raw["officialName"] === "string" ? raw["officialName"] : undefined,
      year: typeof raw["year"] === "number" ? raw["year"] : undefined,
      mode: rawMode === "append" ? "append" : "generate",
      existingTitles: Array.isArray(rawExisting)
        ? rawExisting.filter((x): x is string => typeof x === "string")
        : undefined,
    },
    deps,
  );

  return jsonResponse(result.body, result.status);
}
