import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  History,
  Search,
  Settings,
  Star,
  type LucideIcon,
} from "lucide-react";

import { Clock } from "@/components/nexo/Clock";
import { TourHelpButton } from "@/components/nexo/ContextualTour";
import { HeaderDriveButton } from "@/components/nexo/HeaderDriveButton";
import { Logo } from "@/components/nexo/Logo";
import { cn } from "@/lib/utils";

export type HubScreenId = "config" | "controls" | "favorites" | "history" | "search";
export type HubRouteParam = Exclude<HubScreenId, "search">;

export interface HubScreenMeta {
  id: HubScreenId;
  label: string;
  icon: LucideIcon;
}

export const HUB_SCREENS: readonly HubScreenMeta[] = [
  { id: "config", label: "Configurações", icon: Settings },
  { id: "controls", label: "Controles", icon: Gamepad2 },
  { id: "favorites", label: "Consoles Favoritos", icon: Star },
  { id: "history", label: "Histórico", icon: History },
  { id: "search", label: "Pesquisar", icon: Search },
];

export function isHubScreenId(value: unknown): value is HubScreenId {
  return (
    value === "config" ||
    value === "controls" ||
    value === "favorites" ||
    value === "history" ||
    value === "search"
  );
}

export function isHubRouteParam(value: unknown): value is HubRouteParam {
  return value === "config" || value === "controls" || value === "favorites" || value === "history";
}

export function sanitizeHubReturnTo(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  return trimmed;
}

export function getAdjacentHubScreens(currentId: HubScreenId): {
  current: HubScreenMeta;
  prev: HubScreenMeta;
  next: HubScreenMeta;
} {
  const idx = HUB_SCREENS.findIndex((s) => s.id === currentId);
  const safeIdx = idx === -1 ? 0 : idx;
  return {
    current: HUB_SCREENS[safeIdx]!,
    prev: HUB_SCREENS[(safeIdx - 1 + HUB_SCREENS.length) % HUB_SCREENS.length]!,
    next: HUB_SCREENS[(safeIdx + 1) % HUB_SCREENS.length]!,
  };
}

export interface HubScreenHeaderProps {
  screenId: HubScreenId;
  onBack: () => void;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
  showHubNav?: boolean | undefined;
  disableHomeNavigation?: boolean | undefined;
  badgeCount?: number | undefined;
  backTestId?: string | undefined;
  headerTestId?: string | undefined;
  backLabel?: string | undefined;
  backTitle?: string | undefined;
  className?: string | undefined;
}

