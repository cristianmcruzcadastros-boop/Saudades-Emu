import { ChevronLeft, ChevronRight, HelpCircle, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const TOUR_STORAGE_KEY = "saudades-tour-state-v1";

export type TourScreenId =
  "home" | "console" | "controls" | "config" | "favorites" | "history" | "search";

export interface TourStep {
  id: string;
  title: string;
  body: string;
  selector?: string | undefined;
}

export interface TourState {
  seen: Partial<Record<TourScreenId, boolean>>;
  skipAllTours: boolean;
}

export const DEFAULT_TOUR_STATE: TourState = {
  seen: {},
  skipAllTours: false,
};

export const TOUR_STEPS: Record<TourScreenId, readonly TourStep[]> = {
  home: [
    {
      id: "home-carousel",
      title: "Escolha sua plataforma",
      body: "Navegue pelas categorias e consoles usando as setas, roda do mouse, toque ou controle.",
      selector: '[data-tour="home-carousel"]',
    },
    {
      id: "home-topbar",
      title: "Menu rápido do Hub",
      body: "Acesse Pesquisa, Favoritos, Histórico, Controles e Configurações na barra superior.",
      selector: '[data-tour="home-topbar"]',
    },
    {
      id: "home-footer",
      title: "Demo, Drive e Tour",
      body: "Use os botões discretos no rodapé para alternar o Modo Demonstração, conectar o Google Drive ou rever este tour.",
      selector: '[data-tour="home-footer-actions"]',
    },
  ],
  console: [
    {
      id: "console-shelf",
      title: "Sua coleção",
      body: "Selecione um jogo na estante lateral ou use a busca para filtrar rapidamente sua biblioteca.",
      selector: '[data-tour="console-shelf"]',
    },
    {
      id: "console-actions",
      title: "Adicionar e sincronizar",
      body: "Adicione ROMs locais, verifique arquivos ou sincronize saves diretamente para este console.",
      selector: '[data-tour="console-actions"]',
    },
    {
      id: "console-hero",
      title: "Detalhes e partida rápida",
      body: "Aqui você vê arte, status de execução e pode iniciar o jogo com um clique ou botão A.",
      selector: '[data-tour="console-hero"]',
    },
  ],
  controls: [
    {
      id: "controls-picker",
      title: "Perfil por console",
      body: "Escolha o console desejado para personalizar teclado e gamepad sem afetar os demais.",
      selector: '[data-tour="controls-picker"]',
    },
    {
      id: "controls-map",
      title: "Mapeamento ao vivo",
      body: "Clique em qualquer botão para capturar uma tecla ou botão do seu controle físico.",
      selector: '[data-tour="controls-diagram"]',
    },
  ],
  config: [
    {
      id: "config-tabs",
      title: "Abas de configuração",
      body: "Alterne entre opções gerais, nuvem Google Drive, emuladores, velocidade e scraper de mídia.",
      selector: '[data-tour="config-tabs"]',
    },
    {
      id: "config-content",
      title: "Preferências salvas automaticamente",
      body: "Ajuste visuais, BIOS, pasta local e sincronização; tudo é salvo na hora no navegador.",
      selector: '[data-tour="config-content"]',
    },
  ],
  favorites: [
    {
      id: "favorites-grid",
      title: "Seus consoles favoritos",
      body: "Favorite consoles na Home (tecla F ou botão Y) para abrir todos rapidamente por aqui.",
      selector: '[data-tour="favorites-grid"]',
    },
  ],
  history: [
    {
      id: "history-list",
      title: "Jogos recentes",
      body: "Acompanhe os últimos títulos abertos e retome sua partida de onde parou.",
      selector: '[data-tour="history-list"]',
    },
  ],
  search: [
    {
      id: "search-input",
      title: "Busca global",
      body: "Pesquise por título em todos os consoles da sua biblioteca e do catálogo oficial.",
      selector: '[data-tour="search-input"]',
    },
    {
      id: "search-filters",
      title: "Filtros e recomendações",
      body: "Filtre jogos disponíveis para jogar agora ou explore sugestões baseadas no seu histórico.",
      selector: '[data-tour="search-results"]',
    },
  ],
};

export function readTourState(): TourState {
  if (typeof window === "undefined") return { seen: {}, skipAllTours: false };
  try {
    const raw = window.localStorage.getItem(TOUR_STORAGE_KEY);
    if (!raw) return { seen: {}, skipAllTours: false };
    const parsed = JSON.parse(raw) as Partial<TourState>;
    const seen: Partial<Record<TourScreenId, boolean>> = {};
    if (parsed.seen && typeof parsed.seen === "object") {
      for (const key of Object.keys(TOUR_STEPS) as TourScreenId[]) {
        if (parsed.seen[key]) seen[key] = true;
      }
    }
    return {
      seen,
      skipAllTours: Boolean(parsed.skipAllTours),
    };
  } catch {
    return { seen: {}, skipAllTours: false };
  }
}

export function writeTourState(state: TourState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors.
  }
}

