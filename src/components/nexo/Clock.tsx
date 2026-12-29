import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

export function Clock({ className }: { className?: string | undefined } = {}) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <time
      className={cn(
        "font-display font-semibold text-[clamp(22px,min(2.8vw,4.2vh),76px)] leading-none tabular-nums tracking-wider text-foreground/95",
        className,
      )}
    >
      {now ? now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "--:--"}
    </time>
  );
}
