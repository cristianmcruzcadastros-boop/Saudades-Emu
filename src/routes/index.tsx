import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { BrandBackground } from "@/components/nexo/BrandBackground";
import { Clock } from "@/components/nexo/Clock";
import { TourHelpButton, useOptionalContextualTour } from "@/components/nexo/ContextualTour";
import { DemoModeBadge } from "@/components/nexo/DemoModeBadge";
import { HeaderDriveButton } from "@/components/nexo/HeaderDriveButton";
import { HintBar } from "@/components/nexo/HintBar";
import { HomeModals, StandbyOverlay } from "@/components/nexo/HomeModals";
import { WelcomeOverlay, hasSeenWelcome, markWelcomeSeen } from "@/components/nexo/WelcomeOverlay";
import {
  isHubRouteParam,
  sanitizeHubReturnTo,
  type HubRouteParam,
  type HubScreenId,
} from "@/components/nexo/HubScreenHeader";
import { TOP_MENU_ITEMS, TopMenuBar, type TopMenuId } from "@/components/nexo/TopMenuBar";
import {
  CATEGORIES,
  CATEGORY_ORDER,
  SYSTEMS,
  getMainCarouselItems,
  getSystem,
  type BrandKey,
  type CarouselCardItem,
  type Category,
  type ConsolePalette,
  type GameSystem,
} from "@/data/systems";
import { useControls } from "@/hooks/use-controls";
import {
  buildInfiniteCarouselSlots,
  computeConsoleCarouselLayout,
  computeHalfTrackSidePadding,
  computeVisualCenteredScrollLeft,
  findCenteredCardIndex,
  formatLogicalCounter,
  getCanonicalSlotIndex,
  isOutsideCanonicalBlock,
  resolveShortestInfiniteSlot,
} from "@/lib/carousel-layout";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import {
  IS_DEMO_MODE,
  getDemoInitialFavoriteSystemIds,
  getDemoInitialRecentSystemIds,
} from "@/lib/demo-mode";
import { useLibrary } from "@/lib/library";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { hub?: HubRouteParam | undefined; returnTo?: string | undefined } => ({
    hub: isHubRouteParam(search["hub"]) ? search["hub"] : undefined,
    returnTo: sanitizeHubReturnTo(search["returnTo"]),
  }),
  head: () => ({
    meta: [
      { title: "SAUDADES — Escolha seu console" },
      {
        name: "description",
        content: `Navegue por ${SYSTEMS.length} plataformas entre Consoles, Portáteis e Arcade, do Channel F ao Nintendo Switch, em uma interface estilo TV.`,
      },
      { property: "og:title", content: "SAUDADES — Escolha seu console" },
      {
        property: "og:description",
        content: "Frontend de emulação estilo console para Consoles, Portáteis e Arcade.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

type Stage = "categories" | "consoles";
type FocusZone = "top" | "carousel";

interface CarouselDisplayItem {
  id: string;
  name: string;
  short: string;
  maker: string;
  brand: BrandKey;
  palette: ConsolePalette;
  image: string;
  background?: string | undefined;
}

const WHEEL_STEP = 55;
const DRAG_THRESHOLD = 28;
const CLICK_DRAG_THRESHOLD = 10;

function wrapIndex(i: number, length: number): number {
  return ((i % length) + length) % length;
}

function systemToDisplayItem(s: GameSystem): CarouselDisplayItem {
  return {
    id: s.id,
    name: s.name,
    short: s.short,
    maker: s.maker,
    brand: s.brand,
    palette: s.palette,
    image: s.image,
    background: s.background,
  };
}

function toDisplayItem(card: CarouselCardItem): CarouselDisplayItem {
  return systemToDisplayItem(card.system);
}

const CATEGORY_PREVIEW_IDS: Record<Category, string[]> = {
  mesa: ["nes", "atari2600", "ps2"],
  portatil: ["gb", "psp", "switch"],
  arcade: ["arcade"],
};

function findMainIndexForSystem(category: Category, system: GameSystem): number {
  const items = getMainCarouselItems(category);
  const idx = items.findIndex((item) => item.system.id === system.id);
  return Math.max(0, idx);
}

interface DragController {
  active: boolean;
  originX: number;
  startX: number;
  startScrollLeft: number;
  moved: boolean;
}

interface TrackHandleRef {
  current: {
    getTrack: () => HTMLDivElement | null;
    syncIndexFromScroll: () => number | null;
    settleScrollPosition: (behavior: ScrollBehavior) => void;
  } | null;
}

function useCategoryCenteredTrack({
  itemCount,
  activeIndex,
  onCenteredIndexChange,
  reduceMotion,
}: {
  itemCount: number;
  activeIndex: number;
  onCenteredIndexChange: (idx: number) => void;
  reduceMotion: boolean;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [sidePadding, setSidePadding] = useState(0);
  const [trackWidth, setTrackWidth] = useState(0);

  const programmaticUntilRef = useRef(0);
  const programmaticTargetLeftRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const draggingOrScrollingRef = useRef(false);
  const prevStateRef = useRef<{
    index: number;
    count: number;
    trackWidth: number;
    sidePadding: number;
  }>({
    index: activeIndex,
    count: itemCount,
    trackWidth: 0,
    sidePadding: 0,
  });

  const measureSidePadding = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const width = track.clientWidth;
    if (width <= 0) return;
    const activeCard = cardRefs.current[activeIndex];
    const next = computeHalfTrackSidePadding(width, activeCard?.offsetWidth ?? 0);
    setTrackWidth((prev) => (prev === width ? prev : width));
    setSidePadding((prev) => (prev === next ? prev : next));
  }, [activeIndex]);

  useLayoutEffect(() => {
    measureSidePadding();
  }, [measureSidePadding, itemCount]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const activeCard = cardRefs.current[activeIndex];

    const onResize = () => measureSidePadding();
    window.addEventListener("resize", onResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => measureSidePadding());
      observer.observe(track);
      if (activeCard) observer.observe(activeCard);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [activeIndex, itemCount, measureSidePadding]);

  const scrollToIndex = useCallback((idx: number, behavior: ScrollBehavior) => {
    const track = trackRef.current;
    const card = cardRefs.current[idx];
    if (!track || !card || track.clientWidth <= 0 || card.offsetWidth <= 0) return;
    const targetLeft = computeVisualCenteredScrollLeft(track, card);
    if (Math.abs(track.scrollLeft - targetLeft) < 0.5) return;
    programmaticTargetLeftRef.current = targetLeft;
    programmaticUntilRef.current = performance.now() + (behavior === "smooth" ? 650 : 100);
    if (typeof track.scrollTo === "function") {
      track.scrollTo({ left: targetLeft, behavior });
    } else {
      track.scrollLeft = targetLeft;
    }
  }, []);

  useLayoutEffect(() => {
    const prev = prevStateRef.current;
    const countChanged = prev.count !== itemCount;
    const indexChanged = prev.index !== activeIndex;
    const geometryChanged = prev.trackWidth !== trackWidth || prev.sidePadding !== sidePadding;
    prevStateRef.current = { index: activeIndex, count: itemCount, trackWidth, sidePadding };

    if (draggingOrScrollingRef.current && !geometryChanged) {
      draggingOrScrollingRef.current = false;
      return;
    }
    draggingOrScrollingRef.current = false;

    const behavior: ScrollBehavior =
      !reduceMotion && indexChanged && !countChanged && !geometryChanged ? "smooth" : "auto";
    scrollToIndex(activeIndex, behavior);
  }, [activeIndex, itemCount, sidePadding, trackWidth, reduceMotion, scrollToIndex]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const syncIndexFromScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth <= 0) return null;
    const closest = findCenteredCardIndex(cardRefs.current, track.scrollLeft, track.clientWidth);
    if (closest !== activeIndex) {
      draggingOrScrollingRef.current = true;
      onCenteredIndexChange(closest);
    }
    return closest;
  }, [activeIndex, onCenteredIndexChange]);

  const settleScrollPosition = useCallback(
    (behavior: ScrollBehavior) => {
      const settled = syncIndexFromScroll() ?? activeIndex;
      draggingOrScrollingRef.current = false;
      scrollToIndex(settled, behavior);
    },
    [activeIndex, scrollToIndex, syncIndexFromScroll],
  );

  const onTrackScroll = useCallback(() => {
    const track = trackRef.current;
    if (track && performance.now() < programmaticUntilRef.current) {
      if (
        programmaticTargetLeftRef.current !== null &&
        Math.abs(track.scrollLeft - programmaticTargetLeftRef.current) < 1
      ) {
        programmaticUntilRef.current = 0;
        programmaticTargetLeftRef.current = null;
      }
      return;
    }
    programmaticTargetLeftRef.current = null;
    const closest = syncIndexFromScroll();
    if (closest === null) return;
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      settleScrollPosition(reduceMotion ? "auto" : "smooth");
    }, 130);
  }, [reduceMotion, settleScrollPosition, syncIndexFromScroll]);

  return {
    trackRef,
    cardRefs,
    sidePadding,
    onTrackScroll,
    syncIndexFromScroll,
    settleScrollPosition,
  };
}

