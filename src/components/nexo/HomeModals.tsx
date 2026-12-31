import { useNavigate } from "@tanstack/react-router";
import {
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Download,
  FileUp,
  FolderOpen,
  Gamepad2,
  HardDrive,
  History,
  Image as ImageIcon,
  Monitor,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import sddsLogo from "@/assets/sdds-logo.png";
import { ControllerConfigModal } from "@/components/nexo/ControllerConfigModal";
import { useOptionalContextualTour } from "@/components/nexo/ContextualTour";
import { EmulatorConfigPanel } from "@/components/nexo/EmulatorConfigTab";
import { HubScreenHeader, type HubScreenId } from "@/components/nexo/HubScreenHeader";
import { MediaScraperTab } from "@/components/nexo/MediaScraperTab";
import type { TopMenuId } from "@/components/nexo/TopMenuBar";
import { Button } from "@/components/ui/button";
import { getCoverTemplate } from "@/data/cover-templates";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { getDatSource } from "@/data/dat-sources";
import { EMULATORS, systemNeedsBios } from "@/data/emulators";
import { SYSTEMS, getBiosFolderId, getSystem, type GameSystem } from "@/data/systems";
import { useDesktopAgent } from "@/lib/agent-client";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { useDatCatalog, type VerificationRunSummary } from "@/lib/dat-catalog";
import { IS_DEMO_MODE } from "@/lib/demo-mode";
import { formatBytes, getDesktopBridge } from "@/lib/desktop-bridge";
import { useEmulatorManager } from "@/lib/emulator-manager";
import { clearDriveFolderCache, LARGE_ROM_WARNING_BYTES } from "@/lib/google-drive";
import { useLibrary } from "@/lib/library";
import {
  countBySystem,
  formatPlayTime,
  hasLocalRomCopy,
  type SaveConflictPolicy,
} from "@/lib/library-core";
import { useModalGamepadNavigation } from "@/lib/modal-gamepad-nav";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

interface HomeModalsProps {
  openModal: TopMenuId | null;
  activeSystem: Pick<GameSystem, "id" | "brand" | "palette">;
  onClose: () => void;
  onEnterStandby: () => void;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
}

type HubOverlayModalId = "config" | "controls" | "favorites" | "history";

const HUB_SCREEN_TITLES: Record<HubOverlayModalId, string> = {
  config: "Configurações",
  controls: "Controles",
  favorites: "Consoles Favoritos",
  history: "Histórico",
};

const HUB_SCREEN_TEST_IDS: Record<HubOverlayModalId, string> = {
  config: "settings-screen",
  controls: "controller-config-modal",
  favorites: "favorites-screen",
  history: "history-screen",
};

export function HomeModals({
  openModal,
  activeSystem,
  onClose,
  onEnterStandby,
  onNavigateHub,
  onGoHome,
}: HomeModalsProps) {
  const style = consoleStyle(activeSystem);
  const handleGoHome = onGoHome ?? onClose;
  const isHubModal =
    openModal === "config" ||
    openModal === "controls" ||
    openModal === "favorites" ||
    openModal === "history";

  useModalGamepadNavigation(isHubModal);
  const tour = useOptionalContextualTour();

  useEffect(() => {
    if (!isHubModal || !tour) return;
    tour.maybeStartTour(openModal);
  }, [isHubModal, openModal, tour]);

  useEffect(() => {
    if (!isHubModal || openModal === "controls") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length > 1) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isHubModal, openModal, onClose]);

  return (
    <>
      {isHubModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={HUB_SCREEN_TITLES[openModal]}
          data-testid={HUB_SCREEN_TEST_IDS[openModal]}
          style={style}
          className="fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-[#08090c] text-white outline-none"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 68% 48% at 50% 0%, color-mix(in oklab, var(--brand) 14%, transparent), transparent 72%)",
            }}
          />

          {openModal === "config" && (
            <SettingsPanel
              onClose={onClose}
              onNavigateHub={onNavigateHub}
              onGoHome={handleGoHome}
            />
          )}

          {openModal === "controls" && (
            <ControllerConfigModal
              open
              embedded
              onOpenChange={(o) => !o && onClose()}
              initialSystemId={activeSystem.id}
              showConsolePicker
              onNavigateHub={onNavigateHub}
              onGoHome={handleGoHome}
              style={style}
            />
          )}

          {openModal === "favorites" && (
            <FavoritesPanel
              onClose={onClose}
              onNavigate={onClose}
              onNavigateHub={onNavigateHub}
              onGoHome={handleGoHome}
            />
          )}

          {openModal === "history" && (
            <HistoryPanel
              onClose={onClose}
              onNavigate={onClose}
              onNavigateHub={onNavigateHub}
              onGoHome={handleGoHome}
            />
          )}
        </div>
      )}

      <ExitDialog
        open={openModal === "exit"}
        onOpenChange={(o) => !o && onClose()}
        style={style}
        onConfirmExit={() => {
          onClose();
          onEnterStandby();
        }}
      />
    </>
  );
}

const CACHE_LIMIT_OPTIONS: { label: string; value: number | null }[] = [
  { label: "20 GB", value: 20 },
  { label: "50 GB", value: 50 },
  { label: "100 GB", value: 100 },
  { label: "Ilimitado", value: null },
];

const SAVE_POLICY_OPTIONS: {
  value: SaveConflictPolicy;
  label: string;
  description: string;
}[] = [
  {
    value: "ask",
    label: "Perguntar sempre antes de atualizar",
    description: "Exibe o pop-up comparando data e tamanho entre PC e Google Drive (padrão).",
  },
  {
    value: "auto-newest",
    label: "Atualizar automaticamente com o mais recente (sem perguntar)",
    description: "Substitui o arquivo mais antigo criando antes um backup local .bak.",
  },
  {
    value: "keep-current",
    label: "Manter sempre sem perguntar",
    description: "Mantém o save atual sem sobrescrever automaticamente.",
  },
];

const SETTINGS_FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090c]";

type SettingsTabId = "general" | "emulators" | "cloud" | "catalog" | "scraper";
type EmulatorSubTabId = "config" | "downloads" | "bios";

const SETTINGS_TAB_ORDER: readonly SettingsTabId[] = [
  "general",
  "emulators",
  "cloud",
  "catalog",
  "scraper",
];

const EMU_SUBTAB_ORDER: readonly EmulatorSubTabId[] = ["config", "downloads", "bios"];

