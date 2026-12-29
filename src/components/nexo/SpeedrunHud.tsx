import {
  Flag,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Timer,
  Undo2,
} from "lucide-react";

import {
  evaluateSplitDelta,
  formatGamepadComboLabel,
  formatKeyboardCodeLabel,
  formatSpeedrunDelta,
  formatSpeedrunTime,
  type SpeedrunCategory,
  type SpeedrunHotkeysConfig,
  type SpeedrunHudLayout,
  type SpeedrunMode,
} from "@/lib/speedrun";
import { cn } from "@/lib/utils";

export type SpeedrunRunPhase = "idle" | "running" | "paused" | "finished";

export interface SpeedrunHudProps {
  layout: SpeedrunHudLayout;
  mode: Exclude<SpeedrunMode, "off">;
  category: SpeedrunCategory;
  phase: SpeedrunRunPhase;
  elapsedMs: number;
  currentSegmentElapsedMs: number;
  splitsMs: readonly number[];
  currentSplitIndex: number;
  attemptNumber: number;
  valid: boolean;
  invalidationReason?: string | undefined;
  romVerified: boolean;
  romCrc32?: string | undefined;
  coreLabel: string;
  hotkeys: SpeedrunHotkeysConfig;
  onStartOrSplit: () => void;
  onReset: () => void;
  onPauseToggle?: (() => void) | undefined;
  onUndoSplit?: (() => void) | undefined;
  onSkipSplit?: (() => void) | undefined;
  onOpenSetup?: (() => void) | undefined;
}

