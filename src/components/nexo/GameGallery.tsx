import { ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ConsoleShowcase } from "@/components/nexo/ConsoleShowcase";
import type { GameSystem } from "@/data/systems";
import { cleanGameDisplayTitle } from "@/lib/dat-parser";
import { SCREENSHOT_SLOTS, filledSlots, type Game } from "@/lib/library-core";
import { cn } from "@/lib/utils";

export interface GameGalleryStepCommand {
  seq: number;
  delta: -1 | 1;
}

/**
 * Screens of the selected game in fixed order (Menu, Gameplay 1–9).
 * Renders ONLY valid, non-broken screenshots and falls back to the console photo when none exist.
 */
export function GameGallery({
  game,
  system,
  stepCommand,
  enrichingLabel,
  onFullscreenChange,
  className,
}: {
  game: Game | undefined;
  system: GameSystem;
  stepCommand?: GameGalleryStepCommand | undefined;
  enrichingLabel?: string | undefined;
  onFullscreenChange?: ((open: boolean) => void) | undefined;
  className?: string | undefined;
}) {
  const [broken, setBroken] = useState<string[]>([]);
  const [lowRes, setLowRes] = useState<string[]>([]);
  const [pick, setPick] = useState<{ id: string; slot: number } | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  const shots = SCREENSHOT_SLOTS.map((_, i) => {
    const url = game?.screenshots?.[i]?.trim() ?? "";
    return url && !broken.includes(url) ? url : "";
  });
  const filled = filledSlots(shots);
  const gameId = game?.id;

  const active =
    gameId && pick?.id === gameId && filled.includes(pick.slot) ? pick.slot : (filled[0] ?? 0);
  const pos = filled.indexOf(active);

  const closeFullscreen = useCallback(() => {
    setFullscreen(false);
  }, []);

  const openFullscreen = useCallback(() => {
    if (!gameId || filled.length === 0) return;
    setFullscreen(true);
  }, [gameId, filled.length]);

  useEffect(() => {
    if (!gameId || filled.length === 0) {
      setFullscreen(false);
    }
  }, [gameId, filled.length]);

  useEffect(() => {
    onFullscreenChange?.(fullscreen);
  }, [fullscreen, onFullscreenChange]);

  useEffect(() => {
    return () => {
      onFullscreenChange?.(false);
    };
  }, [onFullscreenChange]);

  useEffect(() => {
    if (!stepCommand || stepCommand.seq === 0 || !gameId || filled.length <= 1) return;
    setPick((prev) => {
      const currentSlot =
        prev?.id === gameId && filled.includes(prev.slot) ? prev.slot : filled[0]!;
      const curPos = Math.max(0, filled.indexOf(currentSlot));
      const nextSlot = filled[(curPos + stepCommand.delta + filled.length) % filled.length]!;
      return { id: gameId, slot: nextSlot };
    });
    // Only run when stepCommand changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepCommand]);

  const stepRef = useRef<(d: number) => void>(() => {});
  stepRef.current = (d: number) => {
    if (!gameId || filled.length <= 1) return;
    const nextSlot = filled[(pos + d + filled.length) % filled.length]!;
    setPick({ id: gameId, slot: nextSlot });
  };

  // Capture-phase keyboard & gamepad support while fullscreen screenshot lightbox is open.
  useEffect(() => {
    if (!fullscreen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeFullscreen();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        stepRef.current(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        stepRef.current(1);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);

    const held = new Map<"left" | "right" | "back", number>();
    let raf = 0;
    const pollPads = (now: number) => {
      const pads = navigator.getGamepads?.() ?? [];
      const pressed = new Set<"left" | "right" | "back">();
      for (const pad of pads) {
        if (!pad) continue;
        if (pad.buttons[1]?.pressed) pressed.add("back");
        if (pad.buttons[14]?.pressed || (pad.axes[0] ?? 0) < -0.5) pressed.add("left");
        if (pad.buttons[15]?.pressed || (pad.axes[0] ?? 0) > 0.5) pressed.add("right");
      }
      if (pressed.has("back") && !held.has("back")) {
        closeFullscreen();
        return;
      }
      for (const dir of ["left", "right"] as const) {
        if (!pressed.has(dir)) {
          held.delete(dir);
          continue;
        }
        const nextAt = held.get(dir);
        if (nextAt === undefined) {
          stepRef.current(dir === "left" ? -1 : 1);
          held.set(dir, now + 380);
        } else if (now >= nextAt) {
          stepRef.current(dir === "left" ? -1 : 1);
          held.set(dir, now + 120);
        }
      }
      if (pressed.has("back")) held.set("back", now + 380);
      else held.delete("back");
      raf = requestAnimationFrame(pollPads);
    };
    raf = requestAnimationFrame(pollPads);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      cancelAnimationFrame(raf);
    };
  }, [fullscreen, closeFullscreen]);

  const cleanTitle = game
    ? cleanGameDisplayTitle(game.title || game.officialName || "") || game.title
    : undefined;

  if (!game || filled.length === 0)
    return (
      <ConsoleShowcase
        system={system}
        gameTitle={cleanTitle}
        enrichingLabel={enrichingLabel}
        className={className}
      />
    );

  const url = shots[active]!;
  const go = (slot: number) => setPick({ id: game.id, slot });
  const step = (d: number) => go(filled[(pos + d + filled.length) % filled.length]!);
  const hasMenuSlot = filled[0] === 0;
  const isPixelated = lowRes.includes(url);

  const fullscreenOverlay =
    fullscreen && typeof document !== "undefined"
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Visualização ampliada: ${cleanTitle || game.title}`}
            data-gallery-fullscreen="true"
            onClick={closeFullscreen}
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/92 p-4 backdrop-blur-md sm:p-8"
          >
            {/* Top bar: Game Title + Counter + Close button */}
            <div
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute inset-x-4 top-4 z-10 flex items-center justify-between gap-3 sm:inset-x-8 sm:top-6"
            >
              <div className="min-w-0 max-w-[min(46rem,calc(100%-9rem))] rounded-2xl border border-white/15 bg-black/75 px-4 py-2 font-display text-sm font-bold text-white shadow-xl backdrop-blur-md sm:text-lg">
                <span className="block truncate">{cleanTitle || game.title}</span>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <span className="rounded-full border border-white/15 bg-black/75 px-3.5 py-1.5 font-display text-xs tabular-nums tracking-widest text-white/90 backdrop-blur-md sm:text-sm">
                  {pos + 1} / {filled.length}
                </span>
                <button
                  type="button"
                  aria-label="Fechar tela cheia"
                  title="Fechar (Esc)"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeFullscreen();
                  }}
                  className="grid h-10 w-10 cursor-pointer place-items-center rounded-full border border-white/20 bg-black/75 text-white backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand hover:text-brand-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Standardized Large Screenshot Stage */}
            <div
              data-testid="gallery-fullscreen-stage"
              onClick={(e) => e.stopPropagation()}
              className="relative flex h-[84vh] w-[90vw] items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-black/80 p-3 shadow-[0_24px_80px_rgb(0_0_0/0.92)] sm:p-5"
            >
              <img
                src={url}
                alt=""
                aria-hidden="true"
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-3xl brightness-[0.35] saturate-125"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-radial-[at_center] from-transparent via-black/25 to-black/65"
              />
              <img
                key={`fs-${url}`}
                src={url}
                alt={`${SCREENSHOT_SLOTS[active]} de ${cleanTitle || game.title} (tela cheia)`}
                decoding="async"
                referrerPolicy="no-referrer"
                ref={(el) => {
                  if (
                    el?.complete &&
                    el.naturalWidth &&
                    el.naturalWidth <= 480 &&
                    !lowRes.includes(url)
                  )
                    setLowRes((l) => (l.includes(url) ? l : [...l, url]));
                }}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  closeFullscreen();
                }}
                onLoad={(e) => {
                  if (e.currentTarget.naturalWidth <= 480)
                    setLowRes((l) => (l.includes(url) ? l : [...l, url]));
                }}
                onError={() => setBroken((b) => (b.includes(url) ? b : [...b, url]))}
                className={cn(
                  "relative z-[1] h-full w-full cursor-default rounded-xl object-contain drop-shadow-[0_24px_60px_rgb(0_0_0/0.9)]",
                  isPixelated && "[image-rendering:pixelated]",
                )}
              />
            </div>

            {/* Lightbox Navigation Arrows */}
            {filled.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Tela anterior (tela cheia)"
                  onClick={(e) => {
                    e.stopPropagation();
                    step(-1);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="absolute left-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/20 bg-black/70 text-white backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand hover:text-brand-foreground sm:left-6 sm:h-12 sm:w-12"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  aria-label="Próxima tela (tela cheia)"
                  onClick={(e) => {
                    e.stopPropagation();
                    step(1);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="absolute right-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/20 bg-black/70 text-white backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand hover:text-brand-foreground sm:right-6 sm:h-12 sm:w-12"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              </>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <figure
        className={cn(
          "bg-showcase relative flex flex-col overflow-hidden rounded-2xl border border-brand/45 shadow-glow",
          className,
        )}
        aria-label={`Telas de ${cleanTitle || game.title}`}
      >
        {/* Full-bleed blurred screenshot backdrop so 4:3/vertical art fills the frame without black sidebars */}
        <img
          src={url}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.45] saturate-125"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-radial-[at_center] from-transparent via-black/20 to-black/60"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-24 bg-gradient-to-b from-black/65 via-black/25 to-transparent"
        />

        {/* Top row inside frame: clean wrapped game title (left) + optional P1 badge & screenshot counter (right) */}
        <div
          onDoubleClick={(e) => e.stopPropagation()}
          className="relative z-10 flex shrink-0 items-start justify-between gap-3 px-[clamp(14px,1.2vw,24px)] pt-[clamp(12px,1.1vh,20px)] pb-1.5"
        >
          <figcaption className="min-w-0 max-w-[min(54rem,calc(100%-5.5rem))] rounded-2xl border border-white/15 bg-black/70 px-[clamp(12px,1vw,20px)] py-[clamp(6px,0.6vh,10px)] font-display text-[clamp(0.875rem,1.05vw,1.375rem)] font-bold leading-snug text-white shadow-[0_6px_18px_rgb(0_0_0/0.45)] backdrop-blur-md break-words [text-wrap:balance]">
            {cleanTitle}
          </figcaption>
          <div className="mt-0.5 flex shrink-0 items-center gap-2">
            {enrichingLabel && (
              <span
                data-testid="gallery-enriching-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-brand/50 bg-black/75 px-3 py-[clamp(4px,0.4vh,7px)] text-[clamp(10px,0.65vw,12px)] font-medium text-white/90 backdrop-blur-md"
              >
                <RefreshCw className="h-3 w-3 animate-spin text-brand" />
                <span>{enrichingLabel}</span>
              </span>
            )}
            <span className="rounded-full border border-white/15 bg-black/70 px-[clamp(10px,0.85vw,16px)] py-[clamp(4px,0.4vh,7px)] font-display text-[clamp(10px,0.68vw,13px)] tabular-nums tracking-widest text-white/85 backdrop-blur-md">
              {pos + 1} / {filled.length}
            </span>
          </div>
        </div>

        {/* Sharp centered screenshot filling the space between top title and bottom slot bar; double-click opens fullscreen */}
        <div
          data-testid="gallery-stage"
          onDoubleClick={(e) => {
            e.stopPropagation();
            openFullscreen();
          }}
          title="Duplo clique para tela cheia"
          className="relative z-[1] flex min-h-0 w-full flex-1 cursor-default items-center justify-center px-[clamp(48px,4vw,84px)] pt-1 pb-[clamp(46px,4.5vh,68px)]"
        >
          <img
            key={url}
            src={url}
            alt={`${SCREENSHOT_SLOTS[active]} de ${cleanTitle || game.title}`}
            decoding="async"
            referrerPolicy="no-referrer"
            ref={(el) => {
              if (
                el?.complete &&
                el.naturalWidth &&
                el.naturalWidth <= 480 &&
                !lowRes.includes(url)
              )
                setLowRes((l) => (l.includes(url) ? l : [...l, url]));
            }}
            onLoad={(e) => {
              if (e.currentTarget.naturalWidth <= 480)
                setLowRes((l) => (l.includes(url) ? l : [...l, url]));
            }}
            onError={() => setBroken((b) => (b.includes(url) ? b : [...b, url]))}
            className={cn(
              "animate-rise h-[96%] max-h-[96%] w-auto max-w-[94%] rounded-lg object-contain drop-shadow-[0_18px_36px_rgb(0_0_0/0.8)]",
              isPixelated && "[image-rendering:pixelated]",
            )}
          />
        </div>

        {filled.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Tela anterior"
              onClick={() => step(-1)}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute left-[clamp(10px,1vw,20px)] top-1/2 z-10 grid h-[clamp(34px,2.5vw,48px)] w-[clamp(34px,2.5vw,48px)] -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/15 bg-black/60 text-foreground backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand hover:text-brand-foreground"
            >
              <ChevronLeft className="h-[clamp(18px,1.25vw,24px)] w-[clamp(18px,1.25vw,24px)]" />
            </button>
            <button
              type="button"
              aria-label="Próxima tela"
              onClick={() => step(1)}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute right-[clamp(10px,1vw,20px)] top-1/2 z-10 grid h-[clamp(34px,2.5vw,48px)] w-[clamp(34px,2.5vw,48px)] -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/15 bg-black/60 text-foreground backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand hover:text-brand-foreground"
            >
              <ChevronRight className="h-[clamp(18px,1.25vw,24px)] w-[clamp(18px,1.25vw,24px)]" />
            </button>
          </>
        )}

        <div
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute inset-x-0 bottom-[clamp(10px,1.1vh,18px)] z-10 flex flex-wrap justify-center gap-[clamp(6px,0.5vw,10px)] px-3"
        >
          {filled.map((slotIdx, posIdx) => {
            const label = SCREENSHOT_SLOTS[slotIdx]!;
            const pillText = slotIdx === 0 ? "Menu" : hasMenuSlot ? posIdx : posIdx + 1;
            return (
              <button
                key={label}
                type="button"
                aria-label={label}
                aria-current={slotIdx === active}
                onClick={() => go(slotIdx)}
                onDoubleClick={(e) => e.stopPropagation()}
                className={cn(
                  "cursor-pointer rounded-full px-[clamp(10px,0.85vw,16px)] py-[clamp(4px,0.4vh,7px)] font-display text-[clamp(10px,0.68vw,13px)] font-semibold uppercase tracking-widest backdrop-blur-md transition-colors",
                  slotIdx === active
                    ? "bg-brand text-brand-foreground shadow-glow"
                    : "border border-white/15 bg-black/60 text-white/85 hover:border-brand/60 hover:bg-brand/40",
                )}
              >
                {pillText}
              </button>
            );
          })}
        </div>
        <div className="scanlines pointer-events-none absolute inset-0 z-[2] opacity-10" />
      </figure>
      {fullscreenOverlay}
    </>
  );
}
