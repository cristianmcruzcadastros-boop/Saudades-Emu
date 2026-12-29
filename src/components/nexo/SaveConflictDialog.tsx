import { Cloud, HardDrive, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getSystem } from "@/data/systems";
import { useControls } from "@/hooks/use-controls";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { formatBytes } from "@/lib/desktop-bridge";
import { cn } from "@/lib/utils";

function formatDateTime(iso: string | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function SaveConflictDialog() {
  const { activeConflict, resolveActiveConflict } = useCloudSync();
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const [focusedBtn, setFocusedBtn] = useState<0 | 1>(0);

  const open = Boolean(activeConflict);

  useEffect(() => {
    if (open) {
      setDontAskAgain(false);
      setFocusedBtn(0);
    }
  }, [open]);

  const handleChoose = (action: "update-with-newest" | "keep-current") => {
    resolveActiveConflict({ action, dontAskAgain });
  };

  // Dedicated gamepad/keyboard navigation while the conflict dialog is open
  useControls(
    {
      left: () => setFocusedBtn(0),
      right: () => setFocusedBtn(1),
      up: () => setFocusedBtn((b) => (b === 0 ? 1 : 0)),
      down: () => setFocusedBtn((b) => (b === 0 ? 1 : 0)),
      confirm: () => handleChoose(focusedBtn === 0 ? "update-with-newest" : "keep-current"),
      back: () => handleChoose("keep-current"),
      y: () => setDontAskAgain((v) => !v),
    },
    open,
    { allowWhenModalOpen: true },
  );

  if (!activeConflict) return null;

  const { game, comparison, kind } = activeConflict;
  const isState = kind === "state";
  const sys = getSystem(game.systemId);
  const driveNewer = comparison.newerLocation === "drive";
  const localNewer = comparison.newerLocation === "local";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleChoose("keep-current");
      }}
    >
      <DialogContent
        style={sys ? consoleStyle(sys) : undefined}
        data-gamepad-nav-ignore="true"
        data-save-conflict-dialog="true"
        overlayClassName="z-[69]"
        className="z-[70] max-w-xl border-brand/55 bg-popover/95 backdrop-blur-xl"
      >
        <DialogHeader>
          <p className="font-display text-xs uppercase tracking-[0.28em] text-brand">
            {sys?.name ?? game.systemId} ·{" "}
            {isState ? "Sincronização de Save State" : "Sincronização de Save"}
          </p>
          <DialogTitle className="font-display text-2xl tracking-wide text-white">
            {isState ? "Save State mais recente detectado" : "Save mais recente detectado"}
          </DialogTitle>
          <DialogDescription>
            {isState
              ? driveNewer
                ? `O save state de "${game.title}" no Google Drive é mais recente que o salvo neste navegador.`
                : `O save state de "${game.title}" neste navegador é mais recente que a cópia no Google Drive.`
              : driveNewer
                ? `O save de "${game.title}" no Google Drive é mais recente que o arquivo salvo neste PC.`
                : `O save de "${game.title}" neste PC é mais recente que a cópia no Google Drive.`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 py-1 sm:grid-cols-2">
          <div
            className={cn(
              "grid gap-1.5 rounded-xl border p-3.5",
              localNewer ? "border-brand bg-brand/10" : "border-border bg-background/50",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground">
                <HardDrive className="h-4 w-4 text-brand" />
                {isState ? "Save State no navegador" : "Save no PC"}
              </span>
              {localNewer && (
                <span className="rounded border border-brand/60 bg-brand/20 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-wider text-brand">
                  Mais recente
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {formatDateTime(comparison.local?.modifiedTime)}
            </p>
            <p className="text-xs font-medium text-foreground tabular-nums">
              Tamanho: {formatBytes(comparison.local?.sizeBytes ?? 0)}
            </p>
          </div>

          <div
            className={cn(
              "grid gap-1.5 rounded-xl border p-3.5",
              driveNewer ? "border-brand bg-brand/10" : "border-border bg-background/50",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground">
                <Cloud className="h-4 w-4 text-brand" />
                {isState ? "Save State no Google Drive" : "Save no Google Drive"}
              </span>
              {driveNewer && (
                <span className="rounded border border-brand/60 bg-brand/20 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-wider text-brand">
                  Mais recente
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {formatDateTime(comparison.drive?.modifiedTime)}
            </p>
            <p className="text-xs font-medium text-foreground tabular-nums">
              Tamanho: {formatBytes(comparison.drive?.sizeBytes ?? 0)}
            </p>
          </div>
        </div>

        <p className="flex items-center gap-2 rounded-lg border border-border/70 bg-background/40 px-3 py-2 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
          {isState ? (
            <span>
              Escolha manter o state local ou aplicar o mais recente sem sobrescrever outros
              dispositivos por engano.
            </span>
          ) : (
            <span>
              Por segurança, um backup local (<code className="text-foreground">.bak</code>) será
              criado antes de qualquer substituição.
            </span>
          )}
        </p>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground/90">
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={(e) => setDontAskAgain(e.target.checked)}
            className="h-4 w-4 rounded border-border accent-[var(--brand)]"
          />
          <span>Não perguntar novamente (aplicar esta escolha automaticamente)</span>
        </label>

        <DialogFooter className="mt-2 gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => handleChoose("keep-current")}
            className={cn(
              focusedBtn === 1 && "ring-2 ring-brand ring-offset-2 ring-offset-popover",
            )}
          >
            Manter atual (não atualizar)
          </Button>
          <Button
            type="button"
            variant="brand"
            onClick={() => handleChoose("update-with-newest")}
            className={cn(
              focusedBtn === 0 && "ring-2 ring-white/80 ring-offset-2 ring-offset-popover",
            )}
          >
            Atualizar com o mais recente
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
