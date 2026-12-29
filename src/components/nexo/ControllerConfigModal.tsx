import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Keyboard,
  RotateCcw,
  Search,
  Sliders,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ControllerDiagram, type ControllerHotspotMeta } from "@/components/nexo/ControllerDiagram";
import { HubScreenHeader, type HubScreenId } from "@/components/nexo/HubScreenHeader";
import { Button } from "@/components/ui/button";
import { getControllerLayoutForSystem } from "@/data/controller-layouts";
import { SYSTEMS, getSystem, type Category, type GameSystem } from "@/data/systems";
import { useInputDevice } from "@/hooks/use-controls";
import { consoleStyle } from "@/lib/console-theme";
import {
  DEFAULT_CONTROLLER_PROFILES_STATE,
  detectGamepadLabelStyle,
  formatGamepadInputLabel,
  formatKeyboardCodeLabel,
  isAnyGlobalShortcutCustomized,
  isGamepadCodePressed,
  isKeyboardCodePressed,
  isSystemProfileCustomized,
  isSystemShortcutControlId,
  normalizeCapturedKeyboardCode,
  resetGlobalShortcuts,
  resetSystemControllerProfile,
  resolveSystemControllerSlots,
  setGamepadLabelStyle,
  updateGlobalShortcutBinding,
  updateSystemControlBinding,
  upsertGenericGamepadCalibrationInState,
  type ConsoleControlId,
  type ControllerProfilesState,
  type GamepadInputCode,
  type GamepadLabelStyle,
} from "@/lib/controller-mapping";
import {
  GENERIC_CALIBRATION_STEPS,
  captureAllGamepadBaselines,
  detectUniversalGamepadBrand,
  formatCleanGamepadName,
  formatUniversalGamepadToken,
  pollFirstUniversalGamepadInput,
  translateActiveInputsWithCalibration,
  type GamepadBaselineSnapshot,
  type GenericCalibrationStepId,
  type GenericGamepadCalibration,
} from "@/lib/gamepad-universal";
import { useModalGamepadNavigation } from "@/lib/modal-gamepad-nav";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

export interface ControllerConfigModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSystemId?: string | undefined;
  initialSlotFilter?: "all" | "console" | "system" | undefined;
  initialControlId?: ConsoleControlId | undefined;
  showConsolePicker?: boolean | undefined;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
  showHubNav?: boolean | undefined;
  disableHomeNavigation?: boolean | undefined;
  embedded?: boolean | undefined;
  style?: React.CSSProperties | undefined;
}

type CaptureTarget = {
  controlId: ConsoleControlId;
  inputType: "keyboard" | "gamepad";
};

type GenericWizardState = {
  padIndex: number;
  padId: string;
  padDisplayName: string;
  stepIndex: number;
  bindings: Partial<Record<GenericCalibrationStepId, GamepadInputCode>>;
  lastCapturedToken: GamepadInputCode | null;
};

type SlotFilterTab = "console" | "system";
type CategoryFilter = "all" | Category;

const CATEGORY_FILTER_OPTIONS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "mesa", label: "Console de mesa" },
  { id: "portatil", label: "Portáteis" },
  { id: "arcade", label: "Arcade" },
];

const LABEL_STYLE_OPTIONS: { id: GamepadLabelStyle; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "xbox", label: "Xbox (A,B,X,Y)" },
  { id: "playstation", label: "PlayStation (✕,○,□,△)" },
  { id: "nintendo", label: "Nintendo (B,A,Y,X)" },
];