export function HubScreenHeader({
  screenId,
  onBack,
  onNavigateHub,
  onGoHome,
  showHubNav = true,
  disableHomeNavigation = false,
  badgeCount,
  backTestId = "hub-back-btn",
  headerTestId = "hub-screen-header",
  backLabel = "Voltar",
  backTitle = "Voltar (Esc)",
  className,
}: HubScreenHeaderProps) {
  const { current, prev, next } = getAdjacentHubScreens(screenId);
  const Icon = current.icon;
  const canNavHub = showHubNav && typeof onNavigateHub === "function";

  return (
    <header
      data-testid={headerTestId}
      className={cn(
        "grid w-full min-w-0 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[clamp(8px,min(1.5vw,2vh),32px)] sm:grid-cols-[1fr_auto_1fr]",
        className,
      )}
    >
      {/* Left: Circular Back button identical to sistema.$systemId.tsx */}
      <div className="shrink-0 justify-self-start">
        <button
          type="button"
          data-testid={backTestId}
          onClick={onBack}
          aria-label={backLabel}
          title={backTitle}
          className="group inline-flex h-[clamp(42px,min(6vw,9vh),132px)] w-[clamp(42px,min(6vw,9vh),132px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/55 text-white shadow-[0_6px_18px_rgba(0,0,0,0.45)] backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ArrowLeft
            strokeWidth={2.5}
            className="h-[clamp(18px,min(2.6vw,3.9vh),60px)] w-[clamp(18px,min(2.6vw,3.9vh),60px)] transition-transform group-hover:-translate-x-0.5"
          />
        </button>
      </div>

      {/* Center: ‹ [Icon] Title [Badge] › */}
      <div className="flex min-w-0 max-w-full items-center justify-center gap-[clamp(6px,min(1vw,1.6vh),24px)] justify-self-center">
        {canNavHub && (
          <button
            type="button"
            data-testid="hub-prev-btn"
            onClick={() => onNavigateHub(prev.id)}
            aria-label={`Ir para ${prev.label}`}
            title={prev.label}
            className="inline-flex h-[clamp(30px,min(3.1vw,4.6vh),58px)] w-[clamp(30px,min(3.1vw,4.6vh),58px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/75 backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <ChevronLeft
              className="h-[clamp(16px,min(1.7vw,2.5vh),32px)] w-[clamp(16px,min(1.7vw,2.5vh),32px)]"
              aria-hidden="true"
            />
          </button>
        )}

        <div className="flex min-w-0 items-center justify-center gap-[clamp(6px,min(0.9vw,1.4vh),18px)] px-0.5 text-center sm:px-1.5">
          <Icon
            className="hidden h-[clamp(20px,min(2.5vw,3.9vh),48px)] w-[clamp(20px,min(2.5vw,3.9vh),48px)] shrink-0 text-brand sm:block"
            aria-hidden="true"
          />
          <h1 className="min-w-0 truncate whitespace-nowrap font-display text-[clamp(18px,min(3.2vw,4.9vh),62px)] font-bold leading-none tracking-wide text-white">
            {current.label}
          </h1>
          {typeof badgeCount === "number" && badgeCount > 0 && (
            <span
              aria-label={`${badgeCount} atualizações`}
              className="inline-flex h-[clamp(20px,min(1.7vw,2.6vh),36px)] min-w-[clamp(20px,min(1.7vw,2.6vh),36px)] shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-[clamp(11px,min(0.9vw,1.35vh),18px)] font-bold text-brand-foreground tabular-nums sm:px-2"
            >
              {badgeCount}
            </span>
          )}
        </div>

        {canNavHub && (
          <button
            type="button"
            data-testid="hub-next-btn"
            onClick={() => onNavigateHub(next.id)}
            aria-label={`Ir para ${next.label}`}
            title={next.label}
            className="inline-flex h-[clamp(30px,min(3.1vw,4.6vh),58px)] w-[clamp(30px,min(3.1vw,4.6vh),58px)] shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/75 backdrop-blur-md transition-all hover:scale-105 hover:border-brand/80 hover:bg-brand/20 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <ChevronRight
              className="h-[clamp(16px,min(1.7vw,2.5vh),32px)] w-[clamp(16px,min(1.7vw,2.5vh),32px)]"
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      {/* Right: Optional Tour & Drive icons + Clock + S Mark Logo identical to sistema.$systemId.tsx */}
      <div className="flex shrink-0 items-center justify-self-end gap-[clamp(8px,min(1.2vw,1.9vh),24px)] leading-none">
        {!disableHomeNavigation && (
          <div className="flex items-center gap-[clamp(6px,min(0.8vw,1.2vh),14px)]">
            <HeaderDriveButton size="header" onClick={() => onNavigateHub?.("config")} />
            <TourHelpButton screenId={screenId} size="header" />
          </div>
        )}
        <div className="hidden md:block">
          <Clock />
        </div>
        {disableHomeNavigation ? (
          <Logo variant="mark" size="compact" navigable={false} />
        ) : (
          <Logo
            variant="mark"
            size="compact"
            onClick={
              onGoHome ??
              (() => {
                if (typeof window !== "undefined") window.location.assign("/");
              })
            }
          />
        )}
      </div>
    </header>
  );
}