export function SpeedrunHud({
  layout,
  mode,
  category,
  phase,
  elapsedMs,
  currentSegmentElapsedMs,
  splitsMs,
  currentSplitIndex,
  attemptNumber,
  valid,
  invalidationReason,
  romVerified,
  romCrc32,
  coreLabel,
  hotkeys,
  onStartOrSplit,
  onReset,
  onPauseToggle,
  onUndoSplit,
  onSkipSplit,
  onOpenSetup,
}: SpeedrunHudProps) {
  const isRigorous = mode === "rigorous";
  const isDock = layout === "dock";
  const totalSplits = category.splits.length;

  const startLabel =
    phase === "idle"
      ? "Iniciar"
      : phase === "finished"
        ? "Novo Run"
        : currentSplitIndex >= totalSplits - 1
          ? "Finalizar"
          : "Split";

  const splitHotkeyHint = [
    hotkeys.splitOrStart.keyboardCode
      ? formatKeyboardCodeLabel(hotkeys.splitOrStart.keyboardCode)
      : null,
    hotkeys.splitOrStart.gamepadTokens && hotkeys.splitOrStart.gamepadTokens.length > 0
      ? formatGamepadComboLabel(hotkeys.splitOrStart.gamepadTokens)
      : null,
  ]
    .filter(Boolean)
    .join(" / ");

  const finishHotkeyHint = [
    hotkeys.finish?.keyboardCode ? formatKeyboardCodeLabel(hotkeys.finish.keyboardCode) : null,
    hotkeys.finish?.gamepadTokens && hotkeys.finish.gamepadTokens.length > 0
      ? formatGamepadComboLabel(hotkeys.finish.gamepadTokens)
      : null,
  ]
    .filter(Boolean)
    .join(" / ");

  const timerColorClass = !valid
    ? "text-rose-400"
    : phase === "paused"
      ? "text-amber-300"
      : phase === "finished"
        ? "text-emerald-300"
        : "text-white";

  return (
    <aside
      data-testid="speedrun-hud"
      data-layout={layout}
      data-mode={mode}
      data-no-fullscreen-dblclick="true"
      className={cn(
        "select-none text-white",
        isDock
          ? "flex h-full w-72 shrink-0 flex-col border-l border-white/10 bg-zinc-950/96 sm:w-80"
          : "pointer-events-auto absolute right-4 top-14 z-30 flex max-h-[calc(100vh-5rem)] w-72 flex-col rounded-xl border border-white/15 bg-zinc-950/90 shadow-2xl backdrop-blur-md",
      )}
    >
      {/* Top Broadcast Header */}
      <div className="flex items-start justify-between gap-2 border-b border-white/10 px-3.5 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              data-testid="speedrun-mode-badge"
              className={cn(
                "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                isRigorous
                  ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                  : "border-sky-400/45 bg-sky-500/15 text-sky-200",
              )}
            >
              {isRigorous ? <ShieldCheck className="h-3 w-3" /> : <Timer className="h-3 w-3" />}
              {isRigorous ? "RIGOROSO" : "LIVRE"}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-white/60">
              Tentativa #{Math.max(1, attemptNumber)}
            </span>
          </div>
          <p
            className="mt-1 truncate font-display text-sm font-bold text-white"
            title={category.name}
          >
            {category.name}
          </p>
        </div>

        {onOpenSetup && (
          <button
            type="button"
            data-testid="speedrun-hud-setup-btn"
            onClick={onOpenSetup}
            title="Configurar Speedrun"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/5 text-white/75 transition hover:border-brand hover:bg-brand/15 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Invalid Run Banner */}
      {!valid && (
        <div
          data-testid="speedrun-invalidated-banner"
          className="border-b border-rose-400/40 bg-rose-500/20 px-3.5 py-2 text-rose-100"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-300">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            RUN INVALIDADA
          </div>
          {invalidationReason && (
            <p className="mt-0.5 text-[11px] leading-snug text-rose-100/90">{invalidationReason}</p>
          )}
        </div>
      )}

      {/* Rigorous Integrity Verification Strip */}
      {isRigorous && (
        <div
          data-testid="speedrun-rigorous-strip"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-white/10 bg-black/45 px-3.5 py-2 text-[11px]"
        >
          <span
            className={cn(
              "inline-flex items-center gap-1 font-medium",
              romVerified ? "text-emerald-300" : "text-amber-300",
            )}
          >
            {romVerified ? (
              <>
                <ShieldCheck className="h-3 w-3" />
                .dat Verificada ✓
              </>
            ) : (
              <>
                <ShieldAlert className="h-3 w-3" />
                Aviso: ROM não verificada
              </>
            )}
          </span>
          {romCrc32 && (
            <span className="font-mono text-[10px] uppercase tabular-nums text-white/65">
              CRC32 {romCrc32}
            </span>
          )}
          <span className="text-white/65">Core: {coreLabel}</span>
          <span className="inline-flex items-center gap-1 text-emerald-300/90">
            <Lock className="h-2.5 w-2.5" />
            States/Turbo OFF
          </span>
        </div>
      )}

      {/* Splits Table */}
      <div className={cn("min-h-0 flex-1 overflow-y-auto px-2 py-1.5", !isDock && "max-h-56")}>
        {category.splits.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-white/50">
            Nenhum split configurado nesta categoria.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {category.splits.map((splitName, index) => {
              const isCompleted = index < splitsMs.length;
              const isActive =
                (phase === "running" || phase === "paused") && index === currentSplitIndex;
              const recordedMs = isCompleted ? splitsMs[index] : undefined;
              const wasSkipped = recordedMs === -1;
              const prevMs = index > 0 ? splitsMs[index - 1] : 0;

              let deltaText = "";
              let deltaClass = "text-white/50";
              let timeText = "—";

              if (isCompleted) {
                if (wasSkipped) {
                  deltaText = "Pulado";
                  deltaClass = "text-white/40";
                  timeText = "—";
                } else if (typeof recordedMs === "number") {
                  timeText = formatSpeedrunTime(recordedMs);
                  const evalRes = evaluateSplitDelta({
                    splitIndex: index,
                    currentCumulativeMs: recordedMs,
                    previousSplitMs: prevMs === -1 ? null : prevMs,
                    category,
                  });
                  if (evalRes.deltaMs !== null) {
                    deltaText = formatSpeedrunDelta(evalRes.deltaMs);
                  }
                  if (evalRes.status === "gold") {
                    deltaClass = "text-amber-300 font-semibold";
                    if (!deltaText) deltaText = "GOLD";
                  } else if (evalRes.status === "ahead") {
                    deltaClass = "text-emerald-400";
                  } else if (evalRes.status === "behind") {
                    deltaClass = "text-rose-400";
                  }
                }
              } else {
                const pbSplit = category.pbSplitsMs?.[index];
                if (typeof pbSplit === "number" && pbSplit >= 0) {
                  timeText = formatSpeedrunTime(pbSplit);
                }
                if (
                  isActive &&
                  typeof pbSplit === "number" &&
                  pbSplit >= 0 &&
                  elapsedMs > pbSplit
                ) {
                  deltaText = formatSpeedrunDelta(elapsedMs - pbSplit);
                  deltaClass = "text-rose-400";
                }
              }

              return (
                <li
                  key={`${index}-${splitName}`}
                  data-testid={`speedrun-split-row-${index}`}
                  className={cn(
                    "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
                    isActive
                      ? "border border-brand/50 bg-brand/15 text-white"
                      : isCompleted
                        ? "bg-white/[0.03] text-white/90"
                        : "text-white/55",
                  )}
                >
                  <span className="truncate font-medium" title={splitName}>
                    {splitName}
                  </span>
                  <span
                    className={cn(
                      "min-w-[54px] text-right font-mono text-[11px] tabular-nums",
                      deltaClass,
                    )}
                  >
                    {deltaText}
                  </span>
                  <span className="min-w-[66px] text-right font-mono text-[11px] tabular-nums text-white/90">
                    {timeText}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Main High-Contrast Live Timer */}
      <div className="border-t border-white/10 bg-black/55 px-3.5 py-3">
        <div
          data-testid="speedrun-main-timer"
          className={cn(
            "text-right font-mono text-3xl font-bold tracking-tight tabular-nums leading-none",
            timerColorClass,
          )}
        >
          {formatSpeedrunTime(elapsedMs)}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-white/65">
          <span>
            Seg:{" "}
            <strong className="font-mono font-semibold tabular-nums text-white/90">
              {formatSpeedrunTime(currentSegmentElapsedMs)}
            </strong>
          </span>
          <span>
            PB:{" "}
            <strong
              data-testid="speedrun-hud-pb"
              className="font-mono font-semibold tabular-nums text-emerald-300"
            >
              {category.pbTotalMs ? formatSpeedrunTime(category.pbTotalMs) : "—"}
            </strong>
          </span>
        </div>

        {/* Discreet Live Controls */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            type="button"
            data-testid="speedrun-split-btn"
            onClick={onStartOrSplit}
            title={splitHotkeyHint ? `Atalho: ${splitHotkeyHint}` : undefined}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-brand px-2.5 py-1.5 text-xs font-semibold text-white shadow transition hover:brightness-110"
          >
            {phase === "idle" || phase === "finished" ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Flag className="h-3.5 w-3.5" />
            )}
            {startLabel}
          </button>

          <button
            type="button"
            data-testid="speedrun-reset-btn"
            onClick={onReset}
            title="Resetar run"
            className="flex items-center justify-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white/85 transition hover:border-white/30 hover:bg-white/10"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>

        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          <button
            type="button"
            data-testid="speedrun-pause-btn"
            disabled={isRigorous || phase === "idle" || phase === "finished"}
            onClick={onPauseToggle}
            title={isRigorous ? "Bloqueado no Modo Rigoroso" : "Pausar / Retomar cronômetro"}
            className="flex items-center justify-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {phase === "paused" ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {phase === "paused" ? "Retomar" : "Pausar"}
          </button>

          <button
            type="button"
            data-testid="speedrun-undo-btn"
            disabled={isRigorous || phase === "idle" || splitsMs.length === 0}
            onClick={onUndoSplit}
            title={isRigorous ? "Bloqueado no Modo Rigoroso" : "Voltar split anterior"}
            className="flex items-center justify-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Undo2 className="h-3 w-3" />
            Undo
          </button>

          <button
            type="button"
            data-testid="speedrun-skip-btn"
            disabled={
              isRigorous ||
              (phase !== "running" && phase !== "paused") ||
              currentSplitIndex >= totalSplits - 1
            }
            onClick={onSkipSplit}
            title={isRigorous ? "Bloqueado no Modo Rigoroso" : "Pular split atual"}
            className="flex items-center justify-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SkipForward className="h-3 w-3" />
            Pular
          </button>
        </div>

        {(splitHotkeyHint || finishHotkeyHint) && (
          <p className="mt-2 truncate text-center text-[10px] text-white/45">
            {splitHotkeyHint ? `Split: ${splitHotkeyHint}` : ""}
            {splitHotkeyHint && finishHotkeyHint ? " · " : ""}
            {finishHotkeyHint ? `Encerrar: ${finishHotkeyHint}` : ""}
          </p>
        )}
      </div>
    </aside>
  );
}
