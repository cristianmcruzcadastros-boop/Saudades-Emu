import { ArrowLeft, Gamepad2, History, Power, Search, Settings, Star } from "lucide-react";
import { Fragment } from "react";

import { Logo } from "@/components/nexo/Logo";
import { useEmulatorManager } from "@/lib/emulator-manager";
import { cn } from "@/lib/utils";

export type TopMenuId = "config" | "controls" | "favorites" | "history" | "search" | "exit";

export interface TopMenuItem {
  id: TopMenuId;
  label: string;
  icon: typeof Settings;
}

export const TOP_MENU_ITEMS: TopMenuItem[] = [
  { id: "config", label: "Configurações", icon: Settings },
  { id: "controls", label: "Controles", icon: Gamepad2 },
  { id: "favorites", label: "Consoles Favoritos", icon: Star },
  { id: "history", label: "Histórico", icon: History },
  { id: "search", label: "Pesquisar", icon: Search },
  { id: "exit", label: "Sair", icon: Power },
];

interface TopMenuBarProps {
  focused: boolean;
  activeIndex: number;
  openModal: TopMenuId | null;
  onSelectIndex: (index: number) => void;
  onOpenModal: (id: TopMenuId) => void;
  onBack?: (() => void) | undefined;
  backLabel?: string | undefined;
}

export function TopMenuBar({
  focused,
  activeIndex,
  openModal,
  onSelectIndex,
  onOpenModal,
  onBack,
  backLabel = "Voltar para categorias",
}: TopMenuBarProps) {
  const { updatableCount } = useEmulatorManager();

  return (
    <header className="flex flex-col items-center gap-[clamp(10px,min(1.4vw,2vh),22px)] px-[clamp(14px,min(2.4vw,3.4vh),52px)] pt-[clamp(14px,min(2.4vw,3.4vh),52px)] lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-[clamp(10px,min(1.2vw,1.8vh),24px)]">
      {/* On < lg: Row 1 has Back (left) and Logo (right). On lg+: dissolves into symmetrical 3-column grid. */}
      <div className="flex w-full items-center justify-between gap-3 lg:contents">
        <div className="lg:order-1 lg:justify-self-start">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel}
              title="Voltar (Esc)"
              className="group inline-flex h-[clamp(46px,min(6.8vw,10.2vh),165px)] w-[clamp(46px,min(6.8vw,10.2vh),165px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/55 text-white shadow-[0_6px_18px_rgba(0,0,0,0.45)] backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <ArrowLeft
                strokeWidth={2.5}
                className="h-[clamp(20px,min(3vw,4.5vh),72px)] w-[clamp(20px,min(3vw,4.5vh),72px)] transition-transform group-hover:-translate-x-0.5"
              />
            </button>
          ) : (
            <span aria-hidden="true" className="block h-1 w-1" />
          )}
        </div>

        <div className="flex shrink-0 items-center leading-none lg:order-3 lg:justify-self-end">
          <Logo size="hero" />
        </div>
      </div>

      <nav
        aria-label="Menu principal"
        className="inline-flex max-w-full flex-wrap items-center justify-center gap-y-1 rounded-3xl border border-white/15 bg-black/75 p-[clamp(4px,min(0.45vw,0.65vh),10px)] shadow-[0_14px_40px_rgba(0,0,0,0.7)] backdrop-blur-md md:flex-nowrap md:rounded-full lg:order-2 lg:justify-self-center"
      >
        {TOP_MENU_ITEMS.map((item, i) => {
          const Icon = item.icon;
          const isHighlighted = (focused && activeIndex === i) || openModal === item.id;
          const showBadge = item.id === "config" && updatableCount > 0;
          return (
            <Fragment key={item.id}>
              {i > 0 && (
                <span
                  aria-hidden
                  className="hidden h-[clamp(18px,min(1.55vw,2.3vh),38px)] w-px shrink-0 bg-white/15 md:inline-block"
                />
              )}
              <button
                type="button"
                onMouseEnter={() => onSelectIndex(i)}
                onClick={() => {
                  onSelectIndex(i);
                  onOpenModal(item.id);
                }}
                aria-current={isHighlighted ? "true" : undefined}
                title={
                  showBadge
                    ? `${updatableCount} atualização(ões) de emulador disponível(is)`
                    : item.label
                }
                className={cn(
                  "flex shrink-0 cursor-pointer items-center gap-[clamp(5px,min(0.6vw,0.9vh),16px)] whitespace-nowrap rounded-full px-[clamp(9px,min(1.15vw,1.65vh),32px)] py-[clamp(8px,min(0.88vw,1.35vh),24px)] text-[clamp(11.5px,min(1.02vw,1.6vh),26px)] font-medium tracking-wide transition-all duration-150 focus-visible:outline-none",
                  isHighlighted
                    ? "shadow-menu-glow bg-white/[0.1] text-white"
                    : "text-white/80 hover:bg-white/[0.04] hover:text-white",
                )}
              >
                <Icon
                  className="h-[clamp(14px,min(1.25vw,1.85vh),32px)] w-[clamp(14px,min(1.25vw,1.85vh),32px)] shrink-0"
                  aria-hidden
                />
                <span>{item.label}</span>
                {showBadge && (
                  <span
                    aria-label={`${updatableCount} atualizações`}
                    className="inline-flex h-[clamp(18px,min(1.4vw,2.1vh),34px)] min-w-[clamp(18px,min(1.4vw,2.1vh),34px)] items-center justify-center rounded-full bg-brand px-1.5 text-[clamp(10px,min(0.8vw,1.2vh),18px)] font-bold text-brand-foreground tabular-nums"
                  >
                    {updatableCount}
                  </span>
                )}
              </button>
            </Fragment>
          );
        })}
      </nav>
    </header>
  );
}