function normalizeConsoleQuery(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function scoreConsoleMatch(sys: GameSystem, normalizedQuery: string): number {
  const name = normalizeConsoleQuery(sys.name);
  const short = normalizeConsoleQuery(sys.short);
  const id = normalizeConsoleQuery(sys.id);
  const maker = normalizeConsoleQuery(sys.maker);

  if (name === normalizedQuery || short === normalizedQuery || id === normalizedQuery) {
    return 0;
  }
  if (
    name.startsWith(normalizedQuery) ||
    short.startsWith(normalizedQuery) ||
    id.startsWith(normalizedQuery)
  ) {
    return 1;
  }
  const words = [...name.split(/\s+/), ...short.split(/\s+/)];
  if (words.some((w) => w.startsWith(normalizedQuery))) {
    return 2;
  }
  if (
    name.includes(normalizedQuery) ||
    short.includes(normalizedQuery) ||
    id.includes(normalizedQuery)
  ) {
    return 3;
  }
  if (maker.includes(normalizedQuery)) {
    return 4;
  }
  return -1;
}

function resolveInitialTab(filter?: "all" | "console" | "system"): SlotFilterTab {
  return filter === "system" ? "system" : "console";
}

export function ControllerConfigModal({
  open,
  onOpenChange,
  initialSystemId,
  initialSlotFilter,
  initialControlId,
  showConsolePicker = true,
  onNavigateHub,
  onGoHome,
  showHubNav,
  disableHomeNavigation,
  embedded = false,
  style,
}: ControllerConfigModalProps) {
  const effectiveShowHubNav = showHubNav ?? showConsolePicker;
  const effectiveDisableHomeNav = disableHomeNavigation ?? !showConsolePicker;
  useModalGamepadNavigation(open && !embedded);
  const prefs = usePreferences();
  const device = useInputDevice(open);

  const [fallbackProfiles, setFallbackProfiles] = useState<ControllerProfilesState>(
    DEFAULT_CONTROLLER_PROFILES_STATE,
  );
  const profilesState = prefs.settings?.controllerProfiles ?? fallbackProfiles;

  const [selectedSystemId, setSelectedSystemId] = useState<string>(
    () => initialSystemId ?? SYSTEMS[0]?.id ?? "snes",
  );
  const [selectedPadIndex, setSelectedPadIndex] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [consoleSearch, setConsoleSearch] = useState("");
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState(0);
  const [slotFilter, setSlotFilter] = useState<SlotFilterTab>(() =>
    resolveInitialTab(initialSlotFilter),
  );
  const [selectedControlId, setSelectedControlId] = useState<ConsoleControlId | null>(
    () => initialControlId ?? null,
  );
  const [hoveredControlId, setHoveredControlId] = useState<ConsoleControlId | null>(null);
  const [capturing, setCapturing] = useState<CaptureTarget | null>(null);
  const [wizard, setWizard] = useState<GenericWizardState | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const captureOpenedAtRef = useRef<number>(0);
  const captureBaselinesRef = useRef<Map<number, GamepadBaselineSnapshot>>(new Map());
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Sync selected console and initial filter when opening (always defaulting to Botões unless system tab requested)
  useEffect(() => {
    if (open) {
      if (initialSystemId && getSystem(initialSystemId)) {
        setSelectedSystemId(initialSystemId);
      }
      setCategoryFilter("all");
      setSlotFilter(resolveInitialTab(initialSlotFilter));
      setSelectedControlId(initialControlId ?? null);
      setHoveredControlId(null);
      setCapturing(null);
      setWizard(null);
      setConsoleSearch("");
      setSearchDropdownOpen(false);
      setSearchHighlightIdx(0);
      setResetConfirmOpen(false);
    }
  }, [open, initialSystemId, initialSlotFilter, initialControlId]);

  // Keep selected active gamepad synced with currently connected gamepads
  useEffect(() => {
    if (device.gamepads.length === 0) {
      if (selectedPadIndex !== null) setSelectedPadIndex(null);
      return;
    }
    if (selectedPadIndex === null || !device.gamepads.some((g) => g.index === selectedPadIndex)) {
      setSelectedPadIndex(device.gamepads[0]!.index);
    }
  }, [device.gamepads, selectedPadIndex]);

  // Close search dropdown on outside pointer down
  useEffect(() => {
    if (!searchDropdownOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        searchContainerRef.current &&
        e.target instanceof Node &&
        !searchContainerRef.current.contains(e.target)
      ) {
        setSearchDropdownOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [searchDropdownOpen]);

  const categorySystems = useMemo(
    () =>
      categoryFilter === "all" ? SYSTEMS : SYSTEMS.filter((s) => s.category === categoryFilter),
    [categoryFilter],
  );
  const activeSystem: GameSystem = useMemo(
    () => getSystem(selectedSystemId) ?? SYSTEMS[0]!,
    [selectedSystemId],
  );
  const activeSystemIdx = useMemo(() => {
    const idx = categorySystems.findIndex((s) => s.id === activeSystem.id);
    return idx >= 0 ? idx : 0;
  }, [activeSystem.id, categorySystems]);
  const effectiveStyle = useMemo(() => style ?? consoleStyle(activeSystem), [activeSystem, style]);
  const activeLayout = useMemo(
    () => getControllerLayoutForSystem(activeSystem.id),
    [activeSystem.id],
  );
  const resolvedSlots = useMemo(
    () => resolveSystemControllerSlots(activeSystem.id, profilesState),
    [activeSystem.id, profilesState],
  );
  const isConsoleCustomized = useMemo(
    () => isSystemProfileCustomized(activeSystem.id, profilesState),
    [activeSystem.id, profilesState],
  );
  const areShortcutsCustomized = useMemo(
    () => isAnyGlobalShortcutCustomized(profilesState),
    [profilesState],
  );
  const canResetActiveTab = slotFilter === "system" ? areShortcutsCustomized : isConsoleCustomized;

  const primaryGamepad = useMemo(
    () => device.gamepads.find((g) => g.index === selectedPadIndex) ?? device.gamepads[0] ?? null,
    [device.gamepads, selectedPadIndex],
  );
  const primaryPadName = useMemo(
    () =>
      primaryGamepad
        ? (primaryGamepad.displayName ?? formatCleanGamepadName(primaryGamepad.id))
        : null,
    [primaryGamepad],
  );
  const isGenericNonStandard = Boolean(primaryGamepad && primaryGamepad.mapping !== "standard");
  const activeCalibration = primaryGamepad
    ? profilesState.genericCalibrations?.[primaryGamepad.id]
    : undefined;
  const detectedPadFamily = detectGamepadLabelStyle(primaryGamepad?.id);

  const slotMeta = useMemo(() => {
    const map: Partial<Record<ConsoleControlId, ControllerHotspotMeta>> = {};
    for (const slotItem of resolvedSlots) {
      const kbText = slotItem.keyboard ? formatKeyboardCodeLabel(slotItem.keyboard) : null;
      const padText = slotItem.gamepad
        ? formatGamepadInputLabel(slotItem.gamepad, profilesState.labelStyle, primaryGamepad?.id)
        : null;
      const parts: string[] = [];
      if (kbText) parts.push(`Teclado: ${kbText}`);
      if (padText) parts.push(`Controle: ${padText}`);
      map[slotItem.id] = {
        label: slotItem.label,
        bindingSummary: parts.length > 0 ? parts.join(" · ") : "Sem atalho",
      };
    }
    return map;
  }, [primaryGamepad?.id, profilesState.labelStyle, resolvedSlots]);

  // Live pressed highlight across keyboard, standard gamepad, and calibrated generic gamepads
  const pressedControlIds = useMemo(() => {
    const axes4 = device.allAxes ?? [device.axes[0], device.axes[1], 0, 0];
    const rawPadTokens =
      primaryGamepad && device.activeTokensByPad?.[primaryGamepad.index]
        ? device.activeTokensByPad[primaryGamepad.index]!
        : (device.activeTokens ?? []);
    const translatedTokens = translateActiveInputsWithCalibration(rawPadTokens, activeCalibration);

    const activeIds: ConsoleControlId[] = [];
    for (const s of resolvedSlots) {
      if (
        isKeyboardCodePressed(s.keyboard, device.pressedKeys) ||
        isGamepadCodePressed(s.gamepad, device.pressedButtons, axes4, 0.45, translatedTokens)
      ) {
        activeIds.push(s.id);
      }
    }
    return activeIds;
  }, [
    activeCalibration,
    device.activeTokens,
    device.activeTokensByPad,
    device.allAxes,
    device.axes,
    device.pressedButtons,
    device.pressedKeys,
    primaryGamepad,
    resolvedSlots,
  ]);

  const selectConsoleById = (systemId: string) => {
    if (!getSystem(systemId) || systemId === activeSystem.id) return;
    setSelectedSystemId(systemId);
    setCapturing(null);
    setSelectedControlId(null);
    setHoveredControlId(null);
    setResetConfirmOpen(false);
  };

  const cycleConsole = (delta: -1 | 1) => {
    if (categorySystems.length <= 1) return;
    const nextIdx = (activeSystemIdx + delta + categorySystems.length) % categorySystems.length;
    const next = categorySystems[nextIdx];
    if (next) selectConsoleById(next.id);
  };

  const handleCategoryChange = (nextCategory: CategoryFilter) => {
    setCategoryFilter(nextCategory);
    setSearchHighlightIdx(0);
    if (nextCategory !== "all" && activeSystem.category !== nextCategory) {
      const firstInCategory = SYSTEMS.find((s) => s.category === nextCategory);
      if (firstInCategory) {
        selectConsoleById(firstInCategory.id);
      }
    }
  };

  const applyBindingUpdate = (
    controlId: ConsoleControlId,
    patch: {
      keyboard?: string | null;
      gamepad?: GamepadInputCode | null;
    },
  ) => {
    if (isSystemShortcutControlId(controlId)) {
      if (prefs.updateGlobalShortcutBinding) {
        prefs.updateGlobalShortcutBinding(controlId, patch);
      } else {
        setFallbackProfiles((prev) => updateGlobalShortcutBinding(prev, controlId, patch));
      }
      return;
    }

    if (prefs.updateControllerBinding) {
      prefs.updateControllerBinding(activeSystem.id, controlId, patch);
    } else {
      setFallbackProfiles((prev) =>
        updateSystemControlBinding(prev, activeSystem.id, controlId, patch),
      );
    }
  };

  const applySaveCalibration = (calibration: GenericGamepadCalibration) => {
    if (prefs.upsertGenericGamepadCalibration) {
      prefs.upsertGenericGamepadCalibration(calibration);
    } else {
      setFallbackProfiles((prev) => upsertGenericGamepadCalibrationInState(prev, calibration));
    }
    toast("Controle genérico calibrado", {
      description: `${calibration.displayName} salvo e pronto para navegação e jogos.`,
    });
  };

  const applyConfirmedReset = () => {
    if (slotFilter === "system") {
      if (prefs.resetGlobalShortcuts) {
        prefs.resetGlobalShortcuts();
      } else {
        setFallbackProfiles((prev) => resetGlobalShortcuts(prev));
      }
      toast("Atalhos restaurados", {
        description: "Os 5 atalhos globais voltaram para o padrão.",
      });
    } else {
      if (prefs.resetControllerProfile) {
        prefs.resetControllerProfile(activeSystem.id);
      } else {
        setFallbackProfiles((prev) => resetSystemControllerProfile(prev, activeSystem.id));
      }
      toast("Padrão restaurado", {
        description: `Controles de ${activeSystem.name} restaurados para o perfil padrão.`,
      });
    }
    setCapturing(null);
    setResetConfirmOpen(false);
  };

  const applyLabelStyle = (nextStyle: GamepadLabelStyle) => {
    if (prefs.setControllerLabelStyle) {
      prefs.setControllerLabelStyle(nextStyle);
    } else {
      setFallbackProfiles((prev) => setGamepadLabelStyle(prev, nextStyle));
    }
  };

  const startGenericWizard = () => {
    if (!primaryGamepad) return;
    setCapturing(null);
    setResetConfirmOpen(false);
    captureBaselinesRef.current = captureAllGamepadBaselines(navigator.getGamepads?.() ?? []);
    setWizard({
      padIndex: primaryGamepad.index,
      padId: primaryGamepad.id,
      padDisplayName: primaryPadName ?? formatCleanGamepadName(primaryGamepad.id),
      stepIndex: 0,
      bindings: {},
      lastCapturedToken: null,
    });
  };

  const advanceWizardWithToken = (token: GamepadInputCode | null) => {
    setWizard((prev) => {
      if (!prev) return null;
      const step = GENERIC_CALIBRATION_STEPS[prev.stepIndex];
      if (!step) return null;
      const nextBindings = { ...prev.bindings };
      if (token) {
        nextBindings[step.id] = token;
      }
      const nextIndex = prev.stepIndex + 1;
      if (nextIndex >= GENERIC_CALIBRATION_STEPS.length) {
        const calibration: GenericGamepadCalibration = {
          gamepadId: prev.padId,
          displayName: prev.padDisplayName,
          brand: detectUniversalGamepadBrand(prev.padId),
          bindings: nextBindings,
          updatedAt: new Date().toISOString(),
        };
        queueMicrotask(() => applySaveCalibration(calibration));
        return null;
      }
      return {
        ...prev,
        stepIndex: nextIndex,
        bindings: nextBindings,
        lastCapturedToken: token,
      };
    });
  };

  // Real-time Keyboard Capture
  useEffect(() => {
    if (!open || !capturing || capturing.inputType !== "keyboard") return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setCapturing(null);
        return;
      }
      const normalized = normalizeCapturedKeyboardCode(e);
      if (!normalized) return;
      applyBindingUpdate(capturing.controlId, { keyboard: normalized });
      setCapturing(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, capturing, activeSystem.id]);

  // Real-time Universal Gamepad Polling Capture (allows ANY gamepad button freely on all console buttons & global shortcuts)
  useEffect(() => {
    if (!open || !capturing || capturing.inputType !== "gamepad") return;
    let raf = 0;
    let waitingForRelease = true;
    captureOpenedAtRef.current = performance.now();
    captureBaselinesRef.current = captureAllGamepadBaselines(navigator.getGamepads?.() ?? []);

    const poll = () => {
      const pads = navigator.getGamepads?.() ?? [];
      const found = pollFirstUniversalGamepadInput(pads, {
        targetPadIndex: primaryGamepad?.index ?? null,
        baselines: captureBaselinesRef.current,
        axisThreshold: 0.52,
      });
      if (waitingForRelease) {
        if (!found || performance.now() - captureOpenedAtRef.current > 240) {
          waitingForRelease = false;
        }
      } else if (found) {
        applyBindingUpdate(capturing.controlId, { gamepad: found.input });
        setCapturing(null);
        return;
      }
      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, capturing, activeSystem.id, primaryGamepad?.index]);

  // Real-time Generic Calibration Wizard Polling
  useEffect(() => {
    if (!open || !wizard) return;
    let raf = 0;
    let waitingForRelease = true;
    const stepOpenedAt = performance.now();
    captureBaselinesRef.current = captureAllGamepadBaselines(navigator.getGamepads?.() ?? []);

    const poll = () => {
      const pads = navigator.getGamepads?.() ?? [];
      const found = pollFirstUniversalGamepadInput(pads, {
        targetPadIndex: wizard.padIndex,
        baselines: captureBaselinesRef.current,
        axisThreshold: 0.52,
      });

      if (waitingForRelease) {
        if (
          !found ||
          (found.input !== wizard.lastCapturedToken && performance.now() - stepOpenedAt > 140)
        ) {
          waitingForRelease = false;
        }
      } else if (found) {
        advanceWizardWithToken(found.input);
        return;
      }

      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wizard?.padIndex, wizard?.stepIndex]);

  const rankedConsoles = useMemo(() => {
    const q = normalizeConsoleQuery(consoleSearch);
    if (!q) return categorySystems.map((sys) => ({ sys, score: 0 }));
    const scored: { sys: GameSystem; score: number; idx: number }[] = [];
    for (let i = 0; i < categorySystems.length; i++) {
      const sys = categorySystems[i]!;
      const score = scoreConsoleMatch(sys, q);
      if (score >= 0) {
        scored.push({ sys, score, idx: i });
      }
    }
    scored.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.idx - b.idx));
    return scored.map(({ sys, score }) => ({ sys, score }));
  }, [categorySystems, consoleSearch]);

  const handleConsoleSearchChange = (nextRaw: string) => {
    setConsoleSearch(nextRaw);
    setSearchHighlightIdx(0);
    const nq = normalizeConsoleQuery(nextRaw);
    if (!nq) {
      setSearchDropdownOpen(false);
      return;
    }
    setSearchDropdownOpen(true);

    const scored: { sys: GameSystem; score: number; idx: number }[] = [];
    for (let i = 0; i < categorySystems.length; i++) {
      const sys = categorySystems[i]!;
      const score = scoreConsoleMatch(sys, nq);
      if (score >= 0) scored.push({ sys, score, idx: i });
    }
    scored.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.idx - b.idx));

    const exact = scored.find((entry) => entry.score === 0);
    if (exact) {
      selectConsoleById(exact.sys.id);
    } else if (nq.length >= 3 && scored.length === 1) {
      selectConsoleById(scored[0]!.sys.id);
    }
  };

  const filteredSlots = useMemo(() => {
    if (slotFilter === "system") return resolvedSlots.filter((s) => s.category === "system");
    return resolvedSlots.filter((s) => s.category !== "system");
  }, [resolvedSlots, slotFilter]);

  const activeCaptureSlot = capturing
    ? (resolvedSlots.find((s) => s.id === capturing.controlId) ?? null)
    : null;

  const activeWizardStep = wizard ? (GENERIC_CALIBRATION_STEPS[wizard.stepIndex] ?? null) : null;

  const handleHotspotClick = (controlId: ConsoleControlId) => {
    setWizard(null);
    setResetConfirmOpen(false);
    setSelectedControlId(controlId);
    const preferredInput: "keyboard" | "gamepad" =
      device.inputMode === "gamepad" && device.gamepads.length > 0 ? "gamepad" : "keyboard";
    setCapturing({ controlId, inputType: preferredInput });
  };

  useEffect(() => {
    if (!open || !embedded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (resetConfirmOpen) {
        e.preventDefault();
        setResetConfirmOpen(false);
        return;
      }
      if (capturing || wizard) {
        e.preventDefault();
        setCapturing(null);
        setWizard(null);
        return;
      }
      if (searchDropdownOpen) {
        e.preventDefault();
        setSearchDropdownOpen(false);
        return;
      }
      const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
      if (dialogs.length > 1) return;
      e.preventDefault();
      onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, embedded, resetConfirmOpen, capturing, wizard, searchDropdownOpen, onOpenChange]);

  const workspaceBody = (
    <>
      {/* Main full-screen shell: SAUDADES Top Header + Symmetric 2-Column Workspace */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-[clamp(10px,min(1.5vw,2.2vh),30px)] overflow-hidden p-[clamp(12px,min(2vw,2.8vh),48px)]">
        <HubScreenHeader
          screenId="controls"
          headerTestId="controls-header"
          backTestId="controls-close-btn"
          onBack={() => {
            if (capturing || wizard || resetConfirmOpen) {
              setCapturing(null);
              setWizard(null);
              setResetConfirmOpen(false);
              return;
            }
            onOpenChange(false);
          }}
          onNavigateHub={onNavigateHub}
          onGoHome={onGoHome}
          showHubNav={effectiveShowHubNav}
          disableHomeNavigation={effectiveDisableHomeNav}
        />

        <div
          data-testid="controls-workspace"
          data-controller-capture-active={capturing || wizard ? "true" : undefined}
          className="grid min-h-0 flex-1 grid-cols-1 gap-[clamp(12px,min(1.6vw,2.4vh),36px)] overflow-y-auto lg:grid-cols-[1.12fr_0.98fr] lg:overflow-hidden"
        >
          {/* LEFT COLUMN: Category Pills + Smart Console Search (aligned with right card), Controller Stage & Footer Actions */}
          <div className="flex min-h-0 min-w-0 flex-col gap-[clamp(10px,min(1.2vw,1.8vh),24px)]">
            {showConsolePicker && (
              <div
                data-tour="controls-picker"
                className="flex shrink-0 flex-wrap items-center gap-[clamp(6px,min(0.8vw,1.2vh),14px)]"
              >
                <div
                  role="group"
                  aria-label="Filtrar por tipo de sistema"
                  data-testid="category-filter-pills"
                  className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-white/15 bg-black/60 p-1"
                >
                  {CATEGORY_FILTER_OPTIONS.map((opt) => {
                    const active = categoryFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`category-pill-${opt.id}`}
                        onClick={() => handleCategoryChange(opt.id)}
                        className={cn(
                          "cursor-pointer whitespace-nowrap rounded-full px-[clamp(10px,min(0.95vw,1.4vh),20px)] py-[clamp(4px,min(0.45vw,0.65vh),9px)] text-[clamp(11px,min(0.82vw,1.2vh),17px)] font-medium transition-colors",
                          active
                            ? "bg-brand text-brand-foreground"
                            : "text-white/65 hover:bg-white/[0.06] hover:text-white",
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div ref={searchContainerRef} className="relative min-w-[180px] flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
                  <input
                    type="text"
                    value={consoleSearch}
                    onFocus={() => {
                      if (consoleSearch.trim().length > 0) setSearchDropdownOpen(true);
                    }}
                    onChange={(e) => handleConsoleSearchChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && searchDropdownOpen) {
                        e.preventDefault();
                        e.stopPropagation();
                        setSearchDropdownOpen(false);
                        return;
                      }
                      if (!searchDropdownOpen || rankedConsoles.length === 0) return;
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setSearchHighlightIdx((idx) => (idx + 1) % rankedConsoles.length);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setSearchHighlightIdx(
                          (idx) => (idx - 1 + rankedConsoles.length) % rankedConsoles.length,
                        );
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        const target = rankedConsoles[searchHighlightIdx] ?? rankedConsoles[0];
                        if (target) {
                          selectConsoleById(target.sys.id);
                          setSearchDropdownOpen(false);
                        }
                      }
                    }}
                    placeholder={
                      categoryFilter === "all"
                        ? "Filtrar entre os 57 consoles..."
                        : `Filtrar (${categorySystems.length})...`
                    }
                    aria-label="Filtrar console"
                    className="h-[clamp(36px,min(2.8vw,4.1vh),54px)] w-full rounded-xl border border-white/15 bg-black/55 pl-10 pr-9 text-[clamp(12px,min(0.92vw,1.35vh),18px)] text-white placeholder:text-white/40 focus:border-brand focus:outline-none"
                  />
                  {consoleSearch && (
                    <button
                      type="button"
                      aria-label="Limpar filtro de console"
                      onClick={() => {
                        setConsoleSearch("");
                        setSearchDropdownOpen(false);
                      }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-white/45 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}

                  {/* Discrete floating search dropdown */}
                  {searchDropdownOpen && consoleSearch.trim().length > 0 && (
                    <div
                      role="listbox"
                      aria-label="Resultados de consoles"
                      data-testid="console-search-dropdown"
                      className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-white/15 bg-[#10131a]/98 p-1.5 shadow-2xl backdrop-blur-xl"
                    >
                      {rankedConsoles.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-white/55">
                          Nenhum console encontrado para &ldquo;{consoleSearch}&rdquo;.
                        </p>
                      ) : (
                        rankedConsoles.map(({ sys }, idx) => {
                          const selected = sys.id === activeSystem.id;
                          const highlighted = idx === searchHighlightIdx;
                          const customized = isSystemProfileCustomized(sys.id, profilesState);
                          return (
                            <button
                              key={sys.id}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              data-testid={`console-picker-${sys.id}`}
                              onClick={() => {
                                selectConsoleById(sys.id);
                                setSearchDropdownOpen(false);
                              }}
                              className={cn(
                                "flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors",
                                selected
                                  ? "bg-brand/20 text-white"
                                  : highlighted
                                    ? "bg-white/10 text-white"
                                    : "text-white/80 hover:bg-white/[0.07] hover:text-white",
                              )}
                            >
                              <img
                                src={sys.image}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="h-7 w-10 shrink-0 object-contain"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium leading-tight">
                                  {sys.name}
                                </p>
                                <p className="truncate text-[11px] text-white/45">
                                  {sys.maker} · {sys.year}
                                </p>
                              </div>
                              {customized && (
                                <span className="shrink-0 text-[11px] font-semibold text-brand">
                                  Personalizado
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Diagram Stage (expands cleanly with zero nested borders) */}
            <div
              data-tour="controls-diagram"
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-[clamp(8px,min(1vw,1.5vh),18px)]"
            >
              <ControllerDiagram
                layout={activeLayout}
                systemName={activeSystem.name}
                selectedControlId={selectedControlId}
                hoveredControlId={hoveredControlId}
                capturingControlId={capturing?.controlId ?? null}
                pressedControlIds={pressedControlIds}
                slotMeta={slotMeta}
                className="h-[clamp(220px,38dvh,380px)] min-h-0 flex-none lg:h-full lg:flex-1"
                onSelectHotspot={handleHotspotClick}
                onHoverHotspot={setHoveredControlId}
              />

              {/* Active Wizard, Capture Strip, or Live Status Line */}
              {wizard && activeWizardStep ? (
                <div
                  data-testid="generic-calibration-wizard"
                  className="flex shrink-0 flex-col gap-2 rounded-xl border border-brand bg-brand/15 px-3.5 py-2.5 text-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-white/75 tabular-nums">
                        <span>
                          Passo {wizard.stepIndex + 1} de {GENERIC_CALIBRATION_STEPS.length}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{wizard.padDisplayName}</span>
                      </div>
                      <p
                        data-testid="wizard-step-prompt"
                        className="font-display text-base font-bold tracking-wide text-white"
                      >
                        {activeWizardStep.prompt}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => advanceWizardWithToken(null)}
                        className="h-8 px-2.5 text-xs"
                      >
                        Pular
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setWizard(null)}
                        className="h-8 px-2.5 text-xs"
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-white/15 pt-1.5 text-[11px] tabular-nums text-white/80">
                    {GENERIC_CALIBRATION_STEPS.map((st, idx) => {
                      const bound = wizard.bindings[st.id];
                      const isCur = idx === wizard.stepIndex;
                      return (
                        <span
                          key={st.id}
                          className={cn(
                            isCur
                              ? "font-semibold text-brand"
                              : bound
                                ? "text-emerald-300"
                                : "text-white/50",
                          )}
                        >
                          {st.shortLabel}
                          {bound ? `: ${formatUniversalGamepadToken(bound)}` : ""}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : capturing && activeCaptureSlot ? (
                <div
                  data-testid="capture-banner"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-brand bg-brand/15 px-3.5 py-2.5 text-xs text-white"
                >
                  <div className="min-w-0">
                    <p className="font-semibold">
                      Pressione{" "}
                      {capturing.inputType === "keyboard" ? "uma tecla" : "um botão/direção"} para{" "}
                      <span className="text-brand">{activeCaptureSlot.label}</span>…
                    </p>
                    <p className="text-[11px] text-white/75">
                      {capturing.inputType === "keyboard"
                        ? "Qualquer tecla ou seta. Esc cancela."
                        : "Qualquer botão, gatilho, analógico ou direcional."}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {capturing.inputType === "keyboard" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          applyBindingUpdate(capturing.controlId, { keyboard: "Escape" });
                          setCapturing(null);
                        }}
                        className="h-8 px-2.5 text-xs"
                      >
                        Usar Esc
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        applyBindingUpdate(
                          capturing.controlId,
                          capturing.inputType === "keyboard"
                            ? { keyboard: null }
                            : { gamepad: null },
                        );
                        setCapturing(null);
                      }}
                      className="h-8 gap-1 px-2.5 text-xs text-white/80 hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Limpar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setCapturing(null)}
                      className="h-8 px-2.5 text-xs"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex shrink-0 flex-col gap-2">
                  {isGenericNonStandard && !activeCalibration && (
                    <div
                      data-testid="generic-pad-prompt"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-100"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        Controle genérico ({primaryPadName}) detectado sem calibração.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="brand"
                        onClick={startGenericWizard}
                        className="h-7 shrink-0 px-2.5 text-xs"
                      >
                        Calibrar agora
                      </Button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2 text-xs text-white/65">
                    <div className="flex min-w-0 items-center gap-2">
                      {activeCalibration ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : primaryGamepad ? (
                        <Gamepad2 className="h-4 w-4 shrink-0 text-brand" />
                      ) : (
                        <Keyboard className="h-4 w-4 shrink-0 text-brand" />
                      )}
                      <span
                        className="truncate"
                        data-testid={primaryGamepad ? "connected-pad-status" : "no-pad-hint"}
                      >
                        {primaryGamepad
                          ? `${primaryPadName}${activeCalibration ? " · Calibrado" : isGenericNonStandard ? " · Genérico" : ""}`
                          : "Modo Teclado · Plugado? Aperte qualquer botão para ativar"}
                      </span>
                    </div>
                    <span className="shrink-0 tabular-nums text-white/75">
                      {pressedControlIds.length > 0 ? (
                        <span className="font-semibold text-brand">
                          {pressedControlIds
                            .map((id) => resolvedSlots.find((s) => s.id === id)?.label ?? id)
                            .join(" + ")}
                        </span>
                      ) : (
                        "Teste ao vivo pronto"
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Left Footer Actions: Save (green) + Reset Defaults (red) centered below controller */}
            <div className="flex shrink-0 flex-wrap items-center justify-center gap-[clamp(8px,min(1vw,1.5vh),18px)] pt-0.5">
              <Button
                type="button"
                onClick={() => onOpenChange(false)}
                className="h-[clamp(36px,min(2.8vw,4.2vh),54px)] min-w-[clamp(116px,10vw,180px)] cursor-pointer rounded-xl bg-emerald-600 px-[clamp(16px,min(1.6vw,2.4vh),32px)] font-display text-[clamp(13px,min(0.95vw,1.4vh),19px)] font-semibold text-white shadow-sm transition-colors hover:bg-emerald-500"
              >
                Salvar
              </Button>
              <Button
                type="button"
                disabled={!canResetActiveTab}
                onClick={() => setResetConfirmOpen(true)}
                className="h-[clamp(36px,min(2.8vw,4.2vh),54px)] cursor-pointer gap-1.5 rounded-xl bg-red-600 px-[clamp(16px,min(1.6vw,2.4vh),32px)] font-display text-[clamp(13px,min(0.95vw,1.4vh),19px)] font-semibold text-white shadow-sm transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-[clamp(14px,min(1vw,1.5vh),22px)] w-[clamp(14px,min(1vw,1.5vh),22px)]" />
                Restaurar padrão
              </Button>
            </div>
          </div>

          {/* RIGHT COLUMN: Active Console Card & Botões|Atalhos List Panel */}
          <div className="flex min-h-[380px] min-w-0 flex-col gap-[clamp(10px,min(1.2vw,1.8vh),24px)] lg:min-h-0">
            {/* Top Right: Active Console Card (aligned with Left Category/Search row) */}
            <div className="flex shrink-0 items-center gap-[clamp(10px,min(1vw,1.5vh),20px)] rounded-2xl border border-white/10 bg-black/55 px-[clamp(12px,min(1.2vw,1.8vh),24px)] py-[clamp(8px,min(0.8vw,1.2vh),18px)]">
              <img
                src={activeSystem.image}
                alt={activeSystem.name}
                referrerPolicy="no-referrer"
                className="h-[clamp(38px,min(3.4vw,5vh),68px)] w-[clamp(48px,min(4.2vw,6.2vh),84px)] shrink-0 object-contain"
              />
              <div className="min-w-0 flex-1">
                {showConsolePicker ? (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Selecionar console ativo"
                      data-testid="active-console-select"
                      value={activeSystem.id}
                      onChange={(e) => selectConsoleById(e.target.value)}
                      className="min-w-0 flex-1 cursor-pointer truncate bg-transparent font-display text-[clamp(15px,min(1.25vw,1.85vh),26px)] font-bold text-white outline-none focus:text-brand"
                    >
                      {categorySystems.map((s) => (
                        <option key={s.id} value={s.id} className="bg-[#10131a] text-white">
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="truncate font-display text-[clamp(15px,min(1.25vw,1.85vh),26px)] font-bold text-white">
                    {activeSystem.name}
                  </p>
                )}
                <p className="truncate text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/55">
                  {activeLayout.name}
                  {isConsoleCustomized ? " · Personalizado" : ""}
                </p>
              </div>

              {showConsolePicker && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Console anterior"
                    data-testid="console-prev-btn"
                    disabled={categorySystems.length <= 1}
                    onClick={() => cycleConsole(-1)}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/75 transition-colors hover:border-white/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Próximo console"
                    data-testid="console-next-btn"
                    disabled={categorySystems.length <= 1}
                    onClick={() => cycleConsole(1)}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/75 transition-colors hover:border-white/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Controls List Panel */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/60">
              {/* Inner Top Bar: Botões | Atalhos tabs + Calibration + Label Style + Command Count */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
                <div
                  role="tablist"
                  aria-label="Tipo de comandos"
                  className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-black/60 p-1"
                >
                  {(
                    [
                      { id: "console", label: "Botões" },
                      { id: "system", label: "Atalhos" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={slotFilter === tab.id}
                      onClick={() => {
                        setSlotFilter(tab.id);
                        setResetConfirmOpen(false);
                      }}
                      className={cn(
                        "cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
                        slotFilter === tab.id
                          ? "bg-brand text-brand-foreground"
                          : "text-white/65 hover:text-white",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {primaryGamepad && (
                    <Button
                      type="button"
                      size="sm"
                      variant={isGenericNonStandard && !activeCalibration ? "brand" : "outline"}
                      onClick={startGenericWizard}
                      className="h-8 gap-1.5 whitespace-nowrap px-2.5 text-xs"
                    >
                      <Sliders className="h-3.5 w-3.5" />
                      {activeCalibration ? "Recalibrar controle" : "Calibrar controle"}
                    </Button>
                  )}

                  {device.gamepads.length > 1 && (
                    <select
                      aria-label="Controle ativo"
                      data-testid="active-gamepad-select"
                      value={primaryGamepad?.index ?? ""}
                      onChange={(e) => setSelectedPadIndex(Number(e.target.value))}
                      className="h-8 max-w-[160px] cursor-pointer rounded-lg border border-white/15 bg-black/70 px-2 text-xs text-white outline-none transition-colors hover:border-brand/60 focus:border-brand"
                    >
                      {device.gamepads.map((pad) => (
                        <option key={pad.index} value={pad.index} className="bg-[#10131a]">
                          #{pad.index + 1} · {pad.displayName ?? formatCleanGamepadName(pad.id)}
                        </option>
                      ))}
                    </select>
                  )}

                  <label className="flex items-center gap-1.5 text-xs text-white/55">
                    <span className="hidden sm:inline">Rótulos</span>
                    <select
                      aria-label="Estilo dos rótulos do controle físico"
                      data-testid="label-style-select"
                      value={profilesState.labelStyle}
                      onChange={(e) => applyLabelStyle(e.target.value as GamepadLabelStyle)}
                      className="h-8 cursor-pointer rounded-lg border border-white/15 bg-black/70 px-2 text-xs text-white outline-none transition-colors hover:border-brand/60 focus:border-brand"
                    >
                      {LABEL_STYLE_OPTIONS.map((opt) => {
                        const suffix =
                          opt.id === "auto" && primaryGamepad
                            ? ` (${detectedPadFamily === "playstation" ? "PS" : detectedPadFamily === "nintendo" ? "Nintendo" : "Xbox"})`
                            : "";
                        return (
                          <option key={opt.id} value={opt.id} className="bg-[#10131a]">
                            {opt.label}
                            {suffix}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <span className="whitespace-nowrap text-xs tabular-nums text-white/55">
                    {filteredSlots.length} {filteredSlots.length === 1 ? "comando" : "comandos"}
                  </span>
                </div>
              </div>

              {/* Subtle global notice when viewing Atalhos */}
              {slotFilter === "system" && (
                <div
                  data-testid="global-shortcuts-notice"
                  className="shrink-0 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-white/75"
                >
                  Atalhos globais compartilhados em todos os 57 consoles. Qualquer botão do controle
                  físico ou tecla pode ser usado.
                </div>
              )}

              {/* Fixed Table Header */}
              <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_clamp(88px,9vw,168px)_clamp(100px,10.5vw,188px)] items-center gap-[clamp(6px,min(0.8vw,1.2vh),16px)] border-b border-white/10 px-[clamp(12px,min(1.2vw,1.8vh),24px)] py-[clamp(6px,min(0.6vw,0.9vh),12px)] text-[clamp(10px,min(0.75vw,1.1vh),15px)] font-semibold uppercase tracking-wider text-white/50">
                <span>Comando</span>
                <span className="text-center">Teclado</span>
                <span className="text-center">Controle</span>
              </div>

              {/* Internal Scrollable Rows */}
              <div
                data-testid="controls-list-scroll"
                className="min-h-0 flex-1 divide-y divide-white/[0.06] overflow-y-auto px-[clamp(8px,min(0.8vw,1.2vh),18px)] py-1.5"
              >
                {filteredSlots.map((item) => {
                  const isRowSelected = selectedControlId === item.id;
                  const isRowHovered = hoveredControlId === item.id;
                  const isRowPressed = pressedControlIds.includes(item.id);
                  const isRowHighlighted = isRowPressed || isRowHovered || isRowSelected;
                  const capturingKb =
                    capturing?.controlId === item.id && capturing.inputType === "keyboard";
                  const capturingPad =
                    capturing?.controlId === item.id && capturing.inputType === "gamepad";

                  return (
                    <div
                      key={item.id}
                      data-testid={`control-row-${item.id}`}
                      data-highlighted={isRowHighlighted ? "true" : "false"}
                      onMouseEnter={() => setHoveredControlId(item.id)}
                      onMouseLeave={() =>
                        setHoveredControlId((prev) => (prev === item.id ? null : prev))
                      }
                      className={cn(
                        "grid grid-cols-[minmax(0,1fr)_clamp(88px,9vw,168px)_clamp(100px,10.5vw,188px)] items-center gap-[clamp(6px,min(0.8vw,1.2vh),16px)] rounded-lg px-[clamp(6px,min(0.6vw,0.9vh),14px)] py-[clamp(6px,min(0.6vw,0.9vh),14px)] text-[clamp(12px,min(0.95vw,1.4vh),19px)] transition-colors",
                        isRowPressed
                          ? "bg-brand/25"
                          : isRowHovered
                            ? "bg-brand/15 ring-1 ring-brand/45"
                            : isRowSelected
                              ? "bg-white/10"
                              : "hover:bg-white/[0.04]",
                      )}
                    >
                      <div className="min-w-0 pr-1">
                        <p className="truncate font-medium text-white">
                          {item.label}
                          {item.isCustomized && (
                            <span className="ml-1.5 text-xs font-semibold text-brand">*</span>
                          )}
                        </p>
                      </div>

                      <button
                        type="button"
                        data-testid={`bind-kb-${item.id}`}
                        onClick={() => {
                          setSelectedControlId(item.id);
                          setCapturing({ controlId: item.id, inputType: "keyboard" });
                        }}
                        className={cn(
                          "h-[clamp(32px,min(2.6vw,3.8vh),48px)] w-full cursor-pointer truncate whitespace-nowrap rounded-lg border px-2 font-mono text-[clamp(11px,min(0.82vw,1.2vh),16px)] font-medium tabular-nums transition-colors",
                          capturingKb
                            ? "animate-pulse border-brand bg-brand/25 text-white"
                            : item.keyboard
                              ? "border-white/15 bg-black/65 text-white hover:border-brand/70"
                              : "border-dashed border-white/20 text-white/45 hover:border-brand/60 hover:text-white/80",
                        )}
                      >
                        {capturingKb ? "Tecla…" : formatKeyboardCodeLabel(item.keyboard)}
                      </button>

                      <button
                        type="button"
                        data-testid={`bind-pad-${item.id}`}
                        onClick={() => {
                          setSelectedControlId(item.id);
                          setCapturing({ controlId: item.id, inputType: "gamepad" });
                        }}
                        className={cn(
                          "h-[clamp(32px,min(2.6vw,3.8vh),48px)] w-full cursor-pointer truncate whitespace-nowrap rounded-lg border px-2 font-display text-[clamp(11px,min(0.82vw,1.2vh),16px)] font-semibold tabular-nums transition-colors",
                          capturingPad
                            ? "animate-pulse border-brand bg-brand/25 text-white"
                            : item.gamepad
                              ? "border-white/15 bg-black/65 text-white hover:border-brand/70"
                              : "border-dashed border-white/20 text-white/45 hover:border-brand/60 hover:text-white/80",
                        )}
                      >
                        {capturingPad
                          ? "Botão…"
                          : formatGamepadInputLabel(
                              item.gamepad,
                              profilesState.labelStyle,
                              primaryGamepad?.id,
                            )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Safe In-UI Confirmation Modal for Restaurar padrão */}
      {resetConfirmOpen && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="reset-confirm-title"
          data-testid="reset-confirm-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#11141c] p-6 text-white shadow-2xl">
            <h3 id="reset-confirm-title" className="font-display text-lg font-bold tracking-wide">
              {slotFilter === "system"
                ? "Restaurar atalhos globais?"
                : `Restaurar controles de ${activeSystem.name}?`}
            </h3>
            <p className="mt-2 text-sm text-white/70">
              {slotFilter === "system"
                ? "Os 5 atalhos globais (Pausar, Salvar, Carregar, Turbo e Sair) voltarão para a configuração padrão."
                : `Todos os botões remapeados para ${activeSystem.name} no teclado e no controle voltarão ao padrão.`}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetConfirmOpen(false)}
                className="h-9 rounded-xl px-4 text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                data-testid="confirm-reset-btn"
                onClick={applyConfirmedReset}
                className="h-9 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-500"
              >
                Confirmar restauração
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) {
    if (!open) return null;
    return (
      <div
        data-gamepad-capture-active={capturing || wizard || resetConfirmOpen ? "true" : undefined}
        className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {workspaceBody}
      </div>
    );
  }

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && (capturing || wizard || resetConfirmOpen)) {
          setCapturing(null);
          setWizard(null);
          setResetConfirmOpen(false);
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/90" />
        <DialogPrimitive.Content
          style={effectiveStyle}
          data-testid="controller-config-modal"
          data-gamepad-capture-active={capturing || wizard || resetConfirmOpen ? "true" : undefined}
          onEscapeKeyDown={(e) => {
            if (resetConfirmOpen) {
              e.preventDefault();
              setResetConfirmOpen(false);
              return;
            }
            if (capturing || wizard) {
              e.preventDefault();
              setCapturing(null);
              setWizard(null);
              return;
            }
            if (searchDropdownOpen) {
              e.preventDefault();
              setSearchDropdownOpen(false);
            }
          }}
          className="fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-[#08090c] text-white outline-none"
        >
          {/* Subtle active console ambient glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 68% 54% at 28% 50%, color-mix(in oklab, var(--brand) 16%, transparent), transparent 72%)",
            }}
          />

          <DialogPrimitive.Title className="sr-only">Controles</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Configure botões de cada console no teclado e no controle físico e personalize atalhos
            globais do player.
          </DialogPrimitive.Description>

          {workspaceBody}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
