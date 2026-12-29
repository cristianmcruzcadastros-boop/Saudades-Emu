import { ChevronDown } from "lucide-react";
import { useRef } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LETTER_BUCKETS, type LetterBucket, type LetterIndexSummary } from "@/lib/letter-index";
import { cn } from "@/lib/utils";

interface LetterJumpPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeBucket: LetterBucket;
  letterIndex: LetterIndexSummary;
  disabled?: boolean | undefined;
  isFocused?: boolean | undefined;
  onSelectBucket: (bucket: LetterBucket, firstIndex: number) => void;
  onStepBucket: (delta: number) => void;
  onReturnToCovers?: (() => void) | undefined;
  onZoneEnter?: (() => void) | undefined;
  onZoneLeave?: (() => void) | undefined;
  triggerClassName?: string | undefined;
}

export function LetterJumpPopover({
  open,
  onOpenChange,
  activeBucket,
  letterIndex,
  disabled = false,
  isFocused = false,
  onSelectBucket,
  onStepBucket,
  onReturnToCovers,
  onZoneEnter,
  onZoneLeave,
  triggerClassName,
}: LetterJumpPopoverProps) {
  const wheelLockRef = useRef(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const blurLetterDom = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active === triggerRef.current || active.closest("[data-letter-popover]"))
    ) {
      active.blur();
    }
    triggerRef.current?.blur();
  };

  const closeAndReturnToCovers = () => {
    if (open) onOpenChange(false);
    blurLetterDom();
    onReturnToCovers?.();
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (disabled || letterIndex.availableBuckets.length <= 1) return;
    if (Math.abs(e.deltaY) < 1 && Math.abs(e.deltaX) < 1) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    if (now - wheelLockRef.current < 80) return;
    wheelLockRef.current = now;
    const primaryDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    onStepBucket(primaryDelta > 0 ? 1 : -1);
    closeAndReturnToCovers();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) {
          blurLetterDom();
          onReturnToCovers?.();
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onMouseEnter={onZoneEnter}
          onMouseLeave={onZoneLeave}
          onWheel={handleWheel}
          aria-label={`Pular para letra inicial: ${activeBucket}`}
          title="Selecionar letra inicial (clique ou roda do mouse)"
          className={cn(
            "inline-flex h-10 min-w-[54px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border bg-black/70 px-2.5 font-display text-xs font-bold tracking-wider text-white backdrop-blur-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-45",
            isFocused || open
              ? "border-brand/80 ring-1 ring-brand/60 shadow-[0_0_18px_color-mix(in_oklab,var(--brand)_28%,transparent)]"
              : "border-white/20 hover:border-brand/70 hover:bg-brand/20",
            triggerClassName,
          )}
        >
          <span>{activeBucket}</span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-white/65 transition-transform",
              open && "rotate-180 text-brand",
            )}
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        avoidCollisions={false}
        collisionPadding={12}
        data-letter-popover=""
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          blurLetterDom();
        }}
        onMouseEnter={onZoneEnter}
        onMouseLeave={onZoneLeave}
        onWheel={handleWheel}
        className="w-[276px] rounded-2xl border border-white/15 bg-black/90 p-2 text-white shadow-2xl backdrop-blur-xl"
      >
        <div className="mb-1.5 flex items-center justify-between px-1">
          <span className="font-display text-[10px] font-bold uppercase tracking-[0.2em] text-white/60">
            Ir para letra
          </span>
          <span className="text-[10px] tabular-nums text-white/50">
            {letterIndex.availableBuckets.length} disponíveis
          </span>
        </div>

        <div role="grid" aria-label="Índice alfabético" className="grid grid-cols-7 gap-1">
          {LETTER_BUCKETS.map((bucket) => {
            const entry = letterIndex.buckets[bucket];
            const isAvailable = entry.count > 0;
            const isActive = activeBucket === bucket && isAvailable;
            return (
              <button
                key={bucket}
                type="button"
                disabled={!isAvailable}
                onClick={() => {
                  if (!isAvailable) return;
                  onSelectBucket(bucket, entry.firstIndex);
                  closeAndReturnToCovers();
                }}
                aria-label={
                  isAvailable
                    ? `Letra ${bucket} (${entry.count} ${entry.count === 1 ? "jogo" : "jogos"})`
                    : `Letra ${bucket} (indisponível)`
                }
                aria-pressed={isActive}
                className={cn(
                  "flex h-10 cursor-pointer flex-col items-center justify-center rounded-lg border leading-none transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                  isActive
                    ? "border-brand bg-brand text-brand-foreground shadow-glow"
                    : isAvailable
                      ? "border-white/15 bg-white/5 text-white hover:border-brand/70 hover:bg-brand/20"
                      : "cursor-not-allowed border-white/5 bg-white/[0.02] text-white/25",
                )}
              >
                <span className="font-display text-xs font-bold">{bucket}</span>
                <span
                  className={cn(
                    "mt-0.5 text-[9px] tabular-nums",
                    isActive ? "opacity-85" : isAvailable ? "text-white/55" : "opacity-30",
                  )}
                >
                  {isAvailable ? entry.count : "·"}
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
