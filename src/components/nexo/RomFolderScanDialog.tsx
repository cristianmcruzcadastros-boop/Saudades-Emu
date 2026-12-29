import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FolderSearch,
  Link2,
  Loader2,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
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
import { Progress } from "@/components/ui/progress";
import type { GameSystem } from "@/data/systems";
import { consoleStyle } from "@/lib/console-theme";
import { formatBytes } from "@/lib/desktop-bridge";
import type { Game } from "@/lib/library-core";
import type { FolderScanMatchSummary } from "@/lib/rom-folder-scan";

export type RomFolderScanModalState =
  | { step: "closed" }
  | { step: "web-chooser"; targetGame: Game }
  | {
      step: "scanning";
      targetGame: Game;
      folderPath: string;
      current: number;
      total: number;
      currentFileName: string;
    }
  | {
      step: "preview";
      targetGame: Game;
      folderPath: string;
      summary: FolderScanMatchSummary;
    };

interface RomFolderScanDialogProps {
  state: RomFolderScanModalState;
  system: GameSystem;
  agentReady?: boolean | undefined;
  onClose: () => void;
  onWebPickSingleFile: (targetGame: Game) => void;
  onWebPickFolder: (targetGame: Game) => void;
  onConfirmSingle: (targetGame: Game, summary: FolderScanMatchSummary) => void;
  onConfirmBatch: (
    targetGame: Game,
    summary: FolderScanMatchSummary,
    includeUncataloged: boolean,
  ) => void;
}