function Home() {
  const navigate = useNavigate();
  const routeSearch = Route.useSearch();
  const urlHub = routeSearch?.hub;
  const returnTo = routeSearch?.returnTo;
  const {
    games,
    ready: libReady,
    libraryMode,
    isDemoActive,
    hasUserBackup,
    enterDemoMode,
    exitDemoMode,
    startEmpty,
    lastSystemId,
    setLastSystemId,
  } = useLibrary();
  const {
    settings,
    favoriteSystemIds,
    recentSystemIds,
    isFavoriteSystem,
    toggleFavoriteSystem,
    recordVisitedSystem,
    setSystemLists,
  } = usePreferences();
  const { activeConflict, connectGoogle } = useCloudSync();
  const tour = useOptionalContextualTour();
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [connectingWelcomeDrive, setConnectingWelcomeDrive] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const welcomeCheckedRef = useRef(false);

  useEffect(() => {
    if (!libReady || welcomeCheckedRef.current) return;
    welcomeCheckedRef.current = true;
    if (IS_DEMO_MODE) return;
    if (libraryMode === "empty" && games.length === 0 && !hasSeenWelcome()) {
      setWelcomeOpen(true);
    }
  }, [games.length, libReady, libraryMode]);

  const initialSystem = lastSystemId ? getSystem(lastSystemId) : undefined;
  const [stage, setStage] = useState<Stage>(() =>
    initialSystem && initialSystem.category !== "arcade" ? "consoles" : "categories",
  );
  const [categoryIndex, setCategoryIndex] = useState<number>(() =>
    initialSystem ? Math.max(0, CATEGORY_ORDER.indexOf(initialSystem.category)) : 0,
  );

  const activeCategory = CATEGORY_ORDER[categoryIndex] ?? "mesa";
  const mainCarouselCards = useMemo(() => getMainCarouselItems(activeCategory), [activeCategory]);
  const mainDisplayList = useMemo(() => mainCarouselCards.map(toDisplayItem), [mainCarouselCards]);

  const [consoleIndex, setConsoleIndex] = useState<number>(() => {
    if (!initialSystem || initialSystem.category === "arcade") return 0;
    return findMainIndexForSystem(initialSystem.category, initialSystem);
  });
  const [lastStepDir, setLastStepDir] = useState<-1 | 0 | 1>(0);

  const [focusZone, setFocusZone] = useState<FocusZone>("carousel");
  const [topIndex, setTopIndex] = useState<number>(0);
  const [localModal, setLocalModal] = useState<TopMenuId | null>(null);
  const [syncedUrlHub, setSyncedUrlHub] = useState<HubRouteParam | undefined>(urlHub);
  if (urlHub !== syncedUrlHub) {
    setSyncedUrlHub(urlHub);
    setLocalModal(urlHub ?? null);
  }
  const effectiveOpenModal: TopMenuId | null = localModal ?? urlHub ?? null;
  const [standby, setStandby] = useState(false);

  useEffect(() => {
    if (!libReady || !tour) return;
    if (welcomeOpen || effectiveOpenModal !== null || standby || Boolean(activeConflict)) return;
    tour.maybeStartTour("home");
  }, [activeConflict, effectiveOpenModal, libReady, standby, tour, welcomeOpen]);

  const handleToggleRuntimeDemo = useCallback(async () => {
    if (IS_DEMO_MODE || loadingDemo) return;
    if (isDemoActive) {
      const restored = exitDemoMode();
      setSystemLists(restored?.favoriteSystemIds ?? [], restored?.recentSystemIds ?? []);
      toast("Modo Demonstração encerrado", {
        description: restored
          ? "Sua biblioteca pessoal foi restaurada com segurança."
          : "Biblioteca limpa e pronta para seus jogos.",
      });
    } else {
      setLoadingDemo(true);
      try {
        await enterDemoMode({ favoriteSystemIds, recentSystemIds });
        setSystemLists(getDemoInitialFavoriteSystemIds(true), getDemoInitialRecentSystemIds(true));
        toast("Modo Demonstração ativado", {
          description: "Vitrine de exemplo carregada. Seus dados reais ficam protegidos.",
        });
      } finally {
        setLoadingDemo(false);
      }
    }
  }, [
    enterDemoMode,
    exitDemoMode,
    favoriteSystemIds,
    isDemoActive,
    loadingDemo,
    recentSystemIds,
    setSystemLists,
  ]);

  const handleWelcomeExploreDemo = useCallback(async () => {
    if (loadingDemo) return;
    setLoadingDemo(true);
    try {
      await enterDemoMode({ favoriteSystemIds, recentSystemIds });
      markWelcomeSeen();
      setSystemLists(getDemoInitialFavoriteSystemIds(true), getDemoInitialRecentSystemIds(true));
      setWelcomeOpen(false);
      toast("Modo Demonstração ativado", {
        description: "Explore jogos, favoritos e histórico de exemplo.",
      });
    } finally {
      setLoadingDemo(false);
    }
  }, [enterDemoMode, favoriteSystemIds, loadingDemo, recentSystemIds, setSystemLists]);

  const handleWelcomeConnectDrive = useCallback(async () => {
    setConnectingWelcomeDrive(true);
    const ok = await connectGoogle();
    setConnectingWelcomeDrive(false);
    if (ok) {
      markWelcomeSeen();
      setWelcomeOpen(false);
    }
  }, [connectGoogle]);

  const handleWelcomeStartEmpty = useCallback(() => {
    markWelcomeSeen();
    setWelcomeOpen(false);
    startEmpty();
  }, [startEmpty]);

  const handleWelcomeViewTour = useCallback(() => {
    markWelcomeSeen();
    setWelcomeOpen(false);
    tour?.openTour("home", { force: true });
  }, [tour]);

  const safeConsoleIndex =
    mainCarouselCards.length > 0 ? wrapIndex(consoleIndex, mainCarouselCards.length) : 0;
  const currentMainCard = mainCarouselCards[safeConsoleIndex];
  const currentMainDisplay = mainDisplayList[safeConsoleIndex] ?? systemToDisplayItem(SYSTEMS[0]!);

  const activeThemeTarget =
    stage === "consoles" ? currentMainDisplay : (mainDisplayList[0] ?? SYSTEMS[0]!);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const activeTrackHandleRef: TrackHandleRef = useRef(null);

  const dragState = useRef<DragController>({
    active: false,
    originX: 0,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });

  const openSystemLibrary = useCallback(
    (sys: GameSystem) => {
      setLastSystemId(sys.id);
      recordVisitedSystem(sys.id);
      navigate({ to: "/sistema/$systemId", params: { systemId: sys.id } });
    },
    [navigate, recordVisitedSystem, setLastSystemId],
  );

  const enterCategory = useCallback(
    (catIdx: number) => {
      const wrapped = wrapIndex(catIdx, CATEGORY_ORDER.length);
      const cat = CATEGORY_ORDER[wrapped] ?? "mesa";
      setCategoryIndex(wrapped);

      if (cat === "arcade") {
        const arcadeSys = getSystem("arcade");
        if (arcadeSys) {
          openSystemLibrary(arcadeSys);
          return;
        }
      }

      const lastSys = lastSystemId ? getSystem(lastSystemId) : undefined;
      setLastStepDir(0);
      if (lastSys && lastSys.category === cat) {
        setConsoleIndex(findMainIndexForSystem(cat, lastSys));
      } else {
        setConsoleIndex(0);
      }
      setStage("consoles");
      setFocusZone("carousel");
    },
    [lastSystemId, openSystemLibrary],
  );

  const returnToCategories = useCallback(() => {
    setFocusZone("carousel");
    setStage("categories");
  }, []);

  const stepCarousel = useCallback(
    (delta: number) => {
      const dir: -1 | 0 | 1 = delta > 0 ? 1 : delta < 0 ? -1 : 0;
      setLastStepDir(dir);
      if (stage === "categories") {
        setCategoryIndex((i) => wrapIndex(i + delta, CATEGORY_ORDER.length));
      } else if (mainCarouselCards.length > 0) {
        setConsoleIndex((i) => wrapIndex(i + delta, mainCarouselCards.length));
      }
    },
    [stage, mainCarouselCards.length],
  );

  const handleOpenModal = useCallback(
    (id: TopMenuId) => {
      if (id === "search") {
        navigate({ to: "/pesquisar" });
        return;
      }
      if (id === "exit" && !settings.confirmExit) {
        setLocalModal(null);
        setStandby(true);
        return;
      }
      setLocalModal(id);
    },
    [navigate, settings.confirmExit],
  );

  const handleCloseHubModal = useCallback(() => {
    setLocalModal(null);
    if (returnTo) {
      if (returnTo.startsWith("/sistema/")) {
        const sysId = returnTo.slice("/sistema/".length);
        if (sysId) {
          navigate({ to: "/sistema/$systemId", params: { systemId: sysId } });
          return;
        }
      }
      navigate({ to: returnTo as "/" });
      return;
    }
    if (urlHub) {
      navigate({ to: "/", search: {}, replace: true });
    }
  }, [navigate, returnTo, urlHub]);

  const handleGoHomeFromHub = useCallback(() => {
    setLocalModal(null);
    if (urlHub || returnTo) {
      navigate({ to: "/", search: {} });
    }
  }, [navigate, returnTo, urlHub]);

  const handleNavigateHub = useCallback(
    (target: HubScreenId) => {
      if (target === "search") {
        navigate({
          to: "/pesquisar",
          ...(returnTo ? { search: { returnTo } } : {}),
        });
        return;
      }
      setLocalModal(target);
      if (urlHub || returnTo) {
        setSyncedUrlHub(target);
        navigate({
          to: "/",
          search: { hub: target, ...(returnTo ? { returnTo } : {}) },
          replace: true,
        });
      }
    },
    [navigate, returnTo, urlHub],
  );

  const handleSelectConsoleCard = useCallback(
    (card: CarouselCardItem | undefined) => {
      if (!card) return;
      openSystemLibrary(card.system);
    },
    [openSystemLibrary],
  );

  const handleConfirm = useCallback(() => {
    if (focusZone === "top") {
      const item = TOP_MENU_ITEMS[topIndex];
      if (item) handleOpenModal(item.id);
      return;
    }
    if (stage === "categories") {
      enterCategory(categoryIndex);
    } else {
      handleSelectConsoleCard(currentMainCard);
    }
  }, [
    focusZone,
    topIndex,
    handleOpenModal,
    stage,
    enterCategory,
    categoryIndex,
    handleSelectConsoleCard,
    currentMainCard,
  ]);

  const handleBack = useCallback(() => {
    if (focusZone === "top") {
      setFocusZone("carousel");
      return;
    }
    if (stage === "consoles") {
      returnToCategories();
    }
  }, [focusZone, returnToCategories, stage]);

  const handleFavorite = useCallback(() => {
    if (stage === "consoles" && currentMainCard) {
      const added = toggleFavoriteSystem(currentMainCard.system.id);
      toast(added ? "Adicionado aos consoles favoritos" : "Removido dos consoles favoritos", {
        description: currentMainCard.system.name,
      });
      return;
    }
    handleOpenModal("favorites");
  }, [stage, currentMainCard, toggleFavoriteSystem, handleOpenModal]);

  useControls(
    {
      left: () => {
        if (focusZone === "top") {
          setTopIndex((i) => wrapIndex(i - 1, TOP_MENU_ITEMS.length));
        } else {
          stepCarousel(-1);
        }
      },
      right: () => {
        if (focusZone === "top") {
          setTopIndex((i) => wrapIndex(i + 1, TOP_MENU_ITEMS.length));
        } else {
          stepCarousel(1);
        }
      },
      up: () => setFocusZone("top"),
      down: () => setFocusZone("carousel"),
      confirm: handleConfirm,
      back: handleBack,
      x: handleFavorite,
      y: handleFavorite,
    },
    effectiveOpenModal === null && !standby && !activeConflict,
  );

  useEffect(() => {
    if (effectiveOpenModal !== null || standby || activeConflict) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (typeof e.key !== "string") return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const isSlash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
      const isCmdK = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k";
      if (!isSlash && !isCmdK) return;
      e.preventDefault();
      navigate({ to: "/pesquisar" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeConflict, navigate, effectiveOpenModal, standby]);

  // Wheel scrolling over the center stage moves one slot per notch.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let acc = 0;
    let lastStep = 0;
    const onWheel = (e: WheelEvent) => {
      if (effectiveOpenModal !== null || standby) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      e.preventDefault();
      acc += e.deltaMode === 1 ? delta * 30 : delta;
      const now = performance.now();
      if (Math.abs(acc) < WHEEL_STEP || now - lastStep < 110) return;
      const dir = acc > 0 ? 1 : -1;
      acc = 0;
      lastStep = now;
      setFocusZone("carousel");
      stepCarousel(dir);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [stepCarousel, effectiveOpenModal, standby]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const track = activeTrackHandleRef.current?.getTrack();
    dragState.current = {
      active: true,
      originX: e.clientX,
      startX: e.clientX,
      startScrollLeft: track?.scrollLeft ?? 0,
      moved: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragState.current;
    if (!d.active) return;
    if (Math.abs(e.clientX - d.originX) >= CLICK_DRAG_THRESHOLD) {
      d.moved = true;
    }

    const trackHandle = activeTrackHandleRef.current;
    const track = trackHandle?.getTrack();
    if (track && track.clientWidth > 0 && track.scrollWidth > track.clientWidth) {
      if (e.pointerType === "mouse") {
        track.scrollLeft = d.startScrollLeft - (e.clientX - d.originX);
      }
      if (d.moved) {
        setFocusZone("carousel");
        trackHandle?.syncIndexFromScroll();
      }
      return;
    }

    // Fallback when layout geometry isn't measurable (e.g. jsdom unit tests): step by delta.
    const dx = e.clientX - d.startX;
    if (Math.abs(dx) >= DRAG_THRESHOLD) {
      d.moved = true;
      d.startX = e.clientX;
      setFocusZone("carousel");
      stepCarousel(dx < 0 ? 1 : -1);
    }
  };

  const endPointerDrag = () => {
    const d = dragState.current;
    const wasMoved = d.moved;
    d.active = false;
    if (wasMoved) {
      const trackHandle = activeTrackHandleRef.current;
      const track = trackHandle?.getTrack();
      if (track && track.clientWidth > 0 && track.scrollWidth > track.clientWidth) {
        trackHandle?.settleScrollPosition(settings.animations ? "smooth" : "auto");
      }
      setTimeout(() => {
        d.moved = false;
      }, 0);
    }
  };

  return (
    <div
      style={consoleStyle(activeThemeTarget)}
      className="relative isolate flex h-dvh min-h-dvh flex-col justify-between overflow-hidden select-none"
    >
      <BrandBackground
        brand={activeThemeTarget.brand}
        tintKey={activeThemeTarget.id}
        useUnified={settings.unifiedBackground}
        customBackground={stage === "consoles" ? activeThemeTarget.background : undefined}
      />

      <div data-tour="home-topbar">
        <TopMenuBar
          focused={focusZone === "top"}
          activeIndex={topIndex}
          openModal={effectiveOpenModal}
          onSelectIndex={(i) => {
            setTopIndex(i);
            setFocusZone("top");
          }}
          onOpenModal={handleOpenModal}
          onBack={stage === "consoles" ? returnToCategories : undefined}
          backLabel="Voltar para categorias"
        />
      </div>

      {/* Center Stage: Categories (Consoles, Portátil, Arcade) -> Consoles */}
      <main
        ref={stageRef}
        data-tour="home-carousel"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointerDrag}
        onPointerCancel={endPointerDrag}
        onClickCapture={(e) => {
          if (dragState.current.moved) {
            e.preventDefault();
            e.stopPropagation();
            dragState.current.moved = false;
          }
        }}
        className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center px-[clamp(36px,min(5vw,7vh),112px)] py-[clamp(8px,min(1.4vh,1.6vw),28px)]"
      >
        {/* Left & Right Stage Navigation Chevrons */}
        <button
          type="button"
          aria-label="Anterior"
          onClick={() => {
            setFocusZone("carousel");
            stepCarousel(-1);
          }}
          className="absolute left-[clamp(6px,min(1.5vw,2.2vh),36px)] top-1/2 z-20 -translate-y-1/2 cursor-pointer rounded-full p-[clamp(8px,min(0.8vw,1.2vh),18px)] text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ChevronLeft className="h-[clamp(24px,min(2.4vw,3.4vh),52px)] w-[clamp(24px,min(2.4vw,3.4vh),52px)] stroke-[2.5]" />
        </button>

        <button
          type="button"
          aria-label="Próximo"
          onClick={() => {
            setFocusZone("carousel");
            stepCarousel(1);
          }}
          className="absolute right-[clamp(6px,min(1.5vw,2.2vh),36px)] top-1/2 z-20 -translate-y-1/2 cursor-pointer rounded-full p-[clamp(8px,min(0.8vw,1.2vh),18px)] text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ChevronRight className="h-[clamp(24px,min(2.4vw,3.4vh),52px)] w-[clamp(24px,min(2.4vw,3.4vh),52px)] stroke-[2.5]" />
        </button>

        {stage === "categories" ? (
          <CategoryStage
            activeIndex={categoryIndex}
            carouselFocused={focusZone === "carousel"}
            reduceMotion={!settings.animations}
            trackHandleRef={activeTrackHandleRef}
            onFocusCarousel={() => setFocusZone("carousel")}
            onChangeActiveIndex={setCategoryIndex}
            onSelectCategory={(idx) => enterCategory(idx)}
          />
        ) : (
          <ConsoleStage
            list={mainDisplayList}
            activeIndex={safeConsoleIndex}
            stepDirection={lastStepDir}
            carouselFocused={focusZone === "carousel"}
            reduceMotion={!settings.animations}
            isFavorite={isFavoriteSystem}
            ariaLabel={CATEGORIES[activeCategory].label}
            trackHandleRef={activeTrackHandleRef}
            onFocusCarousel={() => setFocusZone("carousel")}
            onChangeActiveIndex={(idx) => {
              setLastStepDir(0);
              setConsoleIndex(idx);
            }}
            onSelectIndex={(idx) => {
              setLastStepDir(0);
              setConsoleIndex(idx);
              handleSelectConsoleCard(mainCarouselCards[idx]);
            }}
          />
        )}
      </main>

      {/* Bottom Symmetrical 3-Column Footer: Counter left, HintBar strictly centered, Clock right */}
      <footer className="flex flex-col items-center gap-2 px-[clamp(14px,min(2.4vw,3.4vh),52px)] pb-[clamp(14px,min(2.4vw,3.4vh),52px)] sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center sm:gap-[clamp(10px,min(1.2vw,1.8vh),24px)]">
        <div className="flex w-full items-center justify-between sm:contents">
          <div className="flex flex-wrap items-center gap-2 sm:order-1 sm:justify-self-start">
            {stage === "consoles" && mainDisplayList.length > 0 && (
              <span
                data-testid="carousel-counter"
                className="font-display text-[clamp(13px,min(1.15vw,1.7vh),26px)] font-semibold tracking-wider text-white/70 tabular-nums"
              >
                {formatLogicalCounter(safeConsoleIndex, mainDisplayList.length)}
              </span>
            )}
            <div data-tour="home-footer-actions" className="flex items-center gap-1.5">
              {IS_DEMO_MODE ? (
                <DemoModeBadge active />
              ) : isDemoActive ? (
                <button
                  type="button"
                  data-testid="toggle-demo-mode-btn"
                  onClick={() => void handleToggleRuntimeDemo()}
                  title={
                    hasUserBackup
                      ? "Voltar para sua biblioteca pessoal salva"
                      : "Limpar vitrine de demonstração"
                  }
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 text-[10px] font-semibold tracking-wider text-amber-200 uppercase backdrop-blur-md transition-colors hover:bg-amber-500/25"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                  <span>Sair da demonstração</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={loadingDemo}
                  data-testid="toggle-demo-mode-btn"
                  onClick={() => void handleToggleRuntimeDemo()}
                  title="Explorar vitrine com jogos de exemplo sem perder seus dados"
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-2.5 text-[10px] font-medium tracking-wider text-white/75 uppercase backdrop-blur-md transition-colors hover:border-brand/70 hover:bg-brand/15 hover:text-white disabled:opacity-60"
                >
                  <span>{loadingDemo ? "Carregando…" : "Demonstração"}</span>
                </button>
              )}
              <HeaderDriveButton showLabel onClick={() => handleOpenModal("config")} />
              <TourHelpButton screenId="home" />
            </div>
          </div>

          <div className="sm:order-3 sm:justify-self-end">
            <Clock />
          </div>
        </div>

        <div className="flex max-w-full justify-center sm:order-2 sm:justify-self-center">
          <HintBar
            variant="capsule"
            hints={[
              { button: "A", label: "Selecionar", onPress: handleConfirm },
              { button: "B", label: "Voltar", onPress: handleBack },
              { button: "Y", keyLabel: "F", label: "Favoritar", onPress: handleFavorite },
            ]}
          />
        </div>
      </footer>

      <HomeModals
        openModal={effectiveOpenModal}
        activeSystem={activeThemeTarget}
        onClose={handleCloseHubModal}
        onEnterStandby={() => setStandby(true)}
        onNavigateHub={handleNavigateHub}
        onGoHome={handleGoHomeFromHub}
      />

      {standby && (
        <StandbyOverlay activeSystem={activeThemeTarget} onWake={() => setStandby(false)} />
      )}

      <WelcomeOverlay
        open={welcomeOpen && effectiveOpenModal === null && !standby}
        connectingDrive={connectingWelcomeDrive}
        loadingDemo={loadingDemo}
        onExploreDemo={() => void handleWelcomeExploreDemo()}
        onConnectDrive={() => void handleWelcomeConnectDrive()}
        onStartEmpty={handleWelcomeStartEmpty}
        onViewTour={handleWelcomeViewTour}
      />
    </div>
  );
}

function CategoryStage({
  activeIndex,
  carouselFocused,
  reduceMotion,
  trackHandleRef,
  onFocusCarousel,
  onChangeActiveIndex,
  onSelectCategory,
}: {
  activeIndex: number;
  carouselFocused: boolean;
  reduceMotion: boolean;
  trackHandleRef: TrackHandleRef;
  onFocusCarousel: () => void;
  onChangeActiveIndex: (idx: number) => void;
  onSelectCategory: (idx: number) => void;
}) {
  const activeCategory = CATEGORY_ORDER[activeIndex] ?? "mesa";
  const count = getMainCarouselItems(activeCategory).length;

  const {
    trackRef,
    cardRefs,
    sidePadding,
    onTrackScroll,
    syncIndexFromScroll,
    settleScrollPosition,
  } = useCategoryCenteredTrack({
    itemCount: CATEGORY_ORDER.length,
    activeIndex,
    onCenteredIndexChange: onChangeActiveIndex,
    reduceMotion,
  });

  useEffect(() => {
    trackHandleRef.current = {
      getTrack: () => trackRef.current,
      syncIndexFromScroll,
      settleScrollPosition,
    };
    return () => {
      trackHandleRef.current = null;
    };
  }, [trackHandleRef, trackRef, syncIndexFromScroll, settleScrollPosition]);

  return (
    <div className="flex w-full flex-col items-center">
      <div
        ref={trackRef}
        role="listbox"
        aria-label="Tipos de Plataforma"
        onScroll={onTrackScroll}
        style={sidePadding > 0 ? { paddingInline: `${sidePadding}px` } : undefined}
        className={cn(
          "no-scrollbar relative flex w-full items-center gap-[clamp(12px,min(2.2vw,3.2vh),48px)] overflow-x-auto py-[clamp(14px,min(1.8vw,2.6vh),36px)]",
          sidePadding === 0 && "justify-center",
        )}
      >
        {CATEGORY_ORDER.map((cat, i) => {
          const active = i === activeIndex;
          const previewIds = CATEGORY_PREVIEW_IDS[cat];
          const previews = previewIds
            .map((id) => getSystem(id))
            .filter((s): s is GameSystem => Boolean(s));

          return (
            <button
              key={cat}
              ref={(el) => {
                cardRefs.current[i] = el;
              }}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => {
                onFocusCarousel();
                onSelectCategory(i);
              }}
              className={cn(
                "relative flex h-[clamp(136px,min(19vw,28vh),310px)] w-[clamp(184px,min(26vw,38vh),430px)] shrink-0 origin-center cursor-pointer flex-col items-center justify-center transition-[transform,opacity,border-color,box-shadow,background-color] duration-300 ease-out focus-visible:outline-none",
                active
                  ? cn(
                      "z-10 scale-100 rounded-[clamp(14px,min(1.5vw,2.2vh),28px)] border-2 bg-black/55 p-[clamp(12px,min(1.5vw,2.2vh),28px)] opacity-100 backdrop-blur-md",
                      carouselFocused ? "border-brand shadow-card-glow" : "border-brand/60",
                    )
                  : "scale-[0.76] rounded-[clamp(14px,min(1.5vw,2.2vh),28px)] p-[clamp(10px,min(1.2vw,1.8vh),22px)] opacity-60 hover:scale-[0.82] hover:opacity-90",
              )}
            >
              <div className="relative flex h-full w-full items-center justify-center">
                {previews.length === 1 ? (
                  <img
                    src={previews[0]!.image}
                    alt={previews[0]!.name}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="z-10 h-[84%] max-w-[78%] object-contain drop-shadow-[0_12px_20px_rgba(0,0,0,0.85)] transition-transform duration-300"
                  />
                ) : (
                  previews.map((sys, idx) => (
                    <img
                      key={sys.id}
                      src={sys.image}
                      alt={sys.name}
                      draggable={false}
                      referrerPolicy="no-referrer"
                      className={cn(
                        "object-contain drop-shadow-[0_12px_20px_rgba(0,0,0,0.85)] transition-transform duration-300",
                        idx === 1
                          ? "z-10 h-[76%] max-w-[60%]"
                          : idx === 0
                            ? "absolute left-1 h-[54%] max-w-[42%] opacity-80"
                            : "absolute right-1 h-[54%] max-w-[42%] opacity-80",
                      )}
                    />
                  ))
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div
        key={activeCategory}
        className="animate-rise mt-[clamp(14px,min(2.2vw,3.2vh),44px)] text-center"
      >
        <h1 className="font-display text-[clamp(22px,min(3vw,4.5vh),56px)] font-bold tracking-tight text-white [text-wrap:balance]">
          {CATEGORIES[activeCategory].label}
        </h1>
        <p className="mt-[clamp(2px,min(0.4vw,0.6vh),10px)] text-[clamp(14px,min(1.5vw,2.2vh),30px)] text-white/65 tabular-nums">
          {activeCategory === "arcade"
            ? "(1 plataforma)"
            : `(${count} ${count === 1 ? "console" : "consoles"})`}
        </p>
      </div>
    </div>
  );
}

function ConsoleStage({
  list,
  activeIndex,
  stepDirection,
  carouselFocused,
  reduceMotion,
  isFavorite,
  ariaLabel,
  trackHandleRef,
  onFocusCarousel,
  onChangeActiveIndex,
  onSelectIndex,
}: {
  list: CarouselDisplayItem[];
  activeIndex: number;
  stepDirection: -1 | 0 | 1;
  carouselFocused: boolean;
  reduceMotion: boolean;
  isFavorite: (id: string) => boolean;
  ariaLabel: string;
  trackHandleRef: TrackHandleRef;
  onFocusCarousel: () => void;
  onChangeActiveIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
}) {
  const activeSystem = list[activeIndex] ?? list[0];
  const { slots, looped, baseCount } = useMemo(() => buildInfiniteCarouselSlots(list), [list]);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [measuredTrackWidth, setMeasuredTrackWidth] = useState(0);
  const [sidePadding, setSidePadding] = useState(0);

  const layout = useMemo(
    () =>
      computeConsoleCarouselLayout(
        measuredTrackWidth > 0
          ? measuredTrackWidth
          : typeof window !== "undefined"
            ? Math.max(320, Math.min(window.innerWidth * 0.88, window.innerHeight * 2))
            : 1280,
      ),
    [measuredTrackWidth],
  );

  const [visualSlot, setVisualSlot] = useState<number>(() =>
    getCanonicalSlotIndex(activeIndex, baseCount, looped),
  );
  const visualSlotRef = useRef(visualSlot);
  visualSlotRef.current = visualSlot;

  const programmaticUntilRef = useRef(0);
  const programmaticTargetLeftRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const reanchorTimerRef = useRef<number | null>(null);
  const scrollOriginRef = useRef<{
    activeIndex: number;
    baseCount: number;
    looped: boolean;
    ariaLabel: string;
    trackWidth: number;
    sidePadding: number;
    visualSlot: number;
  }>({
    activeIndex,
    baseCount,
    looped,
    ariaLabel,
    trackWidth: 0,
    sidePadding: 0,
    visualSlot,
  });
  const pendingBehaviorRef = useRef<ScrollBehavior | "none">("auto");
  const isUserScrollingRef = useRef(false);

  const clearReanchorTimer = useCallback(() => {
    if (reanchorTimerRef.current !== null) {
      window.clearTimeout(reanchorTimerRef.current);
      reanchorTimerRef.current = null;
    }
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const scrollToSlot = useCallback((slotIdx: number, behavior: ScrollBehavior) => {
    const track = trackRef.current;
    const card = cardRefs.current[slotIdx];
    if (!track || !card || track.clientWidth <= 0 || card.offsetWidth <= 0) return;
    const targetLeft = computeVisualCenteredScrollLeft(track, card);
    if (Math.abs(track.scrollLeft - targetLeft) < 0.5) return;
    programmaticTargetLeftRef.current = targetLeft;
    programmaticUntilRef.current = performance.now() + (behavior === "smooth" ? 650 : 100);
    if (typeof track.scrollTo === "function") {
      track.scrollTo({ left: targetLeft, behavior });
    } else {
      track.scrollLeft = targetLeft;
    }
  }, []);

  const scheduleCanonicalReanchor = useCallback(
    (slotIdx: number, logicalIdx: number, delayMs: number) => {
      clearReanchorTimer();
      if (!isOutsideCanonicalBlock(slotIdx, baseCount, looped)) return;
      reanchorTimerRef.current = window.setTimeout(() => {
        reanchorTimerRef.current = null;
        const canonicalSlot = getCanonicalSlotIndex(logicalIdx, baseCount, looped);
        pendingBehaviorRef.current = "auto";
        visualSlotRef.current = canonicalSlot;
        setVisualSlot(canonicalSlot);
      }, delayMs);
    },
    [baseCount, clearReanchorTimer, looped],
  );

  // Measure track width & sidePadding dynamically with ResizeObserver across 720p..4K
  const measureTrackLayout = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const trackWidth = track.clientWidth;
    if (trackWidth <= 0) return;
    const nextLayout = computeConsoleCarouselLayout(trackWidth);
    const nextSidePadding = computeHalfTrackSidePadding(trackWidth, nextLayout.cardWidth);
    setMeasuredTrackWidth((prev) => (prev === trackWidth ? prev : trackWidth));
    setSidePadding((prev) => (prev === nextSidePadding ? prev : nextSidePadding));
  }, []);

  useLayoutEffect(() => {
    measureTrackLayout();
  }, [measureTrackLayout, slots.length]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const onResize = () => measureTrackLayout();
    window.addEventListener("resize", onResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => measureTrackLayout());
      observer.observe(track);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [slots.length, measureTrackLayout]);

  // Synchronize external activeIndex / list / geometry changes into continuous 3-block visualSlot
  useLayoutEffect(() => {
    const prev = scrollOriginRef.current;
    const listChanged =
      prev.baseCount !== baseCount || prev.looped !== looped || prev.ariaLabel !== ariaLabel;
    const indexChanged = prev.activeIndex !== activeIndex;
    const geometryChanged =
      prev.trackWidth !== measuredTrackWidth || prev.sidePadding !== sidePadding;
    const reanchoredSlot = !indexChanged && prev.visualSlot !== visualSlot;
    scrollOriginRef.current = {
      activeIndex,
      baseCount,
      looped,
      ariaLabel,
      trackWidth: measuredTrackWidth,
      sidePadding,
      visualSlot,
    };

    if (listChanged) {
      cardRefs.current.length = slots.length;
      clearReanchorTimer();
      clearSettleTimer();
      const canonical = getCanonicalSlotIndex(activeIndex, baseCount, looped);
      visualSlotRef.current = canonical;
      setVisualSlot(canonical);
      pendingBehaviorRef.current = "none";
      scrollToSlot(canonical, "auto");
      return;
    }

    if (isUserScrollingRef.current && !geometryChanged) {
      isUserScrollingRef.current = false;
      return;
    }

    if (indexChanged) {
      clearReanchorTimer();
      clearSettleTimer();

      let originSlot = visualSlotRef.current;
      const originLogical = baseCount > 0 ? wrapIndex(originSlot, baseCount) : 0;

      // If rapid stepping crossed into an outer clone block and keeps moving outward,
      // silently teleport to the identical canonical twin first so there is always track room.
      if (looped && isOutsideCanonicalBlock(originSlot, baseCount, true)) {
        const headingOutward =
          (originSlot < baseCount && stepDirection <= 0) ||
          (originSlot >= baseCount * 2 && stepDirection >= 0) ||
          originSlot <= 0 ||
          originSlot >= slots.length - 1;
        if (headingOutward) {
          const canonicalOrigin = getCanonicalSlotIndex(originLogical, baseCount, true);
          scrollToSlot(canonicalOrigin, "auto");
          originSlot = canonicalOrigin;
        }
      }

      const targetSlot = resolveShortestInfiniteSlot(
        originSlot,
        activeIndex,
        baseCount,
        looped,
        stepDirection,
      );
      visualSlotRef.current = targetSlot;
      setVisualSlot(targetSlot);

      const behavior: ScrollBehavior = reduceMotion || geometryChanged ? "auto" : "smooth";
      pendingBehaviorRef.current = "none";
      scrollToSlot(targetSlot, behavior);

      if (isOutsideCanonicalBlock(targetSlot, baseCount, looped)) {
        scheduleCanonicalReanchor(targetSlot, activeIndex, reduceMotion ? 20 : 340);
      }
      return;
    }

    // Immediate zero-drift re-centering on ResizeObserver / trackWidth change or canonical re-anchor
    const pending = pendingBehaviorRef.current;
    if (geometryChanged || reanchoredSlot || pending !== "none") {
      pendingBehaviorRef.current = "none";
      scrollToSlot(
        visualSlotRef.current,
        geometryChanged ? "auto" : pending === "none" ? "auto" : pending,
      );
    }
  }, [
    activeIndex,
    ariaLabel,
    baseCount,
    clearReanchorTimer,
    clearSettleTimer,
    looped,
    measuredTrackWidth,
    reduceMotion,
    scheduleCanonicalReanchor,
    scrollToSlot,
    sidePadding,
    slots.length,
    stepDirection,
    visualSlot,
  ]);

  useEffect(() => {
    return () => {
      clearSettleTimer();
      clearReanchorTimer();
    };
  }, [clearReanchorTimer, clearSettleTimer]);

  const syncIndexFromScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth <= 0 || baseCount <= 0) return null;
    const closestSlot = findCenteredCardIndex(
      cardRefs.current,
      track.scrollLeft,
      track.clientWidth,
    );
    const logical = wrapIndex(closestSlot, baseCount);

    if (closestSlot !== visualSlotRef.current) {
      visualSlotRef.current = closestSlot;
      setVisualSlot(closestSlot);
    }
    if (logical !== activeIndex) {
      isUserScrollingRef.current = true;
      onChangeActiveIndex(logical);
    }
    return closestSlot;
  }, [activeIndex, baseCount, onChangeActiveIndex]);

  const settleScrollPosition = useCallback(
    (behavior: ScrollBehavior) => {
      clearReanchorTimer();
      const settledSlot = syncIndexFromScroll() ?? visualSlotRef.current;
      isUserScrollingRef.current = false;
      pendingBehaviorRef.current = behavior;
      scrollToSlot(settledSlot, behavior);

      if (baseCount > 0 && isOutsideCanonicalBlock(settledSlot, baseCount, looped)) {
        const logical = wrapIndex(settledSlot, baseCount);
        scheduleCanonicalReanchor(settledSlot, logical, behavior === "smooth" ? 320 : 20);
      }
    },
    [
      baseCount,
      clearReanchorTimer,
      looped,
      scheduleCanonicalReanchor,
      scrollToSlot,
      syncIndexFromScroll,
    ],
  );

  const onTrackScroll = useCallback(() => {
    const track = trackRef.current;
    if (track && performance.now() < programmaticUntilRef.current) {
      if (
        programmaticTargetLeftRef.current !== null &&
        Math.abs(track.scrollLeft - programmaticTargetLeftRef.current) < 1
      ) {
        programmaticUntilRef.current = 0;
        programmaticTargetLeftRef.current = null;
      }
      return;
    }
    programmaticTargetLeftRef.current = null;
    const closestSlot = syncIndexFromScroll();
    if (closestSlot === null) return;
    clearSettleTimer();
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      settleScrollPosition(reduceMotion ? "auto" : "smooth");
    }, 130);
  }, [clearSettleTimer, reduceMotion, settleScrollPosition, syncIndexFromScroll]);

  useEffect(() => {
    trackHandleRef.current = {
      getTrack: () => trackRef.current,
      syncIndexFromScroll,
      settleScrollPosition,
    };
    return () => {
      trackHandleRef.current = null;
    };
  }, [trackHandleRef, syncIndexFromScroll, settleScrollPosition]);

  if (!activeSystem) return null;

  return (
    <div className="flex w-full flex-col items-center">
      <div
        ref={trackRef}
        role="listbox"
        aria-label={ariaLabel}
        onScroll={onTrackScroll}
        style={{
          gap: `${layout.gap}px`,
          paddingBlock: `${layout.verticalPadding}px`,
          ...(sidePadding > 0 ? { paddingInline: `${sidePadding}px` } : {}),
        }}
        className={cn(
          "no-scrollbar relative flex w-full items-center overflow-x-auto",
          sidePadding === 0 && "justify-center",
        )}
      >
        {slots.map((slot) => {
          const rawOffset = slot.slotIndex - visualSlot;
          const distance = Math.abs(rawOffset);
          const sign: -1 | 0 | 1 = rawOffset < 0 ? -1 : rawOffset > 0 ? 1 : 0;
          const metrics = layout.getSlotMetrics(distance, sign);
          const isCenter = distance === 0;
          const fav = isFavorite(slot.item.id);
          const isCanonicalActive = slot.logicalIndex === activeIndex;

          return (
            <button
              key={`${slot.block}-${slot.item.id}-${slot.slotIndex}`}
              ref={(el) => {
                cardRefs.current[slot.slotIndex] = el;
              }}
              type="button"
              role={slot.isClone ? undefined : "option"}
              aria-selected={slot.isClone ? undefined : isCanonicalActive}
              aria-hidden={slot.isClone ? true : undefined}
              tabIndex={slot.isClone || !metrics.visible ? -1 : undefined}
              data-carousel-clone={slot.isClone ? "true" : "false"}
              data-visible-distance={metrics.visible ? String(distance) : "hidden"}
              style={{
                width: `${layout.cardWidth}px`,
                height: `${layout.cardHeight}px`,
                opacity: metrics.opacity,
                zIndex: metrics.zIndex,
              }}
              onClick={() => {
                if (!metrics.visible) return;
                onFocusCarousel();
                onSelectIndex(slot.logicalIndex);
              }}
              className={cn(
                "group relative flex shrink-0 origin-center items-center justify-center transition-opacity duration-300 ease-out focus-visible:outline-none",
                metrics.visible ? "cursor-pointer" : "pointer-events-none",
              )}
            >
              <div
                style={{
                  transform: `translate3d(${metrics.translateX}px, 0, 0) scale(${metrics.scale})`,
                }}
                className={cn(
                  "relative flex h-full w-full origin-center flex-col items-center justify-center transition-[transform,border-color,box-shadow] duration-300 ease-out",
                  isCenter
                    ? cn(
                        "rounded-[clamp(14px,min(1.5vw,2.2vh),28px)] border-2 bg-black/55 p-[clamp(10px,min(1.25vw,1.85vh),24px)] backdrop-blur-md",
                        carouselFocused ? "border-brand shadow-card-glow" : "border-brand/60",
                      )
                    : "rounded-[clamp(10px,min(1.1vw,1.6vh),20px)] p-[clamp(4px,min(0.6vw,0.9vh),12px)]",
                )}
              >
                {isCenter && fav && (
                  <span
                    aria-label={slot.isClone ? undefined : "Console favorito"}
                    className="absolute right-[clamp(10px,min(1vw,1.4vh),20px)] top-[clamp(10px,min(1vw,1.4vh),20px)] z-20 flex items-center justify-center"
                  >
                    <Star className="h-[clamp(15px,min(1.3vw,1.9vh),28px)] w-[clamp(15px,min(1.3vw,1.9vh),28px)] fill-hint-y text-hint-y drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)]" />
                  </span>
                )}
                <div
                  className={cn(
                    "flex h-full w-full min-h-0 flex-col items-center justify-center",
                    !isCenter &&
                      metrics.visible &&
                      "transition-transform duration-200 group-hover:scale-105 group-hover:brightness-110",
                  )}
                >
                  <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                    <ConsolePhoto item={slot.item} active={isCenter} />
                  </div>
                  {!isCenter && metrics.visible && (
                    <span className="mt-[clamp(3px,min(0.35vw,0.5vh),8px)] line-clamp-2 w-full shrink-0 text-center font-display text-[clamp(11px,min(1vw,1.45vh),20px)] font-semibold leading-tight tracking-tight text-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
                      {slot.item.name}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div
        key={activeSystem.id}
        className="animate-rise mt-[clamp(14px,min(2.2vw,3.2vh),44px)] text-center"
      >
        <h1 className="font-display text-[clamp(22px,min(3vw,4.5vh),56px)] font-bold tracking-tight text-white [text-wrap:balance]">
          {activeSystem.name}
        </h1>
      </div>
    </div>
  );
}

function ConsolePhoto({ item, active }: { item: CarouselDisplayItem; active: boolean }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [item.image]);

  if (failed) {
    return (
      <span className="font-display text-[clamp(18px,min(2.2vw,3.2vh),40px)] font-bold text-brand">
        {item.short}
      </span>
    );
  }

  return (
    <img
      src={item.image}
      alt={`Foto do ${item.name}`}
      draggable={false}
      loading={active ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn(
        "h-full w-full object-contain transition-transform duration-300",
        active
          ? "drop-shadow-[0_14px_24px_rgba(0,0,0,0.85)]"
          : "drop-shadow-[0_10px_18px_rgba(0,0,0,0.75)]",
      )}
    />
  );
}
