import { Gamepad2, RefreshCw } from "lucide-react";
import { useState } from "react";

import { CATEGORIES, type GameSystem } from "@/data/systems";
import { cn } from "@/lib/utils";

/** Hardware photo of a console with a styled fallback when the image fails. */
export function ConsoleShowcase({
  system,
  gameTitle,
  enrichingLabel,
  className,
}: {
  system: GameSystem;
  gameTitle?: string | undefined;
  enrichingLabel?: string | undefined;
  className?: string | undefined;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const broken = failed === system.id;

  return (
    <figure
      className={cn(
        "bg-showcase relative flex flex-col overflow-hidden rounded-2xl border border-brand/30 shadow-glow",
        className,
      )}
    >
      <div className="relative z-10 flex shrink-0 items-start justify-between gap-3 px-[clamp(14px,1.2vw,24px)] pt-[clamp(12px,1.1vh,20px)]">
        {gameTitle ? (
          <figcaption className="min-w-0 max-w-full rounded-2xl border border-white/15 bg-black/70 px-[clamp(12px,1vw,20px)] py-[clamp(6px,0.6vh,10px)] font-display text-[clamp(0.875rem,1.05vw,1.375rem)] font-bold leading-snug text-white shadow-[0_6px_18px_rgb(0_0_0/0.45)] backdrop-blur-md break-words [text-wrap:balance]">
            {gameTitle}
          </figcaption>
        ) : (
          <figcaption className="rounded-full bg-glass-strong px-3 py-1 font-display text-[clamp(10px,0.68vw,13px)] font-semibold uppercase tracking-[0.25em] text-brand backdrop-blur-md">
            {CATEGORIES[system.category].short}
          </figcaption>
        )}

        {enrichingLabel && (
          <span
            data-testid="gallery-enriching-badge"
            className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand/50 bg-black/75 px-3 py-1 text-[11px] font-medium text-white/90 shadow-sm backdrop-blur-md"
          >
            <RefreshCw className="h-3 w-3 animate-spin text-brand" />
            <span>{enrichingLabel}</span>
          </span>
        )}
      </div>

      {broken ? (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
          <Gamepad2 className="h-10 w-10 text-brand" aria-hidden />
          <span className="font-display text-2xl font-bold">{system.short}</span>
          <span className="font-display text-xs uppercase tracking-[0.3em] text-muted-foreground">
            {system.maker} · {system.year}
          </span>
        </div>
      ) : (
        <div className="flex min-h-0 w-full flex-1 items-center justify-center p-4 sm:p-6">
          <img
            key={system.id}
            src={system.image}
            alt={`Foto do ${system.name}`}
            loading="eager"
            referrerPolicy="no-referrer"
            onError={() => setFailed(system.id)}
            className="animate-rise max-h-full max-w-full object-contain drop-shadow-[0_12px_24px_rgb(0_0_0/0.6)]"
          />
        </div>
      )}
      <div className="scanlines pointer-events-none absolute inset-0 opacity-20" />
    </figure>
  );
}
