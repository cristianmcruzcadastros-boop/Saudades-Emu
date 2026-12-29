import { Fragment } from "react";

import { useInputDevice } from "@/hooks/use-controls";
import { cn } from "@/lib/utils";

export type HintButton = "A" | "B" | "X" | "Y" | "LB" | "RB";

const GAMEPAD_GLYPH: Record<HintButton, string> = {
  A: "rounded-full border-2 border-[#22c55e] bg-[#22c55e]/15 text-[#4ade80]",
  B: "rounded-full border-2 border-[#ef4444] bg-[#ef4444]/15 text-[#f87171]",
  X: "rounded-full border-2 border-[#3b82f6] bg-[#3b82f6]/15 text-[#60a5fa]",
  Y: "rounded-full border-2 border-[#eab308] bg-[#eab308]/15 text-[#facc15]",
  LB: "rounded-md border border-white/25 bg-white/10 text-white",
  RB: "rounded-md border border-white/25 bg-white/10 text-white",
};

const DEFAULT_KEY: Record<HintButton, string> = {
  A: "Enter",
  B: "Esc",
  X: "F",
  Y: "N",
  LB: "Q",
  RB: "E",
};

export interface Hint {
  button: HintButton;
  label: string;
  keyLabel?: string;
  onPress?: () => void;
}

export function HintBar({
  hints,
  className,
  variant = "default",
}: {
  hints: Hint[];
  className?: string;
  variant?: "default" | "capsule";
}) {
  const { inputMode } = useInputDevice();
  const isGamepad = inputMode === "gamepad";

  return (
    <nav
      aria-label="Comandos"
      className={cn(
        variant === "capsule"
          ? "inline-flex max-w-full flex-wrap items-center justify-center gap-x-[clamp(14px,min(1.8vw,2.6vh),40px)] gap-y-2 rounded-3xl border border-white/15 bg-black/75 px-[clamp(18px,min(2.4vw,3.4vh),56px)] py-[clamp(10px,min(1.1vw,1.6vh),26px)] text-[clamp(13px,min(1.15vw,1.75vh),28px)] shadow-[0_14px_38px_rgba(0,0,0,0.72)] backdrop-blur-md sm:flex-nowrap sm:rounded-full"
          : "flex flex-wrap items-center justify-end gap-x-[clamp(12px,min(1.5vw,2.1vh),30px)] gap-y-1.5 font-display text-[clamp(12px,min(0.95vw,1.4vh),22px)] uppercase tracking-wider",
        className,
      )}
    >
      {hints.map((h, i) => {
        const keyText = h.keyLabel ?? DEFAULT_KEY[h.button];
        return (
          <Fragment key={h.button + h.label}>
            {variant === "capsule" && i > 0 && (
              <span
                aria-hidden
                className="hidden h-[clamp(18px,min(1.6vw,2.3vh),36px)] w-px shrink-0 bg-white/15 sm:inline-block"
              />
            )}
            <button
              type="button"
              onClick={h.onPress}
              title={isGamepad ? `Controle: ${h.button}` : `Teclado: ${keyText}`}
              className={cn(
                "group flex shrink-0 cursor-pointer items-center gap-[clamp(8px,min(0.8vw,1.15vh),18px)] whitespace-nowrap rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                variant === "capsule"
                  ? "font-sans font-medium text-white/95 hover:text-white"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {isGamepad ? (
                <span
                  className={cn(
                    "grid place-items-center font-display font-bold leading-none",
                    variant === "capsule"
                      ? "h-[clamp(26px,min(2.1vw,3vh),48px)] min-w-[clamp(26px,min(2.1vw,3vh),48px)] px-[clamp(7px,min(0.6vw,0.9vh),14px)] text-[clamp(12px,min(0.95vw,1.45vh),22px)]"
                      : "h-[clamp(22px,min(1.75vw,2.5vh),38px)] min-w-[clamp(22px,min(1.75vw,2.5vh),38px)] px-[clamp(5px,min(0.45vw,0.7vh),10px)] text-[clamp(11px,min(0.82vw,1.2vh),18px)]",
                    GAMEPAD_GLYPH[h.button],
                  )}
                >
                  {h.button}
                </span>
              ) : (
                <kbd
                  className={cn(
                    "inline-flex items-center justify-center rounded-md border border-white/25 bg-white/10 font-sans font-semibold leading-none text-white shadow-[inset_0_-1px_0_rgba(255,255,255,0.22)]",
                    variant === "capsule"
                      ? "h-[clamp(26px,min(2.1vw,3vh),48px)] min-w-[clamp(28px,min(2.25vw,3.2vh),52px)] px-[clamp(8px,min(0.75vw,1.1vh),16px)] text-[clamp(12px,min(0.92vw,1.4vh),21px)]"
                      : "h-[clamp(22px,min(1.75vw,2.5vh),38px)] min-w-[clamp(24px,min(1.9vw,2.7vh),42px)] px-[clamp(6px,min(0.55vw,0.85vh),12px)] text-[clamp(11px,min(0.8vw,1.15vh),17px)]",
                  )}
                >
                  {keyText}
                </kbd>
              )}
              <span>{h.label}</span>
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}
