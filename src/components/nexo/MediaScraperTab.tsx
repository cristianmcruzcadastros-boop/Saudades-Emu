import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Globe,
  HeartHandshake,
  HelpCircle,
  Home,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { ScreenScraperEmblem, ScreenScraperModal } from "@/components/nexo/ScreenScraperModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { SYSTEMS } from "@/data/systems";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import { useOptionalEnrichment } from "@/lib/enrichment-orchestrator";
import {
  enrichGameCascade,
  getMediaSourcesStatus,
  getScreenScraperPauseState,
  testMediaSourceConnection,
  type CascadeEnrichResult,
  type EnrichmentSourceId,
  type ScreenScraperPauseState,
} from "@/lib/media-enricher";
import type {
  MediaDiagnosticSourceId,
  MediaSourceTestResponse,
  MediaSourcesStatus,
} from "@/lib/media-sources.server";
import { usePreferences } from "@/lib/preferences";
import { SCREENSCRAPER_URLS, testScreenScraperCredentials } from "@/lib/screenscraper";
import { cn } from "@/lib/utils";

const SOURCE_LABELS: Record<EnrichmentSourceId, string> = {
  libretro: "Libretro",
  wikipedia: "Wikipedia / Wikidata",
  igdb: "IGDB / Twitch",
  thegamesdb: "TheGamesDB",
  screenscraper: "ScreenScraper",
};

interface PartnerLinkProps {
  href: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  isElectron: boolean;
  onElectronOpen: (url: string) => void;
}

function ScreenScraperQuickLink({
  href,
  title,
  subtitle,
  icon,
  isElectron,
  onElectronOpen,
}: PartnerLinkProps) {
  const classes =
    "flex w-full cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";

  if (isElectron) {
    return (
      <button type="button" onClick={() => onElectronOpen(href)} className={classes}>
        <span className="mt-0.5 shrink-0 text-amber-300">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2 text-xs font-semibold text-white">
            <span className="truncate">{title}</span>
            <Monitor className="h-3 w-3 shrink-0 text-blue-300" />
          </span>
          <span className="mt-0.5 block text-[11px] text-white/55">{subtitle}</span>
        </span>
      </button>
    );
  }

  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={classes}>
      <span className="mt-0.5 shrink-0 text-amber-300">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 text-xs font-semibold text-white">
          <span className="truncate">{title}</span>
          <ExternalLink className="h-3 w-3 shrink-0 text-blue-300" />
        </span>
        <span className="mt-0.5 block text-[11px] text-white/55">{subtitle}</span>
      </span>
    </a>
  );
}

