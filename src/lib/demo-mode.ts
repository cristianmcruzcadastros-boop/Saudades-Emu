/**
 * Modo Demonstração centralizado (`VITE_DEMO_MODE=true`).
 *
 * Quando `VITE_DEMO_MODE` não está definido como `"true"`, todos os fluxos
 * reais do SAUDADES permanecem 100% inalterados.
 */
export function isDemoModeEnv(value?: string | boolean | undefined): boolean {
  if (typeof value === "boolean") return value;
  return (
    String(value ?? "")
      .trim()
      .toLowerCase() === "true"
  );
}

export const IS_DEMO_MODE: boolean = isDemoModeEnv(import.meta.env?.["VITE_DEMO_MODE"]);

/** Consoles destacados na vitrine inicial do Modo Demonstração. */
export const DEMO_FAVORITE_SYSTEM_IDS: readonly string[] = [
  "snes",
  "megadrive",
  "ps1",
  "mastersystem",
  "nes",
  "gba",
];

/** Consoles visitados recentemente na vitrine inicial do Modo Demonstração. */
export const DEMO_RECENT_SYSTEM_IDS: readonly string[] = [
  "snes",
  "megadrive",
  "mastersystem",
  "ps1",
  "n64",
];

export interface DemoHistorySeed {
  gameId: string;
  plays: number;
  playTimeSeconds: number;
  lastPlayedOffsetMs: number;
  favorite?: boolean | undefined;
}

/**
 * Registros leves de vitrine aplicados somente sobre os jogos de exemplo
 * já existentes quando o storage ainda está vazio e `IS_DEMO_MODE === true`.
 */
export const DEMO_HISTORY_SEEDS: readonly DemoHistorySeed[] = [
  {
    gameId: "seed-snes-2", // Super Mario World
    plays: 5,
    playTimeSeconds: 4320,
    lastPlayedOffsetMs: 1000 * 60 * 18,
    favorite: true,
  },
  {
    gameId: "seed-megadrive-0", // Sonic the Hedgehog 2
    plays: 4,
    playTimeSeconds: 3180,
    lastPlayedOffsetMs: 1000 * 60 * 60 * 3,
    favorite: true,
  },
  {
    gameId: "seed-mastersystem-0", // Alex Kidd in Miracle World
    plays: 3,
    playTimeSeconds: 2100,
    lastPlayedOffsetMs: 1000 * 60 * 60 * 11,
    favorite: true,
  },
  {
    gameId: "seed-ps1-0", // Final Fantasy VII
    plays: 2,
    playTimeSeconds: 5400,
    lastPlayedOffsetMs: 1000 * 60 * 60 * 26,
    favorite: false,
  },
  {
    gameId: "seed-snes-1", // Chrono Trigger
    plays: 2,
    playTimeSeconds: 3960,
    lastPlayedOffsetMs: 1000 * 60 * 60 * 50,
    favorite: true,
  },
  {
    gameId: "seed-nes-0", // Super Mario Bros. 3
    plays: 1,
    playTimeSeconds: 1500,
    lastPlayedOffsetMs: 1000 * 60 * 60 * 74,
    favorite: false,
  },
];

export const DEMO_ACHIEVEMENTS_MESSAGE =
  "Modo Demonstração: a geração automática por IA está desativada nesta vitrine pública. Você ainda pode criar e marcar conquistas manualmente.";

export const DEMO_AGENT_MESSAGE =
  "Modo Demonstração: a conexão com o Agente PC local está desativada nesta vitrine web.";

export const DEMO_EXTERNAL_SOURCE_MESSAGE =
  "Modo Demonstração: consultas a fontes externas com chave de API ficam desativadas nesta vitrine pública. Libretro Thumbnails e Wikipedia continuam disponíveis.";

export const DEMO_NO_ROM_TITLE = "Demonstração de Portfólio — sem ROM incluída";

export const DEMO_NO_ROM_DESCRIPTION =
  "Nenhuma ROM ou BIOS acompanha esta demonstração pública. Se você tiver um arquivo próprio no seu dispositivo, pode selecioná-lo localmente para testar o player web (o arquivo nunca sai do seu navegador).";

/**
 * Aplica histórico e favoritos leves apenas nos jogos seed quando
 * `demoMode` está ativo e o usuário ainda não possui biblioteca salva.
 */
export function applyDemoShowcaseToGames<
  T extends {
    id: string;
    plays: number;
    playTimeSeconds?: number | undefined;
    lastPlayed?: string | undefined;
    favorite: boolean;
  },
>(
  games: readonly T[],
  options?: { demoMode?: boolean | undefined; nowMs?: number | undefined },
): T[] {
  const demo = options?.demoMode ?? IS_DEMO_MODE;
  if (!demo) return games as T[];

  const hasExistingHistory = games.some((g) => g.plays > 0 || Boolean(g.lastPlayed));
  if (hasExistingHistory) return games as T[];

  const now = options?.nowMs ?? Date.now();
  const byId = new Map(DEMO_HISTORY_SEEDS.map((s) => [s.gameId, s]));
  return games.map((g) => {
    const seed = byId.get(g.id);
    if (!seed) return g;
    return {
      ...g,
      plays: seed.plays,
      playTimeSeconds: seed.playTimeSeconds,
      lastPlayed: new Date(now - seed.lastPlayedOffsetMs).toISOString(),
      favorite: seed.favorite ?? g.favorite,
    };
  });
}

/**
 * Retorna a lista inicial de consoles favoritos para o Modo Demonstração
 * sem sobrescrever preferências já salvas pelo visitante.
 */
export function getDemoInitialFavoriteSystemIds(demoMode: boolean = IS_DEMO_MODE): string[] {
  return demoMode ? [...DEMO_FAVORITE_SYSTEM_IDS] : [];
}

/**
 * Retorna a lista inicial de consoles recentes para o Modo Demonstração
 * sem sobrescrever preferências já salvas pelo visitante.
 */
export function getDemoInitialRecentSystemIds(demoMode: boolean = IS_DEMO_MODE): string[] {
  return demoMode ? [...DEMO_RECENT_SYSTEM_IDS] : [];
}
