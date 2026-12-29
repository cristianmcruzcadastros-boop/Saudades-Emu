import { Cloud, Monitor, Star } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  buildFallbackScreenCandidates,
  computeCoverBoxSize,
  coverAspectStatusCache,
  failedCoverImageUrls,
  fetchWikipediaImageForTitle,
  getCoverTemplate,
  isAspectRatioCompatible,
  resolveGameBoxArtUrl,
  wikiCoverImageCache,
  type CoverAspectStatus,
  type CoverWindowRect,
} from "@/data/cover-templates";
import type { GameSystem } from "@/data/systems";
import { cleanGameDisplayTitle } from "@/lib/dat-parser";
import { isCloudOnlyGame, isPcLocalIndexedGame, type Game } from "@/lib/library-core";
import { cn } from "@/lib/utils";

const FULL_WINDOW_RECT: CoverWindowRect = {
  left: "0%",
  top: "0%",
  width: "100%",
  height: "100%",
};

export interface GameCoverTileProps {
  game: Game;
  system: GameSystem;
  active: boolean;
  boxSize?: { width: number; height: number } | undefined;
}

export function GameCoverTile({ game, system, active, boxSize: boxSizeProp }: GameCoverTileProps) {
  const template = getCoverTemplate(system.id);
  const boxSize = boxSizeProp ?? computeCoverBoxSize(template.aspectRatio, active);
  const cleanTitle = cleanGameDisplayTitle(game.title || game.officialName || "");
  const isMissing = game.availability === "missing";
  const isCloudOnly = isCloudOnlyGame(game);
  const isPcLocal = !isCloudOnly && isPcLocalIndexedGame(game);

  const primaryUrl = resolveGameBoxArtUrl(game, system.id);
  const screenFallbacks = useMemo(
    () => buildFallbackScreenCandidates(game, system.id, primaryUrl),
    [game, system.id, primaryUrl],
  );

  // Version tick to re-evaluate when global failed/aspect caches update for this tile
  const [cacheTick, setCacheTick] = useState(0);
  const [wikiLookupState, setWikiLookupState] = useState<{
    key: string;
    url: string | null;
    done: boolean;
  }>({ key: "", url: null, done: false });

  const primaryAvailable = primaryUrl && !failedCoverImageUrls.has(primaryUrl) ? primaryUrl : null;
  const cachedAspect = primaryAvailable ? coverAspectStatusCache.get(primaryAvailable) : undefined;

  const activeScreenFallback = useMemo(() => {
    void cacheTick;
    if (primaryAvailable) return null;
    return screenFallbacks.find((url) => !failedCoverImageUrls.has(url)) ?? null;
  }, [cacheTick, primaryAvailable, screenFallbacks]);

  const wikiKey = `${system.id}::${cleanTitle.toLowerCase()}`;
  const cachedWiki = wikiCoverImageCache.get(cleanTitle.trim().toLowerCase());
  const needsWikiLookup =
    !primaryAvailable && !activeScreenFallback && cleanTitle.trim().length > 0;

  useEffect(() => {
    if (!needsWikiLookup) return;
    if (wikiCoverImageCache.has(cleanTitle.trim().toLowerCase())) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    void fetchWikipediaImageForTitle(cleanTitle, controller.signal).then((found) => {
      if (cancelled) return;
      setWikiLookupState({ key: wikiKey, url: found, done: true });
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [needsWikiLookup, cleanTitle, wikiKey]);

  const resolvedWikiUrl = useMemo(() => {
    void cacheTick;
    const candidate =
      cachedWiki !== undefined
        ? cachedWiki
        : wikiLookupState.key === wikiKey
          ? wikiLookupState.url
          : null;
    if (!candidate || failedCoverImageUrls.has(candidate)) return null;
    return candidate;
  }, [cacheTick, cachedWiki, wikiLookupState, wikiKey]);

  const activeFallbackUrl = activeScreenFallback ?? resolvedWikiUrl;
  const hasTemplateOverlay = Boolean(template.templateUrl && template.windowRect);
  const windowRect = hasTemplateOverlay ? template.windowRect! : FULL_WINDOW_RECT;

  const isCase1Match = Boolean(primaryAvailable && cachedAspect === "match");
  const isCase2Mismatch = Boolean(primaryAvailable && cachedAspect === "mismatch");

  const handlePrimaryLoad = (img: HTMLImageElement) => {
    if (!primaryAvailable) return;
    const compatible = isAspectRatioCompatible(
      img.naturalWidth,
      img.naturalHeight,
      template.aspectRatio,
      0.18,
    );
    const nextStatus: CoverAspectStatus = compatible ? "match" : "mismatch";
    if (coverAspectStatusCache.get(primaryAvailable) !== nextStatus) {
      coverAspectStatusCache.set(primaryAvailable, nextStatus);
      setCacheTick((t) => t + 1);
    }
  };

  const handleImageError = (failedUrl: string) => {
    if (!failedCoverImageUrls.has(failedUrl)) {
      failedCoverImageUrls.add(failedUrl);
      setCacheTick((t) => t + 1);
    }
  };

  const fallbackTitlePx = Math.round(
    Math.max(10, Math.min(20, (active ? 13.5 : 10.5) * (boxSize.width / (active ? 240 : 175)))),
  );
  const fallbackOverlayTitlePx = Math.round(
    Math.max(9, Math.min(16, (active ? 11 : 9) * (boxSize.width / (active ? 240 : 175)))),
  );

  const hasBgTemplate = Boolean(template.backgroundTemplateUrl);
  const bgTemplateColor = template.backgroundColor ?? "#ffffff";

  return (
    <div
      style={{
        width: boxSize.width,
        height: boxSize.height,
        ...(hasBgTemplate ? { backgroundColor: bgTemplateColor } : {}),
      }}
      className={cn(
        "relative inline-flex items-center justify-center overflow-hidden rounded-xl transition-all duration-200",
        !hasBgTemplate && "bg-black/65",
        active
          ? "border-2 border-brand shadow-glow drop-shadow-[0_18px_32px_rgba(0,0,0,0.88)]"
          : "border border-white/15 shadow-[0_10px_22px_rgba(0,0,0,0.72)] group-hover:border-brand/60",
      )}
    >
      {hasBgTemplate ? (
        <>
          <img
            src={template.backgroundTemplateUrl}
            alt=""
            aria-hidden="true"
            data-testid="cover-bg-template"
            loading="lazy"
            decoding="async"
            className={cn(
              "pointer-events-none absolute inset-0 z-0 h-full w-full select-none object-cover",
              isMissing && "brightness-[0.82]",
            )}
          />
          {primaryAvailable ? (
            <img
              src={primaryAvailable}
              alt={game.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={(e) => handlePrimaryLoad(e.currentTarget)}
              onError={() => handleImageError(primaryAvailable)}
              className={cn(
                "relative z-[1] block h-full w-full object-contain transition-all duration-200",
                isMissing && "brightness-[0.72] saturate-[0.55]",
              )}
            />
          ) : activeFallbackUrl ? (
            <>
              <img
                src={activeFallbackUrl}
                alt={game.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => handleImageError(activeFallbackUrl)}
                className={cn(
                  "relative z-[1] block h-full w-full object-contain transition-all duration-200",
                  isMissing && "brightness-[0.72] saturate-[0.55]",
                )}
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2.5 pb-1.5 pt-5 text-center">
                <p
                  style={{ fontSize: fallbackOverlayTitlePx }}
                  className="line-clamp-2 font-display font-bold leading-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
                >
                  {cleanTitle}
                </p>
              </div>
            </>
          ) : (
            <div className="relative z-[1] flex h-full w-full flex-col items-center justify-center p-3 text-center">
              <span
                className={cn(
                  "mb-1.5 rounded bg-zinc-900/90 font-display font-bold uppercase tracking-[0.18em] text-white",
                  active ? "px-2 py-0.5 text-[10px]" : "px-1.5 py-0.5 text-[8px]",
                )}
              >
                {system.short}
              </span>
              <p
                style={{ fontSize: fallbackTitlePx }}
                className="line-clamp-4 font-display font-bold leading-tight text-zinc-900 drop-shadow-[0_1px_1px_rgba(255,255,255,0.9)] [text-wrap:balance]"
              >
                {cleanTitle}
              </p>
            </div>
          )}
        </>
      ) : primaryAvailable ? (
        isCase2Mismatch ? (
          <>
            <div style={windowRect} className="absolute overflow-hidden bg-black/80">
              <img
                src={primaryAvailable}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => handleImageError(primaryAvailable)}
                className={cn(
                  "pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-md brightness-75",
                  isMissing && "saturate-[0.55]",
                )}
              />
              <img
                src={primaryAvailable}
                alt={game.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={(e) => handlePrimaryLoad(e.currentTarget)}
                onError={() => handleImageError(primaryAvailable)}
                className={cn(
                  "relative z-[1] block h-full w-full object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.65)] transition-all duration-200",
                  isMissing && "brightness-[0.72] saturate-[0.55]",
                )}
              />
            </div>
            {template.templateUrl && (
              <img
                src={template.templateUrl}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="pointer-events-none absolute inset-0 z-10 h-full w-full select-none object-fill"
              />
            )}
          </>
        ) : (
          <img
            src={primaryAvailable}
            alt={game.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => handlePrimaryLoad(e.currentTarget)}
            onError={() => handleImageError(primaryAvailable)}
            className={cn(
              "block h-full w-full transition-all duration-200",
              isCase1Match ? "object-cover" : "object-contain",
              isMissing && "brightness-[0.72] saturate-[0.55]",
            )}
          />
        )
      ) : activeFallbackUrl ? (
        <>
          <div style={windowRect} className="absolute overflow-hidden bg-black/80">
            <img
              src={activeFallbackUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => handleImageError(activeFallbackUrl)}
              className={cn(
                "pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-md brightness-75",
                isMissing && "saturate-[0.55]",
              )}
            />
            <img
              src={activeFallbackUrl}
              alt={game.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => handleImageError(activeFallbackUrl)}
              className={cn(
                "relative z-[1] block h-full w-full object-contain transition-all duration-200",
                isMissing && "brightness-[0.72] saturate-[0.55]",
              )}
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pb-1.5 pt-5 text-center">
              <p
                style={{ fontSize: fallbackOverlayTitlePx }}
                className="line-clamp-2 font-display font-bold leading-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
              >
                {cleanTitle}
              </p>
            </div>
          </div>
          {template.templateUrl && (
            <img
              src={template.templateUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="pointer-events-none absolute inset-0 z-10 h-full w-full select-none object-fill"
            />
          )}
        </>
      ) : (
        <>
          <div
            style={windowRect}
            className={cn(
              "bg-cover-art absolute flex flex-col items-center justify-center overflow-hidden p-3 text-center",
              isMissing && "brightness-[0.72] saturate-[0.55]",
            )}
          >
            {!template.templateUrl && (
              <span
                className={cn(
                  "mb-1.5 rounded bg-glass-strong font-display font-bold uppercase tracking-[0.18em] text-foreground",
                  active ? "px-2 py-0.5 text-[10px]" : "px-1.5 py-0.5 text-[8px]",
                )}
              >
                {system.short}
              </span>
            )}
            <p
              style={{ fontSize: fallbackTitlePx }}
              className="relative z-[1] line-clamp-4 font-display font-bold leading-tight text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.88)] [text-wrap:balance]"
            >
              {cleanTitle}
            </p>
            <div className="bg-box-gloss pointer-events-none absolute inset-0" />
          </div>
          {template.templateUrl && (
            <img
              src={template.templateUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="pointer-events-none absolute inset-0 z-10 h-full w-full select-none object-fill"
            />
          )}
        </>
      )}

      {isCloudOnly && (
        <span
          aria-label="Na nuvem"
          title="Disponível no Google Drive (baixa sob demanda)"
          className={cn(
            "pointer-events-none absolute left-1.5 top-1.5 z-20 inline-flex items-center gap-1 rounded-full bg-black/75 px-1.5 py-0.5 text-sky-300 backdrop-blur-sm",
            active ? "text-[10px]" : "text-[8px]",
          )}
        >
          <Cloud className={active ? "h-3 w-3" : "h-2.5 w-2.5"} />
          {active && <span className="font-display font-semibold uppercase">Nuvem</span>}
        </span>
      )}

      {isPcLocal && (
        <span
          aria-label="No PC"
          title="Indexado diretamente da pasta do seu PC"
          className={cn(
            "pointer-events-none absolute left-1.5 top-1.5 z-20 inline-flex items-center gap-1 rounded-full bg-black/75 px-1.5 py-0.5 text-emerald-300 backdrop-blur-sm",
            active ? "text-[10px]" : "text-[8px]",
          )}
        >
          <Monitor className={active ? "h-3 w-3" : "h-2.5 w-2.5"} />
          {active && <span className="font-display font-semibold uppercase">No PC</span>}
        </span>
      )}

      {game.favorite && (
        <span
          aria-label="Favorito"
          className="pointer-events-none absolute right-1.5 top-1.5 z-20 rounded-full bg-black/70 p-1 backdrop-blur-sm"
        >
          <Star className={cn("fill-hint-y text-hint-y", active ? "h-3.5 w-3.5" : "h-2.5 w-2.5")} />
        </span>
      )}
    </div>
  );
}
