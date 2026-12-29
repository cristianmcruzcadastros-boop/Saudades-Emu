import {
  ArrowDown,
  ArrowUp,
  Download,
  Gamepad2,
  Keyboard,
  LayoutPanelLeft,
  PanelRight,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { readPadActiveInputs, type UniversalGamepadInputCode } from "@/lib/gamepad-universal";
import {
  DEFAULT_SPEEDRUN_HOTKEYS,
  createDefaultSpeedrunCategory,
  exportSpeedrunCategoryToJson,
  exportSpeedrunCategoryToLss,
  formatGamepadComboLabel,
  formatKeyboardCodeLabel,
  formatSpeedrunTime,
  importSpeedrunCategoryFromJson,
  importSpeedrunCategoryFromLss,
  isReservedPauseGamepadCombo,
  parseSplitsFromText,
  resetSpeedrunCategoryAttempts,
  sanitizeGameSpeedrunData,
  sanitizeSpeedrunText,
  type GameSpeedrunData,
  type SpeedrunCategory,
  type SpeedrunHotkeyAction,
  type SpeedrunHotkeysConfig,
  type SpeedrunHudLayout,
  type SpeedrunMode,
  type SpeedrunSettingsConfig,
} from "@/lib/speedrun";
import { cn } from "@/lib/utils";

export interface SpeedrunSetupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gameTitle: string;
  speedrunData?: GameSpeedrunData | undefined;
  speedrunConfig: SpeedrunSettingsConfig;
  activeRunInProgress?: boolean | undefined;
  activeRunMode?: SpeedrunMode | undefined;
  onSaveGameSpeedrun: (next: GameSpeedrunData | undefined) => void;
  onUpdateSpeedrunConfig: (patch: Partial<SpeedrunSettingsConfig>) => void;
}

const HOTKEY_ACTION_LABELS: Record<
  SpeedrunHotkeyAction,
  { label: string; note?: string | undefined }
> = {
  splitOrStart: { label: "Iniciar / Split" },
  reset: { label: "Resetar Run" },
  pause: { label: "Pausar Cronômetro", note: "Apenas Modo Livre" },
  undo: { label: "Voltar Split (Undo)", note: "Apenas Modo Livre" },
  skip: { label: "Pular Split (Skip)", note: "Apenas Modo Livre" },
  finish: {
    label: "Encerrar Speedrun",
    note: "Para o timer e registra a run sem reiniciar",
  },
};

function makeInitialSpeedrunDraft(raw?: GameSpeedrunData | undefined): GameSpeedrunData {
  const sanitized = sanitizeGameSpeedrunData(raw);
  if (sanitized && sanitized.categories.length > 0) {
    return {
      mode: sanitized.mode ?? "off",
      categories: sanitized.categories.map((c) => ({ ...c, splits: [...c.splits] })),
      activeCategoryId: sanitized.activeCategoryId ?? sanitized.categories[0]!.id,
      ...(sanitized.history ? { history: [...sanitized.history] } : {}),
    };
  }
  const def = createDefaultSpeedrunCategory();
  return {
    mode: sanitized?.mode ?? "off",
    categories: [def],
    activeCategoryId: def.id,
  };
}

