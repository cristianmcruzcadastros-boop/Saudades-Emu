import { IS_DEMO_MODE } from "@/lib/demo-mode";
import { cn } from "@/lib/utils";

interface DemoModeBadgeProps {
  className?: string | undefined;
  active?: boolean | undefined;
}

/**
 * Selo sutil e discreto exibido apenas quando `VITE_DEMO_MODE=true`.
 */
export function DemoModeBadge({ className, active = IS_DEMO_MODE }: DemoModeBadgeProps) {
  if (!active) return null;

  return (
    <span
      data-testid="demo-mode-badge"
      title="Vitrine de portfólio com jogos de exemplo — nenhuma ROM ou BIOS incluída."
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-2.5 py-1 text-[10px] font-medium tracking-wider text-white/75 uppercase backdrop-blur-md",
        className,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400/90" aria-hidden="true" />
      <span>Modo Demonstração</span>
    </span>
  );
}
