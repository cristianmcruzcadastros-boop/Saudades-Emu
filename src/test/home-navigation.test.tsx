import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMainCarouselItems } from "@/data/systems";
import { computeConsoleCarouselLayout, computeHalfTrackSidePadding } from "@/lib/carousel-layout";

const { mockNavigate, mockSetLastSystemId, mockRecordVisitedSystem } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSetLastSystemId: vi.fn(),
  mockRecordVisitedSystem: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
    useSearch: () => ({}),
    useParams: () => ({}),
  }),
  useNavigate: () => mockNavigate,
  Link: ({
    to,
    children,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/library", () => ({
  useLibrary: () => ({
    games: [],
    ready: true,
    libraryMode: "user",
    isDemoActive: false,
    hasUserBackup: false,
    enterDemoMode: vi.fn(),
    exitDemoMode: vi.fn(() => null),
    startEmpty: vi.fn(),
    lastSystemId: undefined,
    setLastSystemId: mockSetLastSystemId,
  }),
}));

vi.mock("@/lib/preferences", () => ({
  usePreferences: () => ({
    settings: {
      unifiedBackground: false,
      confirmExit: false,
      animations: true,
    },
    favoriteSystemIds: [],
    recentSystemIds: [],
    setSystemLists: vi.fn(),
    isFavoriteSystem: () => false,
    toggleFavoriteSystem: vi.fn(() => true),
    recordVisitedSystem: mockRecordVisitedSystem,
  }),
}));

vi.mock("@/lib/cloud-sync", () => ({
  useOptionalCloudSync: () => null,
  useCloudSync: () => ({
    activeConflict: null,
    connectGoogle: vi.fn(async () => false),
  }),
}));

vi.mock("@/hooks/use-controls", () => ({
  useControls: () => undefined,
  useInputDevice: () => ({
    inputMode: "keyboard",
    gamepads: [],
    pressedButtons: [],
    pressedKeys: [],
    axes: [0, 0],
  }),
}));

vi.mock("@/components/nexo/TopMenuBar", () => ({
  TOP_MENU_ITEMS: [{ id: "search", label: "Pesquisar" }],
  TopMenuBar: ({ onBack, backLabel }: { onBack?: () => void; backLabel?: string }) => (
    <header data-testid="top-menu">
      {onBack && (
        <button type="button" onClick={onBack} aria-label={backLabel ?? "Voltar"}>
          Voltar
        </button>
      )}
    </header>
  ),
}));

vi.mock("@/components/nexo/HomeModals", () => ({
  HomeModals: () => null,
  StandbyOverlay: () => null,
}));

import { Route as IndexRoute } from "@/routes/index";

const HomePage = IndexRoute.options.component as React.ComponentType;