export function hasBlockingDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  if (document.querySelector('[data-save-conflict-dialog="true"]')) return true;
  if (document.querySelector('[data-controller-capture-active="true"]')) return true;
  if (document.querySelector('[data-active-gameplay="true"]')) return true;
  return false;
}

interface ContextualTourContextValue {
  activeScreen: TourScreenId | null;
  activeStepIndex: number;
  tourState: TourState;
  isTourOpen: boolean;
  openTour: (screenId: TourScreenId, options?: { force?: boolean }) => void;
  maybeStartTour: (screenId: TourScreenId, options?: { blocked?: boolean }) => void;
  closeTour: (options?: { markSeen?: boolean }) => void;
  skipAllTours: () => void;
  resetTourState: () => void;
}

const ContextualTourContext = createContext<ContextualTourContextValue | null>(null);

export function ContextualTourProvider({ children }: { children: ReactNode }) {
  const [tourState, setTourState] = useState<TourState>(() => DEFAULT_TOUR_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [activeScreen, setActiveScreen] = useState<TourScreenId | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const tourStateRef = useRef<TourState>(tourState);
  tourStateRef.current = tourState;

  useEffect(() => {
    const loaded = readTourState();
    setTourState(loaded);
    tourStateRef.current = loaded;
    setHydrated(true);
  }, []);

  const persist = useCallback((next: TourState) => {
    tourStateRef.current = next;
    setTourState(next);
    writeTourState(next);
  }, []);

  const markScreenSeen = useCallback(
    (screenId: TourScreenId) => {
      const cur = tourStateRef.current;
      if (cur.seen[screenId]) return;
      persist({
        ...cur,
        seen: { ...cur.seen, [screenId]: true },
      });
    },
    [persist],
  );

  const openTour = useCallback((screenId: TourScreenId, options?: { force?: boolean }) => {
    if (!options?.force && hasBlockingDialogOpen()) return;
    setActiveScreen(screenId);
    setActiveStepIndex(0);
  }, []);

  const maybeStartTour = useCallback(
    (screenId: TourScreenId, options?: { blocked?: boolean }) => {
      if (!hydrated) return;
      if (options?.blocked) return;
      if (hasBlockingDialogOpen()) return;
      const cur = tourStateRef.current;
      if (cur.skipAllTours || cur.seen[screenId]) return;
      setActiveScreen((prev) => {
        if (prev !== null) return prev;
        setActiveStepIndex(0);
        return screenId;
      });
    },
    [hydrated],
  );

  const closeTour = useCallback(
    (options?: { markSeen?: boolean }) => {
      const markSeen = options?.markSeen ?? true;
      setActiveScreen((curScreen) => {
        if (curScreen && markSeen) {
          markScreenSeen(curScreen);
        }
        return null;
      });
      setActiveStepIndex(0);
    },
    [markScreenSeen],
  );

  const skipAllTours = useCallback(() => {
    const cur = tourStateRef.current;
    persist({
      seen: { ...cur.seen, ...(activeScreen ? { [activeScreen]: true } : {}) },
      skipAllTours: true,
    });
    setActiveScreen(null);
    setActiveStepIndex(0);
  }, [activeScreen, persist]);

  const resetTourState = useCallback(() => {
    persist({ seen: {}, skipAllTours: false });
  }, [persist]);

  const value = useMemo<ContextualTourContextValue>(
    () => ({
      activeScreen,
      activeStepIndex,
      tourState,
      isTourOpen: activeScreen !== null,
      openTour,
      maybeStartTour,
      closeTour,
      skipAllTours,
      resetTourState,
    }),
    [
      activeScreen,
      activeStepIndex,
      tourState,
      openTour,
      maybeStartTour,
      closeTour,
      skipAllTours,
      resetTourState,
    ],
  );

  const steps = activeScreen ? TOUR_STEPS[activeScreen] : [];
  const step = steps[activeStepIndex] ?? null;

  return (
    <ContextualTourContext.Provider value={value}>
      {children}
      {activeScreen && step && (
        <TourSpotlightOverlay
          screenId={activeScreen}
          step={step}
          stepIndex={activeStepIndex}
          totalSteps={steps.length}
          onPrev={() => setActiveStepIndex((i) => Math.max(0, i - 1))}
          onNext={() => {
            if (activeStepIndex + 1 >= steps.length) {
              closeTour({ markSeen: true });
            } else {
              setActiveStepIndex((i) => Math.min(steps.length - 1, i + 1));
            }
          }}
          onSkip={() => closeTour({ markSeen: true })}
          onSkipAll={skipAllTours}
        />
      )}
    </ContextualTourContext.Provider>
  );
}

export function useContextualTour() {
  const ctx = useContext(ContextualTourContext);
  if (!ctx) {
    throw new Error("useContextualTour must be used inside ContextualTourProvider");
  }
  return ctx;
}

export function useOptionalContextualTour() {
  return useContext(ContextualTourContext);
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function measureTargetRect(selector?: string): Rect | null {
  if (!selector || typeof document === "undefined") return null;
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
  };
}

function TourSpotlightOverlay({
  screenId,
  step,
  stepIndex,
  totalSteps,
  onPrev,
  onNext,
  onSkip,
  onSkipAll,
}: {
  screenId: TourScreenId;
  step: TourStep;
  stepIndex: number;
  totalSteps: number;
  onPrev: () => void;
  onNext: () => void;
  onSkip: () => void;
  onSkipAll: () => void;
}) {
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });

  useLayoutEffect(() => {
    const update = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      setTargetRect(measureTargetRect(step.selector));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const timer = window.setTimeout(update, 80);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      window.clearTimeout(timer);
    };
  }, [step.selector]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onSkip();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
      } else if (e.key === "ArrowLeft" && stepIndex > 0) {
        e.preventDefault();
        onPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onNext, onPrev, onSkip, stepIndex]);

  const pad = 8;
  const cardWidth = Math.min(340, Math.max(260, viewport.width - 32));
  const estimatedHeight = 196;

  let cardStyle: React.CSSProperties;
  if (targetRect) {
    const spaceBelow = viewport.height - (targetRect.top + targetRect.height + pad);
    const placeBelow = spaceBelow >= estimatedHeight + 16 || targetRect.top < estimatedHeight + 24;
    const rawTop = placeBelow
      ? targetRect.top + targetRect.height + pad + 12
      : targetRect.top - pad - estimatedHeight - 12;
    const top = Math.max(16, Math.min(viewport.height - estimatedHeight - 16, rawTop));
    const centeredLeft = targetRect.left + targetRect.width / 2 - cardWidth / 2;
    const left = Math.max(16, Math.min(viewport.width - cardWidth - 16, centeredLeft));
    cardStyle = { top, left, width: cardWidth };
  } else {
    cardStyle = {
      top: Math.max(16, Math.round((viewport.height - estimatedHeight) / 2)),
      left: Math.max(16, Math.round((viewport.width - cardWidth) / 2)),
      width: cardWidth,
    };
  }

  const isLast = stepIndex + 1 >= totalSteps;

  return (
    <div
      data-testid="contextual-tour-overlay"
      data-tour-screen={screenId}
      role="dialog"
      aria-modal="false"
      aria-label={`Tour: ${step.title}`}
      className="fixed inset-0 z-[120] pointer-events-auto"
    >
      {/* Dim backdrop with spotlight hole or clean translucent veil */}
      {targetRect ? (
        <div
          aria-hidden="true"
          onClick={onSkip}
          className="fixed rounded-2xl border-2 border-brand/90 transition-all duration-200"
          style={{
            top: Math.max(4, targetRect.top - pad),
            left: Math.max(4, targetRect.left - pad),
            width: Math.min(viewport.width - 8, targetRect.width + pad * 2),
            height: Math.min(viewport.height - 8, targetRect.height + pad * 2),
            boxShadow:
              "0 0 0 9999px rgba(5, 7, 12, 0.72), 0 0 28px color-mix(in oklab, var(--brand) 55%, transparent)",
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          onClick={onSkip}
          className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
        />
      )}

      {/* Clamped Popover */}
      <div
        data-testid="contextual-tour-popover"
        style={cardStyle}
        className="fixed rounded-2xl border border-white/15 bg-[#10131a]/95 p-4 text-white shadow-[0_20px_60px_rgba(0,0,0,0.65)] backdrop-blur-xl"
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-brand tabular-nums">
              Passo {stepIndex + 1} de {totalSteps}
            </span>
            <h3 className="mt-0.5 font-display text-base font-bold leading-tight text-white">
              {step.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Fechar tour"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-white/75">{step.body}</p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="tour-skip-btn"
              onClick={onSkip}
              className="cursor-pointer text-[11px] font-medium text-white/60 transition-colors hover:text-white"
            >
              Pular
            </button>
            <span className="text-white/25">·</span>
            <button
              type="button"
              data-testid="tour-skip-all-btn"
              onClick={onSkipAll}
              className="cursor-pointer text-[11px] font-medium text-white/50 transition-colors hover:text-white/90"
            >
              Pular todos os tours
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {stepIndex > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="tour-prev-btn"
                onClick={onPrev}
                className="h-8 gap-1 px-2.5 text-xs"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="brand"
              data-testid="tour-next-btn"
              onClick={onNext}
              className="h-8 gap-1 px-3 text-xs"
            >
              {isLast ? "Concluir" : "Próximo"}
              {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TourHelpButton({
  screenId,
  className,
  size = "compact",
}: {
  screenId: TourScreenId;
  className?: string | undefined;
  size?: "compact" | "header" | undefined;
}) {
  const tour = useOptionalContextualTour();
  if (!tour) return null;

  return (
    <button
      type="button"
      data-testid="tour-help-btn"
      onClick={(e) => {
        e.stopPropagation();
        tour.openTour(screenId, { force: true });
      }}
      aria-label="Ver tour desta tela"
      title="Tour desta tela"
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/75 backdrop-blur-md transition-all hover:scale-105 hover:border-brand/70 hover:bg-brand/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        size === "header"
          ? "h-[clamp(30px,min(2.6vw,3.8vh),48px)] w-[clamp(30px,min(2.6vw,3.8vh),48px)]"
          : "h-7 w-7",
        className,
      )}
    >
      <HelpCircle
        className={
          size === "header"
            ? "h-[clamp(14px,min(1.3vw,1.9vh),22px)] w-[clamp(14px,min(1.3vw,1.9vh),22px)]"
            : "h-3.5 w-3.5"
        }
      />
    </button>
  );
}