export function RomFolderScanDialog({
  state,
  system,
  agentReady = false,
  onClose,
  onWebPickSingleFile,
  onWebPickFolder,
  onConfirmSingle,
  onConfirmBatch,
}: RomFolderScanDialogProps) {
  const [includeUncataloged, setIncludeUncataloged] = useState(false);
  const [showRecognizedList, setShowRecognizedList] = useState(false);
  const [showUncatalogedList, setShowUncatalogedList] = useState(false);

  const open = state.step !== "closed";
  const previewSummary = state.step === "preview" ? state.summary : null;

  useEffect(() => {
    if (!previewSummary) return;
    const hasRecognized =
      previewSummary.recognized.length > 0 ||
      previewSummary.clickedTargetFileMatch?.kind === "catalog";
    setIncludeUncataloged(!hasRecognized && previewSummary.uncataloged.length > 0);
    setShowRecognizedList(previewSummary.recognized.length <= 6);
    setShowUncatalogedList(
      !hasRecognized &&
        previewSummary.uncataloged.length > 0 &&
        previewSummary.uncataloged.length <= 6,
    );
  }, [previewSummary]);

  if (!open) return null;

  const progressPct =
    state.step === "scanning" && state.total > 0
      ? Math.min(100, Math.round((state.current / state.total) * 100))
      : 0;

  const totalBatchCount =
    state.step === "preview"
      ? (state.summary.clickedTargetFileMatch ? 1 : 0) +
        state.summary.recognized.length +
        (includeUncataloged ? state.summary.uncataloged.length : 0)
      : 0;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        style={consoleStyle(system)}
        className="max-h-[90dvh] max-w-xl overflow-y-auto border-brand/40 bg-popover text-white"
      >
        {state.step === "web-chooser" && (
          <>
            <DialogHeader>
              <DialogTitle className="font-display text-xl uppercase tracking-wider">
                Vincular jogo
              </DialogTitle>
              <DialogDescription className="text-white/75">
                <span className="font-semibold text-white">{state.targetGame.title}</span> ·{" "}
                {system.name}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 py-2">
              <button
                type="button"
                onClick={() => onWebPickSingleFile(state.targetGame)}
                className="group flex cursor-pointer items-center gap-3.5 rounded-xl border border-white/15 bg-black/55 p-4 text-left transition-all hover:border-brand/75 hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-brand/40 bg-brand/20 text-brand">
                  <FileCode2 className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-sm font-bold uppercase tracking-wide text-white">
                    Selecionar arquivo deste jogo
                  </p>
                  <p className="mt-0.5 text-xs text-white/65">
                    Escolha apenas a ROM/ISO correspondente a {state.targetGame.title}.
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
              </button>

              <button
                type="button"
                onClick={() => onWebPickFolder(state.targetGame)}
                className="group flex cursor-pointer items-center gap-3.5 rounded-xl border border-white/15 bg-black/55 p-4 text-left transition-all hover:border-brand/75 hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white">
                  <FolderSearch className="h-5 w-5 text-brand" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-sm font-bold uppercase tracking-wide text-white">
                    Escanear pasta inteira
                  </p>
                  <p className="mt-0.5 text-xs text-white/65">
                    {agentReady
                      ? `Via Executor PC conectado: indexa a pasta de ${system.name} direto do disco sem copiar arquivos.`
                      : `Detecta automaticamente todas as ROMs compatíveis com ${system.name} na pasta e compara com o catálogo .dat.`}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
              </button>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
            </DialogFooter>
          </>
        )}

        {state.step === "scanning" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-display text-xl uppercase tracking-wider">
                <Loader2 className="h-5 w-5 animate-spin text-brand" />
                Analisando pasta de ROMs
              </DialogTitle>
              <DialogDescription className="truncate text-white/70">
                {state.folderPath || system.name}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 py-3">
              <div className="flex items-center justify-between text-xs text-white/80 tabular-nums">
                <span className="truncate pr-3">
                  {state.currentFileName || "Preparando lista..."}
                </span>
                <span className="shrink-0 font-semibold text-brand">
                  {state.current} / {state.total}
                </span>
              </div>
              <Progress value={progressPct} className="h-2 bg-secondary" />
              <p className="text-[11px] text-white/60">
                Calculando CRC32 para arquivos de até 128 MB (ou cabeçalho .zip) e comparando
                títulos para ISOs maiores.
              </p>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
            </DialogFooter>
          </>
        )}

        {state.step === "preview" && (
          <>
            <DialogHeader>
              <DialogTitle className="font-display text-xl uppercase tracking-wider">
                Jogos compatíveis encontrados na pasta
              </DialogTitle>
              <DialogDescription className="truncate text-white/70">
                {state.folderPath || system.name} ·{" "}
                {state.summary.totalCompatible.toLocaleString("pt-BR")} arquivo(s) compatível(is)
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 py-1">
              {/* Clicked initial game status */}
              <div className="rounded-xl border border-brand/45 bg-brand/10 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-display text-[10px] font-bold uppercase tracking-[0.2em] text-brand">
                      Jogo selecionado
                    </p>
                    <p className="mt-0.5 truncate font-display text-base font-bold text-white">
                      {state.targetGame.title}
                    </p>
                    {state.summary.clickedTargetFileMatch ? (
                      <p className="mt-0.5 truncate text-xs text-white/75">
                        {state.summary.clickedTargetFileMatch.file.name} ·{" "}
                        {formatBytes(state.summary.clickedTargetFileMatch.file.sizeBytes)}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-white/65">
                        Nenhum arquivo correspondente automático encontrado para este título na
                        pasta.
                      </p>
                    )}
                  </div>
                  {state.summary.clickedTargetFileMatch && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {state.summary.clickedTargetFileMatch.kind === "catalog" &&
                      state.summary.clickedTargetFileMatch.verified
                        ? "CRC32 Verificado"
                        : "Pronto"}
                    </span>
                  )}
                </div>
              </div>

              {/* Recognized in catalog */}
              <div className="rounded-xl border border-white/15 bg-black/45">
                <button
                  type="button"
                  onClick={() => setShowRecognizedList((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="font-display text-xs font-bold uppercase tracking-wider text-white">
                      Reconhecidos no catálogo
                    </span>
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-300">
                      {state.summary.recognized.length}
                    </span>
                  </div>
                  {state.summary.recognized.length > 0 &&
                    (showRecognizedList ? (
                      <ChevronDown className="h-4 w-4 text-white/60" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-white/60" />
                    ))}
                </button>

                {showRecognizedList && state.summary.recognized.length > 0 && (
                  <div className="max-h-44 overflow-y-auto border-t border-white/10 px-3 py-2">
                    <ul className="grid gap-1.5">
                      {state.summary.recognized.map((item) => (
                        <li
                          key={item.file.path}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-white">{item.displayTitle}</p>
                            <p className="truncate text-[11px] text-white/55">{item.file.name}</p>
                          </div>
                          <span className="shrink-0 rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white/75">
                            {item.verified
                              ? "CRC32"
                              : item.matchedBy === "title-region"
                                ? item.region || "Título"
                                : "Biblioteca"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {state.summary.recognized.length === 0 && (
                  <p className="border-t border-white/10 px-3.5 py-2 text-xs text-white/55">
                    Nenhum outro jogo oficial reconhecido nesta pasta.
                  </p>
                )}
              </div>

              {/* Uncataloged (hacks / homebrews / extras) */}
              {state.summary.uncataloged.length > 0 && (
                <div className="rounded-xl border border-white/15 bg-black/45">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <label className="flex flex-1 cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={includeUncataloged}
                        onChange={(e) => setIncludeUncataloged(e.target.checked)}
                        className="h-4 w-4 shrink-0 rounded border-white/30 accent-[var(--brand)]"
                      />
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <Wrench className="h-4 w-4 shrink-0 text-violet-300" />
                        <span className="truncate font-display text-xs font-bold uppercase tracking-wider text-white">
                          Não catalogados (hacks/homebrews/extras)
                        </span>
                        <span className="shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-violet-300">
                          {state.summary.uncataloged.length}
                        </span>
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowUncatalogedList((v) => !v)}
                      aria-label="Expandir arquivos não catalogados"
                      className="cursor-pointer rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white"
                    >
                      {showUncatalogedList ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {showUncatalogedList && (
                    <div className="max-h-40 overflow-y-auto border-t border-white/10 px-3 py-2">
                      <ul className="grid gap-1.5">
                        {state.summary.uncataloged.map((item) => (
                          <li
                            key={item.file.path}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-1.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium text-white">{item.displayTitle}</p>
                              <p className="truncate text-[11px] text-white/55">{item.file.name}</p>
                            </div>
                            <span className="shrink-0 rounded-md border border-violet-400/35 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-200">
                              {item.isLikelyHack ? "Hack / Extra" : "Extra"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 pt-2 sm:justify-between">
              {state.summary.clickedTargetFileMatch ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onConfirmSingle(state.targetGame, state.summary)}
                  className="border-white/20 bg-black/50 text-white hover:bg-white/10"
                >
                  <Link2 className="h-4 w-4" />
                  Vincular somente este jogo
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onWebPickSingleFile(state.targetGame)}
                  className="border-white/20 bg-black/50 text-white hover:bg-white/10"
                >
                  <FileCode2 className="h-4 w-4" />
                  Selecionar arquivo deste jogo
                </Button>
              )}

              <Button
                type="button"
                variant="brand"
                disabled={totalBatchCount === 0}
                onClick={() => onConfirmBatch(state.targetGame, state.summary, includeUncataloged)}
                className="font-display text-xs font-bold uppercase tracking-wider shadow-glow"
              >
                <Sparkles className="h-4 w-4" />
                Vincular todos da pasta ({totalBatchCount})
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
