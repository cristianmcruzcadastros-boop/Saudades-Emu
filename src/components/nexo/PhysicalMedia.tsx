import { useState } from "react";

import { getCoverTemplate } from "@/data/cover-templates";
import type { GameSystem } from "@/data/systems";
import type { Game } from "@/lib/library-core";
import { cn } from "@/lib/utils";

/** Keeps odd box shapes (jewel cases, tall DVD cases) within a sensible range. */
const clampRatio = (r: number) => Math.min(1.05, Math.max(0.62, r));

/**
 * Collector-style physical media: the cartridge or disc in front, as if just
 * taken out of the game box standing behind it. A full photo in `game.mediaUrl` replaces the drawing.
 */
export function PhysicalMedia({
  game,
  system,
  className,
}: {
  game: Game;
  system: GameSystem;
  className?: string;
}) {
  const [brokenPhoto, setBrokenPhoto] = useState<string | null>(null);
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [ratio, setRatio] = useState<{ url: string; r: number } | null>(null);

  const template = getCoverTemplate(system.id);
  const bgTemplateUrl = template.backgroundTemplateUrl;
  const bgTemplateColor = template.backgroundColor ?? "#ffffff";
  const hasBgTemplate = Boolean(bgTemplateUrl);
  const photo = game.mediaUrl && brokenPhoto !== game.mediaUrl ? game.mediaUrl : null;
  const cover = game.coverUrl && brokenCover !== game.coverUrl ? game.coverUrl : null;
  const boxRatio = hasBgTemplate
    ? template.aspectRatio
    : cover && ratio?.url === cover
      ? ratio.r
      : 0.72;
  const disc = system.media === "disco";

  return (
    <figure className={cn("animate-rise", className)}>
      {/* Fixed 3:2 frame, so -ml-[23%] overlaps the media about a third of the frame height over the box. */}
      <div className="relative flex aspect-[3/2] items-center justify-center">
        {photo ? (
          <img
            src={photo}
            alt={`Mídia física de ${game.title}`}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBrokenPhoto(photo)}
            className="h-full w-full object-contain drop-shadow-[0_14px_24px_rgb(0_0_0/0.6)]"
          />
        ) : (
          <>
            {disc ? (
              <div className="bg-disc relative z-20 order-2 -ml-[23%] mt-[8%] h-[78%] aspect-square shrink-0 rounded-full shadow-[-10px_14px_28px_rgb(0_0_0/0.65)]">
                <div className="absolute inset-[3%] overflow-hidden rounded-full [mask-image:radial-gradient(circle,transparent_0_34%,black_35%)]">
                  <Art cover={cover} game={game} system={system} />
                </div>
                <div className="bg-disc-hole absolute inset-[42%] rounded-full" />
              </div>
            ) : (
              <div className="bg-cartridge relative z-20 order-2 -ml-[23%] mt-[8%] h-[80%] aspect-[5/6] shrink-0 rounded-b-md rounded-t-lg border border-border shadow-[-10px_14px_28px_rgb(0_0_0/0.65)]">
                <div className="absolute inset-x-[30%] top-0 h-[5%] rounded-b-sm bg-glass-strong" />
                <div className="absolute inset-x-[11%] top-[11%] h-[56%] overflow-hidden rounded-sm border border-border">
                  <Art cover={cover} game={game} system={system} />
                </div>
                <div className="bg-cartridge-grip absolute inset-x-[20%] bottom-[7%] h-[16%] rounded-sm" />
              </div>
            )}

            <div
              className="relative z-0 order-1 h-[92%] shrink-0 overflow-hidden rounded-md border border-border shadow-[0_16px_30px_rgb(0_0_0/0.6)]"
              style={{
                aspectRatio: boxRatio,
                ...(hasBgTemplate ? { backgroundColor: bgTemplateColor } : {}),
              }}
            >
              {hasBgTemplate && bgTemplateUrl && (
                <img
                  src={bgTemplateUrl}
                  alt=""
                  aria-hidden="true"
                  data-testid="physical-media-bg-template"
                  decoding="async"
                  className="pointer-events-none absolute inset-0 z-0 h-full w-full select-none object-cover"
                />
              )}
              {cover ? (
                <img
                  src={cover}
                  alt={`Capa de ${game.title}`}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  // The image may finish loading before hydration, so also measure on mount.
                  ref={(el) => {
                    if (!hasBgTemplate && el?.complete && el.naturalWidth && ratio?.url !== cover)
                      setRatio({ url: cover, r: clampRatio(el.naturalWidth / el.naturalHeight) });
                  }}
                  onLoad={(e) => {
                    if (hasBgTemplate) return;
                    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                    if (w && h) setRatio({ url: cover, r: clampRatio(w / h) });
                  }}
                  onError={() => setBrokenCover(cover)}
                  className={cn(
                    "relative z-[1] h-full w-full",
                    hasBgTemplate ? "object-contain" : "object-cover",
                  )}
                />
              ) : hasBgTemplate ? (
                <div className="relative z-[1] flex h-full w-full flex-col justify-between p-3">
                  <span className="self-start rounded bg-zinc-900/90 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.2em] text-white">
                    {system.short}
                  </span>
                  <p className="font-display text-lg font-bold leading-tight text-zinc-900 drop-shadow-[0_1px_1px_rgba(255,255,255,0.9)] [text-wrap:balance]">
                    {game.title}
                  </p>
                </div>
              ) : (
                <div className="bg-cover-art flex h-full w-full flex-col justify-between p-3">
                  <span className="self-start rounded bg-glass-strong px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.2em] text-foreground">
                    {system.short}
                  </span>
                  <p className="font-display text-lg font-bold leading-tight text-foreground [text-wrap:balance]">
                    {game.title}
                  </p>
                </div>
              )}
              <div className="bg-box-gloss pointer-events-none absolute inset-0 z-[2]" />
            </div>
          </>
        )}
      </div>
      <figcaption className="mt-2 text-center font-display text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
        {disc ? "Capinha + disco" : "Capinha + cartucho"}
      </figcaption>
    </figure>
  );
}

function Art({ cover, game, system }: { cover: string | null; game: Game; system: GameSystem }) {
  const template = getCoverTemplate(system.id);
  const bgTemplateUrl = template.backgroundTemplateUrl;
  const hasBgTemplate = Boolean(bgTemplateUrl);
  if (cover) {
    if (hasBgTemplate && bgTemplateUrl) {
      return (
        <div
          style={{ backgroundColor: template.backgroundColor ?? "#ffffff" }}
          className="relative h-full w-full overflow-hidden"
        >
          <img
            src={bgTemplateUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="pointer-events-none absolute inset-0 z-0 h-full w-full select-none object-cover"
          />
          <img
            src={cover}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className="relative z-[1] h-full w-full object-contain"
          />
        </div>
      );
    }
    return (
      <img
        src={cover}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <div className="bg-cover-art grid h-full w-full place-items-center p-2 text-center">
      <span className="font-display text-xs font-bold uppercase leading-tight text-foreground">
        {game.title.length > 24 ? system.short : game.title}
      </span>
    </div>
  );
}