function SettingsPanel({
  onClose,
  onNavigateHub,
  onGoHome,
}: {
  onClose: () => void;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
}) {
  const { settings, updateSettings, setBiosLink, removePcLocalFolder, resetPreferences } =
    usePreferences();
  const { games, resetToSamples } = useLibrary();
  const emuMgr = useEmulatorManager();
  const cloud = useCloudSync();
  const dat = useDatCatalog();
  const bridge = useMemo(() => getDesktopBridge(), []);
  const [tab, setTab] = useState<SettingsTabId>("general");
  const tabRefs = useRef<Partial<Record<SettingsTabId, HTMLButtonElement | null>>>({});
  const emuSubTabRefs = useRef<Partial<Record<EmulatorSubTabId, HTMLButtonElement | null>>>({});
  const agent = useDesktopAgent({
    autoProbe: !bridge.isElectron,
    onDemand: tab === "general" && !bridge.isElectron,
  });
  const [emuSubTab, setEmuSubTab] = useState<EmulatorSubTabId>("config");
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClearDat, setConfirmClearDat] = useState(false);
  const [confirmClearCloudCache, setConfirmClearCloudCache] = useState(false);
  const [confirmClearEmuCache, setConfirmClearEmuCache] = useState(false);
  const [confirmRemoveFolderKey, setConfirmRemoveFolderKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearingRomCache, setClearingRomCache] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [selectedDatSystem, setSelectedDatSystem] = useState<string>(SYSTEMS[0]?.id ?? "nes");
  const [lastVerifySummary, setLastVerifySummary] = useState<VerificationRunSummary | null>(null);
  const datFileInputRef = useRef<HTMLInputElement | null>(null);

  const pendingUploadGames = useMemo(
    () =>
      games.filter((g) => {
        if (g.availability === "missing" || g.driveFileId) return false;
        return hasLocalRomCopy(g) && Boolean(g.localRomPath ?? g.romPath);
      }),
    [games],
  );
  const largePendingUploadCount = useMemo(
    () =>
      pendingUploadGames.filter(
        (g) => (g.fileSize ?? g.romSizeBytes ?? 0) > LARGE_ROM_WARNING_BYTES,
      ).length,
    [pendingUploadGames],
  );

  const biosSystems = useMemo(() => SYSTEMS.filter((s) => systemNeedsBios(s.id)), []);
  const datSummaryList = useMemo(() => Object.values(dat.summaries), [dat.summaries]);
  const datTotalEntries = useMemo(
    () => datSummaryList.reduce((sum, s) => sum + s.entryCount, 0),
    [datSummaryList],
  );

  const selectTabWithFocus = (next: SettingsTabId) => {
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const selectEmuSubTabWithFocus = (next: EmulatorSubTabId) => {
    setEmuSubTab(next);
    emuSubTabRefs.current[next]?.focus();
  };

  const handleLinkBios = async (systemId?: string) => {
    const picked = await bridge.pickBiosFolderOrFile(
      systemId ? getBiosFolderId(systemId) : undefined,
    );
    if (!picked) return;
    if (systemId) {
      setBiosLink(systemId, picked.path);
      toast("BIOS vinculada", {
        description: `${getSystem(systemId)?.name ?? systemId}: ${picked.name}`,
      });
    } else {
      updateSettings({ biosDirectory: picked.path });
      toast("Pasta de BIOS configurada", { description: picked.path });
    }
  };

  const handleClearRomCache = async () => {
    setClearingRomCache(true);
    try {
      const res = cloud.clearDownloadedRomCache
        ? await cloud.clearDownloadedRomCache()
        : { freedBytes: await emuMgr.clearGameCache() };
      toast("Cache local de ROMs limpo", {
        description: `${formatBytes(res.freedBytes)} liberados. Arquivos no Google Drive e saves foram mantidos.`,
      });
    } catch (err) {
      toast.error("Não foi possível limpar o cache de ROMs", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setClearingRomCache(false);
      setConfirmClearCloudCache(false);
      setConfirmClearEmuCache(false);
    }
  };

  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-[clamp(10px,min(1.4vw,2vh),26px)] overflow-hidden p-[clamp(12px,min(1.8vw,2.4vh),40px)]">
      <HubScreenHeader
        screenId="config"
        headerTestId="settings-header"
        backTestId="settings-close-btn"
        badgeCount={emuMgr.updatableCount}
        onBack={onClose}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />

      <div className="mx-auto grid min-h-0 w-full max-w-[min(1960px,100%)] flex-1 grid-cols-1 gap-[clamp(14px,min(1.6vw,2.2vh),32px)] overflow-hidden lg:grid-cols-[clamp(196px,16vw,290px)_minmax(0,1fr)] lg:gap-[clamp(20px,2.2vw,44px)]">
        {/* Left Sidebar / Responsive Section Nav (open, borderless) */}
        <nav
          role="tablist"
          aria-label="Seções de configuração"
          data-tour="config-tabs"
          onKeyDown={(e) => {
            const idx = SETTINGS_TAB_ORDER.indexOf(tab);
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              selectTabWithFocus(SETTINGS_TAB_ORDER[(idx + 1) % SETTINGS_TAB_ORDER.length]!);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              selectTabWithFocus(
                SETTINGS_TAB_ORDER[
                  (idx - 1 + SETTINGS_TAB_ORDER.length) % SETTINGS_TAB_ORDER.length
                ]!,
              );
            } else if (e.key === "Home") {
              e.preventDefault();
              selectTabWithFocus(SETTINGS_TAB_ORDER[0]!);
            } else if (e.key === "End") {
              e.preventDefault();
              selectTabWithFocus(SETTINGS_TAB_ORDER[SETTINGS_TAB_ORDER.length - 1]!);
            }
          }}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/10 pb-3 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:border-white/10 lg:pb-0 lg:pr-5"
        >
          {(
            [
              { id: "general" as const, label: "Geral", icon: Settings },
              { id: "emulators" as const, label: "Emuladores", icon: Cpu },
              { id: "cloud" as const, label: "Nuvem e Saves", icon: Cloud },
              { id: "catalog" as const, label: "Catálogo & Dat-o-Matic", icon: Database },
              { id: "scraper" as const, label: "Mídia & Scraper", icon: ImageIcon },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                id={`settings-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${id}`}
                onClick={() => setTab(id)}
                className={cn(
                  "flex shrink-0 cursor-pointer items-center justify-between gap-2.5 whitespace-nowrap rounded-lg px-3.5 py-2.5 text-left font-display text-xs font-semibold uppercase tracking-wider transition-colors lg:w-full",
                  SETTINGS_FOCUS_RING,
                  active
                    ? "bg-brand text-brand-foreground"
                    : "text-white/65 hover:bg-white/[0.06] hover:text-white",
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {id === "emulators" && emuMgr.updatableCount > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                      active
                        ? "bg-black/25 text-brand-foreground"
                        : "bg-brand text-brand-foreground",
                    )}
                  >
                    {emuMgr.updatableCount}
                  </span>
                )}
                {id === "cloud" && cloud.pendingSavesCount > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                      active ? "bg-black/25 text-brand-foreground" : "bg-amber-500 text-black",
                    )}
                  >
                    {cloud.pendingSavesCount}
                  </span>
                )}
                {id === "scraper" &&
                  settings.screenScraper.connectionStatus !== "disconnected" &&
                  settings.screenScraper.username && (
                    <CheckCircle2
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        active ? "text-emerald-950" : "text-emerald-400",
                      )}
                      aria-label="ScreenScraper conectado"
                    />
                  )}
              </button>
            );
          })}
        </nav>

        {/* Right Main Panel (Open Canvas, Internal Scroll) */}
        <div
          data-testid="settings-content-scroll"
          data-tour="config-content"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-2"
        >
          <div
            role="tabpanel"
            id={`settings-panel-${tab}`}
            aria-labelledby={`settings-tab-${tab}`}
            className="w-full max-w-[min(1680px,100%)] pb-8"
          >
            {tab === "general" ? (
              <div className="grid gap-8">
                <div
                  className={cn(
                    "grid gap-8",
                    !bridge.isElectron &&
                      "xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] xl:gap-10",
                  )}
                >
                  {/* Coluna Esquerda: Interface */}
                  <section className="grid content-start gap-2">
                    <h3 className="border-b border-white/10 pb-2 font-display text-xs font-semibold uppercase tracking-wider text-white/60">
                      Interface
                    </h3>
                    <div className="divide-y divide-white/10">
                      <label className="flex cursor-pointer items-center justify-between gap-4 py-3.5">
                        <div className="max-w-prose">
                          <p className="text-sm font-medium text-white">Animações e transições</p>
                          <p className="text-xs text-white/55">
                            Ativa movimentos suaves entre carrosséis e telas.
                          </p>
                        </div>
                        <Switch
                          checked={settings.animations}
                          onCheckedChange={(v) => updateSettings({ animations: v })}
                        />
                      </label>

                      <label className="flex cursor-pointer items-center justify-between gap-4 py-3.5">
                        <div className="max-w-prose">
                          <p className="text-sm font-medium text-white">Confirmar antes de sair</p>
                          <p className="text-xs text-white/55">
                            Exibe diálogo de confirmação ao selecionar Sair no menu.
                          </p>
                        </div>
                        <Switch
                          checked={settings.confirmExit}
                          onCheckedChange={(v) => updateSettings({ confirmExit: v })}
                        />
                      </label>

                      <label className="flex cursor-pointer items-center justify-between gap-4 py-3.5">
                        <div className="max-w-prose">
                          <p className="text-sm font-medium text-white">Plano de fundo unificado</p>
                          <p className="text-xs text-white/55">
                            Usa a arte temática unificada na tela inicial (ou artes por marca).
                          </p>
                        </div>
                        <Switch
                          checked={settings.unifiedBackground}
                          onCheckedChange={(v) => updateSettings({ unifiedBackground: v })}
                        />
                      </label>
                    </div>
                  </section>

                  {/* Coluna Direita: Executor PC (Agente Local) */}
                  {!bridge.isElectron && (
                    <section
                      data-testid="settings-pc-agent-panel"
                      className="grid content-start gap-4"
                    >
                      <h3 className="border-b border-white/10 pb-2 font-display text-xs font-semibold uppercase tracking-wider text-white/60">
                        Execução no PC (Agente Local)
                      </h3>

                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 max-w-prose">
                          <Monitor
                            className={cn(
                              "mt-0.5 h-5 w-5 shrink-0",
                              agent.readyToExecute
                                ? "text-emerald-400"
                                : agent.connected
                                  ? "text-amber-400"
                                  : "text-white/50",
                            )}
                            aria-hidden="true"
                          />
                          <div>
                            <p className="text-sm font-medium text-white">
                              Executor PC (Agente Local)
                            </p>
                            <p className="text-xs text-white/55">
                              {agent.readyToExecute
                                ? `Conectado em 127.0.0.1:${agent.port} · Pareado para jogos pesados e pastas locais.`
                                : agent.connected
                                  ? `SAUDADES Desktop encontrado em 127.0.0.1:${agent.port} · Pareamento pendente.`
                                  : "Desconectado — conecte para rodar sistemas pesados e ler pastas locais sem copiar."}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!agent.connected && (
                            <Button
                              type="button"
                              size="sm"
                              variant="brand"
                              className={SETTINGS_FOCUS_RING}
                              disabled={agent.waking}
                              onClick={() => void agent.wakeAndWait("saudades://open")}
                            >
                              {agent.waking ? "Aguardando PC…" : "Abrir SAUDADES no PC"}
                            </Button>
                          )}

                          {agent.connected && !agent.paired && (
                            <Button
                              type="button"
                              size="sm"
                              variant="brand"
                              className={SETTINGS_FOCUS_RING}
                              disabled={agent.pairing}
                              onClick={() => void agent.pair()}
                            >
                              {agent.pairing ? "Pareando…" : "Parear PC"}
                            </Button>
                          )}

                          {agent.readyToExecute && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className={SETTINGS_FOCUS_RING}
                              onClick={() => void agent.unpair()}
                            >
                              Desparear
                            </Button>
                          )}

                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            disabled={agent.checking}
                            onClick={() => void agent.refresh()}
                          >
                            <RefreshCw
                              className={cn("h-3.5 w-3.5", agent.checking && "animate-spin")}
                            />
                            {agent.checking ? "Verificando…" : "Verificar"}
                          </Button>
                        </div>
                      </div>

                      {agent.lastError && (
                        <p className="text-xs text-amber-300">{agent.lastError}</p>
                      )}

                      <div className="grid gap-2">
                        <p className="text-xs font-medium text-white">
                          Modo de execução (Navegador vs. PC)
                        </p>
                        <div
                          role="radiogroup"
                          aria-label="Modo de execução"
                          className="grid gap-1.5 rounded-xl bg-white/[0.04] p-1 sm:grid-cols-3"
                        >
                          {[
                            {
                              id: "auto" as const,
                              title: "Automático",
                              desc: "2D leve no navegador; pesados ou < 48 FPS vão para o PC.",
                            },
                            {
                              id: "prefer-browser" as const,
                              title: "Preferir Navegador",
                              desc: "Executa clássicos compatíveis direto na janela web.",
                            },
                            {
                              id: "prefer-pc" as const,
                              title: "Preferir Agente PC",
                              desc: "Usa emuladores nativos sempre que o PC estiver pareado.",
                            },
                          ].map((opt) => {
                            const active = settings.executionMode === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => updateSettings({ executionMode: opt.id })}
                                className={cn(
                                  "flex cursor-pointer flex-col gap-0.5 rounded-lg p-2.5 text-left transition-colors",
                                  SETTINGS_FOCUS_RING,
                                  active
                                    ? "bg-brand text-brand-foreground"
                                    : "text-white/70 hover:bg-white/[0.06] hover:text-white",
                                )}
                              >
                                <span className="font-display text-xs font-semibold leading-snug">
                                  {opt.title}
                                </span>
                                <span
                                  className={cn(
                                    "text-[11px] leading-snug",
                                    active ? "text-brand-foreground/85" : "text-white/50",
                                  )}
                                >
                                  {opt.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {settings.pcLocalFolders.length > 0 && (
                        <div className="grid gap-1.5 border-t border-white/10 pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
                            Pastas do PC indexadas
                          </p>
                          <div className="divide-y divide-white/10">
                            {settings.pcLocalFolders.map((folder) => {
                              const sysName = getSystem(folder.systemId)?.short ?? folder.systemId;
                              const folderKey = `${folder.systemId}:${folder.folderPath}`;
                              const confirming = confirmRemoveFolderKey === folderKey;
                              return (
                                <div
                                  key={folderKey}
                                  className="flex items-center justify-between gap-2 py-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="font-semibold text-white">{sysName}</span>
                                    <span className="ml-2 truncate text-white/55 tabular-nums">
                                      {folder.folderPath} · {folder.fileCount} arquivo(s)
                                    </span>
                                  </div>
                                  {confirming ? (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="destructive"
                                        className={cn("h-7 px-2 text-[11px]", SETTINGS_FOCUS_RING)}
                                        aria-label={`Confirmar remoção da pasta ${sysName}`}
                                        onClick={() => {
                                          removePcLocalFolder(folder.systemId, folder.folderPath);
                                          setConfirmRemoveFolderKey(null);
                                        }}
                                      >
                                        Confirmar
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className={cn("h-7 px-2 text-[11px]", SETTINGS_FOCUS_RING)}
                                        onClick={() => setConfirmRemoveFolderKey(null)}
                                      >
                                        Cancelar
                                      </Button>
                                    </div>
                                  ) : (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      aria-label={`Remover pasta ${sysName}: ${folder.folderPath}`}
                                      onClick={() => setConfirmRemoveFolderKey(folderKey)}
                                      className={cn(
                                        "h-7 px-2 text-white/55 hover:text-destructive",
                                        SETTINGS_FOCUS_RING,
                                      )}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                </div>

                {/* Zona de Perigo isolada */}
                <section className="mt-2 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="max-w-prose">
                      <p className="font-display text-xs font-semibold uppercase tracking-wider text-rose-300">
                        Zona de Perigo
                      </p>
                      <p className="mt-0.5 text-sm font-medium text-white">Resetar dados salvos</p>
                      <p className="text-xs text-white/60">
                        Restaura biblioteca padrão, favoritos e preferências locais deste navegador.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {confirmReset ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className={SETTINGS_FOCUS_RING}
                            onClick={() => {
                              resetToSamples();
                              resetPreferences();
                              setConfirmReset(false);
                              toast("Dados restaurados", {
                                description: "A biblioteca e as preferências voltaram ao padrão.",
                              });
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Confirmar reset
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            onClick={() => setConfirmReset(false)}
                          >
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={cn(
                            "border-destructive/40 text-rose-200 hover:bg-destructive/15 hover:text-rose-100",
                            SETTINGS_FOCUS_RING,
                          )}
                          onClick={() => setConfirmReset(true)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Resetar
                        </Button>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            ) : tab === "cloud" ? (
              <div className="grid gap-6">
                {/* Conexão Google Drive no topo */}
                <section className="grid gap-3 border-b border-white/10 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {cloud.isConnected ? (
                        <Cloud className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <CloudOff className="h-5 w-5 text-white/55" aria-hidden="true" />
                      )}
                      <div>
                        <p className="font-display text-base font-semibold text-white">
                          {cloud.profile.mode === "google"
                            ? "Google Drive conectado"
                            : cloud.profile.mode === "demo"
                              ? "Google Drive (Modo Demonstração Local)"
                              : "Google Drive desconectado"}
                        </p>
                        <p className="text-xs text-white/60">
                          {cloud.profile.email
                            ? `${cloud.profile.displayName ? `${cloud.profile.displayName} · ` : ""}${cloud.profile.email}`
                            : "Sincronize biblioteca, saves e ROMs entre dispositivos."}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {cloud.isConnected ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="brand"
                            className={SETTINGS_FOCUS_RING}
                            disabled={cloud.isSyncing}
                            onClick={() => void cloud.syncLibraryNow({ silent: false })}
                          >
                            <RefreshCw
                              className={cn("h-3.5 w-3.5", cloud.isSyncing && "animate-spin")}
                            />
                            {cloud.isSyncing ? "Sincronizando…" : "Sincronizar biblioteca agora"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            onClick={() => void cloud.disconnect()}
                          >
                            Desconectar conta
                          </Button>
                        </>
                      ) : IS_DEMO_MODE ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="brand"
                          className={SETTINGS_FOCUS_RING}
                          onClick={() => void cloud.connectDemo()}
                        >
                          Ativar Modo Demonstração Local
                        </Button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={connectingGoogle}
                            onClick={async () => {
                              setConnectingGoogle(true);
                              await cloud.connectGoogle();
                              setConnectingGoogle(false);
                            }}
                            className={cn(
                              "inline-flex h-9 cursor-pointer items-center gap-2.5 rounded-md border border-[#747775] bg-white px-3.5 text-sm font-medium text-[#1f1f1f] transition-colors hover:bg-[#f2f2f2] disabled:opacity-60",
                              SETTINGS_FOCUS_RING,
                            )}
                          >
                            <svg
                              className="h-4 w-4 shrink-0"
                              viewBox="0 0 48 48"
                              aria-hidden="true"
                            >
                              <path
                                fill="#EA4335"
                                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                              />
                              <path
                                fill="#4285F4"
                                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                              />
                              <path
                                fill="#FBBC05"
                                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                              />
                              <path
                                fill="#34A853"
                                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                              />
                            </svg>
                            <span>{connectingGoogle ? "Conectando…" : "Conectar com Google"}</span>
                          </button>

                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            onClick={() => void cloud.connectDemo()}
                          >
                            Modo Demonstração
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/55 tabular-nums">
                    <span>
                      {cloud.lastSyncAt
                        ? `Última sincronização: ${new Date(cloud.lastSyncAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                        : "Estrutura padrão: /SAUDADES/{roms,saves,bios,config}/ e config/library.json"}
                      {cloud.pendingSavesCount > 0 && (
                        <span className="ml-2 font-semibold text-amber-400">
                          · {cloud.pendingSavesCount} save(s) aguardando internet
                        </span>
                      )}
                    </span>
                    {IS_DEMO_MODE ? (
                      <span className="text-[11px] text-white/50">
                        Login Google desativado nesta vitrine pública (use Demonstração Local).
                      </span>
                    ) : (
                      !cloud.hasViteClientId && (
                        <span className="text-[11px] text-white/50">
                          {cloud.hasFirebaseOAuth
                            ? "Preview pronto para login Google real ou Demonstração Local."
                            : "VITE_GOOGLE_CLIENT_ID não configurado (use Demonstração Local)."}
                        </span>
                      )
                    )}
                  </div>

                  {cloud.lastError && <p className="text-xs text-destructive">{cloud.lastError}</p>}
                </section>

                {/* Duas colunas abaixo: Sincronização & Conflitos | Envio de ROMs & Cache Local */}
                <div className="grid gap-8 xl:grid-cols-2 xl:gap-10">
                  {/* Coluna Esquerda: Sincronização & Conflitos */}
                  <section className="grid content-start gap-5">
                    <h3 className="border-b border-white/10 pb-2 font-display text-xs font-semibold uppercase tracking-wider text-white/60">
                      Sincronização & Conflitos
                    </h3>

                    <label className="flex cursor-pointer items-center justify-between gap-4">
                      <div className="max-w-prose">
                        <p className="text-sm font-medium text-white">
                          Sincronização automática ao abrir o app
                        </p>
                        <p className="text-xs text-white/55">
                          Mescla catálogo, metadados e envia saves pendentes.
                        </p>
                      </div>
                      <Switch
                        checked={settings.autoSyncDrive}
                        onCheckedChange={(v) => updateSettings({ autoSyncDrive: v })}
                      />
                    </label>

                    <div className="grid gap-2 border-t border-white/10 pt-4">
                      <div className="max-w-prose">
                        <p className="text-sm font-medium text-white">
                          Pasta de jogos no Google Drive (opcional)
                        </p>
                        <p className="text-xs text-white/55">
                          Padrão: <span className="font-mono">/SAUDADES/roms/&lt;console&gt;/</span>{" "}
                          (lê apenas metadados).
                        </p>
                      </div>
                      <Input
                        value={settings.driveFolderPath ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          clearDriveFolderCache();
                          updateSettings({ driveFolderPath: raw.trim() ? raw : null });
                        }}
                        placeholder="/SAUDADES/"
                        aria-label="Pasta raiz no Google Drive"
                        className="h-9 w-full max-w-lg text-xs"
                      />
                    </div>

                    <div className="grid gap-2 border-t border-white/10 pt-4">
                      <div>
                        <p className="text-sm font-medium text-white">
                          Ao detectar um save mais recente
                        </p>
                        <p className="text-xs text-white/55">
                          Política para diferença de horário entre PC e Google Drive.
                        </p>
                      </div>
                      <div
                        role="radiogroup"
                        aria-label="Ao detectar um save mais recente"
                        className="grid gap-1 rounded-xl bg-white/[0.04] p-1"
                      >
                        {SAVE_POLICY_OPTIONS.map((opt) => {
                          const selected = settings.saveConflictPolicy === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => updateSettings({ saveConflictPolicy: opt.value })}
                              className={cn(
                                "flex w-full cursor-pointer items-start justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors",
                                SETTINGS_FOCUS_RING,
                                selected
                                  ? "bg-brand/15 text-white"
                                  : "text-white/65 hover:bg-white/[0.05] hover:text-white",
                              )}
                            >
                              <div>
                                <p
                                  className={cn(
                                    "text-xs font-semibold",
                                    selected ? "text-brand" : "text-white",
                                  )}
                                >
                                  {opt.label}
                                </p>
                                <p className="text-[11px] text-white/55">{opt.description}</p>
                              </div>
                              {selected && <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Coluna Direita: Envio de ROMs & Cache Local */}
                  <section className="grid content-start gap-4">
                    <h3 className="border-b border-white/10 pb-2 font-display text-xs font-semibold uppercase tracking-wider text-white/60">
                      Envio de ROMs & Cache Local
                    </h3>
                    <p className="max-w-prose text-xs text-white/55">
                      Envie suas ROMs locais sob demanda para jogar em outro dispositivo. Limpar o
                      cache local libera espaço sem apagar saves nem arquivos no Drive.
                    </p>

                    {largePendingUploadCount > 0 && (
                      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        {largePendingUploadCount}{" "}
                        {largePendingUploadCount === 1
                          ? "jogo pendente passa de 100 MB."
                          : "jogos pendentes passam de 100 MB."}{" "}
                        O envio pode levar mais tempo dependendo da sua conexão.
                      </p>
                    )}

                    {cloud.romUploadQueue &&
                      (cloud.romUploadQueue.active || cloud.romUploadQueue.total > 0) && (
                        <div
                          data-testid="batch-rom-upload-progress"
                          className="grid gap-2.5 rounded-xl border border-white/12 bg-black/35 p-3.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-white tabular-nums">
                              {cloud.romUploadQueue.active
                                ? `Enviando ${
                                    cloud.romUploadQueue.completed +
                                    cloud.romUploadQueue.skipped +
                                    cloud.romUploadQueue.failed +
                                    1
                                  } de ${cloud.romUploadQueue.total}`
                                : cloud.romUploadQueue.cancelled
                                  ? "Envio cancelado"
                                  : "Fila de envio concluída"}
                            </span>
                            <span className="text-white/60 tabular-nums">
                              {cloud.romUploadQueue.completed} enviada(s)
                              {cloud.romUploadQueue.skipped > 0
                                ? ` · ${cloud.romUploadQueue.skipped} já no Drive`
                                : ""}
                              {cloud.romUploadQueue.failed > 0
                                ? ` · ${cloud.romUploadQueue.failed} falha(s)`
                                : ""}
                            </span>
                          </div>
                          <Progress
                            value={Math.round(
                              ((cloud.romUploadQueue.completed +
                                cloud.romUploadQueue.skipped +
                                cloud.romUploadQueue.failed) /
                                Math.max(1, cloud.romUploadQueue.total)) *
                                100,
                            )}
                            className="h-1.5 bg-white/10"
                          />

                          {cloud.romUploadQueue.active && cloud.romUploadQueue.currentTitle && (
                            <div className="grid gap-1">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-white/70 tabular-nums">
                                <span className="truncate">
                                  {cloud.romUploadQueue.currentTitle}
                                </span>
                                <span className="shrink-0">
                                  {cloud.romUploadQueue.currentPct}%
                                  {cloud.romUploadQueue.currentTotalBytes > 0
                                    ? ` · ${formatBytes(cloud.romUploadQueue.currentSentBytes)} / ${formatBytes(cloud.romUploadQueue.currentTotalBytes)}`
                                    : ""}
                                </span>
                              </div>
                              <Progress
                                value={cloud.romUploadQueue.currentPct}
                                className="h-1 bg-white/10"
                              />
                            </div>
                          )}

                          {cloud.romUploadQueue.errors.length > 0 && (
                            <div className="grid gap-1.5 border-t border-white/10 pt-2">
                              {cloud.romUploadQueue.errors.map((err) => (
                                <div
                                  key={err.gameId}
                                  className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="text-rose-300">
                                    <strong>{err.title}:</strong> {err.message}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={cloud.romUploadQueue?.active}
                                    onClick={() => {
                                      const g = games.find((item) => item.id === err.gameId);
                                      if (g) void cloud.startBatchRomUpload?.([g]);
                                    }}
                                    className={cn(
                                      "cursor-pointer rounded font-medium text-brand underline-offset-2 hover:underline disabled:opacity-50",
                                      SETTINGS_FOCUS_RING,
                                    )}
                                  >
                                    Tentar novamente
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                    <div className="flex flex-wrap items-center gap-2">
                      {cloud.romUploadQueue?.active ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={SETTINGS_FOCUS_RING}
                          data-testid="cancel-batch-rom-upload-btn"
                          onClick={() => cloud.cancelBatchRomUpload?.()}
                        >
                          <X className="h-3.5 w-3.5" />
                          Cancelar envio
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="console"
                          className={SETTINGS_FOCUS_RING}
                          data-testid="start-batch-rom-upload-btn"
                          disabled={!cloud.isConnected || pendingUploadGames.length === 0}
                          onClick={() => void cloud.startBatchRomUpload?.()}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Enviar biblioteca conectada para o Drive
                          {pendingUploadGames.length > 0 ? ` (${pendingUploadGames.length})` : ""}
                        </Button>
                      )}
                    </div>

                    {/* Cache local unificado com confirmação em 2 cliques */}
                    <div className="mt-1 grid gap-2 border-t border-white/10 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-white">ROMs em cache local</span>
                        <span className="text-white/55 tabular-nums">
                          {formatBytes(emuMgr.cacheStats.romsBytes)} ocupados
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {confirmClearCloudCache ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              className={SETTINGS_FOCUS_RING}
                              data-testid="clear-local-rom-cache-btn"
                              disabled={clearingRomCache}
                              onClick={() => void handleClearRomCache()}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {clearingRomCache ? "Limpando…" : "Confirmar limpeza"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className={SETTINGS_FOCUS_RING}
                              disabled={clearingRomCache}
                              onClick={() => setConfirmClearCloudCache(false)}
                            >
                              Cancelar
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            data-testid="clear-local-rom-cache-btn"
                            disabled={clearingRomCache}
                            onClick={() => setConfirmClearCloudCache(true)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {clearingRomCache ? "Limpando…" : "Limpar cache local de ROMs"}
                          </Button>
                        )}
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            ) : tab === "catalog" ? (
              <div className="grid gap-6">
                {/* Topo compacto: indicadores + 1G1R + Verificador de Hashes */}
                <section className="grid gap-4 border-b border-white/10 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs tabular-nums">
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                          Consoles em cache
                        </p>
                        <p className="font-display text-lg font-bold text-white">
                          {datSummaryList.length}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                          Entradas .dat
                        </p>
                        <p className="font-display text-lg font-bold text-white">
                          {datTotalEntries.toLocaleString("pt-BR")}
                        </p>
                      </div>
                      {lastVerifySummary && (
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                            Última verificação
                          </p>
                          <p className="font-display text-sm font-semibold text-emerald-300">
                            {lastVerifySummary.verified} OK · {lastVerifySummary.unverified}{" "}
                            pendente(s) de {lastVerifySummary.checked}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="brand"
                        className={SETTINGS_FOCUS_RING}
                        disabled={dat.verifying}
                        onClick={async () => {
                          const res = await dat.verifyEntireLibrary();
                          setLastVerifySummary(res);
                        }}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {dat.verifying
                          ? "Verificando…"
                          : "Verificar biblioteca no Dat-o-Matic agora"}
                      </Button>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-white/10 pt-3">
                    <div className="max-w-prose">
                      <p className="text-sm font-medium text-white">
                        Agrupar revisões e regiões (1G1R — 1 Game, 1 ROM)
                      </p>
                      <p className="text-xs text-white/55">
                        Evita duplicar várias versões do mesmo jogo na aba Coleção completa
                        (prioriza Brazil, USA e World).
                      </p>
                    </div>
                    <Switch
                      checked={settings.catalog1G1R}
                      onCheckedChange={(v) => updateSettings({ catalog1G1R: v })}
                    />
                  </label>
                </section>

                {/* Grade 2 colunas: Catálogos oficiais | Importação manual */}
                <div className="grid gap-8 xl:grid-cols-2 xl:gap-10">
                  <section className="grid content-start gap-3">
                    <div className="flex items-center gap-2 border-b border-white/10 pb-2">
                      <Database className="h-4 w-4 text-brand" aria-hidden="true" />
                      <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white">
                        Catálogos .dat no IndexedDB
                      </h3>
                    </div>

                    <p className="max-w-prose text-xs text-white/60">
                      Contém apenas nomes oficiais e hashes (CRC32/SHA-1) de No-Intro, Redump e
                      FBNeo. Nenhuma ROM é baixada.
                    </p>

                    {dat.batchProgress && (
                      <div className="grid gap-1.5">
                        <div className="flex items-center justify-between text-xs text-white/60 tabular-nums">
                          <span>
                            Baixando{" "}
                            {getSystem(dat.batchProgress.systemId)?.name ??
                              dat.batchProgress.systemId}
                            …
                          </span>
                          <span>
                            {dat.batchProgress.current} / {dat.batchProgress.total}
                          </span>
                        </div>
                        <Progress
                          value={Math.round(
                            (dat.batchProgress.current / Math.max(1, dat.batchProgress.total)) *
                              100,
                          )}
                          className="h-1.5 bg-white/10"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="brand"
                        className={SETTINGS_FOCUS_RING}
                        disabled={Boolean(dat.batchProgress)}
                        onClick={() => void dat.downloadAllOfficialCatalogs()}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {dat.batchProgress
                          ? "Baixando catálogos…"
                          : "Baixar/Atualizar catálogos oficiais (.dat)"}
                      </Button>

                      {confirmClearDat ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className={SETTINGS_FOCUS_RING}
                            disabled={Boolean(dat.batchProgress)}
                            onClick={() => {
                              void dat.clearAllCatalogs();
                              setConfirmClearDat(false);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Confirmar limpeza
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={SETTINGS_FOCUS_RING}
                            onClick={() => setConfirmClearDat(false)}
                          >
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={SETTINGS_FOCUS_RING}
                          disabled={Boolean(dat.batchProgress) || datSummaryList.length === 0}
                          onClick={() => setConfirmClearDat(true)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Limpar cache de .dat
                        </Button>
                      )}
                    </div>
                  </section>

                  <section className="grid content-start gap-3">
                    <div className="flex items-center gap-2 border-b border-white/10 pb-2">
                      <FileUp className="h-4 w-4 text-brand" aria-hidden="true" />
                      <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white">
                        Importar arquivo .dat do Dat-o-Matic / Redump
                      </h3>
                    </div>

                    <div className="grid gap-2">
                      <select
                        aria-label="Selecionar console para importar .dat"
                        value={selectedDatSystem}
                        onChange={(e) => setSelectedDatSystem(e.target.value)}
                        className={cn(
                          "h-9 w-full rounded-md border border-white/15 bg-black/50 px-3 text-sm text-white",
                          SETTINGS_FOCUS_RING,
                        )}
                      >
                        {SYSTEMS.map((sys) => (
                          <option key={sys.id} value={sys.id}>
                            {sys.name} ({sys.year})
                          </option>
                        ))}
                      </select>

                      <input
                        ref={datFileInputRef}
                        type="file"
                        accept=".dat,.xml"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          await dat.importManualCatalog(selectedDatSystem, file);
                        }}
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={SETTINGS_FOCUS_RING}
                          disabled={Boolean(dat.loadingSystemIds[selectedDatSystem])}
                          onClick={() => void dat.downloadOfficialCatalog(selectedDatSystem)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          {dat.loadingSystemIds[selectedDatSystem]
                            ? "Carregando…"
                            : "Baixar deste console"}
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="brand"
                          className={SETTINGS_FOCUS_RING}
                          disabled={Boolean(dat.loadingSystemIds[selectedDatSystem])}
                          onClick={() => datFileInputRef.current?.click()}
                        >
                          <FileUp className="h-3.5 w-3.5" />
                          Importar .dat
                        </Button>
                      </div>
                    </div>

                    <div className="text-xs text-white/60">
                      {(() => {
                        const summary = dat.summaries[selectedDatSystem];
                        const spec = getDatSource(selectedDatSystem);
                        return (
                          <>
                            <p>
                              <strong className="text-white">Status:</strong>{" "}
                              {summary
                                ? `${summary.entryCount.toLocaleString("pt-BR")} jogos em cache (${summary.isManualImport ? "Importado manualmente" : "libretro-database"})`
                                : "Não baixado neste dispositivo"}
                            </p>
                            {spec?.notes && (
                              <p className="mt-1 text-[11px] text-white/45">{spec.notes}</p>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </section>
                </div>
              </div>
            ) : tab === "scraper" ? (
              <MediaScraperTab />
            ) : (
              <div className="grid gap-5">
                {/* Sub-navegação acessível da aba Emuladores */}
                <div
                  role="tablist"
                  aria-label="Seções de emuladores"
                  onKeyDown={(e) => {
                    const idx = EMU_SUBTAB_ORDER.indexOf(emuSubTab);
                    if (e.key === "ArrowRight") {
                      e.preventDefault();
                      selectEmuSubTabWithFocus(
                        EMU_SUBTAB_ORDER[(idx + 1) % EMU_SUBTAB_ORDER.length]!,
                      );
                    } else if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      selectEmuSubTabWithFocus(
                        EMU_SUBTAB_ORDER[
                          (idx - 1 + EMU_SUBTAB_ORDER.length) % EMU_SUBTAB_ORDER.length
                        ]!,
                      );
                    }
                  }}
                  className="flex flex-wrap items-center gap-6 border-b border-white/10"
                >
                  {(
                    [
                      { id: "config" as const, label: "Configurações dos Emuladores" },
                      { id: "downloads" as const, label: "Downloads & Cache" },
                      { id: "bios" as const, label: "Arquivos de BIOS" },
                    ] as const
                  ).map((sub) => {
                    const active = emuSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        ref={(el) => {
                          emuSubTabRefs.current[sub.id] = el;
                        }}
                        id={`emu-subtab-${sub.id}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls={`emu-subpanel-${sub.id}`}
                        onClick={() => setEmuSubTab(sub.id)}
                        className={cn(
                          "-mb-px cursor-pointer rounded-t border-b-2 px-1 pb-2.5 font-display text-xs font-semibold uppercase tracking-wider transition-colors",
                          SETTINGS_FOCUS_RING,
                          active
                            ? "border-brand text-white"
                            : "border-transparent text-white/55 hover:text-white",
                        )}
                      >
                        {sub.label}
                        {sub.id === "downloads" && emuMgr.updatableCount > 0 && (
                          <span className="ml-2 text-[11px] font-bold text-brand tabular-nums">
                            {emuMgr.updatableCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="tabpanel"
                  id={`emu-subpanel-${emuSubTab}`}
                  aria-labelledby={`emu-subtab-${emuSubTab}`}
                >
                  {emuSubTab === "config" ? (
                    <EmulatorConfigPanel />
                  ) : emuSubTab === "downloads" ? (
                    <div className="grid gap-6">
                      {/* Verificador e Cache Local lado a lado em desktop largo */}
                      <div className="grid gap-6 border-b border-white/10 pb-5 xl:grid-cols-2 xl:gap-10">
                        <section className="grid content-start gap-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-medium text-white">
                                Verificador oficial (GitHub Releases / Dolphin)
                              </p>
                              <p className="text-xs text-white/55 tabular-nums">
                                {emuMgr.lastCheckedAt
                                  ? `Última verificação: ${new Date(emuMgr.lastCheckedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · Cache 6h`
                                  : "Verificação automática com cache de 6h e ETag"}
                                {emuMgr.rateLimitRemaining !== null &&
                                  ` · Cota GitHub: ${emuMgr.rateLimitRemaining} req`}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className={SETTINGS_FOCUS_RING}
                              disabled={emuMgr.checkingUpdates}
                              onClick={() => void emuMgr.checkForUpdates(true)}
                            >
                              <RefreshCw
                                className={cn(
                                  "h-3.5 w-3.5",
                                  emuMgr.checkingUpdates && "animate-spin",
                                )}
                              />
                              {emuMgr.checkingUpdates
                                ? "Verificando…"
                                : "Verificar atualizações agora"}
                            </Button>
                          </div>
                        </section>

                        <section className="grid content-start gap-3 xl:border-l xl:border-white/10 xl:pl-10">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <HardDrive className="h-4 w-4 text-brand" aria-hidden="true" />
                              <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white">
                                Cache Local
                              </h3>
                            </div>
                            <span className="text-xs text-white/55 tabular-nums">
                              Total:{" "}
                              <strong className="text-white">
                                {formatBytes(emuMgr.cacheStats.totalBytes)}
                              </strong>{" "}
                              ({formatBytes(emuMgr.cacheStats.emulatorsBytes)} emuladores ·{" "}
                              {formatBytes(emuMgr.cacheStats.romsBytes)} jogos)
                            </span>
                          </div>

                          {emuMgr.paths && (
                            <p className="truncate text-[11px] text-white/45">
                              Pasta de dados: {emuMgr.paths.userData}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div
                              role="radiogroup"
                              aria-label="Limite máximo de cache"
                              className="flex flex-wrap items-center gap-1 rounded-lg bg-white/[0.04] p-1"
                            >
                              {CACHE_LIMIT_OPTIONS.map((opt) => {
                                const active = settings.cacheLimitGb === opt.value;
                                return (
                                  <button
                                    key={opt.label}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    onClick={() => {
                                      updateSettings({ cacheLimitGb: opt.value });
                                      void emuMgr.pruneToLimit(opt.value);
                                    }}
                                    className={cn(
                                      "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors",
                                      SETTINGS_FOCUS_RING,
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

                            {confirmClearEmuCache ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  className={SETTINGS_FOCUS_RING}
                                  disabled={clearingRomCache}
                                  onClick={() => void handleClearRomCache()}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  {clearingRomCache ? "Limpando…" : "Confirmar limpeza"}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className={SETTINGS_FOCUS_RING}
                                  disabled={clearingRomCache}
                                  onClick={() => setConfirmClearEmuCache(false)}
                                >
                                  Cancelar
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={SETTINGS_FOCUS_RING}
                                disabled={clearingRomCache}
                                onClick={() => setConfirmClearEmuCache(true)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Limpar cache de jogos (manter saves)
                              </Button>
                            )}
                          </div>
                        </section>
                      </div>

                      {/* Lista oficial de Emuladores */}
                      <section className="grid gap-2">
                        <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white/55">
                          Emuladores portáteis oficiais ({EMULATORS.length})
                        </h3>
                        <div className="grid grid-cols-1 divide-y divide-white/10 xl:grid-cols-2 xl:gap-x-10 xl:divide-y-0">
                          {EMULATORS.map((spec) => {
                            const installed = emuMgr.manifest.emulators[spec.id];
                            const update = emuMgr.updates[spec.id];
                            const dl = emuMgr.activeDownloads[spec.id];
                            const status =
                              update?.status ?? (installed ? "up-to-date" : "not-installed");
                            const sysNames =
                              spec.systems.length > 4
                                ? `${spec.systems.length} sistemas clássicos e portáteis`
                                : spec.systems.map((id) => getSystem(id)?.name ?? id).join(", ");

                            return (
                              <div
                                key={spec.id}
                                className="grid gap-2 py-3 xl:border-b xl:border-white/10"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-display text-sm font-semibold text-white">
                                        {spec.name}
                                      </span>
                                      {status === "not-installed" && (
                                        <span className="text-xs text-white/50">
                                          Não baixado
                                          {update?.latestVersion
                                            ? ` · Disponível ${update.latestVersion}`
                                            : ""}
                                        </span>
                                      )}
                                      {status === "up-to-date" && installed && (
                                        <span className="text-xs font-medium text-emerald-400 tabular-nums">
                                          Instalado {installed.version}
                                        </span>
                                      )}
                                      {status === "update-available" && installed && (
                                        <span className="text-xs font-semibold text-brand tabular-nums">
                                          Atualização: {installed.version} → {update?.latestVersion}
                                        </span>
                                      )}
                                    </div>
                                    <p className="truncate text-xs text-white/50">{sysNames}</p>
                                  </div>

                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={status === "update-available" ? "brand" : "outline"}
                                    className={SETTINGS_FOCUS_RING}
                                    disabled={Boolean(dl) || busyId === spec.id}
                                    onClick={async () => {
                                      setBusyId(spec.id);
                                      await emuMgr.installOrUpdate(spec.id);
                                      setBusyId(null);
                                    }}
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    {dl
                                      ? `${dl.progress}%`
                                      : status === "update-available"
                                        ? "Atualizar"
                                        : installed
                                          ? "Reinstalar"
                                          : "Baixar"}
                                  </Button>
                                </div>

                                {dl && (
                                  <div className="grid gap-1">
                                    <Progress value={dl.progress} className="h-1.5 bg-white/10" />
                                    <p className="text-[11px] text-white/55 tabular-nums">
                                      {dl.message ?? "Processando..."} ({dl.progress}%)
                                    </p>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    </div>
                  ) : (
                    /* Seção de BIOS */
                    <section className="grid gap-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                        <div className="flex items-center gap-2">
                          <ShieldAlert className="h-4 w-4 text-brand" aria-hidden="true" />
                          <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-white">
                            Arquivos de BIOS necessários
                          </h3>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={SETTINGS_FOCUS_RING}
                          onClick={() => void handleLinkBios()}
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          {settings.biosDirectory
                            ? "Alterar pasta de BIOS"
                            : "Apontar pasta de BIOS"}
                        </Button>
                      </div>
                      {settings.biosDirectory && (
                        <p className="truncate text-xs text-emerald-400">
                          Pasta padrão: {settings.biosDirectory}
                        </p>
                      )}
                      <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2 xl:grid-cols-3">
                        {biosSystems.map((sys) => {
                          const linked = settings.biosLinks[sys.id];
                          return (
                            <div
                              key={sys.id}
                              className="flex items-center justify-between gap-2 border-b border-white/10 py-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-white">{sys.name}</p>
                                <p className="truncate text-[11px] text-white/50">
                                  {linked ? `Vinculada: ${linked}` : "BIOS pendente"}
                                </p>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className={SETTINGS_FOCUS_RING}
                                onClick={() => void handleLinkBios(sys.id)}
                              >
                                {linked ? "Trocar" : "Vincular"}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ControlsDialog({
  open,
  onOpenChange,
  initialSystemId,
  showConsolePicker = true,
  onNavigateHub,
  onGoHome,
  showHubNav,
  disableHomeNavigation,
  style,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSystemId?: string | undefined;
  showConsolePicker?: boolean | undefined;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
  showHubNav?: boolean | undefined;
  disableHomeNavigation?: boolean | undefined;
  style?: React.CSSProperties | undefined;
}) {
  return (
    <ControllerConfigModal
      open={open}
      onOpenChange={onOpenChange}
      initialSystemId={initialSystemId}
      showConsolePicker={showConsolePicker}
      onNavigateHub={onNavigateHub}
      onGoHome={onGoHome}
      showHubNav={showHubNav}
      disableHomeNavigation={disableHomeNavigation}
      style={style}
    />
  );
}

function FavoritesPanel({
  onClose,
  onNavigate,
  onNavigateHub,
  onGoHome,
}: {
  onClose: () => void;
  onNavigate: () => void;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const { favoriteSystemIds, removeFavoriteSystem, recordVisitedSystem } = usePreferences();
  const { games, setLastSystemId } = useLibrary();
  const counts = useMemo(() => countBySystem(games), [games]);

  const favorites = useMemo(
    () => favoriteSystemIds.map((id) => getSystem(id)).filter((s): s is GameSystem => Boolean(s)),
    [favoriteSystemIds],
  );

  const openSystem = (system: GameSystem) => {
    setLastSystemId(system.id);
    recordVisitedSystem(system.id);
    onNavigate();
    navigate({ to: "/sistema/$systemId", params: { systemId: system.id } });
  };

  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-[clamp(10px,min(1.5vw,2.2vh),30px)] overflow-hidden p-[clamp(12px,min(2vw,2.8vh),48px)]">
      <HubScreenHeader
        screenId="favorites"
        headerTestId="favorites-header"
        backTestId="favorites-close-btn"
        onBack={onClose}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />

      <div className="mx-auto flex min-h-0 w-full max-w-[min(1840px,100%)] flex-1 flex-col gap-[clamp(10px,min(1.2vw,1.8vh),24px)] overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-[clamp(13px,min(0.95vw,1.4vh),19px)] text-white/65">
            Acesso direto aos sistemas que você marcou como favoritos.
          </p>
          {favorites.length > 0 && (
            <span className="text-[clamp(11px,min(0.85vw,1.25vh),17px)] font-medium text-white/60 tabular-nums">
              {favorites.length}{" "}
              {favorites.length === 1 ? "console favorito" : "consoles favoritos"}
            </span>
          )}
        </div>

        <div data-tour="favorites-grid" className="min-h-0 flex-1 overflow-y-auto pr-1">
          {favorites.length === 0 ? (
            <div className="grid h-full min-h-[260px] place-items-center rounded-2xl border border-dashed border-white/15 bg-black/45 px-6 py-12 text-center backdrop-blur-md">
              <div className="grid justify-items-center gap-3">
                <Star className="h-[clamp(36px,min(3vw,4.5vh),64px)] w-[clamp(36px,min(3vw,4.5vh),64px)] text-white/35" />
                <p className="font-display text-[clamp(18px,min(1.5vw,2.2vh),32px)] font-bold text-white">
                  Nenhum console favorito ainda
                </p>
                <p className="max-w-md text-[clamp(13px,min(0.95vw,1.4vh),18px)] text-white/60">
                  Navegue até um console no carrossel e pressione Y (controle) ou F (teclado) para
                  favoritar e ter acesso rápido aqui.
                </p>
              </div>
            </div>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(clamp(200px,18vw,340px),1fr))] gap-[clamp(12px,min(1.4vw,2vh),28px)] pb-4">
              {favorites.map((sys) => {
                const count = counts[sys.id] ?? 0;
                return (
                  <li
                    key={sys.id}
                    style={consoleStyle(sys)}
                    className="group relative flex flex-col overflow-hidden rounded-2xl border border-white/12 bg-black/55 backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-brand/70 hover:bg-black/75"
                  >
                    <button
                      type="button"
                      onClick={() => openSystem(sys)}
                      className="flex flex-1 cursor-pointer flex-col items-center gap-[clamp(10px,min(1vw,1.5vh),20px)] p-[clamp(14px,min(1.4vw,2vh),28px)] text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <div className="flex h-[clamp(96px,min(9.5vw,14.5vh),190px)] w-full items-center justify-center rounded-xl bg-black/45 p-[clamp(10px,min(1vw,1.5vh),20px)]">
                        <img
                          src={sys.image}
                          alt={sys.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-105"
                        />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="truncate font-display text-[clamp(15px,min(1.25vw,1.85vh),26px)] font-bold text-white group-hover:text-brand">
                          {sys.name}
                        </p>
                        <p className="mt-0.5 text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/60 tabular-nums">
                          {sys.maker} · {sys.year} · {count} {count === 1 ? "jogo" : "jogos"}
                        </p>
                      </div>
                    </button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remover ${sys.name} dos favoritos`}
                      title={`Remover ${sys.name} dos favoritos`}
                      onClick={() => {
                        removeFavoriteSystem(sys.id);
                        toast("Removido dos consoles favoritos", { description: sys.name });
                      }}
                      className="absolute right-2.5 top-2.5 h-8 w-8 rounded-full bg-black/60 text-white/65 hover:bg-destructive/20 hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryPanel({
  onClose,
  onNavigate,
  onNavigateHub,
  onGoHome,
}: {
  onClose: () => void;
  onNavigate: () => void;
  onNavigateHub?: ((target: HubScreenId) => void) | undefined;
  onGoHome?: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const { games, setLastSystemId } = useLibrary();
  const { recentSystemIds, recordVisitedSystem } = usePreferences();

  const recentGames = useMemo(
    () =>
      games
        .filter((g) => Boolean(g.lastPlayed))
        .sort((a, b) => (b.lastPlayed ?? "").localeCompare(a.lastPlayed ?? ""))
        .slice(0, 12),
    [games],
  );

  const recentConsoles = useMemo(
    () =>
      recentSystemIds
        .map((id) => getSystem(id))
        .filter((s): s is GameSystem => Boolean(s))
        .slice(0, 12),
    [recentSystemIds],
  );

  const openSystem = (systemId: string) => {
    setLastSystemId(systemId);
    recordVisitedSystem(systemId);
    onNavigate();
    navigate({ to: "/sistema/$systemId", params: { systemId } });
  };

  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-[clamp(10px,min(1.5vw,2.2vh),30px)] overflow-hidden p-[clamp(12px,min(2vw,2.8vh),48px)]">
      <HubScreenHeader
        screenId="history"
        headerTestId="history-header"
        backTestId="history-close-btn"
        onBack={onClose}
        onNavigateHub={onNavigateHub}
        onGoHome={onGoHome}
      />

      <div
        data-tour="history-list"
        className="mx-auto grid min-h-0 w-full max-w-[min(1840px,100%)] flex-1 grid-cols-1 gap-[clamp(14px,min(1.8vw,2.6vh),36px)] overflow-y-auto lg:grid-cols-[1.5fr_1fr] lg:overflow-hidden"
      >
        {/* Left Block: Jogos Recentes */}
        <section className="flex min-h-[260px] min-w-0 flex-col gap-[clamp(10px,min(1vw,1.5vh),20px)] rounded-2xl border border-white/10 bg-black/55 p-[clamp(14px,min(1.5vw,2.2vh),30px)] backdrop-blur-md lg:min-h-0">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gamepad2
                className="h-[clamp(16px,min(1.2vw,1.8vh),24px)] w-[clamp(16px,min(1.2vw,1.8vh),24px)] text-brand"
                aria-hidden="true"
              />
              <h2 className="font-display text-[clamp(12px,min(0.95vw,1.4vh),19px)] font-semibold uppercase tracking-wider text-white/85">
                Últimos jogos jogados
              </h2>
            </div>
            <span className="text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/55 tabular-nums">
              {recentGames.length} {recentGames.length === 1 ? "título" : "títulos"}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {recentGames.length === 0 ? (
              <div className="grid h-full min-h-[180px] place-items-center rounded-xl border border-dashed border-white/15 px-4 py-8 text-center text-[clamp(13px,min(0.95vw,1.4vh),18px)] text-white/55">
                Nenhum jogo iniciado ainda. Abra um console e clique em Jogar para registrar
                partidas aqui.
              </div>
            ) : (
              <ul className="grid gap-[clamp(8px,min(0.8vw,1.2vh),16px)]">
                {recentGames.map((g) => {
                  const sys = getSystem(g.systemId);
                  const coverTemplate = sys ? getCoverTemplate(sys.id) : undefined;
                  const bgTemplateUrl = coverTemplate?.backgroundTemplateUrl;
                  return (
                    <li key={g.id}>
                      <button
                        type="button"
                        onClick={() => openSystem(g.systemId)}
                        className="group flex w-full cursor-pointer items-center justify-between gap-[clamp(10px,min(1.1vw,1.6vh),22px)] rounded-xl border border-white/10 bg-black/50 px-[clamp(12px,min(1.1vw,1.6vh),22px)] py-[clamp(8px,min(0.8vw,1.2vh),16px)] text-left transition-colors hover:border-brand/65 hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        <div
                          style={
                            bgTemplateUrl
                              ? { backgroundColor: coverTemplate?.backgroundColor ?? "#ffffff" }
                              : undefined
                          }
                          className="relative flex h-[clamp(48px,min(4.2vw,6.2vh),84px)] w-[clamp(38px,min(3.3vw,4.9vh),66px)] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black/60"
                        >
                          {bgTemplateUrl && g.coverUrl && (
                            <img
                              src={bgTemplateUrl}
                              alt=""
                              aria-hidden="true"
                              loading="lazy"
                              decoding="async"
                              className="pointer-events-none absolute inset-0 z-0 h-full w-full select-none object-cover"
                            />
                          )}
                          {g.coverUrl ? (
                            <img
                              src={g.coverUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className={
                                bgTemplateUrl
                                  ? "relative z-[1] h-full w-full object-contain"
                                  : "h-full w-full object-cover"
                              }
                            />
                          ) : sys?.image ? (
                            <img
                              src={sys.image}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="max-h-[70%] max-w-[70%] object-contain opacity-80"
                            />
                          ) : (
                            <Gamepad2 className="h-5 w-5 text-white/40" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate font-display text-[clamp(14px,min(1.15vw,1.7vh),24px)] font-semibold text-white group-hover:text-brand">
                            {g.title}
                          </p>
                          <p className="truncate text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/60">
                            {sys?.name ?? g.systemId} ·{" "}
                            <span className="tabular-nums">
                              {g.plays} {g.plays === 1 ? "partida" : "partidas"}
                            </span>
                            {" · "}
                            <span className="tabular-nums">
                              {formatPlayTime(g.playTimeSeconds, g.plays)}
                            </span>
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/60 tabular-nums">
                          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="hidden sm:inline">
                            {g.lastPlayed
                              ? new Date(g.lastPlayed).toLocaleDateString("pt-BR", {
                                  day: "2-digit",
                                  month: "short",
                                })
                              : ""}
                          </span>
                          <Play
                            className="ml-0.5 h-[clamp(14px,min(1.1vw,1.6vh),22px)] w-[clamp(14px,min(1.1vw,1.6vh),22px)] shrink-0 text-brand"
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Right Block: Consoles Visitados */}
        <section className="flex min-h-[220px] min-w-0 flex-col gap-[clamp(10px,min(1vw,1.5vh),20px)] rounded-2xl border border-white/10 bg-black/55 p-[clamp(14px,min(1.5vw,2.2vh),30px)] backdrop-blur-md lg:min-h-0">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History
                className="h-[clamp(16px,min(1.2vw,1.8vh),24px)] w-[clamp(16px,min(1.2vw,1.8vh),24px)] text-brand"
                aria-hidden="true"
              />
              <h2 className="font-display text-[clamp(12px,min(0.95vw,1.4vh),19px)] font-semibold uppercase tracking-wider text-white/85">
                Consoles acessados recentemente
              </h2>
            </div>
            <span className="text-[clamp(11px,min(0.85vw,1.25vh),17px)] text-white/55 tabular-nums">
              {recentConsoles.length}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {recentConsoles.length === 0 ? (
              <div className="grid h-full min-h-[180px] place-items-center rounded-xl border border-dashed border-white/15 px-4 py-8 text-center text-[clamp(13px,min(0.95vw,1.4vh),18px)] text-white/55">
                Nenhum console acessado nesta sessão ainda.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-[clamp(8px,min(0.9vw,1.3vh),18px)] sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {recentConsoles.map((sys) => (
                  <button
                    key={sys.id}
                    type="button"
                    style={consoleStyle(sys)}
                    onClick={() => openSystem(sys.id)}
                    className="group flex min-w-0 cursor-pointer items-center gap-[clamp(10px,min(1vw,1.5vh),20px)] rounded-xl border border-white/10 bg-black/50 p-[clamp(10px,min(1vw,1.4vh),20px)] text-left transition-colors hover:border-brand/65 hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <div className="flex h-[clamp(42px,min(3.6vw,5.4vh),72px)] w-[clamp(48px,min(4.2vw,6.2vh),84px)] shrink-0 items-center justify-center rounded-lg bg-black/45 p-1.5">
                      <img
                        src={sys.image}
                        alt={sys.name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-[clamp(13px,min(1.05vw,1.55vh),22px)] font-semibold text-white group-hover:text-brand">
                        {sys.name}
                      </p>
                      <p className="truncate text-[clamp(11px,min(0.8vw,1.2vh),16px)] text-white/55">
                        {sys.maker} · {sys.year}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function ExitDialog({
  open,
  onOpenChange,
  style,
  onConfirmExit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  style: React.CSSProperties;
  onConfirmExit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={style}
        className="max-w-md border-brand/45 bg-popover/95 backdrop-blur-xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 font-display text-2xl tracking-wide">
            <Power className="h-5 w-5 text-brand" />
            Encerrar sessão
          </DialogTitle>
          <DialogDescription>
            Deseja colocar o SAUDADES em modo de descanso seguro no navegador?
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="mt-2 gap-2 sm:justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" variant="brand" onClick={onConfirmExit}>
            <Power className="h-4 w-4" />
            Modo de descanso
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function StandbyOverlay({
  activeSystem,
  onWake,
}: {
  activeSystem: Pick<GameSystem, "id" | "brand" | "palette">;
  onWake: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " " || e.key === "Escape") {
        e.preventDefault();
        onWake();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onWake]);

  return (
    <div
      style={consoleStyle(activeSystem)}
      role="dialog"
      aria-modal="true"
      aria-label="Modo de descanso"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 px-6 text-center backdrop-blur-xl"
    >
      <div
        className={cn(
          "flex h-20 w-20 items-center justify-center rounded-full border border-brand/50 bg-brand/10 shadow-menu-glow",
        )}
      >
        <Power className="h-9 w-9 text-brand" />
      </div>
      <img
        src={sddsLogo}
        alt="SAUDADES"
        draggable={false}
        className="mt-6 h-8 w-auto object-contain drop-shadow-[0_6px_18px_rgba(0,0,0,0.75)] sm:h-9"
      />
      <h2 className="mt-4 font-display text-2xl font-bold tracking-wide text-white sm:text-3xl">
        SAUDADES em modo de descanso
      </h2>
      <p className="mt-2 max-w-sm text-sm text-white/60">
        Sua biblioteca e favoritos permanecem salvos neste navegador.
      </p>
      <Button variant="brand" size="lg" className="mt-8" onClick={onWake}>
        Reativar interface
      </Button>
    </div>
  );
}
