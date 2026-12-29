import { DEMO_ACHIEVEMENTS_MESSAGE, isDemoModeActive } from "@/lib/demo-mode";
import type { GameAchievement, GameAchievementSource } from "@/lib/library-core";

export interface RequestGameAchievementsInput {
  gameTitle: string;
  systemName: string;
  officialName?: string | undefined;
  year?: number | undefined;
  mode: "generate" | "append";
  existingTitles?: string[] | undefined;
}

export interface RequestGameAchievementsSuccess {
  ok: true;
  achievements: GameAchievement[];
  sources: GameAchievementSource[];
}

export interface RequestGameAchievementsFailure {
  ok: false;
  configured: boolean;
  reason?: string | undefined;
  message: string;
}

export type RequestGameAchievementsResult =
  RequestGameAchievementsSuccess | RequestGameAchievementsFailure;

export async function requestGameAchievements(
  input: RequestGameAchievementsInput,
  options?: { demoMode?: boolean | undefined },
): Promise<RequestGameAchievementsResult> {
  if (options?.demoMode ?? isDemoModeActive()) {
    return {
      ok: false,
      configured: false,
      reason: "demo-mode",
      message: DEMO_ACHIEVEMENTS_MESSAGE,
    };
  }

  try {
    const response = await fetch("/api/achievements/generate", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    });

    const data = (await response.json().catch(() => null)) as {
      ok?: unknown;
      configured?: unknown;
      achievements?: unknown;
      sources?: unknown;
      reason?: unknown;
      message?: unknown;
    } | null;

    if (!response.ok || !data || data.ok !== true || !Array.isArray(data.achievements)) {
      return {
        ok: false,
        configured: data?.configured === false ? false : true,
        reason: typeof data?.reason === "string" ? data.reason : undefined,
        message:
          typeof data?.message === "string" && data.message.trim()
            ? data.message
            : "Não foi possível gerar conquistas agora. Tente novamente em instantes.",
      };
    }

    return {
      ok: true,
      achievements: data.achievements as GameAchievement[],
      sources: Array.isArray(data.sources) ? (data.sources as GameAchievementSource[]) : [],
    };
  } catch {
    return {
      ok: false,
      configured: true,
      reason: "network",
      message: "Sem conexão com o servidor para buscar conquistas agora.",
    };
  }
}
