import { useEffect, useRef, useState } from "react";

import type { ControllerLayoutId, ControllerLayoutSpec } from "@/data/controller-layouts";
import type { ConsoleControlId } from "@/lib/controller-mapping";
import { cn } from "@/lib/utils";

export interface ControllerHotspotMeta {
  label: string;
  bindingSummary?: string | undefined;
}

export interface ControllerDiagramProps {
  layout: ControllerLayoutSpec;
  systemName: string;
  selectedControlId?: ConsoleControlId | null | undefined;
  hoveredControlId?: ConsoleControlId | null | undefined;
  capturingControlId?: ConsoleControlId | null | undefined;
  pressedControlIds?: readonly ConsoleControlId[] | undefined;
  slotMeta?: Partial<Record<ConsoleControlId, ControllerHotspotMeta>> | undefined;
  /** Optional custom image overriding the built-in artwork while preserving hotspots. */
  customOverlayImageUrl?: string | undefined;
  className?: string | undefined;
  onSelectHotspot: (controlId: ConsoleControlId) => void;
  onHoverHotspot?: ((controlId: ConsoleControlId | null) => void) | undefined;
}

function ControllerSilhouetteSvg({ layoutId: _layoutId }: { layoutId: ControllerLayoutId }) {
  return (
    <svg
      viewBox="0 0 640 380"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      className="pointer-events-none block h-full w-full select-none drop-shadow-[0_18px_36px_rgba(0,0,0,0.62)]"
    >
      <defs>
        <linearGradient id="ctrl-shell-grad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#272c38" />
          <stop offset="55%" stopColor="#191c25" />
          <stop offset="100%" stopColor="#101218" />
        </linearGradient>
        <radialGradient id="ctrl-brand-glow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.24" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="320" cy="195" rx="280" ry="150" fill="url(#ctrl-brand-glow)" />
      <path
        d="M 150 76 L 490 76 C 562 76 592 140 592 204 C 592 270 546 318 486 318 C 430 318 400 264 320 264 C 240 264 210 318 154 318 C 94 318 48 270 48 204 C 48 140 78 76 150 76 Z"
        fill="url(#ctrl-shell-grad)"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="2.5"
      />
    </svg>
  );
}