describe("Home 1-click entry, Voltar button, infinite loop & drag protection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows Voltar in Passo 2 (consoles) to return to categories and preserves 1-click console entry", () => {
    render(<HomePage />);

    // Step 1 (categories): no Voltar button in TopMenuBar
    expect(
      screen.queryByRole("button", { name: /Voltar para categorias/i }),
    ).not.toBeInTheDocument();

    const categoryOptions = screen.getAllByRole("option");
    expect(categoryOptions).toHaveLength(3);
    expect(categoryOptions[0]).toHaveAttribute("aria-selected", "true");
    expect(categoryOptions[1]).toHaveAttribute("aria-selected", "false");

    // 1 click on side category Portátil immediately enters Portátil console carousel
    fireEvent.click(categoryOptions[1]!);
    expect(screen.getByRole("listbox", { name: "Portátil" })).toBeInTheDocument();

    // Step 2 (consoles): Voltar button appears in top-left and returns to Step 1 in 1 click
    const topBackBtn = screen.getByRole("button", { name: /Voltar para categorias/i });
    expect(topBackBtn).toBeInTheDocument();
    fireEvent.click(topBackBtn);
    expect(screen.getByRole("listbox", { name: "Tipos de Plataforma" })).toBeInTheDocument();

    // Re-enter Portátil and verify 1-click entry on a non-centered console card
    fireEvent.click(screen.getAllByRole("option")[1]!);
    const consoleOptions = screen.getAllByRole("option");
    const nonCenteredConsole = consoleOptions.find(
      (opt) => opt.getAttribute("aria-selected") === "false",
    );
    expect(nonCenteredConsole).toBeTruthy();

    fireEvent.click(nonCenteredConsole!);
    expect(mockSetLastSystemId).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/sistema/$systemId",
        params: { systemId: expect.any(String) },
      }),
    );
  });

  it("renders continuous 3-block infinite loop, symmetrical footer with counter & enlarged HintBar, and seamless wrap", () => {
    const mesaItems = getMainCarouselItems("mesa");
    const mesaTotal = mesaItems.length;
    const firstSystem = mesaItems[0]!.system;
    const lastSystem = mesaItems[mesaTotal - 1]!.system;

    render(<HomePage />);

    // Footer uses symmetrical 3-column grid with Clock on right wing and enlarged HintBar in center (Step 1)
    const hintNav = screen.getByRole("navigation", { name: "Comandos" });
    expect(hintNav.className).toContain("clamp(");
    expect(hintNav.className).toContain("sm:rounded-full");
    const footer = hintNav.closest("footer");
    expect(footer?.className).toContain("sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
    const footerClock = footer?.querySelector("time");
    expect(footerClock).not.toBeNull();
    expect(screen.getByTestId("top-menu").querySelector("time")).toBeNull();

    // Enter Consoles (Step 2)
    fireEvent.click(screen.getAllByRole("option")[0]!);
    expect(footer?.querySelector("time")).not.toBeNull();
    expect(screen.getByTestId("top-menu").querySelector("time")).toBeNull();

    // Accessible options match the exact logical count (clones are aria-hidden)
    const canonicalOptions = screen.getAllByRole("option");
    expect(canonicalOptions).toHaveLength(mesaTotal);
    const mainHeading = screen.getByRole("heading", { level: 1, name: firstSystem.name });
    expect(mainHeading).toBeInTheDocument();
    expect(screen.queryByText(`(${firstSystem.maker})`)).not.toBeInTheDocument();

    // Counter lives in the left footer wing (never underneath the center heading)
    const counter = screen.getByTestId("carousel-counter");
    expect(counter).toHaveTextContent(`01 / ${String(mesaTotal).padStart(2, "0")}`);
    expect(footer).toContainElement(counter);

    // Clone blocks exist visually (3 * N buttons total inside listbox)
    const listbox = screen.getByRole("listbox", { name: "Consoles" });
    const allCardButtons = Array.from(listbox.querySelectorAll("button"));
    expect(allCardButtons).toHaveLength(mesaTotal * 3);

    // Strictly 7 visible cards (distance 0, ±1, ±2, ±3) with distance >= 4 hidden
    const visibleCards = allCardButtons.filter(
      (btn) => btn.getAttribute("data-visible-distance") !== "hidden",
    );
    expect(visibleCards).toHaveLength(7);
    expect(visibleCards.map((btn) => btn.getAttribute("data-visible-distance"))).toEqual([
      "3",
      "2",
      "1",
      "0",
      "1",
      "2",
      "3",
    ]);

    const hiddenCard = allCardButtons.find(
      (btn) => btn.getAttribute("data-visible-distance") === "hidden",
    );
    expect(hiddenCard).toBeDefined();
    expect(hiddenCard).toHaveStyle({ opacity: "0" });

    // Stepping backward from first wraps directly to the last console & updates footer counter
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    expect(screen.getByRole("heading", { level: 1, name: lastSystem.name })).toBeInTheDocument();
    expect(canonicalOptions[mesaTotal - 1]).toHaveAttribute("aria-selected", "true");
    expect(counter).toHaveTextContent(
      `${String(mesaTotal).padStart(2, "0")} / ${String(mesaTotal).padStart(2, "0")}`,
    );

    // Stepping forward from the last console wraps seamlessly back to first
    fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
    expect(screen.getByRole("heading", { level: 1, name: firstSystem.name })).toBeInTheDocument();
    expect(canonicalOptions[0]).toHaveAttribute("aria-selected", "true");
    expect(counter).toHaveTextContent(`01 / ${String(mesaTotal).padStart(2, "0")}`);
  });

  it("re-centers active cards with zero drift using getBoundingClientRect() across resizes", () => {
    let observerCallback: ResizeObserverCallback | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class MockResizeObserver {
        constructor(cb: ResizeObserverCallback) {
          observerCallback = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    render(<HomePage />);
    fireEvent.click(screen.getAllByRole("option")[0]!);

    const listbox = screen.getByRole("listbox", { name: "Consoles" }) as HTMLDivElement;
    const buttons = Array.from(listbox.querySelectorAll("button"));
    const mesaTotal = getMainCarouselItems("mesa").length;
    const centerSlotIndex = mesaTotal; // canonical index 0
    const trackLeft = 80;

    let currentTrackWidth = 1140;
    Object.defineProperty(listbox, "clientWidth", {
      configurable: true,
      get: () => currentTrackWidth,
    });
    Object.defineProperty(listbox, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: trackLeft, width: currentTrackWidth }),
    });
    Object.defineProperty(listbox, "scrollTo", {
      configurable: true,
      value: (opts: { left?: number }) => {
        if (typeof opts?.left === "number") {
          listbox.scrollLeft = opts.left;
        }
      },
    });

    buttons.forEach((btn, idx) => {
      const getOffsetLeft = () => {
        const l = computeConsoleCarouselLayout(currentTrackWidth);
        const pad = computeHalfTrackSidePadding(currentTrackWidth, l.cardWidth);
        return pad + idx * (l.cardWidth + l.gap);
      };
      const getWidth = () => computeConsoleCarouselLayout(currentTrackWidth).cardWidth;
      Object.defineProperty(btn, "offsetWidth", { configurable: true, get: getWidth });
      Object.defineProperty(btn, "offsetLeft", { configurable: true, get: getOffsetLeft });
      Object.defineProperty(btn, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          left: trackLeft + getOffsetLeft() - listbox.scrollLeft,
          width: getWidth(),
        }),
      });
    });

    const triggerResize = (nextWidth: number) => {
      currentTrackWidth = nextWidth;
      act(() => {
        observerCallback?.([], {} as ResizeObserver);
      });
      const activeCard = buttons[centerSlotIndex]!;
      const cardRect = activeCard.getBoundingClientRect();
      const trackRect = listbox.getBoundingClientRect();
      const cardCenter = cardRect.left + cardRect.width / 2;
      const trackCenter = trackRect.left + trackRect.width / 2;
      expect(Math.abs(cardCenter - trackCenter)).toBeLessThanOrEqual(0.5);
    };

    triggerResize(1140);
    triggerResize(1696);
    triggerResize(3616);
  });

  it("enters Arcade directly in 1 click from the category stage", () => {
    render(<HomePage />);
    const categoryOptions = screen.getAllByRole("option");

    fireEvent.click(categoryOptions[2]!);
    expect(mockSetLastSystemId).toHaveBeenCalledWith("arcade");
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/sistema/$systemId",
      params: { systemId: "arcade" },
    });
  });

  it("ignores synthetic click after dragging the carousel so dragging never opens a console accidentally", () => {
    render(<HomePage />);

    // Enter Consoles stage first (click centered Consoles option)
    fireEvent.click(screen.getAllByRole("option")[0]!);
    const consoleListbox = screen.getByRole("listbox", { name: "Consoles" });
    const stageMain = consoleListbox.closest("main")!;

    const firstOption = screen.getAllByRole("option")[0]!;
    const dispatchMousePointer = (type: string, clientX: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(ev, "pointerType", { value: "mouse" });
      fireEvent(stageMain, ev);
    };

    dispatchMousePointer("pointerdown", 300);
    dispatchMousePointer("pointermove", 250); // 50px > DRAG_THRESHOLD (28px)
    dispatchMousePointer("pointerup", 250);
    fireEvent.click(firstOption);

    // Drag stepped the carousel, and synthetic click was blocked -> zero navigation!
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