export function MediaScraperTab() {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { settings, updateSettings, setScreenScraperAccount, disconnectScreenScraper } =
    usePreferences();
  const enrichment = useOptionalEnrichment();
  const account = settings.screenScraper;
  const isConnected = account.connectionStatus !== "disconnected" && Boolean(account.username);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"register" | "login">("register");
  const [testingConnection, setTestingConnection] = useState(false);
  const [sourcesStatus, setSourcesStatus] = useState<MediaSourcesStatus | null>(
    enrichment?.sourcesStatus ?? null,
  );
  const [pauseState, setPauseState] = useState<ScreenScraperPauseState | null>(
    () => enrichment?.screenScraperPause ?? getScreenScraperPauseState(),
  );
  const [testingSource, setTestingSource] = useState<MediaDiagnosticSourceId | null>(null);
  const [sourceTestResults, setSourceTestResults] = useState<
    Partial<Record<MediaDiagnosticSourceId, MediaSourceTestResponse>>
  >({});
  const [testGameTitle, setTestGameTitle] = useState("Super Mario World");
  const [testSystemId, setTestSystemId] = useState("snes");
  const [runningQuickTest, setRunningQuickTest] = useState(false);
  const [quickTestResult, setQuickTestResult] = useState<CascadeEnrichResult | null>(null);

  useEffect(() => {
    let active = true;
    void getMediaSourcesStatus().then((res) => {
      if (active) {
        setSourcesStatus(res);
        setPauseState(getScreenScraperPauseState());
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const serverConfigured = sourcesStatus ? sourcesStatus.screenscraper.configured : null;

  const openPortalModal = (mode: "register" | "login") => {
    setModalMode(mode);
    setModalOpen(true);
  };

  const handleOpenScreenScraperUrl = async (url: string) => {
    if (bridge.isElectron && bridge.openScreenScraperPortal) {
      try {
        await bridge.openScreenScraperPortal(url);
      } catch (err) {
        toast.error("Erro ao abrir portal ScreenScraper", {
          description: err instanceof Error ? err.message : "Tente abrir no navegador padrão.",
        });
      }
    }
  };

  const handleOpenExternalBrowser = async (url: string) => {
    if (bridge.isElectron && bridge.openExternalUrl) {
      try {
        await bridge.openExternalUrl(url);
      } catch (err) {
        toast.error("Não foi possível abrir o navegador", {
          description: err instanceof Error ? err.message : "URL inválida.",
        });
      }
    }
  };

  const handleTestSavedConnection = async () => {
    if (!account.username || !account.password) return;
    setTestingConnection(true);
    try {
      const res = await testScreenScraperCredentials({
        username: account.username,
        password: account.password,
      });
      if (res.ok) {
        setScreenScraperAccount({
          ...account,
          connectionStatus: res.status,
          statusNote: res.message,
          quota: res.quota ?? account.quota,
        });
        toast.success(
          res.status === "verified" ? "Conexão ScreenScraper ativa!" : "Credenciais verificadas",
          { description: res.message },
        );
      } else {
        toast.error("Falha na verificação do ScreenScraper", { description: res.message });
      }
    } finally {
      setTestingConnection(false);
    }
  };

  const handleDisconnect = () => {
    disconnectScreenScraper();
    toast("Conta ScreenScraper desconectada", {
      description: "As credenciais locais do ScreenScraper foram removidas.",
    });
  };

  const handleTestSingleSource = async (source: MediaDiagnosticSourceId) => {
    setTestingSource(source);
    try {
      const res = await testMediaSourceConnection({
        source,
        ...(source === "screenscraper" && account.username.trim() && account.password
          ? { username: account.username.trim(), password: account.password }
          : {}),
      });
      setSourceTestResults((prev) => ({ ...prev, [source]: res }));
    } finally {
      setTestingSource((prev) => (prev === source ? null : prev));
    }
  };

  const handleQuickEnrichTest = async () => {
    const title = testGameTitle.trim() || "Super Mario World";
    setRunningQuickTest(true);
    try {
      const status =
        sourcesStatus ??
        (enrichment ? await enrichment.refreshSourcesStatus() : await getMediaSourcesStatus());
      setSourcesStatus(status);
      const res = await enrichGameCascade(
        {
          id: `diagnostic-${testSystemId}-${Date.now()}`,
          systemId: testSystemId,
          title,
          officialName: title,
          favorite: false,
          plays: 0,
          addedAt: new Date().toISOString(),
        },
        {
          bypassCache: true,
          sourcesStatus: status,
          screenScraperAccount: account,
          allowScreenScraperPhysicalMedia: true,
        },
      );
      setQuickTestResult(res);
      setPauseState(getScreenScraperPauseState());
    } finally {
      setRunningQuickTest(false);
    }
  };

  const quota = account.quota;
  const quotaPercent = quota
    ? Math.min(100, Math.round((quota.requestsToday / Math.max(1, quota.maxRequestsPerDay)) * 100))
    : 0;

  return (
    <div className="grid gap-6">
      {/* 1. Explicação aberta: O que é o ScreenScraper? */}
      <section className="grid gap-4 pb-6 border-b border-white/10">
        <div className="flex flex-wrap items-start gap-3.5">
          <ScreenScraperEmblem className="h-11 w-11 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h3 className="font-display text-base font-semibold tracking-wide text-white">
                O que é o ScreenScraper?
              </h3>
              <span className="font-mono text-[11px] font-medium text-amber-300">
                screenscraper.fr
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-white/70">
              É um banco de dados comunitário gratuito focado em emulação. Ele identifica seus jogos
              pelo <strong className="text-white">hash da ROM</strong> e fornece{" "}
              <strong className="text-white">capas 2D</strong>,{" "}
              <strong className="text-white">fotos recortadas de cartuchos e CDs reais</strong>,{" "}
              <strong className="text-white">telas de menu</strong> e{" "}
              <strong className="text-white">prints de gameplay</strong>.
            </p>
          </div>
        </div>

        <div className="grid gap-3 pt-1 text-xs text-white/65 sm:grid-cols-2">
          <div className="flex items-start gap-2">
            <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>
              <strong className="text-white">Limites da conta gratuita:</strong> cota diária de
              requisições e <strong className="text-white">1 consulta por vez (1 thread)</strong>.
            </span>
          </div>
          <div className="flex items-start gap-2">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-400" />
            <span>
              <strong className="text-white">Cache local do SAUDADES:</strong> capas e telas já
              baixadas ficam salvas localmente para economizar sua cota diária.
            </span>
          </div>
        </div>
      </section>

      {/* 2. Status da Conta Conectada */}
      <section className="grid gap-4 pb-6 border-b border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {isConnected ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            ) : (
              <KeyRound className="h-5 w-5 shrink-0 text-blue-300" />
            )}

            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <p className="text-sm font-semibold text-white">
                  {isConnected ? `Conectado como: ${account.username}` : "Não conectado"}
                </p>
                {isConnected && (
                  <span
                    className={cn(
                      "text-[11px] font-semibold",
                      account.connectionStatus === "verified"
                        ? "text-emerald-300"
                        : "text-amber-300",
                    )}
                  >
                    {account.connectionStatus === "verified"
                      ? "Verificado ssuserInfos"
                      : "Salvo localmente"}
                  </span>
                )}
              </div>
              <p className="text-xs text-white/60">
                {isConnected
                  ? account.statusNote ||
                    "Credenciais salvas localmente para consultas de capas, mídias físicas e prints."
                  : "Crie uma conta gratuita no ScreenScraper ou conecte seu usuário existente."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isConnected ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={testingConnection}
                  onClick={() => void handleTestSavedConnection()}
                >
                  {testingConnection ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Testar conexão
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openPortalModal("login")}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Trocar conta
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleDisconnect}
                  className="text-white/60 hover:text-destructive"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Desconectar
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openPortalModal("register")}
                  className="border border-amber-300/50 bg-blue-600 text-white hover:bg-blue-500"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Criar conta grátis no ScreenScraper
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openPortalModal("login")}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Já tenho conta
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Cota diária retornada por ssuserInfos quando disponível */}
        {isConnected && quota && (
          <div className="grid gap-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-medium text-white/85">
                Cota diária (ssuserInfos):{" "}
                <strong className="text-amber-300">
                  {quota.requestsToday.toLocaleString("pt-BR")} usadas
                </strong>{" "}
                ·{" "}
                <strong className="text-emerald-300">
                  {quota.remainingRequestsToday.toLocaleString("pt-BR")} restantes
                </strong>{" "}
                de {quota.maxRequestsPerDay.toLocaleString("pt-BR")}
              </span>
              <span className="flex items-center gap-2 text-[11px] text-blue-200/80">
                {quota.level && (
                  <span className="font-semibold text-blue-200">Nível {quota.level}</span>
                )}
                <span>
                  · {quota.maxThreads}{" "}
                  {quota.maxThreads === 1 ? "thread simultânea" : "threads simultâneas"}
                </span>
              </span>
            </div>
            <Progress value={quotaPercent} className="h-1.5 bg-white/10" />
          </div>
        )}

        {pauseState && (
          <p className="text-[11px] text-amber-200">
            <strong>ScreenScraper pausado até amanhã:</strong> {pauseState.message} As fontes
            gratuitas (Libretro, Wikipedia/Wikidata, IGDB e TheGamesDB) continuam enriquecendo seus
            jogos normalmente.
          </p>
        )}

        {serverConfigured === false && (
          <p className="text-[11px] text-amber-200/90">
            Chaves de desenvolvedor (<span className="font-mono">SCREENSCRAPER_DEVID</span> /{" "}
            <span className="font-mono">SCREENSCRAPER_DEVPASSWORD</span>) ainda não configuradas no
            servidor. O Libretro Thumbnails e Wikipedia/Wikidata seguem ativos normalmente.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={testingSource === "screenscraper"}
            aria-label="Testar fonte agora: ScreenScraper"
            onClick={() => void handleTestSingleSource("screenscraper")}
          >
            {testingSource === "screenscraper" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FlaskConical className="h-3.5 w-3.5" />
            )}
            Testar fonte agora
          </Button>
          {sourceTestResults["screenscraper"] && (
            <span
              className={cn(
                "text-[11px] font-medium tabular-nums",
                sourceTestResults["screenscraper"].ok ? "text-emerald-300" : "text-rose-300",
              )}
            >
              {sourceTestResults["screenscraper"].ok ? "OK" : "Erro"} (
              {sourceTestResults["screenscraper"].latencyMs} ms) ·{" "}
              {sourceTestResults["screenscraper"].message}
            </span>
          )}
        </div>
      </section>

      {/* 3. Acesso direto ao site oficial e links úteis */}
      <section className="grid gap-3 pb-6 border-b border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
              Site Oficial e Links Úteis
            </h3>
            <p className="text-xs text-white/55">
              Acesse diretamente o portal <span className="font-mono">screenscraper.fr</span> para
              gerenciar sua conta ou apoiar o projeto.
            </p>
          </div>

          {bridge.isElectron ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleOpenScreenScraperUrl(SCREENSCRAPER_URLS.home)}
                className="border border-blue-400/40 bg-blue-600 text-white hover:bg-blue-500"
              >
                <Monitor className="h-3.5 w-3.5" />
                Acessar site do ScreenScraper (screenscraper.fr)
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleOpenExternalBrowser(SCREENSCRAPER_URLS.home)}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Navegador padrão
              </Button>
            </div>
          ) : (
            <a
              href={SCREENSCRAPER_URLS.home}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-400/40 bg-blue-600 px-3 text-xs font-medium text-white transition-colors hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <Globe className="h-3.5 w-3.5" />
              Acessar site do ScreenScraper (screenscraper.fr)
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2 xl:grid-cols-4 xl:gap-3">
          <ScreenScraperQuickLink
            href={SCREENSCRAPER_URLS.home}
            title="Página inicial"
            subtitle="https://www.screenscraper.fr — portal principal e busca de jogos"
            icon={<Home className="h-4 w-4" />}
            isElectron={bridge.isElectron}
            onElectronOpen={(u) => void handleOpenScreenScraperUrl(u)}
          />
          <ScreenScraperQuickLink
            href={SCREENSCRAPER_URLS.register}
            title="Criar conta gratuita"
            subtitle="membreinscription.php — cadastro gratuito de usuário"
            icon={<UserPlus className="h-4 w-4" />}
            isElectron={bridge.isElectron}
            onElectronOpen={(u) => void handleOpenScreenScraperUrl(u)}
          />
          <ScreenScraperQuickLink
            href={SCREENSCRAPER_URLS.account}
            title="Minha conta / Recuperar senha"
            subtitle="Entrar no portal para editar perfil ou redefinir senha"
            icon={<ShieldCheck className="h-4 w-4" />}
            isElectron={bridge.isElectron}
            onElectronOpen={(u) => void handleOpenScreenScraperUrl(u)}
          />
          <ScreenScraperQuickLink
            href={SCREENSCRAPER_URLS.support}
            title="Apoiar o ScreenScraper (Doações / Mais threads)"
            subtitle="Quem apoia o projeto no site ganha mais velocidade e threads extras nas buscas"
            icon={<HeartHandshake className="h-4 w-4" />}
            isElectron={bridge.isElectron}
            onElectronOpen={(u) => void handleOpenScreenScraperUrl(u)}
          />
        </div>
      </section>

      {/* 4. Fontes complementares e Motor em Cascata */}
      <section className="grid gap-4 pb-6 border-b border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-0.5">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-brand" />
              <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                Motor em Cascata e Fontes Gratuitas
              </h3>
            </div>
            <p className="text-xs text-white/55">
              Ordem automática: Libretro + Wikipedia/Wikidata → IGDB → TheGamesDB → ScreenScraper
              apenas para o que faltar.
            </p>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <span className="font-medium text-white">Enriquecimento automático</span>
            <Switch
              checked={settings.autoEnrichMetadata}
              onCheckedChange={(checked) => updateSettings({ autoEnrichMetadata: checked })}
              aria-label="Enriquecimento automático de mídia e metadados"
            />
          </label>
        </div>

        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {[
            {
              id: "libretro" as const,
              name: "Libretro Thumbnails",
              badge: "Ativo automático · Sem cadastro",
              active: true,
              url: "https://github.com/libretro-thumbnails",
              urlLabel: "github.com/libretro-thumbnails",
              description:
                "Base aberta do RetroArch integrada por padrão no SAUDADES. Baixa capas 2D, telas de título e snaps oficiais sem limite de cota.",
            },
            {
              id: "wikipedia" as const,
              name: "Wikipedia / Wikidata",
              badge: "Ativo automático · Sem cadastro",
              active: true,
              url: "https://www.wikidata.org",
              urlLabel: "wikidata.org / wikipedia.org",
              description:
                "API REST pública sem chave usada automaticamente para preencher sinopse em português (com fallback em inglês), ano, gênero, desenvolvedora e publicadora.",
            },
            {
              id: "igdb" as const,
              name: "IGDB / Twitch",
              badge: sourcesStatus?.igdb.configured
                ? "Ativo automático · Servidor configurado"
                : "Requer chave no servidor",
              active: Boolean(sourcesStatus?.igdb.configured),
              url: "https://www.igdb.com",
              urlLabel: "igdb.com",
              description: sourcesStatus?.igdb.configured
                ? "Token OAuth gerenciado automaticamente no servidor para preencher sinopses, ficha técnica e até 4 prints de gameplay."
                : "Defina IGDB_CLIENT_ID e IGDB_CLIENT_SECRET no servidor (.env.example) para ativar automaticamente capas, fichas e até 4 prints.",
            },
            {
              id: "thegamesdb" as const,
              name: "TheGamesDB",
              badge: sourcesStatus?.thegamesdb.configured
                ? "Ativo automático · Servidor configurado"
                : "Requer chave no servidor",
              active: Boolean(sourcesStatus?.thegamesdb.configured),
              url: "https://thegamesdb.net",
              urlLabel: "thegamesdb.net",
              description: sourcesStatus?.thegamesdb.configured
                ? "Proxy ativo no servidor para preencher lacunas restantes de capas, prints, número de jogadores e sinopses."
                : "Defina THEGAMESDB_API_KEY no servidor (.env.example) para completar lacunas restantes antes de usar sua cota do ScreenScraper.",
            },
          ].map((src) => {
            const testResult = sourceTestResults[src.id];
            const isTesting = testingSource === src.id;
            return (
              <div
                key={src.id}
                className="flex flex-col justify-between gap-2.5 border-b border-white/10 pb-4"
              >
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-white">
                      {src.name}
                    </span>
                    <span
                      className={cn(
                        "text-[11px] font-medium",
                        src.active ? "text-emerald-300" : "text-amber-300",
                      )}
                    >
                      {src.badge}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-white/60">{src.description}</p>
                </div>

                <div className="grid gap-1.5 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {bridge.isElectron && bridge.openExternalUrl ? (
                      <button
                        type="button"
                        onClick={() => void handleOpenExternalBrowser(src.url)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-brand hover:underline"
                      >
                        <span>{src.urlLabel}</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    ) : (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline"
                      >
                        <span>{src.urlLabel}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isTesting}
                      aria-label={`Testar fonte agora: ${src.name}`}
                      onClick={() => void handleTestSingleSource(src.id)}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      {isTesting ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <FlaskConical className="h-3 w-3" />
                      )}
                      Testar fonte agora
                    </Button>
                  </div>

                  {testResult && (
                    <p
                      className={cn(
                        "flex items-start gap-1.5 pt-1 text-[11px] tabular-nums",
                        testResult.ok ? "text-emerald-300" : "text-rose-300",
                      )}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                      )}
                      <span>
                        <strong>{testResult.ok ? "OK" : "Falha"}</strong> ({testResult.latencyMs}{" "}
                        ms) : {testResult.message}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Teste rápido e Atividade recente */}
      <section className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-brand" />
            <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
              Teste rápido e Atividade recente
            </h3>
          </div>
          <span className="text-xs font-medium tabular-nums text-white/55">
            {(enrichment?.enrichedCount ?? 0).toLocaleString("pt-BR")} jogo(s) enriquecido(s)
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_190px_auto]">
          <Input
            value={testGameTitle}
            onChange={(e) => setTestGameTitle(e.target.value)}
            placeholder="Nome do jogo (ex.: Super Mario World)"
            aria-label="Jogo para teste rápido da cascata"
            className="h-8 text-xs"
          />
          <select
            value={testSystemId}
            onChange={(e) => setTestSystemId(e.target.value)}
            aria-label="Console para teste rápido da cascata"
            className="h-8 rounded-md border border-white/15 bg-black/50 px-2.5 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {SYSTEMS.map((sys) => (
              <option key={sys.id} value={sys.id}>
                {sys.name} · {sys.maker}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={runningQuickTest}
            onClick={() => void handleQuickEnrichTest()}
            className="h-8"
          >
            {runningQuickTest ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Testar enriquecimento em um jogo
          </Button>
        </div>

        {quickTestResult && (
          <div className="grid gap-2 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">
                Resultado passo a passo ({testGameTitle.trim() || "Super Mario World"})
              </span>
              <span className="tabular-nums text-[11px] text-white/60">
                Prints:{" "}
                <strong className="text-white">
                  {(quickTestResult.patch.screenshots ?? []).filter(Boolean).length}
                </strong>{" "}
                · Capa:{" "}
                <strong className="text-white">
                  {quickTestResult.patch.coverUrl ? "Sim" : "Não"}
                </strong>{" "}
                · Sinopse:{" "}
                <strong className="text-white">
                  {quickTestResult.patch.synopsis ? "Sim" : "Não"}
                </strong>
              </span>
            </div>

            <div className="divide-y divide-white/10">
              {quickTestResult.sourceLogs.map((step) => (
                <div
                  key={step.source}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[11px]"
                >
                  <span className="font-medium text-white">{SOURCE_LABELS[step.source]}</span>
                  <span
                    className={cn(
                      "text-[11px] font-medium",
                      step.status === "hit"
                        ? "text-emerald-300"
                        : step.status === "error"
                          ? "text-rose-300"
                          : step.status === "not-configured"
                            ? "text-amber-300"
                            : "text-white/50",
                    )}
                  >
                    {step.detail}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-1.5 border-t border-white/10 pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
            Últimas consultas da fila
          </p>
          {!enrichment || enrichment.recentActivity.length === 0 ? (
            <p className="py-1 text-[11px] text-white/50">
              Nenhuma consulta registrada nesta sessão ainda. Abra um console ou use o teste rápido
              acima.
            </p>
          ) : (
            <div className="divide-y divide-white/10 max-h-48 overflow-y-auto pr-1">
              {enrichment.recentActivity.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-[11px]"
                >
                  <div className="min-w-0 flex-1 truncate">
                    <span className="font-medium text-white">{item.gameTitle}</span>{" "}
                    <span className="text-white/50">({item.systemId})</span>
                  </div>
                  <span className="text-white/55">
                    {item.usedSources.length > 0
                      ? `${item.usedSources.map((s) => SOURCE_LABELS[s]).join(" → ")} · ${item.fieldsAdded.join(", ")}`
                      : item.error
                        ? item.error
                        : item.fromCache
                          ? "cache local"
                          : "sem dados novos"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <ScreenScraperModal open={modalOpen} onOpenChange={setModalOpen} initialMode={modalMode} />
    </div>
  );
}
