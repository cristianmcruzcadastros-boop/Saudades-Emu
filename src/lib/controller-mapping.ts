import { SYSTEMS } from "@/data/systems";
import {
  GAMEPAD_INPUT_TOKEN_REGEX,
  GENERIC_CALIBRATION_STEPS,
  decodePovHatAxis,
  detectUniversalGamepadBrand,
  formatUniversalGamepadToken,
  loadGenericGamepadCalibrations,
  mergeGenericGamepadCalibrations,
  normalizeGenericGamepadCalibrations,
  pollFirstUniversalGamepadInput,
  saveGenericGamepadCalibrations,
  type GamepadBaselineSnapshot,
  type GenericGamepadCalibration,
  type UniversalGamepadInputCode,
} from "@/lib/gamepad-universal";

export type GamepadLabelStyle = "auto" | "xbox" | "playstation" | "nintendo";
export type ResolvedGamepadLabelStyle = "xbox" | "playstation" | "nintendo";

/**
 * Canonical control slots supported across all 57 consoles + system shortcuts.
 */
export type ConsoleControlId =
  | "up"
  | "down"
  | "left"
  | "right"
  | "a"
  | "b"
  | "c"
  | "x"
  | "y"
  | "z"
  | "l"
  | "r"
  | "l2"
  | "r2"
  | "l3"
  | "r3"
  | "start"
  | "select"
  | "c_up"
  | "c_down"
  | "c_left"
  | "c_right"
  | "ls_up"
  | "ls_down"
  | "ls_left"
  | "ls_right"
  | "rs_up"
  | "rs_down"
  | "rs_left"
  | "rs_right"
  | "sys_pause"
  | "sys_save_state"
  | "sys_load_state"
  | "sys_fast_forward"
  | "sys_exit";

/**
 * Universal Gamepad input token (`btn:0`..`btn:N`, `axis:0-`..`axis:N+`, `hat:9:up|down|left|right`).
 */
export type GamepadInputCode = UniversalGamepadInputCode;

export interface ControlBindingPair {
  keyboard: string | null;
  gamepad: GamepadInputCode | null;
}

export interface ConsoleControlSlot {
  id: ConsoleControlId;
  label: string;
  category: "direction" | "action" | "shoulder" | "meta" | "system";
  defaultKeyboard: string | null;
  defaultGamepad: GamepadInputCode | null;
}

export interface ResolvedConsoleControlSlot extends ConsoleControlSlot {
  keyboard: string | null;
  gamepad: GamepadInputCode | null;
  isCustomized: boolean;
}

export interface SystemControllerOverride {
  bindings: Partial<Record<ConsoleControlId, Partial<ControlBindingPair>>>;
  updatedAt: string;
}

export type SystemShortcutControlId =
  "sys_pause" | "sys_save_state" | "sys_load_state" | "sys_fast_forward" | "sys_exit";

export interface GlobalTurboShortcut {
  keyboard?: string | null;
  gamepad?: GamepadInputCode | null;
  updatedAt: string;
}

export interface ControllerProfilesState {
  version: 1;
  labelStyle: GamepadLabelStyle;
  perSystem: Record<string, SystemControllerOverride>;
  globalTurbo?: GlobalTurboShortcut | undefined;
  globalShortcuts?: Partial<Record<SystemShortcutControlId, GlobalTurboShortcut>> | undefined;
  genericCalibrations?: Record<string, GenericGamepadCalibration>;
}

export const CONTROLLER_PROFILES_STORAGE_KEY = "saudades-controller-profiles-v1";

export const DEFAULT_CONTROLLER_PROFILES_STATE: ControllerProfilesState = {
  version: 1,
  labelStyle: "auto",
  perSystem: {},
};

const SYSTEM_SHORTCUT_SLOTS: readonly ConsoleControlSlot[] = [
  {
    id: "sys_pause",
    label: "Menu de Pausa",
    category: "system",
    defaultKeyboard: "Escape",
    defaultGamepad: "btn:16",
  },
  {
    id: "sys_save_state",
    label: "Salvar State",
    category: "system",
    defaultKeyboard: "F5",
    defaultGamepad: null,
  },
  {
    id: "sys_load_state",
    label: "Carregar State",
    category: "system",
    defaultKeyboard: "F7",
    defaultGamepad: null,
  },
  {
    id: "sys_fast_forward",
    label: "Turbo (Fast-Forward)",
    category: "system",
    defaultKeyboard: "Space",
    defaultGamepad: null,
  },
  {
    id: "sys_exit",
    label: "Sair para o Catálogo",
    category: "system",
    defaultKeyboard: "F10",
    defaultGamepad: null,
  },
];

const DPAD_SLOTS: readonly ConsoleControlSlot[] = [
  {
    id: "up",
    label: "Direcional Cima",
    category: "direction",
    defaultKeyboard: "ArrowUp",
    defaultGamepad: "btn:12",
  },
  {
    id: "down",
    label: "Direcional Baixo",
    category: "direction",
    defaultKeyboard: "ArrowDown",
    defaultGamepad: "btn:13",
  },
  {
    id: "left",
    label: "Direcional Esquerda",
    category: "direction",
    defaultKeyboard: "ArrowLeft",
    defaultGamepad: "btn:14",
  },
  {
    id: "right",
    label: "Direcional Direita",
    category: "direction",
    defaultKeyboard: "ArrowRight",
    defaultGamepad: "btn:15",
  },
];

const LEFT_STICK_SLOTS: readonly ConsoleControlSlot[] = [
  {
    id: "ls_up",
    label: "Analógico Esq. ↑",
    category: "direction",
    defaultKeyboard: "KeyW",
    defaultGamepad: "axis:1-",
  },
  {
    id: "ls_down",
    label: "Analógico Esq. ↓",
    category: "direction",
    defaultKeyboard: "KeyS",
    defaultGamepad: "axis:1+",
  },
  {
    id: "ls_left",
    label: "Analógico Esq. ←",
    category: "direction",
    defaultKeyboard: "KeyA",
    defaultGamepad: "axis:0-",
  },
  {
    id: "ls_right",
    label: "Analógico Esq. →",
    category: "direction",
    defaultKeyboard: "KeyD",
    defaultGamepad: "axis:0+",
  },
];

const RIGHT_STICK_SLOTS: readonly ConsoleControlSlot[] = [
  {
    id: "rs_up",
    label: "Analógico Dir. ↑",
    category: "direction",
    defaultKeyboard: "KeyI",
    defaultGamepad: "axis:3-",
  },
  {
    id: "rs_down",
    label: "Analógico Dir. ↓",
    category: "direction",
    defaultKeyboard: "KeyK",
    defaultGamepad: "axis:3+",
  },
  {
    id: "rs_left",
    label: "Analógico Dir. ←",
    category: "direction",
    defaultKeyboard: "KeyJ",
    defaultGamepad: "axis:2-",
  },
  {
    id: "rs_right",
    label: "Analógico Dir. →",
    category: "direction",
    defaultKeyboard: "KeyL",
    defaultGamepad: "axis:2+",
  },
];

function slot(
  id: ConsoleControlId,
  label: string,
  category: ConsoleControlSlot["category"],
  defaultKeyboard: string | null,
  defaultGamepad: GamepadInputCode | null,
): ConsoleControlSlot {
  return { id, label, category, defaultKeyboard, defaultGamepad };
}

type FamilyTemplateId =
  | "atari-1btn"
  | "retro-2btn"
  | "vectrex"
  | "cdi"
  | "nes"
  | "snes"
  | "megadrive-6"
  | "jaguar"
  | "saturn"
  | "3do"
  | "n64"
  | "playstation"
  | "gamecube"
  | "dreamcast"
  | "xbox"
  | "wii"
  | "wiiu"
  | "switch"
  | "arcade"
  | "gb"
  | "virtualboy"
  | "wonderswan"
  | "gba"
  | "ds"
  | "psp"
  | "vita";

