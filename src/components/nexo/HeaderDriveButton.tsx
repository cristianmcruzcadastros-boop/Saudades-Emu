import { Cloud } from "lucide-react";

import { useOptionalCloudSync } from "@/lib/cloud-sync";
import { cn } from "@/lib/utils";

interface HeaderDriveButtonProps {
  onClick?: (() => void) | undefined;
  size?: "compact" | "header" | undefined;
  showLabel?: boolean | undefined;
  className?: string | undefined;
}

/**
 * Botão discreto de status/acesso ao Google Drive.
 * Mostra uma bolinha indicadora (verde = conectado, âmbar = demo local, cinza = desconectado).
 */
export function HeaderDriveButton({
  onClick,
  size = "compact",
  showLabel = false,
  className,
}: HeaderDriveButtonProps) {
  const cloud = useOptionalCloudSync();
  if (!cloud) return null;

  const isGoogle = cloud.profile.mode === "google" && cloud.isConnected;
  const isDemo = cloud.profile.mode === "demo" && cloud.isConnected;
  const statusLabel = isGoogle
    ? "Google Drive conectado"
    : isDemo
      ? "Google Drive (Demo local)"
      : "Conectar Google Drive";

  return (
    <button
      type="button"
      data-testid="header-drive-btn"
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      aria-label={statusLabel}
      title={statusLabel}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/75 backdrop-blur-md transition-all hover:scale-105 hover:border-brand/70 hover:bg-brand/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        showLabel
          ? "h-7 gap-1.5 px-2.5 text-[11px] font-medium"
          : size === "header"
            ? "h-[clamp(30px,min(2.6vw,3.8vh),48px)] w-[clamp(30px,min(2.6vw,3.8vh),48px)]"
            : "h-7 w-7",
        className,
      )}
    >
      <Cloud
        className={
          showLabel
            ? "h-3.5 w-3.5 shrink-0"
            : size === "header"
              ? "h-[clamp(14px,min(1.3vw,1.9vh),22px)] w-[clamp(14px,min(1.3vw,1.9vh),22px)] shrink-0"
              : "h-3.5 w-3.5 shrink-0"
        }
      />
      {showLabel && <span>Drive</span>}
      <span
        aria-hidden="true"
        className={cn(
          "rounded-full",
          showLabel ? "h-1.5 w-1.5" : "absolute bottom-0.5 right-0.5 h-2 w-2 ring-1 ring-black/80",
          isGoogle ? "bg-emerald-400" : isDemo ? "bg-amber-400" : "bg-white/35",
        )}
      />
    </button>
  );
}
