import { Cloud, Compass, FolderPlus, Loader2, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";

export const WELCOME_SEEN_KEY = "saudades-welcome-seen-v1";

export function hasSeenWelcome(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(WELCOME_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markWelcomeSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
  } catch {
    // Ignore storage quota errors.
  }
}

interface WelcomeOverlayProps {
  open: boolean;
  onExploreDemo: () => void;
  onConnectDrive: () => void;
  onStartEmpty: () => void;
  onViewTour: () => void;
  connectingDrive?: boolean | undefined;
  loadingDemo?: boolean | undefined;
}

/**
 * Cartão inicial discreto sobre a Home (carrossel visível ao fundo).
 * Exibido apenas na primeira visita quando não há biblioteca salva.
 */
export function WelcomeOverlay({
  open,
  onExploreDemo,
  onConnectDrive,
  onStartEmpty,
  onViewTour,
  connectingDrive = false,
  loadingDemo = false,
}: WelcomeOverlayProps) {
  if (!open) return null;

  return (
    <div
      data-testid="welcome-overlay"
      role="dialog"
      aria-modal="false"
      aria-label="Bem-vindo ao SAUDADES"
      className="fixed inset-x-0 bottom-0 z-[80] flex items-end justify-center p-4 sm:inset-0 sm:items-center sm:p-6 pointer-events-none"
    >
      <div className="pointer-events-auto w-full max-w-lg rounded-3xl border border-white/15 bg-[#0b0e14]/90 p-5 text-white shadow-[0_24px_80px_rgba(0,0,0,0.72)] backdrop-blur-xl sm:p-7">
        <div className="mb-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
            Bem-vindo ao SAUDADES
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-wide text-white sm:text-3xl">
            Como deseja começar?
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-white/70">
            Explore uma vitrine pronta com jogos clássicos de exemplo, sincronize sua conta no
            Google Drive ou comece com a biblioteca limpa.
          </p>
        </div>

        <div className="grid gap-2.5">
          <Button
            type="button"
            variant="brand"
            size="lg"
            disabled={loadingDemo || connectingDrive}
            data-testid="welcome-demo-btn"
            onClick={onExploreDemo}
            className="h-auto w-full justify-start gap-3 px-4 py-3 text-left"
          >
            {loadingDemo ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
            ) : (
              <Sparkles className="h-5 w-5 shrink-0" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">
                {loadingDemo ? "Carregando demonstração…" : "Explorar Demonstração"}
              </span>
              <span className="block text-xs font-normal opacity-85">
                Carrega jogos, favoritos e histórico de exemplo (sem alterar dados reais).
              </span>
            </span>
          </Button>

          <Button
            type="button"
            variant="console"
            size="lg"
            disabled={connectingDrive || loadingDemo}
            data-testid="welcome-drive-btn"
            onClick={onConnectDrive}
            className="h-auto w-full justify-start gap-3 px-4 py-3 text-left"
          >
            <Cloud className="h-5 w-5 shrink-0 text-sky-400" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">
                {connectingDrive ? "Conectando ao Google Drive…" : "Conectar Google Drive"}
              </span>
              <span className="block text-xs font-normal text-white/65">
                Sincronize sua biblioteca, ROMs, BIOS e saves entre dispositivos.
              </span>
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={loadingDemo}
            data-testid="welcome-empty-btn"
            onClick={onStartEmpty}
            className="h-auto w-full justify-start gap-3 px-4 py-3 text-left border-white/15 bg-white/5 text-white hover:bg-white/10"
          >
            <FolderPlus className="h-5 w-5 shrink-0 text-white/75" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Começar vazio</span>
              <span className="block text-xs font-normal text-white/60">
                Entre direto nos consoles e adicione seus próprios jogos quando quiser.
              </span>
            </span>
          </Button>
        </div>

        <div className="mt-4 flex items-center justify-center">
          <button
            type="button"
            data-testid="welcome-tour-btn"
            onClick={onViewTour}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-white/60 transition-colors hover:text-white"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Ver tour rápido da tela inicial</span>
          </button>
        </div>
      </div>
    </div>
  );
}