const SYSTEM_FAMILY_MAP: Record<string, FamilyTemplateId> = {
  // Retro 1-button / early keypad classics
  channelf: "atari-1btn",
  atari2600: "atari-1btn",
  odyssey2: "atari-1btn",
  intellivision: "retro-2btn",
  colecovision: "retro-2btn",
  vectrex: "vectrex",
  atari5200: "retro-2btn",
  atari7800: "retro-2btn",
  cdi: "cdi",

  // 8-bit / 2-button pads
  nes: "nes",
  sg1000: "retro-2btn",
  scv: "retro-2btn",
  mastersystem: "retro-2btn",
  pcengine: "nes",
  pcecd: "nes",

  // 16-bit / Sega / SNK / 32-bit pads
  snes: "snes",
  megadrive: "megadrive-6",
  segacd: "megadrive-6",
  sega32x: "megadrive-6",
  saturn: "saturn",
  "3do": "3do",
  jaguar: "jaguar",
  jaguarcd: "jaguar",

  // 3D consoles
  n64: "n64",
  ps1: "playstation",
  ps2: "playstation",
  ps3: "playstation",
  ps4: "playstation",
  dreamcast: "dreamcast",
  gamecube: "gamecube",
  xbox: "xbox",
  "xbox-360": "xbox",
  wii: "wii",
  wiiu: "wiiu",
  switch: "switch",

  // Arcade & Neo Geo
  arcade: "arcade",
  "neogeo-aes": "arcade",
  neogeocd: "arcade",

  // Handhelds
  gameandwatch: "gb",
  gamepocket: "gb",
  gb: "gb",
  gbc: "gb",
  lynx: "gb",
  gamegear: "gb",
  supervision: "gb",
  virtualboy: "virtualboy",
  ngp: "gb",
  ngpc: "gb",
  wonderswan: "wonderswan",
  wsc: "wonderswan",
  pokemini: "gb",
  ngage: "gb",
  gba: "gba",
  nds: "ds",
  "3ds": "ds",
  psp: "psp",
  psvita: "vita",
};

