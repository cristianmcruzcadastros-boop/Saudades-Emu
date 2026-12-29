import {
  Download,
  ExternalLink,
  Gamepad2,
  Keyboard,
  Monitor,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { EMULATORS, getEmulatorById, type EmulatorId } from "@/data/emulators";
import { getSystem } from "@/data/systems";
import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  DEFAULT_TURBO_KEYBOARD_CODE,
  formatGamepadInputLabel,
  formatKeyboardCodeLabel,
  isReservedGamepadInputForTurbo,
  normalizeCapturedKeyboardCode,
  resolveGlobalTurboShortcut,
} from "@/lib/controller-mapping";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import {
  ASPECT_RATIO_OPTIONS,
  EXIT_SHORTCUT_OPTIONS,
  GRAPHICS_API_OPTIONS,
  RESOLUTION_SCALE_OPTIONS,
  SHADER_FILTER_OPTIONS,
  buildAdvancedConfigArgs,
  buildEmulatorConfigPatches,
  isEmulatorTurboSupported,
  resolveEmulatorConfig,
  type EmulatorRuntimeConfig,
} from "@/lib/emulator-config";
import { useEmulatorManager } from "@/lib/emulator-manager";
import {
  captureAllGamepadBaselines,
  pollFirstUniversalGamepadInput,
  type GamepadBaselineSnapshot,
} from "@/lib/gamepad-universal";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

type TargetSelection = "global" | EmulatorId;

function displayEmulatorLabel(id: EmulatorId, name: string): string {
  if (id === "ryujinx") return "Ryujinx / Eden";
  return name.replace(" (Libretro)", "").replace(" (Ryubing)", "");
}

