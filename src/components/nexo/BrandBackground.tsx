import unifiedHomeBackground from "@/assets/home-background.png";
import { BRANDS, type BrandKey } from "@/data/systems";

/**
 * Temporary unified home background requested by the user.
 * Set `useUnified = false` (or pass per-console images) to restore individual art later.
 */
export const UNIFIED_HOME_BACKGROUND = unifiedHomeBackground;

/** Full-screen background art for the home screen with a subtle dark vignette for legibility. */
export function BrandBackground({
  brand,
  tintKey,
  useUnified = true,
  customBackground,
}: {
  brand: BrandKey;
  tintKey: string;
  useUnified?: boolean | undefined;
  customBackground?: string | undefined;
}) {
  const src = customBackground ?? (useUnified ? UNIFIED_HOME_BACKGROUND : BRANDS[brand].background);

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background"
    >
      <img
        key={src}
        src={src}
        alt=""
        width={1920}
        height={1088}
        className="animate-bg-in absolute inset-0 h-full w-full object-cover object-center"
      />
      {/* Subtle console tint & vignette so foreground cards/menus remain crisp without hiding the art. */}
      <div
        key={tintKey}
        className={`animate-bg-in bg-console-tint absolute inset-0 transition-opacity duration-500 ${
          customBackground ? "opacity-20" : "opacity-35"
        }`}
      />
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: customBackground
            ? "linear-gradient(180deg, rgba(5, 7, 12, 0.36) 0%, rgba(5, 7, 12, 0.04) 18%, rgba(5, 7, 12, 0.04) 80%, rgba(5, 7, 12, 0.44) 100%), radial-gradient(ellipse 85% 75% at 50% 50%, rgba(5, 7, 12, 0.06) 0%, rgba(5, 7, 12, 0.36) 100%)"
            : "radial-gradient(ellipse 85% 75% at 50% 50%, rgba(5, 7, 12, 0.12) 0%, rgba(5, 7, 12, 0.48) 100%)",
        }}
      />
    </div>
  );
}