function triggerTextFileDownload(fileName: string, contents: string, mimeType: string) {
  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SpeedrunSetupModal({
  open,
  onOpenChange,
  gameTitle,
  speedrunData,
  speedrunConfig,
  activeRunInProgress = false,
  activeRunMode,
  onSaveGameSpeedrun,
  onUpdateSpeedrunConfig,
}: SpeedrunSetupModalProps) {
  const [draft, setDraft] = useState<GameSpeedrunData>(() =>
    makeInitialSpeedrunDraft(speedrunData),
  );
  const [bulkText, setBulkText] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newSplitInput, setNewSplitInput] = useState("");
  const [capturingKeyAction, setCapturingKeyAction] = useState<SpeedrunHotkeyAction | null>(null);
  const [capturingGamepadAction, setCapturingGamepadAction] = useState<SpeedrunHotkeyAction | null>(
    null,
  );
  const [confirmResetAttempts, setConfirmResetAttempts] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setCapturingKeyAction(null);
      setCapturingGamepadAction(null);
      setConfirmResetAttempts(false);
      return;
    }
    const nextDraft = makeInitialSpeedrunDraft(speedrunData);
    setDraft(nextDraft);
    const activeCat =
      nextDraft.categories.find((c) => c.id === nextDraft.activeCategoryId) ??
      nextDraft.categories[0];
    setBulkText(activeCat ? activeCat.splits.join("\n") : "");
    setNewCategoryName("");
    setNewSplitInput("");
    setConfirmResetAttempts(false);
  }, [open, speedrunData]);

  const activeCategory = useMemo<SpeedrunCategory>(() => {
    return (
      draft.categories.find((c) => c.id === draft.activeCategoryId) ??
      draft.categories[0] ??
      createDefaultSpeedrunCategory()
    );
  }, [draft]);

  const commitDraft = (next: GameSpeedrunData) => {
    setDraft(next);
    onSaveGameSpeedrun(next);
  };

  const updateActiveCategory = (updater: (cat: SpeedrunCategory) => SpeedrunCategory) => {
    const nextCategories = draft.categories.map((c) =>
      c.id === activeCategory.id ? updater(c) : c,
    );
    commitDraft({
      ...draft,
      categories: nextCategories,
    });
  };

  // Keyboard hotkey capture listener
  useEffect(() => {
    if (!open || !capturingKeyAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setCapturingKeyAction(null);
        return;
      }
      if (!e.code) return;
      const curBinding = speedrunConfig.hotkeys[capturingKeyAction];
      onUpdateSpeedrunConfig({
        hotkeys: {
          ...speedrunConfig.hotkeys,
          [capturingKeyAction]: {
            ...curBinding,
            keyboardCode: e.code,
          },
        },
      });
      setCapturingKeyAction(null);
      toast.success(`Tecla definida: ${formatKeyboardCodeLabel(e.code)}`);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, capturingKeyAction, speedrunConfig.hotkeys, onUpdateSpeedrunConfig]);

  // Gamepad hotkey capture loop (rejects Select+Start and Guide so pause stays safe)
  useEffect(() => {
    if (!open || !capturingGamepadAction) return;
    let rafId = 0;
    let cancelled = false;
    const startedAt = Date.now();
    let bestCombo = new Set<UniversalGamepadInputCode>();
    let sawReleaseWindow = false;

    // Wait for neutral first or first button press
    const tick = () => {
      if (cancelled) return;
      if (Date.now() - startedAt > 5000) {
        setCapturingGamepadAction(null);
        toast.info("Captura de controle expirada.");
        return;
      }

      const pads =
        typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : [];
      const held = new Set<UniversalGamepadInputCode>();
      for (const p of pads) {
        if (!p || !p.connected) continue;
        for (const tok of readPadActiveInputs(p)) {
          if (tok.startsWith("btn:")) {
            held.add(tok);
          }
        }
      }

      if (!sawReleaseWindow) {
        if (held.size === 0) {
          sawReleaseWindow = true;
        }
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (held.size > 0) {
        for (const tok of held) bestCombo.add(tok);
      } else if (bestCombo.size > 0) {
        const tokens = [...bestCombo].slice(0, 3);
        if (isReservedPauseGamepadCombo(tokens)) {
          bestCombo = new Set();
          toast.warning("Select + Start e o botão Guia são reservados para o Menu de Pausa.");
        } else {
          const curBinding = speedrunConfig.hotkeys[capturingGamepadAction];
          onUpdateSpeedrunConfig({
            hotkeys: {
              ...speedrunConfig.hotkeys,
              [capturingGamepadAction]: {
                ...curBinding,
                gamepadTokens: tokens,
              },
            },
          });
          setCapturingGamepadAction(null);
          toast.success(`Controle definido: ${formatGamepadComboLabel(tokens)}`);
          return;
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, capturingGamepadAction, speedrunConfig.hotkeys, onUpdateSpeedrunConfig]);

  const handleModeChange = (mode: SpeedrunMode) => {
    commitDraft({
      ...draft,
      mode,
    });
  };

  const handleSelectCategory = (catId: string) => {
    const found = draft.categories.find((c) => c.id === catId);
    if (!found) return;
    setConfirmResetAttempts(false);
    setBulkText(found.splits.join("\n"));
    commitDraft({
      ...draft,
      activeCategoryId: found.id,
    });
  };

  const handleCreateCategory = () => {
    const cleanName = sanitizeSpeedrunText(newCategoryName, 60);
    if (!cleanName) return;
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `cat-${crypto.randomUUID().slice(0, 8)}`
        : `cat-${Date.now()}`;
    const created = createDefaultSpeedrunCategory(cleanName, ["Início", "Final"], id);
    const nextDraft: GameSpeedrunData = {
      ...draft,
      categories: [...draft.categories, created],
      activeCategoryId: created.id,
    };
    setBulkText(created.splits.join("\n"));
    setNewCategoryName("");
    commitDraft(nextDraft);
  };

  const handleDeleteActiveCategory = () => {
    if (draft.categories.length <= 1) {
      toast.warning("Mantenha pelo menos uma categoria no jogo.");
      return;
    }
    const remaining = draft.categories.filter((c) => c.id !== activeCategory.id);
    const nextActive = remaining[0]!;
    setBulkText(nextActive.splits.join("\n"));
    commitDraft({
      ...draft,
      categories: remaining,
      activeCategoryId: nextActive.id,
    });
  };

  const handleApplyBulkSplits = () => {
    const parsed = parseSplitsFromText(bulkText);
    if (parsed.length === 0) {
      toast.warning("Adicione pelo menos 1 split (um por linha).");
      return;
    }
    updateActiveCategory((cat) => ({
      ...cat,
      splits: parsed,
    }));
    setBulkText(parsed.join("\n"));
    toast.success(`${parsed.length} splits aplicados em "${activeCategory.name}".`);
  };

  const handleAddSingleSplit = () => {
    const clean = sanitizeSpeedrunText(newSplitInput, 120);
    if (!clean) return;
    const nextSplits = [...activeCategory.splits, clean];
    setNewSplitInput("");
    setBulkText(nextSplits.join("\n"));
    updateActiveCategory((cat) => ({ ...cat, splits: nextSplits }));
  };

  const handleMoveSplit = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= activeCategory.splits.length) return;
    const nextSplits = [...activeCategory.splits];
    const tmp = nextSplits[idx]!;
    nextSplits[idx] = nextSplits[target]!;
    nextSplits[target] = tmp;
    setBulkText(nextSplits.join("\n"));
    updateActiveCategory((cat) => ({ ...cat, splits: nextSplits }));
  };

  const handleRemoveSplit = (idx: number) => {
    if (activeCategory.splits.length <= 1) {
      toast.warning("A categoria precisa ter pelo menos 1 split.");
      return;
    }
    const nextSplits = activeCategory.splits.filter((_, i) => i !== idx);
    setBulkText(nextSplits.join("\n"));
    updateActiveCategory((cat) => ({ ...cat, splits: nextSplits }));
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 512 * 1024) {
      toast.error("Arquivo muito grande (limite 512 KB).");
      return;
    }
    try {
      const content = await file.text();
      const lowerName = file.name.toLowerCase();
      const imported =
        lowerName.endsWith(".lss") || lowerName.endsWith(".xml")
          ? importSpeedrunCategoryFromLss(content)
          : importSpeedrunCategoryFromJson(content);

      const nextDraft: GameSpeedrunData = {
        ...draft,
        mode: draft.mode === "off" || !draft.mode ? "rigorous" : draft.mode,
        categories: [...draft.categories, imported],
        activeCategoryId: imported.id,
      };
      setBulkText(imported.splits.join("\n"));
      commitDraft(nextDraft);
      toast.success(`Splits importados: ${imported.name} (${imported.splits.length} splits)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Falha ao importar arquivo de splits.");
    }
  };

  const handleExportLss = () => {
    const xml = exportSpeedrunCategoryToLss(activeCategory, gameTitle);
    const slug = `${gameTitle}-${activeCategory.name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    triggerTextFileDownload(`${slug || "speedrun"}.lss`, xml, "application/xml");
  };

  const handleExportJson = () => {
    const json = exportSpeedrunCategoryToJson(activeCategory, gameTitle);
    const slug = `${gameTitle}-${activeCategory.name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    triggerTextFileDownload(`${slug || "speedrun"}.json`, json, "application/json");
  };

  const currentMode: SpeedrunMode = draft.mode ?? "off";
  const isRigorousRunActive = activeRunInProgress && activeRunMode === "rigorous";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onEscapeKeyDown={(e) => {
          if (capturingKeyAction || capturingGamepadAction) e.preventDefault();
        }}
        className="max-h-[92dvh] max-w-3xl overflow-y-auto border-brand/45 bg-popover/95 p-5 backdrop-blur-xl sm:p-6"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-xl text-white">
            <Timer className="h-5 w-5 text-brand" />
            Configurar Speedrun — {gameTitle}
          </DialogTitle>
          <DialogDescription>
            Configure modo de integridade, categorias, splits, importação LiveSplit (.lss), layout
            do HUD e atalhos.
          </DialogDescription>
        </DialogHeader>

        {isRigorousRunActive && (
          <div className="rounded-lg border border-amber-400/45 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-100">
            Há uma tentativa em <strong>Modo Rigoroso</strong> ativa no momento. Alterar o modo,
            categoria ou splits durante a run marca a tentativa atual como invalidada.
          </div>
        )}

        <div className="space-y-5">
          {/* 1. Integrity Mode */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              1. Modo de Speedrun
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <button
                type="button"
                data-testid="speedrun-mode-off"
                onClick={() => handleModeChange("off")}
                className={cn(
                  "rounded-xl border p-3 text-left transition",
                  currentMode === "off"
                    ? "border-brand bg-brand/15 text-white"
                    : "border-border/70 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                <div className="text-sm font-semibold text-white">Desativado</div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Jogo normal sem timer ou HUD na tela.
                </p>
              </button>

              <button
                type="button"
                data-testid="speedrun-mode-rigorous"
                onClick={() => handleModeChange("rigorous")}
                className={cn(
                  "rounded-xl border p-3 text-left transition",
                  currentMode === "rigorous"
                    ? "border-emerald-400 bg-emerald-500/15 text-white"
                    : "border-border/70 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                <div className="flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                  Modo Rigoroso
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Oficial / Live. Reinicia do zero, bloqueia states/turbo/rewind e não pausa no Esc.
                </p>
              </button>

              <button
                type="button"
                data-testid="speedrun-mode-free"
                onClick={() => handleModeChange("free")}
                className={cn(
                  "rounded-xl border p-3 text-left transition",
                  currentMode === "free"
                    ? "border-sky-400 bg-sky-500/15 text-white"
                    : "border-border/70 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                <div className="flex items-center gap-1.5 text-sm font-semibold text-sky-300">
                  <ShieldAlert className="h-4 w-4" />
                  Modo Livre
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Treino. Permite pausar cronômetro, voltar/pular splits e carregar save states.
                </p>
              </button>
            </div>
          </section>

          {/* 2. Categories & Import/Export */}
          <section className="space-y-3 rounded-xl border border-border/70 bg-background/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                2. Categoria & Splits
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".lss,.xml,.json"
                  className="hidden"
                  data-testid="speedrun-import-file-input"
                  onChange={handleImportFile}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  data-testid="speedrun-import-btn"
                  onClick={() => importInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar .lss / JSON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  data-testid="speedrun-export-lss-btn"
                  onClick={handleExportLss}
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar .lss
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  data-testid="speedrun-export-json-btn"
                  onClick={handleExportJson}
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </Button>
              </div>
            </div>

            {/* Category selector + create */}
            <div className="flex flex-wrap items-center gap-2">
              {draft.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectCategory(cat.id)}
                  className={cn(
                    "rounded-lg border px-3 py-1 text-xs font-medium transition",
                    cat.id === activeCategory.id
                      ? "border-brand bg-brand/20 text-white"
                      : "border-border/70 bg-background/60 text-muted-foreground hover:text-white",
                  )}
                >
                  {cat.name}
                  {cat.pbTotalMs ? ` (${formatSpeedrunTime(cat.pbTotalMs)})` : ""}
                </button>
              ))}
              {draft.categories.length > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleDeleteActiveCategory}
                  className="h-7 px-2 text-xs text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <input
                type="text"
                value={activeCategory.name}
                onChange={(e) => {
                  const val = e.target.value.slice(0, 60);
                  updateActiveCategory((c) => ({ ...c, name: val || "Any%" }));
                }}
                placeholder="Nome da categoria (ex.: Any%, 100%)"
                className="h-8 rounded-md border border-border bg-background/70 px-2.5 text-xs text-white focus:border-brand focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="Nova categoria..."
                  className="h-8 w-36 rounded-md border border-border bg-background/70 px-2.5 text-xs text-white focus:border-brand focus:outline-none"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 gap-1 px-2.5 text-xs"
                  onClick={handleCreateCategory}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Criar
                </Button>
              </div>
            </div>

            {/* Category attempts + Zerar tentativas */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span className="text-muted-foreground">
                  Tentativas:{" "}
                  <strong
                    data-testid="speedrun-setup-attempts-count"
                    className="font-mono text-white"
                  >
                    {activeCategory.attempts}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  Concluídas:{" "}
                  <strong className="font-mono text-white">{activeCategory.completedRuns}</strong>
                </span>
                {activeCategory.pbTotalMs ? (
                  <span className="text-muted-foreground">
                    PB:{" "}
                    <strong className="font-mono text-emerald-300">
                      {formatSpeedrunTime(activeCategory.pbTotalMs)}
                    </strong>
                  </span>
                ) : null}
              </div>

              {confirmResetAttempts ? (
                <div
                  data-testid="speedrun-setup-reset-attempts-confirm"
                  className="flex items-center gap-1.5"
                >
                  <span className="text-[11px] text-amber-200">Zerar contador (mantém PB)?</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    data-testid="speedrun-setup-confirm-reset-attempts-btn"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      const next = resetSpeedrunCategoryAttempts(draft, activeCategory.id);
                      commitDraft(next);
                      setConfirmResetAttempts(false);
                      toast.success("Tentativas zeradas.");
                    }}
                  >
                    Confirmar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setConfirmResetAttempts(false)}
                  >
                    Cancelar
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={activeCategory.attempts <= 0}
                  data-testid="speedrun-setup-reset-attempts-btn"
                  onClick={() => setConfirmResetAttempts(true)}
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-white disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  Zerar tentativas
                </Button>
              )}
            </div>

            {/* Bulk splits + List editor side by side */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-muted-foreground">
                  Editor rápido em lote (1 split por linha)
                </label>
                <textarea
                  data-testid="speedrun-bulk-splits-textarea"
                  rows={6}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={"Fase 1\nFase 2\nChefe Final"}
                  className="w-full rounded-md border border-border bg-background/80 p-2.5 font-mono text-xs text-white focus:border-brand focus:outline-none"
                />
                <Button
                  type="button"
                  size="sm"
                  data-testid="speedrun-apply-bulk-btn"
                  onClick={handleApplyBulkSplits}
                  className="h-7 px-3 text-xs"
                >
                  Aplicar lista de splits
                </Button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-muted-foreground">
                  Ordem dos splits ({activeCategory.splits.length})
                </label>
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border/60 bg-background/50 p-1.5">
                  {activeCategory.splits.map((s, idx) => (
                    <div
                      key={`${idx}-${s}`}
                      className="flex items-center justify-between gap-1.5 rounded bg-white/[0.04] px-2 py-1 text-xs"
                    >
                      <span className="truncate text-white/90">
                        <span className="mr-1.5 font-mono text-[10px] text-white/45">
                          {idx + 1}.
                        </span>
                        {s}
                      </span>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleMoveSplit(idx, -1)}
                          disabled={idx === 0}
                          className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveSplit(idx, 1)}
                          disabled={idx === activeCategory.splits.length - 1}
                          className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSplit(idx)}
                          className="rounded p-1 text-rose-300/75 hover:bg-rose-500/20 hover:text-rose-200"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newSplitInput}
                    onChange={(e) => setNewSplitInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddSingleSplit();
                      }
                    }}
                    placeholder="Adicionar novo split..."
                    className="h-7 flex-1 rounded-md border border-border bg-background/70 px-2 text-xs text-white focus:border-brand focus:outline-none"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onClick={handleAddSingleSplit}
                  >
                    + Split
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* 3. HUD Layout for Live / Streaming */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              3. Layout do HUD na Tela
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(
                [
                  {
                    id: "dock" as SpeedrunHudLayout,
                    title: "Dock Lateral",
                    desc: "Fica ao lado da janela do jogo (ideal em telas 16:9 sem cobrir o gameplay).",
                    Icon: PanelRight,
                  },
                  {
                    id: "floating" as SpeedrunHudLayout,
                    title: "Flutuante Compacto",
                    desc: "Painel compacto no canto superior direito pronto para captura em live / OBS.",
                    Icon: LayoutPanelLeft,
                  },
                ] as const
              ).map(({ id, title, desc, Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`speedrun-layout-${id}`}
                  onClick={() => onUpdateSpeedrunConfig({ hudLayout: id })}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border p-3 text-left transition",
                    speedrunConfig.hudLayout === id
                      ? "border-brand bg-brand/15 text-white"
                      : "border-border/70 bg-background/40 text-muted-foreground hover:border-border hover:text-white",
                  )}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                  <div>
                    <div className="text-sm font-semibold text-white">{title}</div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{desc}</p>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* 4. Customizable Hotkeys (Keyboard & Gamepad) */}
          <section className="space-y-2.5 rounded-xl border border-border/70 bg-background/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  4. Atalhos de Teclado e Controle
                </h3>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Select + Start e Guia permanecem exclusivos para abrir o Menu de Pausa.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2.5 text-xs"
                onClick={() => {
                  onUpdateSpeedrunConfig({ hotkeys: DEFAULT_SPEEDRUN_HOTKEYS });
                  toast.success("Atalhos restaurados para o padrão.");
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restaurar padrões
              </Button>
            </div>

            <div className="space-y-2">
              {(Object.keys(HOTKEY_ACTION_LABELS) as SpeedrunHotkeyAction[]).map((action) => {
                const meta = HOTKEY_ACTION_LABELS[action];
                const binding = speedrunConfig.hotkeys[action];
                const isCapturingKey = capturingKeyAction === action;
                const isCapturingPad = capturingGamepadAction === action;
                return (
                  <div
                    key={action}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">{meta.label}</div>
                      {meta.note && (
                        <div className="text-[10px] text-muted-foreground">{meta.note}</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={isCapturingKey ? "default" : "outline"}
                        className="h-7 gap-1.5 px-2.5 text-xs"
                        onClick={() => {
                          setCapturingGamepadAction(null);
                          setCapturingKeyAction(isCapturingKey ? null : action);
                        }}
                      >
                        <Keyboard className="h-3.5 w-3.5" />
                        {isCapturingKey
                          ? "Pressione uma tecla..."
                          : formatKeyboardCodeLabel(binding.keyboardCode)}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant={isCapturingPad ? "default" : "outline"}
                        className="h-7 gap-1.5 px-2.5 text-xs"
                        onClick={() => {
                          setCapturingKeyAction(null);
                          setCapturingGamepadAction(isCapturingPad ? null : action);
                        }}
                      >
                        <Gamepad2 className="h-3.5 w-3.5" />
                        {isCapturingPad
                          ? "Pressione no controle..."
                          : formatGamepadComboLabel(binding.gamepadTokens)}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className="mt-2 flex justify-end">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Concluir
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