function buildFamilySlots(family: FamilyTemplateId, systemId: string): ConsoleControlSlot[] {
  switch (family) {
    case "atari-1btn":
      return [
        ...DPAD_SLOTS,
        slot(
          "a",
          systemId === "odyssey2" ? "Botão Action" : "Botão Fogo",
          "action",
          "KeyZ",
          "btn:0",
        ),
        slot("start", "Start / Reset", "meta", "Enter", "btn:9"),
        slot("select", "Select / Game", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "retro-2btn": {
      const labelA =
        systemId === "mastersystem"
          ? "Botão 1 (Start)"
          : systemId === "sg1000"
            ? "Botão 1"
            : systemId === "atari5200" || systemId === "atari7800"
              ? "Botão Fogo 1"
              : systemId === "intellivision"
                ? "Ação Lateral Esq."
                : systemId === "colecovision"
                  ? "Botão Esquerdo"
                  : "Botão A / Esq.";
      const labelB =
        systemId === "mastersystem" || systemId === "sg1000"
          ? "Botão 2"
          : systemId === "atari5200" || systemId === "atari7800"
            ? "Botão Fogo 2"
            : systemId === "intellivision"
              ? "Ação Lateral Dir."
              : systemId === "colecovision"
                ? "Botão Direito"
                : "Botão B / Dir.";
      const labelStart =
        systemId === "intellivision"
          ? "Tecla Enter"
          : systemId === "colecovision"
            ? "Tecla #"
            : systemId === "atari5200"
              ? "Start"
              : "Pause / Start";
      const labelSelect =
        systemId === "intellivision"
          ? "Tecla Clear"
          : systemId === "colecovision"
            ? "Tecla *"
            : systemId === "atari5200"
              ? "Pause"
              : "Select";

      return [
        ...DPAD_SLOTS,
        slot("a", labelA, "action", "KeyZ", "btn:2"),
        slot("b", labelB, "action", "KeyX", "btn:0"),
        slot("start", labelStart, "meta", "Enter", "btn:9"),
        slot("select", labelSelect, "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];
    }

    case "vectrex":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão 1", "action", "KeyZ", "btn:0"),
        slot("b", "Botão 2", "action", "KeyX", "btn:1"),
        slot("x", "Botão 3", "action", "KeyA", "btn:2"),
        slot("y", "Botão 4", "action", "KeyS", "btn:3"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "cdi":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão 1 / A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão 2 / B", "action", "KeyX", "btn:1"),
        slot("x", "Botão 3 / C", "action", "KeyA", "btn:2"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "nes":
      return [
        ...DPAD_SLOTS,
        slot("b", systemId.startsWith("pce") ? "Botão II" : "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", systemId.startsWith("pce") ? "Botão I" : "Botão A", "action", "KeyX", "btn:1"),
        slot("start", systemId.startsWith("pce") ? "Run" : "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "snes":
      return [
        ...DPAD_SLOTS,
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("y", "Botão Y", "action", "KeyA", "btn:2"),
        slot("x", "Botão X", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "megadrive-6":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyA", "btn:2"),
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("c", "Botão C", "action", "KeyX", "btn:1"),
        slot("x", "Botão X", "action", "KeyQ", "btn:3"),
        slot("y", "Botão Y", "action", "KeyS", "btn:4"),
        slot("z", "Botão Z", "action", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Mode", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "jaguar":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:1"),
        slot("c", "Botão C", "action", "KeyC", "btn:2"),
        slot("start", "Pause", "meta", "Enter", "btn:9"),
        slot("select", "Option", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "saturn":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyA", "btn:2"),
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("c", "Botão C", "action", "KeyX", "btn:1"),
        slot("x", "Botão X", "action", "KeyQ", "btn:3"),
        slot("y", "Botão Y", "action", "KeyS", "btn:6"),
        slot("z", "Botão Z", "action", "KeyE", "btn:7"),
        slot("l", "Gatilho L", "shoulder", "Digit1", "btn:4"),
        slot("r", "Gatilho R", "shoulder", "Digit2", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "3do":
      return [
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:1"),
        slot("c", "Botão C", "action", "KeyC", "btn:2"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Play / Pause", "meta", "Enter", "btn:9"),
        slot("select", "Stop", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "n64":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:2"),
        slot("z", "Gatilho Z", "shoulder", "KeyC", "btn:6"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("c_up", "Botão C-↑", "action", "KeyI", "axis:3-"),
        slot("c_down", "Botão C-↓", "action", "KeyK", "axis:3+"),
        slot("c_left", "Botão C-←", "action", "KeyJ", "axis:2-"),
        slot("c_right", "Botão C-→", "action", "KeyL", "axis:2+"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "playstation":
      return [
        ...DPAD_SLOTS,
        ...LEFT_STICK_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("a", "Botão ✕ (Cruz)", "action", "KeyZ", "btn:0"),
        slot("b", "Botão ○ (Bolinha)", "action", "KeyX", "btn:1"),
        slot("x", "Botão □ (Quadrado)", "action", "KeyA", "btn:2"),
        slot("y", "Botão △ (Triângulo)", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L1", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R1", "shoulder", "KeyE", "btn:5"),
        slot("l2", "Gatilho L2", "shoulder", "Digit1", "btn:6"),
        slot("r2", "Gatilho R2", "shoulder", "Digit2", "btn:7"),
        slot("l3", "Clique L3", "shoulder", "KeyC", "btn:10"),
        slot("r3", "Clique R3", "shoulder", "KeyV", "btn:11"),
        slot("start", systemId === "ps4" ? "Options" : "Start", "meta", "Enter", "btn:9"),
        slot("select", systemId === "ps4" ? "Share" : "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "gamecube":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:2"),
        slot("x", "Botão X", "action", "KeyS", "btn:1"),
        slot("y", "Botão Y", "action", "KeyA", "btn:3"),
        slot("z", "Botão Z", "shoulder", "KeyR", "btn:5"),
        slot("l", "Gatilho L", "shoulder", "KeyQ", "btn:6"),
        slot("r", "Gatilho R", "shoulder", "KeyE", "btn:7"),
        slot("start", "Start / Pause", "meta", "Enter", "btn:9"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "dreamcast":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:1"),
        slot("x", "Botão X", "action", "KeyA", "btn:2"),
        slot("y", "Botão Y", "action", "KeyS", "btn:3"),
        slot("l", "Gatilho L", "shoulder", "KeyQ", "btn:6"),
        slot("r", "Gatilho R", "shoulder", "KeyE", "btn:7"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "xbox":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("a", "Botão A", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B", "action", "KeyX", "btn:1"),
        slot("x", "Botão X", "action", "KeyA", "btn:2"),
        slot("y", "Botão Y", "action", "KeyS", "btn:3"),
        slot(
          "l",
          systemId === "xbox" ? "Botão Branco (LB)" : "Ombro LB",
          "shoulder",
          "KeyQ",
          "btn:4",
        ),
        slot(
          "r",
          systemId === "xbox" ? "Botão Preto (RB)" : "Ombro RB",
          "shoulder",
          "KeyE",
          "btn:5",
        ),
        slot("l2", "Gatilho LT", "shoulder", "Digit1", "btn:6"),
        slot("r2", "Gatilho RT", "shoulder", "Digit2", "btn:7"),
        slot("l3", "Clique LS", "shoulder", "KeyC", "btn:10"),
        slot("r3", "Clique RS", "shoulder", "KeyV", "btn:11"),
        slot("start", "Start / Menu", "meta", "Enter", "btn:9"),
        slot("select", "Back / View", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "wii":
      return [
        ...LEFT_STICK_SLOTS.map((s) => ({
          ...s,
          label: s.label.replace("Analógico Esq.", "Nunchuk"),
        })),
        ...DPAD_SLOTS,
        slot("a", "Botão A (Wiimote)", "action", "KeyZ", "btn:0"),
        slot("b", "Botão B (Gatilho)", "action", "KeyX", "btn:1"),
        slot("x", "Botão 1 (Wiimote)", "action", "KeyA", "btn:2"),
        slot("y", "Botão 2 (Wiimote)", "action", "KeyS", "btn:3"),
        slot("l", "Nunchuk C", "shoulder", "KeyQ", "btn:4"),
        slot("l2", "Nunchuk Z", "shoulder", "Digit1", "btn:6"),
        slot("start", "Botão +", "meta", "Enter", "btn:9"),
        slot("select", "Botão −", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "wiiu":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("y", "Botão Y", "action", "KeyA", "btn:2"),
        slot("x", "Botão X", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("l2", "Gatilho ZL", "shoulder", "Digit1", "btn:6"),
        slot("r2", "Gatilho ZR", "shoulder", "Digit2", "btn:7"),
        slot("l3", "Clique L3", "shoulder", "KeyC", "btn:10"),
        slot("r3", "Clique R3", "shoulder", "KeyV", "btn:11"),
        slot("start", "Botão + (Start)", "meta", "Enter", "btn:9"),
        slot("select", "Botão − (Select)", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "switch":
      return [
        ...LEFT_STICK_SLOTS,
        ...DPAD_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("y", "Botão Y", "action", "KeyA", "btn:2"),
        slot("x", "Botão X", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("l2", "Gatilho ZL", "shoulder", "Digit1", "btn:6"),
        slot("r2", "Gatilho ZR", "shoulder", "Digit2", "btn:7"),
        slot("l3", "Clique LSB", "shoulder", "KeyC", "btn:10"),
        slot("r3", "Clique RSB", "shoulder", "KeyV", "btn:11"),
        slot("start", "Botão +", "meta", "Enter", "btn:9"),
        slot("select", "Botão −", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "arcade":
      return [
        ...DPAD_SLOTS,
        slot(
          "a",
          systemId.startsWith("neogeo") ? "Botão A" : "Botão 1 (Soco Fraco)",
          "action",
          "KeyZ",
          "btn:2",
        ),
        slot(
          "b",
          systemId.startsWith("neogeo") ? "Botão B" : "Botão 2 (Soco Médio)",
          "action",
          "KeyX",
          "btn:3",
        ),
        slot(
          "c",
          systemId.startsWith("neogeo") ? "Botão C" : "Botão 3 (Soco Forte)",
          "action",
          "KeyC",
          "btn:5",
        ),
        slot(
          "x",
          systemId.startsWith("neogeo") ? "Botão D" : "Botão 4 (Chute Fraco)",
          "action",
          "KeyA",
          "btn:0",
        ),
        ...(systemId.startsWith("neogeo")
          ? []
          : [
              slot("y", "Botão 5 (Chute Médio)", "action", "KeyS", "btn:1"),
              slot("z", "Botão 6 (Chute Forte)", "action", "KeyD", "btn:7"),
              slot("l2", "Botão 7", "action", "KeyQ", "btn:4"),
              slot("r2", "Botão 8", "action", "KeyE", "btn:6"),
            ]),
        slot("start", "1P Start", "meta", "Enter", "btn:9"),
        slot("select", "Ficha (Coin)", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "gb":
      return [
        ...DPAD_SLOTS,
        slot(
          "b",
          systemId === "gamegear" || systemId === "lynx"
            ? "Botão 1 / B"
            : systemId === "gamepocket"
              ? "Botão 1 (Sup. Esq.)"
              : systemId === "gameandwatch"
                ? "Game B"
                : "Botão B",
          "action",
          "KeyZ",
          "btn:0",
        ),
        slot(
          "a",
          systemId === "gamegear" || systemId === "lynx"
            ? "Botão 2 / A"
            : systemId === "gamepocket"
              ? "Botão 2 (Sup. Dir.)"
              : systemId === "gameandwatch"
                ? "Game A"
                : "Botão A",
          "action",
          "KeyX",
          "btn:1",
        ),
        ...(systemId === "gamepocket"
          ? [
              slot("y", "Botão 3 (Inf. Esq.)", "action", "KeyA", "btn:2"),
              slot("x", "Botão 4 (Inf. Dir.)", "action", "KeyS", "btn:3"),
            ]
          : []),
        ...(systemId === "pokemini" ? [slot("c", "Botão C", "shoulder", "KeyE", "btn:5")] : []),
        slot(
          "start",
          systemId === "ngp" || systemId === "ngpc"
            ? "Option"
            : systemId === "gameandwatch"
              ? "Time"
              : systemId === "lynx"
                ? "Pause"
                : "Start",
          "meta",
          "Enter",
          "btn:9",
        ),
        slot(
          "select",
          systemId === "gamegear" || systemId === "lynx" ? "Option" : "Select",
          "meta",
          "ShiftRight",
          "btn:8",
        ),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "virtualboy":
      return [
        ...DPAD_SLOTS.map((s) => ({
          ...s,
          label: s.label.replace("Direcional", "Direcional Esq."),
        })),
        ...RIGHT_STICK_SLOTS.map((s) => ({
          ...s,
          label: s.label.replace("Analógico Dir.", "Direcional Dir."),
        })),
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("l", "Gatilho L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Gatilho R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "wonderswan":
      return [
        slot("up", "Botão X1 (Cima)", "direction", "ArrowUp", "btn:12"),
        slot("down", "Botão X3 (Baixo)", "direction", "ArrowDown", "btn:13"),
        slot("left", "Botão X4 (Esquerda)", "direction", "ArrowLeft", "btn:14"),
        slot("right", "Botão X2 (Direita)", "direction", "ArrowRight", "btn:15"),
        slot("rs_up", "Botão Y1 (Cima)", "direction", "KeyI", "axis:3-"),
        slot("rs_down", "Botão Y3 (Baixo)", "direction", "KeyK", "axis:3+"),
        slot("rs_left", "Botão Y4 (Esquerda)", "direction", "KeyJ", "axis:2-"),
        slot("rs_right", "Botão Y2 (Direita)", "direction", "KeyL", "axis:2+"),
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "gba":
      return [
        ...DPAD_SLOTS,
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "ds":
      return [
        ...DPAD_SLOTS,
        ...(systemId === "3ds"
          ? LEFT_STICK_SLOTS.map((s) => ({
              ...s,
              label: s.label.replace("Analógico Esq.", "Circle Pad"),
            }))
          : []),
        slot("b", "Botão B", "action", "KeyZ", "btn:0"),
        slot("a", "Botão A", "action", "KeyX", "btn:1"),
        slot("y", "Botão Y", "action", "KeyA", "btn:2"),
        slot("x", "Botão X", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        ...(systemId === "3ds"
          ? [
              slot("l2", "Gatilho ZL", "shoulder", "Digit1", "btn:6"),
              slot("r2", "Gatilho ZR", "shoulder", "Digit2", "btn:7"),
            ]
          : []),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "psp":
      return [
        ...DPAD_SLOTS,
        ...LEFT_STICK_SLOTS,
        slot("a", "Botão ✕", "action", "KeyZ", "btn:0"),
        slot("b", "Botão ○", "action", "KeyX", "btn:1"),
        slot("x", "Botão □", "action", "KeyA", "btn:2"),
        slot("y", "Botão △", "action", "KeyS", "btn:3"),
        slot("l", "Gatilho L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Gatilho R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];

    case "vita":
      return [
        ...DPAD_SLOTS,
        ...LEFT_STICK_SLOTS,
        ...RIGHT_STICK_SLOTS,
        slot("a", "Botão ✕", "action", "KeyZ", "btn:0"),
        slot("b", "Botão ○", "action", "KeyX", "btn:1"),
        slot("x", "Botão □", "action", "KeyA", "btn:2"),
        slot("y", "Botão △", "action", "KeyS", "btn:3"),
        slot("l", "Ombro L", "shoulder", "KeyQ", "btn:4"),
        slot("r", "Ombro R", "shoulder", "KeyE", "btn:5"),
        slot("start", "Start", "meta", "Enter", "btn:9"),
        slot("select", "Select", "meta", "ShiftRight", "btn:8"),
        ...SYSTEM_SHORTCUT_SLOTS,
      ];
  }
}

const DEFAULT_SLOTS_CACHE = new Map<string, readonly ConsoleControlSlot[]>();

export function getDefaultSystemControlSlots(systemId: string): readonly ConsoleControlSlot[] {
  const cached = DEFAULT_SLOTS_CACHE.get(systemId);
  if (cached) return cached;
  const family = SYSTEM_FAMILY_MAP[systemId] ?? "snes";
  const built = buildFamilySlots(family, systemId);
  DEFAULT_SLOTS_CACHE.set(systemId, built);
  return built;
}

export function getRegisteredControllerSystemIds(): string[] {
  return SYSTEMS.map((s) => s.id);
}

export function hasSmartControllerProfile(systemId: string): boolean {
  return Boolean(SYSTEM_FAMILY_MAP[systemId]);
}

export const DEFAULT_TURBO_KEYBOARD_CODE = "Space";

export const SYSTEM_SHORTCUT_CONTROL_IDS: readonly SystemShortcutControlId[] = [
  "sys_pause",
  "sys_save_state",
  "sys_load_state",
  "sys_fast_forward",
  "sys_exit",
];

export function isSystemShortcutControlId(
  controlId: ConsoleControlId,
): controlId is SystemShortcutControlId {
  return (SYSTEM_SHORTCUT_CONTROL_IDS as readonly string[]).includes(controlId);
}

export function getDefaultSystemShortcutBinding(
  controlId: SystemShortcutControlId,
): ControlBindingPair {
  const def = SYSTEM_SHORTCUT_SLOTS.find((s) => s.id === controlId);
  return {
    keyboard: def?.defaultKeyboard ?? null,
    gamepad: def?.defaultGamepad ?? null,
  };
}

export function isReservedGamepadInputForTurbo(
  _token: GamepadInputCode | null | undefined,
): boolean {
  return false;
}

export function resolveGlobalShortcut(
  state: ControllerProfilesState,
  controlId: SystemShortcutControlId,
): ControlBindingPair {
  const def = getDefaultSystemShortcutBinding(controlId);
  const gShort = state.globalShortcuts?.[controlId];
  const gTurbo = controlId === "sys_fast_forward" ? state.globalTurbo : undefined;

  const keyboard =
    gShort && "keyboard" in gShort
      ? (gShort.keyboard ?? null)
      : gTurbo && "keyboard" in gTurbo
        ? (gTurbo.keyboard ?? null)
        : def.keyboard;

  const gamepad =
    gShort && "gamepad" in gShort
      ? (gShort.gamepad ?? null)
      : gTurbo && "gamepad" in gTurbo
        ? (gTurbo.gamepad ?? null)
        : def.gamepad;

  return { keyboard, gamepad };
}

export function resolveGlobalTurboShortcut(state: ControllerProfilesState): ControlBindingPair {
  return resolveGlobalShortcut(state, "sys_fast_forward");
}

export function resolveSystemControllerSlots(
  systemId: string,
  state: ControllerProfilesState,
): ResolvedConsoleControlSlot[] {
  const defaults = getDefaultSystemControlSlots(systemId);
  const override = state.perSystem[systemId]?.bindings;
  return defaults.map((slotDef) => {
    const custom = override?.[slotDef.id];
    const hasCustomKb = custom !== undefined && "keyboard" in custom;
    const hasCustomPad = custom !== undefined && "gamepad" in custom;
    const globalFallback = isSystemShortcutControlId(slotDef.id)
      ? resolveGlobalShortcut(state, slotDef.id)
      : null;

    const keyboard = hasCustomKb
      ? (custom.keyboard ?? null)
      : globalFallback
        ? globalFallback.keyboard
        : slotDef.defaultKeyboard;

    const gamepad = hasCustomPad
      ? (custom.gamepad ?? null)
      : globalFallback
        ? globalFallback.gamepad
        : slotDef.defaultGamepad;

    const isCustomized = keyboard !== slotDef.defaultKeyboard || gamepad !== slotDef.defaultGamepad;
    return {
      ...slotDef,
      keyboard,
      gamepad,
      isCustomized,
    };
  });
}

export function isSystemProfileCustomized(
  systemId: string,
  state: ControllerProfilesState,
): boolean {
  return resolveSystemControllerSlots(systemId, state).some((s) => s.isCustomized);
}

export function isAnyGlobalShortcutCustomized(state: ControllerProfilesState): boolean {
  for (const id of SYSTEM_SHORTCUT_CONTROL_IDS) {
    const resolved = resolveGlobalShortcut(state, id);
    const def = getDefaultSystemShortcutBinding(id);
    if (resolved.keyboard !== def.keyboard || resolved.gamepad !== def.gamepad) {
      return true;
    }
  }
  return false;
}

export function updateGlobalShortcutBinding(
  state: ControllerProfilesState,
  controlId: SystemShortcutControlId,
  patch: Partial<ControlBindingPair>,
): ControllerProfilesState {
  const current = resolveGlobalShortcut(state, controlId);
  const def = getDefaultSystemShortcutBinding(controlId);
  const nextKeyboard = "keyboard" in patch ? (patch.keyboard ?? null) : current.keyboard;
  const nextGamepad = "gamepad" in patch ? (patch.gamepad ?? null) : current.gamepad;
  const nowIso = new Date().toISOString();

  // Clear per-system overrides for this global shortcut so the new shared binding applies everywhere.
  const nextPerSystem: Record<string, SystemControllerOverride> = {};
  for (const [sysId, entry] of Object.entries(state.perSystem)) {
    if (!entry.bindings[controlId]) {
      nextPerSystem[sysId] = entry;
      continue;
    }
    const restBindings = { ...entry.bindings };
    delete restBindings[controlId];
    if (Object.keys(restBindings).length > 0) {
      nextPerSystem[sysId] = { bindings: restBindings, updatedAt: entry.updatedAt };
    }
  }

  const nextGlobalShortcuts = { ...(state.globalShortcuts ?? {}) };
  const isDefault = nextKeyboard === def.keyboard && nextGamepad === def.gamepad;
  if (isDefault) {
    delete nextGlobalShortcuts[controlId];
  } else {
    nextGlobalShortcuts[controlId] = {
      keyboard: nextKeyboard,
      gamepad: nextGamepad,
      updatedAt: nowIso,
    };
  }

  const nextState: ControllerProfilesState = {
    ...state,
    perSystem: nextPerSystem,
  };

  if (Object.keys(nextGlobalShortcuts).length > 0) {
    nextState.globalShortcuts = nextGlobalShortcuts;
  } else {
    delete nextState.globalShortcuts;
  }

  if (controlId === "sys_fast_forward") {
    if (isDefault) {
      delete nextState.globalTurbo;
    } else {
      nextState.globalTurbo = {
        keyboard: nextKeyboard,
        gamepad: nextGamepad,
        updatedAt: nowIso,
      };
    }
  }

  return nextState;
}

export function resetGlobalShortcuts(state: ControllerProfilesState): ControllerProfilesState {
  const nextPerSystem: Record<string, SystemControllerOverride> = {};
  for (const [sysId, entry] of Object.entries(state.perSystem)) {
    const restBindings = { ...entry.bindings };
    for (const scId of SYSTEM_SHORTCUT_CONTROL_IDS) {
      delete restBindings[scId];
    }
    if (Object.keys(restBindings).length > 0) {
      nextPerSystem[sysId] = { bindings: restBindings, updatedAt: entry.updatedAt };
    }
  }
  const rest: ControllerProfilesState = {
    ...state,
    perSystem: nextPerSystem,
  };
  delete rest.globalTurbo;
  delete rest.globalShortcuts;
  return rest;
}

export function updateGlobalTurboBinding(
  state: ControllerProfilesState,
  patch: Partial<ControlBindingPair>,
): ControllerProfilesState {
  return updateGlobalShortcutBinding(state, "sys_fast_forward", patch);
}

export function resetGlobalTurboBinding(state: ControllerProfilesState): ControllerProfilesState {
  return updateGlobalShortcutBinding(state, "sys_fast_forward", {
    keyboard: DEFAULT_TURBO_KEYBOARD_CODE,
    gamepad: null,
  });
}

export function updateSystemControlBinding(
  state: ControllerProfilesState,
  systemId: string,
  controlId: ConsoleControlId,
  patch: Partial<ControlBindingPair>,
): ControllerProfilesState {
  const prevOverride = state.perSystem[systemId];
  const prevPair = prevOverride?.bindings[controlId] ?? {};
  const nextPair: Partial<ControlBindingPair> = { ...prevPair, ...patch };
  const defaults = getDefaultSystemControlSlots(systemId).find((s) => s.id === controlId);
  const globalFallback = isSystemShortcutControlId(controlId)
    ? resolveGlobalShortcut(state, controlId)
    : null;
  const baseKb = globalFallback ? globalFallback.keyboard : (defaults?.defaultKeyboard ?? null);
  const basePad = globalFallback ? globalFallback.gamepad : (defaults?.defaultGamepad ?? null);

  const nextBindings = { ...(prevOverride?.bindings ?? {}) };
  const resolvedKb = "keyboard" in nextPair ? (nextPair.keyboard ?? null) : baseKb;
  const resolvedPad = "gamepad" in nextPair ? (nextPair.gamepad ?? null) : basePad;

  if (defaults && resolvedKb === baseKb && resolvedPad === basePad) {
    delete nextBindings[controlId];
  } else {
    nextBindings[controlId] = nextPair;
  }

  const nextPerSystem = { ...state.perSystem };
  if (Object.keys(nextBindings).length === 0) {
    delete nextPerSystem[systemId];
  } else {
    nextPerSystem[systemId] = {
      bindings: nextBindings,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...state,
    perSystem: nextPerSystem,
  };
}

export function resetSystemControllerProfile(
  state: ControllerProfilesState,
  systemId: string,
): ControllerProfilesState {
  if (!state.perSystem[systemId]) return state;
  const nextPer = { ...state.perSystem };
  delete nextPer[systemId];
  return {
    ...state,
    perSystem: nextPer,
  };
}

export function copySystemControllerProfile(
  state: ControllerProfilesState,
  fromSystemId: string,
  toSystemId: string,
): ControllerProfilesState {
  if (!fromSystemId || !toSystemId || fromSystemId === toSystemId) return state;
  const sourceSlots = resolveSystemControllerSlots(fromSystemId, state);
  const targetDefaults = getDefaultSystemControlSlots(toSystemId);
  const sourceById = new Map(sourceSlots.map((s) => [s.id, s]));

  let next = resetSystemControllerProfile(state, toSystemId);
  for (const targetSlot of targetDefaults) {
    if (isSystemShortcutControlId(targetSlot.id)) continue;
    const src = sourceById.get(targetSlot.id);
    if (!src) continue;
    next = updateSystemControlBinding(next, toSystemId, targetSlot.id, {
      keyboard: src.keyboard,
      gamepad: src.gamepad,
    });
  }
  return next;
}

export function setGamepadLabelStyle(
  state: ControllerProfilesState,
  labelStyle: GamepadLabelStyle,
): ControllerProfilesState {
  return { ...state, labelStyle };
}

export function upsertGenericGamepadCalibrationInState(
  state: ControllerProfilesState,
  calibration: GenericGamepadCalibration,
): ControllerProfilesState {
  const nextCalibrations = {
    ...(state.genericCalibrations ?? {}),
    [calibration.gamepadId]: calibration,
  };
  saveGenericGamepadCalibrations(nextCalibrations);
  return {
    ...state,
    genericCalibrations: nextCalibrations,
  };
}

export function removeGenericGamepadCalibrationFromState(
  state: ControllerProfilesState,
  gamepadId: string,
): ControllerProfilesState {
  if (!state.genericCalibrations?.[gamepadId]) return state;
  const nextCalibrations = { ...state.genericCalibrations };
  delete nextCalibrations[gamepadId];
  saveGenericGamepadCalibrations(nextCalibrations);
  if (Object.keys(nextCalibrations).length === 0) {
    const rest = { ...state };
    delete rest.genericCalibrations;
    return rest;
  }
  return {
    ...state,
    genericCalibrations: nextCalibrations,
  };
}

export function detectGamepadLabelStyle(gamepadId?: string | null): ResolvedGamepadLabelStyle {
  const brand = detectUniversalGamepadBrand(gamepadId);
  if (brand === "playstation") return "playstation";
  if (brand === "nintendo") return "nintendo";
  return "xbox";
}

export function resolveEffectiveLabelStyle(
  preference: GamepadLabelStyle,
  connectedGamepadId?: string | null,
): ResolvedGamepadLabelStyle {
  if (preference !== "auto") return preference;
  return detectGamepadLabelStyle(connectedGamepadId);
}

const KEY_CODE_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: "Espaço",
  Enter: "Enter",
  Escape: "Esc",
  Backspace: "Backspace",
  Tab: "Tab",
  ShiftLeft: "L-Shift",
  ShiftRight: "R-Shift",
  ControlLeft: "L-Ctrl",
  ControlRight: "R-Ctrl",
  AltLeft: "L-Alt",
  AltRight: "R-Alt",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  Minus: "-",
  Equal: "=",
};

export function normalizeCapturedKeyboardCode(event: Pick<KeyboardEvent, "code" | "key">): string {
  const code = typeof event.code === "string" ? event.code.trim() : "";
  if (code) return code;
  const key = typeof event.key === "string" ? event.key : "";
  if (!key) return "";
  if (key === " ") return "Space";
  if (key.length === 1 && /^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (key.length === 1 && /^[0-9]$/.test(key)) return `Digit${key}`;
  return key;
}

export function formatKeyboardCodeLabel(code: string | null | undefined): string {
  if (!code) return "Não definido";
  if (KEY_CODE_LABELS[code]) return KEY_CODE_LABELS[code];
  if (code.startsWith("Key") && code.length === 4) return code.slice(3).toUpperCase();
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
  if (code.startsWith("Numpad")) return `Num ${code.slice(6)}`;
  return code;
}

export function formatGamepadInputLabel(
  input: GamepadInputCode | null | undefined,
  style: GamepadLabelStyle,
  connectedGamepadId?: string | null,
): string {
  if (!input) return "Não definido";
  const resolved = resolveEffectiveLabelStyle(style, connectedGamepadId);

  if (input.startsWith("hat:") || input.startsWith("axis:")) {
    return formatUniversalGamepadToken(input);
  }

  const btnIdx = Number(input.slice(4));
  if (btnIdx === 12) return "D-Pad ↑";
  if (btnIdx === 13) return "D-Pad ↓";
  if (btnIdx === 14) return "D-Pad ←";
  if (btnIdx === 15) return "D-Pad →";
  if (btnIdx === 10) return "L3";
  if (btnIdx === 11) return "R3";

  if (resolved === "playstation") {
    const psMap: Record<number, string> = {
      0: "✕",
      1: "○",
      2: "□",
      3: "△",
      4: "L1",
      5: "R1",
      6: "L2",
      7: "R2",
      8: "Select / Share",
      9: "Start / Options",
      16: "PS",
    };
    return psMap[btnIdx] ?? `Btn ${btnIdx}`;
  }

  if (resolved === "nintendo") {
    const ninMap: Record<number, string> = {
      0: "B",
      1: "A",
      2: "Y",
      3: "X",
      4: "L",
      5: "R",
      6: "ZL",
      7: "ZR",
      8: "− (Select)",
      9: "+ (Start)",
      16: "Home",
    };
    return ninMap[btnIdx] ?? `Btn ${btnIdx}`;
  }

  const xboxMap: Record<number, string> = {
    0: "A",
    1: "B",
    2: "X",
    3: "Y",
    4: "LB",
    5: "RB",
    6: "LT",
    7: "RT",
    8: "Back / View",
    9: "Start / Menu",
    16: "Guide",
  };
  return xboxMap[btnIdx] ?? `Btn ${btnIdx}`;
}

export function isGamepadCodePressed(
  code: GamepadInputCode | null,
  pressedButtons: readonly number[],
  axes: readonly number[],
  threshold = 0.45,
  activeUniversalTokens?: readonly GamepadInputCode[],
): boolean {
  if (!code) return false;
  if (activeUniversalTokens && activeUniversalTokens.includes(code)) {
    return true;
  }
  if (code.startsWith("btn:")) {
    const idx = Number(code.slice(4));
    return pressedButtons.includes(idx);
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(code);
  if (hatMatch) {
    const axIdx = Number(hatMatch[1]);
    const dir = hatMatch[2] as "up" | "down" | "left" | "right";
    const value = axes[axIdx];
    if (value === undefined) return false;
    return decodePovHatAxis(value)[dir];
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(code);
  if (!axisMatch) return false;
  const axisIdx = Number(axisMatch[1]);
  const dir = axisMatch[2];
  const value = axes[axisIdx] ?? 0;
  return dir === "-" ? value < -threshold : value > threshold;
}

export function isKeyboardCodePressed(
  code: string | null,
  pressedKeys: readonly string[],
): boolean {
  if (!code || pressedKeys.length === 0) return false;
  const formatted = formatKeyboardCodeLabel(code).toLowerCase();
  return pressedKeys.some((k) => {
    const low = k.toLowerCase();
    return (
      low === code.toLowerCase() ||
      low === formatted ||
      (code.startsWith("Key") && low === code.slice(3).toLowerCase()) ||
      (code.startsWith("Digit") && low === code.slice(5).toLowerCase()) ||
      ((code === "ShiftLeft" || code === "ShiftRight") && low === "shift") ||
      ((code === "ControlLeft" || code === "ControlRight") && low === "control") ||
      ((code === "AltLeft" || code === "AltRight") && low === "alt")
    );
  });
}

export function pollFirstPressedGamepadInput(
  gamepads: readonly (Gamepad | null | undefined)[],
  axisThreshold = 0.55,
  options?: {
    targetPadIndex?: number | null;
    baselines?: Map<number, GamepadBaselineSnapshot>;
  },
): GamepadInputCode | null {
  const found = pollFirstUniversalGamepadInput(gamepads, {
    targetPadIndex: options?.targetPadIndex,
    baselines: options?.baselines,
    axisThreshold,
  });
  return found?.input ?? null;
}

export function normalizeControllerProfilesState(raw: unknown): ControllerProfilesState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_CONTROLLER_PROFILES_STATE;
  }
  const obj = raw as Partial<ControllerProfilesState>;
  const labelStyle: GamepadLabelStyle =
    obj.labelStyle === "auto" ||
    obj.labelStyle === "xbox" ||
    obj.labelStyle === "playstation" ||
    obj.labelStyle === "nintendo"
      ? obj.labelStyle
      : "auto";

  const perSystem: Record<string, SystemControllerOverride> = {};
  if (obj.perSystem && typeof obj.perSystem === "object" && !Array.isArray(obj.perSystem)) {
    for (const [sysId, entry] of Object.entries(obj.perSystem)) {
      if (!entry || typeof entry !== "object" || !entry.bindings) continue;
      const sanitizedBindings: Partial<Record<ConsoleControlId, Partial<ControlBindingPair>>> = {};
      for (const [ctrlId, pair] of Object.entries(entry.bindings)) {
        if (!pair || typeof pair !== "object") continue;
        const cleanPair: Partial<ControlBindingPair> = {};
        if ("keyboard" in pair) {
          cleanPair.keyboard = typeof pair.keyboard === "string" ? pair.keyboard : null;
        }
        if ("gamepad" in pair) {
          const parsedPad =
            typeof pair.gamepad === "string" && GAMEPAD_INPUT_TOKEN_REGEX.test(pair.gamepad)
              ? (pair.gamepad as GamepadInputCode)
              : null;
          cleanPair.gamepad = parsedPad;
        }
        if (Object.keys(cleanPair).length > 0) {
          sanitizedBindings[ctrlId as ConsoleControlId] = cleanPair;
        }
      }
      if (Object.keys(sanitizedBindings).length > 0) {
        perSystem[sysId] = {
          bindings: sanitizedBindings,
          updatedAt:
            typeof entry.updatedAt === "string" ? entry.updatedAt : new Date().toISOString(),
        };
      }
    }
  }

  let globalTurbo: GlobalTurboShortcut | undefined;
  if (obj.globalTurbo && typeof obj.globalTurbo === "object" && !Array.isArray(obj.globalTurbo)) {
    const rawGlobal = obj.globalTurbo as Partial<GlobalTurboShortcut>;
    const cleanKb =
      "keyboard" in rawGlobal
        ? typeof rawGlobal.keyboard === "string"
          ? rawGlobal.keyboard
          : null
        : DEFAULT_TURBO_KEYBOARD_CODE;
    const cleanPad =
      "gamepad" in rawGlobal &&
      typeof rawGlobal.gamepad === "string" &&
      GAMEPAD_INPUT_TOKEN_REGEX.test(rawGlobal.gamepad)
        ? (rawGlobal.gamepad as GamepadInputCode)
        : null;
    if (cleanKb !== DEFAULT_TURBO_KEYBOARD_CODE || cleanPad !== null) {
      globalTurbo = {
        keyboard: cleanKb,
        gamepad: cleanPad,
        updatedAt:
          typeof rawGlobal.updatedAt === "string" ? rawGlobal.updatedAt : new Date().toISOString(),
      };
    }
  }

  const globalShortcuts: Partial<Record<SystemShortcutControlId, GlobalTurboShortcut>> = {};
  if (
    obj.globalShortcuts &&
    typeof obj.globalShortcuts === "object" &&
    !Array.isArray(obj.globalShortcuts)
  ) {
    for (const scId of SYSTEM_SHORTCUT_CONTROL_IDS) {
      const rawEntry = obj.globalShortcuts[scId];
      if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
      const def = getDefaultSystemShortcutBinding(scId);
      const cleanKb =
        "keyboard" in rawEntry
          ? typeof rawEntry.keyboard === "string"
            ? rawEntry.keyboard
            : null
          : def.keyboard;
      const cleanPad =
        "gamepad" in rawEntry
          ? typeof rawEntry.gamepad === "string" && GAMEPAD_INPUT_TOKEN_REGEX.test(rawEntry.gamepad)
            ? (rawEntry.gamepad as GamepadInputCode)
            : null
          : def.gamepad;
      if (cleanKb !== def.keyboard || cleanPad !== def.gamepad) {
        globalShortcuts[scId] = {
          keyboard: cleanKb,
          gamepad: cleanPad,
          updatedAt:
            typeof rawEntry.updatedAt === "string" ? rawEntry.updatedAt : new Date().toISOString(),
        };
      }
    }
  }
  if (globalTurbo && !globalShortcuts.sys_fast_forward) {
    globalShortcuts.sys_fast_forward = globalTurbo;
  } else if (!globalTurbo && globalShortcuts.sys_fast_forward) {
    globalTurbo = globalShortcuts.sys_fast_forward;
  }

  const normalizedCalibrations = normalizeGenericGamepadCalibrations(obj.genericCalibrations);

  return {
    version: 1,
    labelStyle,
    perSystem,
    ...(globalTurbo ? { globalTurbo } : {}),
    ...(Object.keys(globalShortcuts).length > 0 ? { globalShortcuts } : {}),
    ...(Object.keys(normalizedCalibrations).length > 0
      ? { genericCalibrations: normalizedCalibrations }
      : {}),
  };
}

export function mergeControllerProfilesStates(
  local: ControllerProfilesState,
  cloud: ControllerProfilesState | null | undefined,
): ControllerProfilesState {
  if (!cloud) return local;
  const mergedPerSystem: Record<string, SystemControllerOverride> = { ...local.perSystem };
  for (const [sysId, cloudEntry] of Object.entries(cloud.perSystem)) {
    const localEntry = mergedPerSystem[sysId];
    if (!localEntry) {
      mergedPerSystem[sysId] = cloudEntry;
      continue;
    }
    const localTs = Date.parse(localEntry.updatedAt) || 0;
    const cloudTs = Date.parse(cloudEntry.updatedAt) || 0;
    if (cloudTs > localTs) {
      mergedPerSystem[sysId] = cloudEntry;
    }
  }
  let mergedGlobalTurbo = local.globalTurbo;
  if (cloud.globalTurbo) {
    if (!mergedGlobalTurbo) {
      mergedGlobalTurbo = cloud.globalTurbo;
    } else {
      const localGtTs = Date.parse(mergedGlobalTurbo.updatedAt) || 0;
      const cloudGtTs = Date.parse(cloud.globalTurbo.updatedAt) || 0;
      if (cloudGtTs > localGtTs) {
        mergedGlobalTurbo = cloud.globalTurbo;
      }
    }
  }
  const mergedGlobalShortcuts: Partial<Record<SystemShortcutControlId, GlobalTurboShortcut>> = {
    ...(local.globalShortcuts ?? {}),
  };
  if (cloud.globalShortcuts) {
    for (const scId of SYSTEM_SHORTCUT_CONTROL_IDS) {
      const cloudSc = cloud.globalShortcuts[scId];
      if (!cloudSc) continue;
      const localSc = mergedGlobalShortcuts[scId];
      if (!localSc) {
        mergedGlobalShortcuts[scId] = cloudSc;
      } else {
        const lTs = Date.parse(localSc.updatedAt) || 0;
        const cTs = Date.parse(cloudSc.updatedAt) || 0;
        if (cTs > lTs) {
          mergedGlobalShortcuts[scId] = cloudSc;
        }
      }
    }
  }
  if (mergedGlobalTurbo && !mergedGlobalShortcuts.sys_fast_forward) {
    mergedGlobalShortcuts.sys_fast_forward = mergedGlobalTurbo;
  } else if (mergedGlobalShortcuts.sys_fast_forward) {
    const scTs = Date.parse(mergedGlobalShortcuts.sys_fast_forward.updatedAt) || 0;
    const gtTs = mergedGlobalTurbo ? Date.parse(mergedGlobalTurbo.updatedAt) || 0 : 0;
    if (!mergedGlobalTurbo || scTs >= gtTs) {
      mergedGlobalTurbo = mergedGlobalShortcuts.sys_fast_forward;
    }
  }

  const mergedCalibrations = mergeGenericGamepadCalibrations(
    local.genericCalibrations,
    cloud.genericCalibrations,
  );
  if (Object.keys(mergedCalibrations).length > 0) {
    saveGenericGamepadCalibrations(mergedCalibrations);
  }
  return {
    version: 1,
    labelStyle: local.labelStyle !== "auto" ? local.labelStyle : cloud.labelStyle,
    perSystem: mergedPerSystem,
    ...(mergedGlobalTurbo ? { globalTurbo: mergedGlobalTurbo } : {}),
    ...(Object.keys(mergedGlobalShortcuts).length > 0
      ? { globalShortcuts: mergedGlobalShortcuts }
      : {}),
    ...(Object.keys(mergedCalibrations).length > 0
      ? { genericCalibrations: mergedCalibrations }
      : {}),
  };
}

export function loadControllerProfilesState(): ControllerProfilesState {
  if (typeof window === "undefined") return DEFAULT_CONTROLLER_PROFILES_STATE;
  try {
    const raw = window.localStorage.getItem(CONTROLLER_PROFILES_STORAGE_KEY);
    const base = raw
      ? normalizeControllerProfilesState(JSON.parse(raw))
      : DEFAULT_CONTROLLER_PROFILES_STATE;
    const standaloneCalibrations = loadGenericGamepadCalibrations();
    const mergedCalibrations = mergeGenericGamepadCalibrations(
      base.genericCalibrations,
      standaloneCalibrations,
    );
    if (Object.keys(mergedCalibrations).length === 0) return base;
    return {
      ...base,
      genericCalibrations: mergedCalibrations,
    };
  } catch {
    return DEFAULT_CONTROLLER_PROFILES_STATE;
  }
}

export function saveControllerProfilesState(state: ControllerProfilesState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CONTROLLER_PROFILES_STORAGE_KEY, JSON.stringify(state));
    if (state.genericCalibrations && Object.keys(state.genericCalibrations).length > 0) {
      saveGenericGamepadCalibrations(state.genericCalibrations);
    }
  } catch {
    // Ignore storage quota issues.
  }
}

export interface EmulatorJsControlBinding {
  value?: string;
  value2?: string;
}

export type EmulatorJsDefaultControlsMap = {
  0: Record<string, EmulatorJsControlBinding>;
  1: Record<string, EmulatorJsControlBinding>;
  2: Record<string, EmulatorJsControlBinding>;
  3: Record<string, EmulatorJsControlBinding>;
};

export function resolveActiveGenericCalibration(
  state: ControllerProfilesState | undefined | null,
  connectedGamepadId?: string | null,
): GenericGamepadCalibration | undefined {
  if (!state?.genericCalibrations || !connectedGamepadId) return undefined;
  return state.genericCalibrations[connectedGamepadId];
}

export function resolveCalibratedGamepadToken(
  token: GamepadInputCode | null,
  calibration?: GenericGamepadCalibration | null,
): GamepadInputCode | null {
  if (!token || !calibration) return token;
  for (const step of GENERIC_CALIBRATION_STEPS) {
    if (step.canonicalToken === token) {
      const bound = calibration.bindings[step.id];
      if (bound) return bound;
    }
  }
  return token;
}

export function resolveSystemControllerSlotsWithCalibration(
  systemId: string,
  state: ControllerProfilesState | undefined | null,
  connectedGamepadId?: string | null,
): ResolvedConsoleControlSlot[] {
  const safeState = state ?? DEFAULT_CONTROLLER_PROFILES_STATE;
  const calibration = resolveActiveGenericCalibration(safeState, connectedGamepadId);
  return resolveSystemControllerSlots(systemId, safeState).map((slotItem) => ({
    ...slotItem,
    gamepad: resolveCalibratedGamepadToken(slotItem.gamepad, calibration),
  }));
}

export function formatKeyboardCodeForEmulatorJs(
  code: string | null | undefined,
): string | undefined {
  if (!code) return undefined;
  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toLowerCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return code.slice(5);
  }
  switch (code) {
    case "ArrowUp":
      return "up arrow";
    case "ArrowDown":
      return "down arrow";
    case "ArrowLeft":
      return "left arrow";
    case "ArrowRight":
      return "right arrow";
    case "Space":
      return "space";
    case "Enter":
    case "NumpadEnter":
      return "enter";
    case "Escape":
      return "escape";
    case "Backspace":
      return "backspace";
    case "Tab":
      return "tab";
    case "ShiftLeft":
    case "ShiftRight":
      return "shift";
    case "ControlLeft":
    case "ControlRight":
      return "ctrl";
    case "AltLeft":
    case "AltRight":
      return "alt";
    case "CapsLock":
      return "caps lock";
    case "Pause":
      return "pause/break";
    case "PageUp":
      return "page up";
    case "PageDown":
      return "page down";
    case "MetaLeft":
      return "left window key";
    case "MetaRight":
      return "right window key";
    case "ContextMenu":
      return "select key";
    case "NumLock":
      return "num lock";
    case "ScrollLock":
      return "scroll lock";
    case "NumpadMultiply":
      return "multiply";
    case "NumpadAdd":
      return "add";
    case "NumpadSubtract":
      return "subtract";
    case "NumpadDecimal":
      return "decimal point";
    case "NumpadDivide":
      return "divide";
    case "Semicolon":
      return "semi-colon";
    case "Equal":
      return "equal sign";
    case "Comma":
      return "comma";
    case "Minus":
      return "dash";
    case "Period":
      return "period";
    case "Slash":
      return "forward slash";
    case "Backquote":
      return "grave accent";
    case "BracketLeft":
      return "open bracket";
    case "Backslash":
      return "backslash";
    case "BracketRight":
      return "close bracket";
    case "Quote":
      return "single quote";
    default:
      if (/^Numpad[0-9]$/.test(code)) {
        return `numpad ${code.slice(6)}`;
      }
      return code.toLowerCase();
  }
}

export function formatGamepadCodeForEmulatorJs(
  token: GamepadInputCode | null | undefined,
): string | undefined {
  if (!token) return undefined;
  if (token === "btn:12") return "DPAD_UP";
  if (token === "btn:13") return "DPAD_DOWN";
  if (token === "btn:14") return "DPAD_LEFT";
  if (token === "btn:15") return "DPAD_RIGHT";
  if (token.startsWith("btn:")) {
    const idx = Number(token.slice(4));
    switch (idx) {
      case 0:
        return "BUTTON_1";
      case 1:
        return "BUTTON_2";
      case 2:
        return "BUTTON_3";
      case 3:
        return "BUTTON_4";
      case 4:
        return "LEFT_TOP_SHOULDER";
      case 5:
        return "RIGHT_TOP_SHOULDER";
      case 6:
        return "LEFT_BOTTOM_SHOULDER";
      case 7:
        return "RIGHT_BOTTOM_SHOULDER";
      case 8:
        return "SELECT";
      case 9:
        return "START";
      case 10:
        return "LEFT_STICK";
      case 11:
        return "RIGHT_STICK";
      default:
        return Number.isInteger(idx) && idx >= 0 ? `BUTTON_${idx + 1}` : `BUTTON_${token.slice(4)}`;
    }
  }
  const hatMatch = /^hat:(\d+):(up|down|left|right)$/.exec(token);
  if (hatMatch) {
    return `HAT_${hatMatch[1]}_${hatMatch[2]!.toUpperCase()}`;
  }
  const axisMatch = /^axis:(\d+)([+-])$/.exec(token);
  if (axisMatch) {
    const idx = Number(axisMatch[1]);
    const sign = `${axisMatch[2]}1`;
    if (idx === 0) return `LEFT_STICK_X:${sign}`;
    if (idx === 1) return `LEFT_STICK_Y:${sign}`;
    if (idx === 2) return `RIGHT_STICK_X:${sign}`;
    if (idx === 3) return `RIGHT_STICK_Y:${sign}`;
    return `AXIS_${idx}:${sign}`;
  }
  return undefined;
}

const EJS_INDEX_MAPPING: { ejsIndex: string; candidates: readonly ConsoleControlId[] }[] = [
  { ejsIndex: "0", candidates: ["b"] },
  { ejsIndex: "1", candidates: ["y"] },
  { ejsIndex: "2", candidates: ["select"] },
  { ejsIndex: "3", candidates: ["start"] },
  { ejsIndex: "4", candidates: ["up"] },
  { ejsIndex: "5", candidates: ["down"] },
  { ejsIndex: "6", candidates: ["left"] },
  { ejsIndex: "7", candidates: ["right"] },
  { ejsIndex: "8", candidates: ["a"] },
  { ejsIndex: "9", candidates: ["x"] },
  { ejsIndex: "10", candidates: ["l", "c"] },
  { ejsIndex: "11", candidates: ["r", "z"] },
  { ejsIndex: "12", candidates: ["l2"] },
  { ejsIndex: "13", candidates: ["r2"] },
  { ejsIndex: "14", candidates: ["l3"] },
  { ejsIndex: "15", candidates: ["r3"] },
  { ejsIndex: "16", candidates: ["rs_right", "c_right"] },
  { ejsIndex: "17", candidates: ["rs_left", "c_left"] },
  { ejsIndex: "18", candidates: ["rs_down", "c_down"] },
  { ejsIndex: "19", candidates: ["rs_up", "c_up"] },
  { ejsIndex: "20", candidates: ["ls_right"] },
  { ejsIndex: "21", candidates: ["ls_left"] },
  { ejsIndex: "22", candidates: ["ls_down"] },
  { ejsIndex: "23", candidates: ["ls_up"] },
  { ejsIndex: "24", candidates: ["sys_save_state"] },
  { ejsIndex: "25", candidates: ["sys_load_state"] },
];

/**
 * Translates SAUDADES per-console control profile + optional generic gamepad calibration
 * into EmulatorJS's native `EJS_defaultControls` object for Player 1.
 */
export function buildEmulatorJsDefaultControls(
  systemId: string,
  state: ControllerProfilesState | undefined | null,
  connectedGamepadId?: string | null,
): EmulatorJsDefaultControlsMap {
  const slots = resolveSystemControllerSlotsWithCalibration(systemId, state, connectedGamepadId);
  const byId = new Map<ConsoleControlId, ResolvedConsoleControlSlot>(slots.map((s) => [s.id, s]));

  const player0: Record<string, EmulatorJsControlBinding> = {};
  for (const mapping of EJS_INDEX_MAPPING) {
    let matched: ResolvedConsoleControlSlot | undefined;
    for (const candidate of mapping.candidates) {
      matched = byId.get(candidate);
      if (matched) break;
    }
    if (!matched) continue;
    const kb = formatKeyboardCodeForEmulatorJs(matched.keyboard);
    const pad = formatGamepadCodeForEmulatorJs(matched.gamepad);
    if (!kb && !pad) continue;
    const entry: EmulatorJsControlBinding = {};
    if (kb) entry.value = kb;
    if (pad) entry.value2 = pad;
    player0[mapping.ejsIndex] = entry;
  }

  return { 0: player0, 1: {}, 2: {}, 3: {} };
}

/**
 * Builds EmulatorJS `EJS_defaultControls` aligned with the Virtual Standard Gamepad Shim:
 * keyboard bindings stay custom per console, while gamepad bindings target each slot's
 * canonical W3C standard button/axis (which the iframe shim drives from calibrated/remapped inputs).
 */
export function buildEmulatorJsVirtualPadControls(
  systemId: string,
  state: ControllerProfilesState | undefined | null,
): EmulatorJsDefaultControlsMap {
  const slots = resolveSystemControllerSlots(systemId, state ?? DEFAULT_CONTROLLER_PROFILES_STATE);
  const byId = new Map<ConsoleControlId, ResolvedConsoleControlSlot>(slots.map((s) => [s.id, s]));

  const player0: Record<string, EmulatorJsControlBinding> = {};
  for (const mapping of EJS_INDEX_MAPPING) {
    let matched: ResolvedConsoleControlSlot | undefined;
    for (const candidate of mapping.candidates) {
      matched = byId.get(candidate);
      if (matched) break;
    }
    if (!matched) continue;
    const kb = formatKeyboardCodeForEmulatorJs(matched.keyboard);
    const pad = matched.gamepad
      ? formatGamepadCodeForEmulatorJs(matched.defaultGamepad)
      : undefined;
    if (!kb && !pad) continue;
    const entry: EmulatorJsControlBinding = {};
    if (kb) entry.value = kb;
    if (pad) entry.value2 = pad;
    player0[mapping.ejsIndex] = entry;
  }

  return { 0: player0, 1: {}, 2: {}, 3: {} };
}

export interface SerializedControllerProfilePayload {
  systemId: string;
  labelStyle: GamepadLabelStyle;
  bindings: Record<string, { keyboard: string | null; gamepad: GamepadInputCode | null }>;
  genericCalibration?: GenericGamepadCalibration | undefined;
}

export function serializeSystemControllerPayload(
  systemId: string,
  state: ControllerProfilesState | undefined | null,
  connectedGamepadId?: string | null,
): SerializedControllerProfilePayload {
  const safeState = state ?? DEFAULT_CONTROLLER_PROFILES_STATE;
  const calibration = resolveActiveGenericCalibration(safeState, connectedGamepadId);
  const slots = resolveSystemControllerSlotsWithCalibration(
    systemId,
    safeState,
    connectedGamepadId,
  );
  const bindings: Record<string, { keyboard: string | null; gamepad: GamepadInputCode | null }> =
    {};
  for (const slotItem of slots) {
    bindings[slotItem.id] = {
      keyboard: slotItem.keyboard,
      gamepad: slotItem.gamepad,
    };
  }
  return {
    systemId,
    labelStyle: safeState.labelStyle,
    bindings,
    ...(calibration ? { genericCalibration: calibration } : {}),
  };
}