export function EmulatorConfigPanel({
  initialEmulatorId,
}: {
  initialEmulatorId?: EmulatorId | undefined;
}) {
  const {
    settings,
    updateGlobalEmulatorConfig,
    updateEmulatorOverride,
    resetEmulatorConfig,
    updateGlobalTurboBinding,
    resetGlobalTurboBinding,
  } = usePreferences();
  const emuMgr = useEmulatorManager();
  const bridge = useMemo(() => getDesktopBridge(), []);

  const [selected, setSelected] = useState<TargetSelection>(initialEmulatorId ?? "global");
  const [openingAdvanced, setOpeningAdvanced] = useState(false);
  const [capturingTurbo, setCapturingTurbo] = useState<"keyboard" | "gamepad" | null>(null);
  const turboCaptureOpenedAtRef = useRef<number>(0);
  const turboCaptureBaselinesRef = useRef<Map<number, GamepadBaselineSnapshot>>(new Map());

  const controllerProfiles = settings.controllerProfiles ?? DEFAULT_CONTROLLER_PROFILES_STATE;
  const globalTurbo = useMemo(
    () => resolveGlobalTurboShortcut(controllerProfiles),
    [controllerProfiles],
  );
  const isCustomGlobalTurbo =
    globalTurbo.keyboard !== DEFAULT_TURBO_KEYBOARD_CODE || globalTurbo.gamepad !== null;

  useEffect(() => {
    if (initialEmulatorId) {
      setSelected(initialEmulatorId);
    }
  }, [initialEmulatorId]);

  useEffect(() => {
    if (capturingTurbo !== "keyboard") return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setCapturingTurbo(null);
        return;
      }
      const normalized = normalizeCapturedKeyboardCode(e);
      if (!normalized) return;
      updateGlobalTurboBinding?.({ keyboard: normalized });
      setCapturingTurbo(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturingTurbo, updateGlobalTurboBinding]);

  useEffect(() => {
    if (capturingTurbo !== "gamepad") return;
    let raf = 0;
    let waitingForRelease = true;
    turboCaptureOpenedAtRef.current = performance.now();
    turboCaptureBaselinesRef.current = captureAllGamepadBaselines(navigator.getGamepads?.() ?? []);

    const poll = () => {
      const pads = navigator.getGamepads?.() ?? [];
      const found = pollFirstUniversalGamepadInput(pads, {
        baselines: turboCaptureBaselinesRef.current,
        axisThreshold: 0.52,
      });
      if (waitingForRelease) {
        if (!found || performance.now() - turboCaptureOpenedAtRef.current > 240) {
          waitingForRelease = false;
        }
      } else if (found) {
        if (isReservedGamepadInputForTurbo(found.input)) {
          toast.warning("Botão Guide reservado para o Menu de Pausa");
          waitingForRelease = true;
          turboCaptureOpenedAtRef.current = performance.now();
        } else {
          updateGlobalTurboBinding?.({ gamepad: found.input });
          setCapturingTurbo(null);
          return;
        }
      }
      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [capturingTurbo, updateGlobalTurboBinding]);

  const isGlobal = selected === "global";
  const selectedSpec = !isGlobal ? getEmulatorById(selected) : undefined;
  const override = !isGlobal ? settings.emulatorConfig.perEmulator[selected] : undefined;
  const usesGlobal = !isGlobal && (override?.useGlobal ?? true);

  const activeConfig: EmulatorRuntimeConfig = useMemo(() => {
    if (isGlobal) return settings.emulatorConfig.global;
    return resolveEmulatorConfig(settings.emulatorConfig, selected);
  }, [isGlobal, selected, settings.emulatorConfig]);

  const patchConfig = (patch: Partial<EmulatorRuntimeConfig>) => {
    if (isGlobal) {
      updateGlobalEmulatorConfig(patch);
      return;
    }
    updateEmulatorOverride(selected, {
      useGlobal: false,
      ...activeConfig,
      ...patch,
    });
  };

  const handleOpenAdvanced = async () => {
    if (isGlobal) return;
    setOpeningAdvanced(true);
    try {
      const patches = buildEmulatorConfigPatches(selected, activeConfig);
      const res = await bridge.openEmulatorAdvancedConfig?.({
        emulatorId: selected,
        args: buildAdvancedConfigArgs(selected),
        configPatches: patches,
      });
      if (!res || res.reason === "web-preview") {
        toast("Disponível no app Desktop (Electron)", {
          description:
            "As configurações ajustadas aqui já serão aplicadas automaticamente nos arquivos reais do emulador no PC.",
        });
      } else if (res.reason === "not-installed") {
        toast("Emulador ainda não baixado", {
          description: "Baixe o emulador primeiro para abrir sua janela avançada.",
        });
      }
    } finally {
      setOpeningAdvanced(false);
    }
  };

  const installedRecord = !isGlobal ? emuMgr.manifest.emulators[selected] : undefined;
  const activeDl = !isGlobal ? emuMgr.activeDownloads[selected] : undefined;

  return (
    <div className="grid gap-6">
      {/* Seletor: Padrão Global + Emuladores integrados */}
      <div className="grid gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-xs font-semibold uppercase tracking-wider text-white/60">
            Alvo da configuração
          </p>
          <span className="text-[11px] text-white/45">
            Aplicado automaticamente ao iniciar qualquer jogo
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelected("global")}
            className={cn(
              "cursor-pointer rounded-lg border px-3 py-1.5 font-display text-xs font-semibold transition-colors",
              isGlobal
                ? "border-brand bg-brand text-brand-foreground shadow-sm"
                : "border-white/10 bg-white/[0.03] text-white/80 hover:border-brand/50 hover:text-white",
            )}
          >
            Padrão Global
          </button>

          {EMULATORS.map((spec) => {
            const ov = settings.emulatorConfig.perEmulator[spec.id];
            const isCustomized = Boolean(ov && !ov.useGlobal);
            const isActive = selected === spec.id;
            return (
              <button
                key={spec.id}
                type="button"
                onClick={() => setSelected(spec.id)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                  isActive
                    ? "border-brand bg-brand/20 text-white ring-1 ring-brand/60"
                    : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/25 hover:text-white",
                )}
              >
                <span>{displayEmulatorLabel(spec.id, spec.name)}</span>
                {isCustomized && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-brand"
                    title="Configuração personalizada"
                    aria-label="Personalizado"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cabeçalho do emulador selecionado + toggle Usar padrão global */}
      {!isGlobal && selectedSpec && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-white/10 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="font-display text-base font-bold text-white">
                {displayEmulatorLabel(selectedSpec.id, selectedSpec.name)}
              </p>
              <span
                className={cn(
                  "text-[11px] font-semibold uppercase tracking-wider",
                  usesGlobal ? "text-white/50" : "text-brand",
                )}
              >
                {usesGlobal ? "· Seguindo padrão global" : "· Personalizado"}
              </span>
              {installedRecord && (
                <span className="text-[11px] font-medium text-emerald-400 tabular-nums">
                  · Instalado {installedRecord.version}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-white/55">
              {selectedSpec.systems.length > 4
                ? `${selectedSpec.systems.length} sistemas clássicos e portáteis`
                : selectedSpec.systems.map((id) => getSystem(id)?.name ?? id).join(", ")}
            </p>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 py-1">
            <span className="text-xs font-medium text-white">Usar padrão global</span>
            <Switch
              checked={usesGlobal}
              onCheckedChange={(checked) => {
                updateEmulatorOverride(selected, {
                  useGlobal: checked,
                  ...(checked ? {} : activeConfig),
                });
              }}
            />
          </label>
        </div>
      )}

      {/* Controles de Execução e Vídeo */}
      <div className="grid gap-4 border-t border-white/10 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-brand" />
            <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white">
              Vídeo e Desempenho
            </h3>
          </div>
          {!isGlobal && usesGlobal && (
            <span className="text-[11px] text-white/50">
              Ajustar qualquer opção cria um perfil próprio para este emulador
            </span>
          )}
        </div>

        {/* Escala de Resolução Interna */}
        <div className="grid gap-2">
          <span className="text-xs font-medium text-white/85">Escala de Resolução Interna</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {RESOLUTION_SCALE_OPTIONS.map((opt) => {
              const active = activeConfig.resolutionScale === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => patchConfig({ resolutionScale: opt.value })}
                  className={cn(
                    "cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors",
                    active
                      ? "border-brand bg-brand/20 text-white"
                      : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/20 hover:text-white",
                  )}
                >
                  <p className="font-display text-xs font-bold tabular-nums">{opt.label}</p>
                  <p className="text-[10px] opacity-75">{opt.hint}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* API Gráfica & Proporção */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-white/85">API Gráfica</span>
            <div className="grid grid-cols-2 gap-1.5">
              {GRAPHICS_API_OPTIONS.map((opt) => {
                const active = activeConfig.graphicsApi === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => patchConfig({ graphicsApi: opt.value })}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "border-brand bg-brand/20 text-white"
                        : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/20 hover:text-white",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-white/85">Proporção de Tela</span>
            <div className="grid grid-cols-3 gap-1.5">
              {ASPECT_RATIO_OPTIONS.map((opt) => {
                const active = activeConfig.aspectRatio === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => patchConfig({ aspectRatio: opt.value })}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "border-brand bg-brand/20 text-white"
                        : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/20 hover:text-white",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Filtro/Shader & V-Sync */}
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-white/85">Filtro / Shader</span>
            <div className="grid grid-cols-3 gap-1.5">
              {SHADER_FILTER_OPTIONS.map((opt) => {
                const active = activeConfig.shaderFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => patchConfig({ shaderFilter: opt.value })}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "border-brand bg-brand/20 text-white"
                        : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/20 hover:text-white",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex h-9 cursor-pointer items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.02] px-3">
            <span className="text-xs font-medium text-white">V-Sync</span>
            <Switch
              checked={activeConfig.vsync}
              onCheckedChange={(v) => patchConfig({ vsync: v })}
            />
          </label>
        </div>
      </div>

      {/* Áudio e Atalho de Saída para o SAUDADES */}
      <div className="grid gap-5 border-t border-white/10 pt-5 sm:grid-cols-2">
        <div className="grid gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {activeConfig.muted ? (
                <VolumeX className="h-4 w-4 text-white/45" />
              ) : (
                <Volume2 className="h-4 w-4 text-brand" />
              )}
              <span className="text-xs font-medium text-white tabular-nums">
                Volume ({activeConfig.muted ? "Mudo" : `${activeConfig.volume}%`})
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-white/65">
              <span>Mudo</span>
              <Switch
                checked={activeConfig.muted}
                onCheckedChange={(v) => patchConfig({ muted: v })}
              />
            </label>
          </div>
          <Slider
            aria-label="Volume do emulador"
            min={0}
            max={100}
            step={5}
            disabled={activeConfig.muted}
            value={[activeConfig.volume]}
            onValueChange={(vals) => patchConfig({ volume: vals[0] ?? 100 })}
          />
        </div>

        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-white/85">
            Atalho único para sair direto para o SAUDADES
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {EXIT_SHORTCUT_OPTIONS.map((opt) => {
              const active = activeConfig.exitShortcut === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.hint}
                  onClick={() => patchConfig({ exitShortcut: opt.value })}
                  className={cn(
                    "cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                    active
                      ? "border-brand bg-brand/20 text-white"
                      : "border-white/10 bg-white/[0.02] text-white/65 hover:border-white/20 hover:text-white",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Atalho global de Turbo / Fast-Forward (Segurar) + compatibilidade por emulador */}
      <div
        data-testid="emulator-turbo-support-info"
        className={cn(
          "grid gap-3 border-t border-white/10 pt-5 text-xs",
          isGlobal || isEmulatorTurboSupported(selected) ? "text-white/85" : "text-amber-200",
        )}
      >
        <div className="flex items-start gap-2.5">
          <Zap
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0",
              isGlobal || isEmulatorTurboSupported(selected) ? "text-brand" : "text-amber-300",
            )}
          />
          <div className="min-w-0 flex-1 leading-relaxed">
            {isGlobal ? (
              <p>
                <strong className="font-semibold text-white">
                  Turbo / Fast-Forward (Segurar):
                </strong>{" "}
                acelera o jogo somente enquanto o atalho é mantido pressionado (padrão{" "}
                <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white">
                  Espaço
                </kbd>
                ), sincronizado entre Player Web, nuvem e emuladores PC compatíveis (RetroArch,
                DuckStation, PCSX2, Dolphin e PPSSPP). Bloqueado no Speedrun Rigoroso.
              </p>
            ) : isEmulatorTurboSupported(selected) ? (
              <p>
                <strong className="font-semibold text-white">Turbo (Segurar) compatível:</strong> o
                atalho definido abaixo ou em <span className="font-medium">Controles</span> (padrão{" "}
                <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white">
                  Espaço
                </kbd>
                ) é aplicado no modo segurar neste emulador. Bloqueado no Speedrun Rigoroso.
              </p>
            ) : (
              <p>
                <strong className="font-semibold">Turbo automático indisponível:</strong> o{" "}
                {selectedSpec?.name ?? selected} não suporta mapeamento automático de Turbo via
                configuração externa.
              </p>
            )}
          </div>
        </div>

        {(isGlobal || isEmulatorTurboSupported(selected)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="global-turbo-kb-btn"
                  onClick={() =>
                    setCapturingTurbo((prev) => (prev === "keyboard" ? null : "keyboard"))
                  }
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                    capturingTurbo === "keyboard"
                      ? "border-brand bg-brand text-brand-foreground animate-pulse"
                      : "border-white/15 bg-white/[0.03] text-white hover:border-brand/60",
                  )}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  {capturingTurbo === "keyboard"
                    ? "Pressione uma tecla (Esc cancela)..."
                    : `Teclado: ${formatKeyboardCodeLabel(globalTurbo.keyboard)}`}
                </button>
                {globalTurbo.keyboard && (
                  <button
                    type="button"
                    aria-label="Limpar tecla do Turbo"
                    onClick={() => updateGlobalTurboBinding?.({ keyboard: null })}
                    className="cursor-pointer rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="global-turbo-pad-btn"
                  onClick={() =>
                    setCapturingTurbo((prev) => (prev === "gamepad" ? null : "gamepad"))
                  }
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                    capturingTurbo === "gamepad"
                      ? "border-brand bg-brand text-brand-foreground animate-pulse"
                      : "border-white/15 bg-white/[0.03] text-white hover:border-brand/60",
                  )}
                >
                  <Gamepad2 className="h-3.5 w-3.5" />
                  {capturingTurbo === "gamepad"
                    ? "Aperte um botão no controle..."
                    : `Controle: ${formatGamepadInputLabel(globalTurbo.gamepad, controllerProfiles.labelStyle)}`}
                </button>
                {globalTurbo.gamepad && (
                  <button
                    type="button"
                    aria-label="Limpar botão do Turbo no controle"
                    onClick={() => updateGlobalTurboBinding?.({ gamepad: null })}
                    className="cursor-pointer rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {isCustomGlobalTurbo && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-testid="global-turbo-reset-btn"
                onClick={() => {
                  setCapturingTurbo(null);
                  resetGlobalTurboBinding?.();
                  toast("Atalho do Turbo restaurado para Espaço");
                }}
                className="h-7 px-2 text-xs text-white/60 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                Restaurar Espaço
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Rodapé do painel: Restaurar + Baixar se pendente + Botão discreto Configurações Avançadas */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              resetEmulatorConfig(isGlobal ? undefined : selected);
              toast(
                isGlobal
                  ? "Padrão global restaurado"
                  : `Perfil de ${selectedSpec?.name ?? selected} voltou ao global`,
              );
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {isGlobal ? "Restaurar padrão global" : "Voltar ao padrão global"}
          </Button>

          {!isGlobal && !installedRecord && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(activeDl)}
              onClick={() => void emuMgr.installOrUpdate(selected)}
            >
              <Download className="h-3.5 w-3.5" />
              {activeDl ? `${activeDl.progress}%` : "Instalar emulador"}
            </Button>
          )}
        </div>

        {!isGlobal && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={openingAdvanced}
            onClick={() => void handleOpenAdvanced()}
            className="text-xs text-white/65 hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Abrir configurações avançadas do emulador
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Standalone modal opened directly from the console screen shortcut.
 */
export function EmulatorConfigDialog({
  open,
  onOpenChange,
  initialEmulatorId,
  style,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialEmulatorId?: EmulatorId | undefined;
  style?: React.CSSProperties | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={style}
        className="max-h-[90dvh] max-w-3xl overflow-y-auto border-brand/45 bg-popover/95 backdrop-blur-xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 font-display text-2xl tracking-wide">
            <SlidersHorizontal className="h-5 w-5 text-brand" />
            Configurações de Emuladores
          </DialogTitle>
          <DialogDescription>
            Ajuste resolução, API gráfica, filtros, áudio e saída rápida para o Modo Console
            Invisível — sincronizado automaticamente nos arquivos reais antes de cada jogo.
          </DialogDescription>
        </DialogHeader>

        <EmulatorConfigPanel initialEmulatorId={initialEmulatorId} />
      </DialogContent>
    </Dialog>
  );
}
