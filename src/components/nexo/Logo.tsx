import { Link } from "@tanstack/react-router";

import sddsLogo from "@/assets/sdds-logo.png";
import sddsMark from "@/assets/sdds-mark.png";
import { cn } from "@/lib/utils";

export type LogoSize = "hero" | "compact";
export type LogoVariant = "full" | "mark";

const LOGO_SIZE_CLASS: Record<LogoVariant, Record<LogoSize, string>> = {
  full: {
    hero: "h-[clamp(36px,min(5.6vw,7.6vh),132px)]",
    compact: "h-[clamp(34px,min(5.2vw,7vh),120px)]",
  },
  mark: {
    hero: "h-[clamp(50px,min(7.2vw,10.8vh),180px)]",
    compact: "h-[clamp(46px,min(6.8vw,10.2vh),170px)]",
  },
};

export function Logo({
  size = "compact",
  variant = "full",
  navigable = true,
  onClick,
  className,
  imgClassName,
}: {
  size?: LogoSize | undefined;
  variant?: LogoVariant | undefined;
  navigable?: boolean | undefined;
  onClick?: (() => void) | undefined;
  className?: string | undefined;
  imgClassName?: string | undefined;
} = {}) {
  const src = variant === "mark" ? sddsMark : sddsLogo;
  const imgEl = (
    <img
      src={src}
      alt="SAUDADES"
      data-logo-variant={variant}
      draggable={false}
      className={cn(
        "w-auto object-contain drop-shadow-[0_4px_14px_rgba(0,0,0,0.7)]",
        LOGO_SIZE_CLASS[variant][size],
        imgClassName,
      )}
    />
  );

  if (!navigable) {
    return (
      <div
        data-logo-variant={variant}
        className={cn("inline-flex shrink-0 items-center rounded-md", className)}
      >
        {imgEl}
      </div>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label="SAUDADES — Início"
        data-logo-variant={variant}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
          className,
        )}
      >
        {imgEl}
      </button>
    );
  }

  return (
    <Link
      to="/"
      aria-label="SAUDADES — Início"
      data-logo-variant={variant}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        className,
      )}
    >
      {imgEl}
    </Link>
  );
}