export function ControllerDiagram({
  layout,
  systemName,
  selectedControlId,
  hoveredControlId,
  capturingControlId,
  pressedControlIds = [],
  slotMeta,
  customOverlayImageUrl,
  className,
  onSelectHotspot,
  onHoverHotspot,
}: ControllerDiagramProps) {
  const overlaySrc = customOverlayImageUrl ?? layout.customImageUrl;
  const isImageMode = Boolean(overlaySrc);
  const pressedSet = new Set(pressedControlIds);
  const aspectRatio = layout.aspectRatio ?? 640 / 380;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const availW = Math.max(0, el.clientWidth - padX);
      const availH = Math.max(0, el.clientHeight - padY);
      if (availW <= 0 || availH <= 0) {
        setBoxSize(null);
        return;
      }
      setBoxSize((prev) =>
        prev && Math.abs(prev.w - availW) < 2 && Math.abs(prev.h - availH) < 2
          ? prev
          : { w: availW, h: availH },
      );
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute exact fitted stage dimensions preserving aspectRatio while filling maximum width OR height
  let fittedStyle: React.CSSProperties;
  if (boxSize && boxSize.w > 0 && boxSize.h > 0) {
    const wByHeight = boxSize.h * aspectRatio;
    const width = Math.min(boxSize.w, wByHeight);
    const height = width / aspectRatio;
    fittedStyle = {
      aspectRatio: String(aspectRatio),
      width: `${Math.floor(width)}px`,
      height: `${Math.floor(height)}px`,
    };
  } else {
    fittedStyle = {
      aspectRatio: String(aspectRatio),
      width: "100%",
      maxHeight: "100%",
      maxWidth: "100%",
    };
  }

  const focusedControlId =
    capturingControlId ?? pressedControlIds[0] ?? hoveredControlId ?? selectedControlId ?? null;
  const legendSpot =
    isImageMode && focusedControlId
      ? (layout.hotspots.find((spot) => spot.controlId === focusedControlId) ?? null)
      : null;
  const legendMeta = legendSpot ? slotMeta?.[legendSpot.controlId] : undefined;

  return (
    <div
      ref={containerRef}
      data-testid="controller-diagram"
      data-layout-id={layout.id}
      aria-label={`Diagrama interativo do controle de ${systemName}`}
      className={cn(
        "relative flex h-full min-h-0 w-full min-w-0 select-none items-center justify-center overflow-visible rounded-2xl border border-white/10 bg-black/55 p-[clamp(12px,min(1.8vw,2.6vh),36px)]",
        className,
      )}
    >
      {isImageMode ? (
        <div
          data-testid="controller-image-stage"
          style={fittedStyle}
          className="relative shrink-0 overflow-visible"
        >
          <img
            src={overlaySrc}
            alt={`Controle de ${systemName}`}
            referrerPolicy="no-referrer"
            className="pointer-events-none block h-full w-full select-none object-contain"
          />

          <div className="absolute inset-0 overflow-visible">
            {layout.hotspots.map((spot) => {
              const isPressed = pressedSet.has(spot.controlId);
              const isCapturing = capturingControlId === spot.controlId;
              const isHovered = hoveredControlId === spot.controlId;
              const isSelected = selectedControlId === spot.controlId;
              const isHighlighted = isPressed || isCapturing || isHovered || isSelected;
              const meta = slotMeta?.[spot.controlId];

              const shapeClass =
                spot.shape === "rect" || spot.shape === "dpad"
                  ? "rounded-md"
                  : spot.shape === "shoulder" || spot.shape === "trigger"
                    ? "rounded-lg"
                    : "rounded-full";

              return (
                <button
                  key={spot.controlId}
                  type="button"
                  data-testid={`hotspot-${spot.controlId}`}
                  data-pressed={isPressed ? "true" : "false"}
                  data-capturing={isCapturing ? "true" : "false"}
                  data-highlighted={isHighlighted ? "true" : "false"}
                  aria-label={`Configurar ${meta?.label ?? spot.shortLabel}`}
                  title={
                    meta?.bindingSummary
                      ? `${meta.label} · ${meta.bindingSummary}`
                      : `Clique para mapear ${meta?.label ?? spot.shortLabel}`
                  }
                  onClick={() => onSelectHotspot(spot.controlId)}
                  onMouseEnter={() => onHoverHotspot?.(spot.controlId)}
                  onMouseLeave={() => onHoverHotspot?.(null)}
                  style={{
                    left: `${spot.x}%`,
                    top: `${spot.y}%`,
                    width: `${spot.widthPct ?? 7}%`,
                    height: `${spot.heightPct ?? 10}%`,
                    borderColor: isHighlighted ? "var(--brand)" : "transparent",
                    backgroundColor: isPressed
                      ? "color-mix(in oklab, var(--brand) 62%, transparent)"
                      : isCapturing
                        ? "color-mix(in oklab, var(--brand) 42%, transparent)"
                        : isHovered || isSelected
                          ? "color-mix(in oklab, var(--brand) 30%, transparent)"
                          : "transparent",
                    boxShadow: isPressed
                      ? "0 0 22px var(--brand), inset 0 0 10px rgba(255,255,255,0.42)"
                      : isCapturing
                        ? "0 0 18px var(--brand)"
                        : isHovered || isSelected
                          ? "0 0 14px color-mix(in oklab, var(--brand) 85%, transparent)"
                          : "none",
                  }}
                  className={cn(
                    "absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer border-[1.5px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                    shapeClass,
                    isPressed
                      ? "z-30 scale-105"
                      : isCapturing
                        ? "z-30 animate-pulse"
                        : isHovered || isSelected
                          ? "z-20"
                          : "z-10 hover:border-brand/50",
                  )}
                >
                  <span className="sr-only">{meta?.label ?? spot.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          style={
            boxSize && boxSize.w > 0 && boxSize.h > 0
              ? {
                  aspectRatio: "640 / 380",
                  width: `${Math.floor(Math.min(boxSize.w, boxSize.h * (640 / 380)))}px`,
                  height: `${Math.floor(Math.min(boxSize.w, boxSize.h * (640 / 380)) / (640 / 380))}px`,
                }
              : { aspectRatio: "640 / 380", width: "100%", maxHeight: "100%", maxWidth: "100%" }
          }
          className="relative shrink-0 overflow-visible"
        >
          <ControllerSilhouetteSvg layoutId={layout.id} />

          {/* Interactive Hotspot Pins for SVG Handheld / Arcade Diagrams */}
          <div className="absolute inset-0 overflow-visible">
            {layout.hotspots.map((spot) => {
              const isPressed = pressedSet.has(spot.controlId);
              const isCapturing = capturingControlId === spot.controlId;
              const isHovered = hoveredControlId === spot.controlId;
              const isSelected = selectedControlId === spot.controlId;
              const isHighlighted = isPressed || isCapturing || isHovered || isSelected;

              const sizeClass =
                spot.shape === "arcade"
                  ? "h-[clamp(24px,3.6vmin,40px)] w-[clamp(24px,3.6vmin,40px)] rounded-full text-[length:clamp(9px,1.2vmin,11px)]"
                  : spot.shape === "pill"
                    ? "h-[clamp(18px,2.5vmin,26px)] min-w-[clamp(28px,4.2vmin,44px)] rounded-full px-[clamp(5px,0.9vmin,9px)] text-[length:clamp(8px,1.1vmin,11px)]"
                    : spot.shape === "shoulder" || spot.shape === "trigger"
                      ? "h-[clamp(20px,2.8vmin,28px)] min-w-[clamp(32px,4.8vmin,50px)] rounded-lg px-[clamp(5px,0.9vmin,9px)] text-[length:clamp(8px,1.15vmin,11px)]"
                      : spot.shape === "dpad" || spot.shape === "stick"
                        ? "h-[clamp(20px,3vmin,30px)] w-[clamp(20px,3vmin,30px)] rounded-md text-[length:clamp(8px,1.15vmin,11px)]"
                        : "h-[clamp(22px,3.4vmin,35px)] w-[clamp(22px,3.4vmin,35px)] rounded-full text-[length:clamp(9px,1.25vmin,12px)]";

              return (
                <button
                  key={spot.controlId}
                  type="button"
                  data-testid={`hotspot-${spot.controlId}`}
                  data-pressed={isPressed ? "true" : "false"}
                  data-capturing={isCapturing ? "true" : "false"}
                  data-highlighted={isHighlighted ? "true" : "false"}
                  aria-label={`Configurar ${spot.shortLabel}`}
                  title={`Clique para mapear ${spot.shortLabel}`}
                  onClick={() => onSelectHotspot(spot.controlId)}
                  onMouseEnter={() => onHoverHotspot?.(spot.controlId)}
                  onMouseLeave={() => onHoverHotspot?.(null)}
                  style={{
                    left: `${spot.x}%`,
                    top: `${spot.y}%`,
                    borderColor: isHighlighted
                      ? "var(--brand)"
                      : (spot.accentColor ?? "rgba(255,255,255,0.28)"),
                    backgroundColor: isPressed
                      ? "var(--brand)"
                      : isCapturing
                        ? "color-mix(in oklab, var(--brand) 36%, #0b0e14)"
                        : isHovered
                          ? "color-mix(in oklab, var(--brand) 22%, #0b0e14)"
                          : "rgba(12, 15, 22, 0.86)",
                  }}
                  className={cn(
                    "absolute flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center border font-display font-bold leading-none tracking-tight transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                    sizeClass,
                    isPressed
                      ? "z-20 scale-125 text-brand-foreground shadow-[0_0_22px_var(--brand)]"
                      : isCapturing
                        ? "z-20 scale-115 animate-pulse text-white shadow-[0_0_16px_var(--brand)]"
                        : isHovered || isSelected
                          ? "z-10 scale-105 text-white ring-2 ring-brand/70"
                          : "text-white/90 hover:scale-110 hover:text-white",
                  )}
                >
                  {spot.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {legendSpot && (
        <div
          data-testid="diagram-hotspot-legend"
          className={cn(
            "pointer-events-none absolute left-1/2 z-40 max-w-[92%] -translate-x-1/2 truncate whitespace-nowrap rounded-lg border border-brand/55 bg-black/90 px-[clamp(10px,min(0.9vw,1.3vh),18px)] py-[clamp(4px,min(0.4vw,0.6vh),8px)] text-[clamp(11px,min(0.85vw,1.25vh),17px)] font-medium text-white shadow-[0_4px_16px_rgba(0,0,0,0.65)] backdrop-blur-md tabular-nums",
            legendSpot.y < 24 ? "bottom-[clamp(8px,1.2vh,20px)]" : "top-[clamp(8px,1.2vh,20px)]",
          )}
        >
          <span className="font-semibold text-brand">
            {legendMeta?.label ?? legendSpot.shortLabel}
          </span>
          {legendMeta?.bindingSummary ? (
            <>
              <span className="mx-1.5 text-white/40" aria-hidden="true">
                ·
              </span>
              <span className="text-white/85">{legendMeta.bindingSummary}</span>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
