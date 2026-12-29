import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Home,
  KeyRound,
  Loader2,
  Lock,
  Monitor,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import { usePreferences } from "@/lib/preferences";
import {
  getScreenScraperStatus,
  SCREENSCRAPER_URLS,
  testScreenScraperCredentials,
  type ScreenScraperTestResult,
} from "@/lib/screenscraper";
import { cn } from "@/lib/utils";

/** Emblema vetorial temático inspirado no ScreenScraper (azul-royal + amarelo/âmbar). */
export function ScreenScraperEmblem({ className }: { className?: string | undefined }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={cn("h-10 w-10 shrink-0", className)}>
      <defs>
        <linearGradient id="ss-shield-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#1E3A8A" />
        </linearGradient>
        <linearGradient id="ss-gold-accent" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <rect
        x="3"
        y="3"
        width="42"
        height="42"
        rx="11"
        fill="url(#ss-shield-bg)"
        stroke="url(#ss-gold-accent)"
        strokeWidth="2.2"
      />
      {/* Moldura de tela CRT estilizada */}
      <rect
        x="10"
        y="11"
        width="28"
        height="20"
        rx="4.5"
        fill="#071126"
        stroke="#93C5FD"
        strokeWidth="1.6"
      />
      {/* Cartucho / pixel S estilizado em âmbar */}
      <path
        d="M17.5 17.5h13v3h-9.5v2.2h9.5v4.8h-13v-3h9.5v-1.8h-9.5z"
        fill="url(#ss-gold-accent)"
      />
      {/* Base de controle / suporte inferior */}
      <circle cx="17" cy="36.5" r="2.2" fill="#FACC15" />
      <rect x="22.5" y="34.8" width="14" height="3.4" rx="1.7" fill="#60A5FA" />
    </svg>
  );
}

interface ScreenScraperModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: "register" | "login" | undefined;
}

export function ScreenScraperModal({
  open,
  onOpenChange,
  initialMode = "register",
}: ScreenScraperModalProps) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { settings, setScreenScraperAccount } = usePreferences();

  const [portalUrl, setPortalUrl] = useState<string>(SCREENSCRAPER_URLS.register);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [feedback, setFeedback] = useState<ScreenScraperTestResult | null>(null);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);

  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const portalButtonRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setPortalUrl(initialMode === "login" ? SCREENSCRAPER_URLS.home : SCREENSCRAPER_URLS.register);
    setUsername(settings.screenScraper.username || "");
    setPassword(settings.screenScraper.password || "");
    setShowPassword(false);
    setFeedback(null);
    let active = true;
    void getScreenScraperStatus().then((res) => {
      if (active) setServerConfigured(res.configured);
    });

    const timer = window.setTimeout(() => {
      if (initialMode === "login") {
        usernameInputRef.current?.focus();
      } else if (portalButtonRef.current instanceof HTMLElement) {
        portalButtonRef.current.focus();
      }
    }, 60);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, initialMode, settings.screenScraper.username, settings.screenScraper.password]);

  // Fechamento via botão B / Escape e navegação nos botões são tratados por modal-gamepad-nav.

  const handleOpenElectronPortal = async (targetUrl: string) => {
    setPortalUrl(targetUrl);
    if (!bridge.isElectron || !bridge.openScreenScraperPortal) return;
    setOpeningPortal(true);
    try {
      await bridge.openScreenScraperPortal(targetUrl);
    } catch (err) {
      toast.error("Não foi possível abrir o portal do ScreenScraper", {
        description: err instanceof Error ? err.message : "Erro ao abrir janela integrada.",
      });
    } finally {
      setOpeningPortal(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await testScreenScraperCredentials({ username, password });
      setFeedback(res);
      if (res.ok) {
        setScreenScraperAccount({
          username: username.trim(),
          password,
          connectionStatus: res.status,
          statusNote: res.message,
          quota: res.quota,
          connectedAt: new Date().toISOString(),
        });
        toast.success(
          res.status === "verified"
            ? "Conta ScreenScraper verificada e salva!"
            : "Credenciais ScreenScraper salvas no SAUDADES",
          { description: res.message },
        );
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto border-blue-500/50 bg-[#0b1222]/95 text-slate-100 shadow-[0_0_50px_-12px_rgba(37,99,235,0.45)] backdrop-blur-xl">
        {/* Cabeçalho temático azul-royal + amarelo/âmbar */}
        <DialogHeader className="gap-3 border-b border-blue-500/25 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <ScreenScraperEmblem className="h-12 w-12" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="font-display text-xl tracking-wide text-white sm:text-2xl">
                    ScreenScraper — Cadastro e Acesso
                  </DialogTitle>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-blue-600/25 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                    <Globe className="h-3 w-3 text-amber-300" />
                    Site Oficial: screenscraper.fr
                  </span>
                </div>
                <DialogDescription className="mt-1 text-xs text-blue-200/85 sm:text-sm">
                  Serviço gratuito de terceiros — sua conta é criada diretamente no ScreenScraper
                </DialogDescription>
              </div>
            </div>
          </div>

          {/* Barra de endereço oficial visível */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-500/35 bg-[#070d1b] px-3 py-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
              <Lock className="h-3 w-3" />
              HTTPS Oficial
            </span>
            <code
              aria-label="Endereço oficial do ScreenScraper"
              className="min-w-0 flex-1 truncate font-mono text-xs text-blue-200"
            >
              {portalUrl}
            </code>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  bridge.isElectron
                    ? void handleOpenElectronPortal(SCREENSCRAPER_URLS.home)
                    : setPortalUrl(SCREENSCRAPER_URLS.home)
                }
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  portalUrl === SCREENSCRAPER_URLS.home
                    ? "border-amber-400/60 bg-amber-400/15 text-amber-200"
                    : "border-blue-500/30 bg-blue-950/50 text-blue-200 hover:bg-blue-900/50",
                )}
              >
                <Home className="h-3 w-3" />
                screenscraper.fr
              </button>
              <button
                type="button"
                onClick={() =>
                  bridge.isElectron
                    ? void handleOpenElectronPortal(SCREENSCRAPER_URLS.register)
                    : setPortalUrl(SCREENSCRAPER_URLS.register)
                }
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  portalUrl === SCREENSCRAPER_URLS.register
                    ? "border-amber-400/60 bg-amber-400/15 text-amber-200"
                    : "border-blue-500/30 bg-blue-950/50 text-blue-200 hover:bg-blue-900/50",
                )}
              >
                <UserPlus className="h-3 w-3" />
                Cadastro
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* Corpo em 2 colunas: Guia + Portal oficial à esquerda | Formulário integrado à direita */}
        <div className="grid gap-5 py-1 lg:grid-cols-[1.15fr_0.95fr]">
          {/* Coluna Esquerda: Guia passo a passo + Acesso ao Portal */}
          <div className="grid content-start gap-4">
            <section className="grid gap-3 rounded-xl border border-blue-500/30 bg-blue-950/25 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-amber-300">
                  Como criar e conectar em 3 passos
                </h3>
                <span className="text-[11px] text-blue-200/75">100% gratuito</span>
              </div>

              <ol className="grid gap-2.5 text-xs text-slate-200">
                <li className="flex items-start gap-2.5 rounded-lg border border-blue-500/20 bg-[#081022]/80 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 font-bold text-white">
                    1
                  </span>
                  <div>
                    <p className="font-semibold text-white">
                      Preencha o cadastro oficial no ScreenScraper
                    </p>
                    <p className="mt-0.5 text-slate-300/85">
                      Crie seu usuário na página oficial{" "}
                      <span className="font-mono text-amber-300">membreinscription.php</span>,
                      resolva o CAPTCHA e confirme o link que o site envia para o seu{" "}
                      <strong className="text-white">e-mail de confirmação</strong>.
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-2.5 rounded-lg border border-blue-500/20 bg-[#081022]/80 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 font-bold text-white">
                    2
                  </span>
                  <div>
                    <p className="font-semibold text-white">
                      Volte ao formulário integrado ao lado
                    </p>
                    <p className="mt-0.5 text-slate-300/85">
                      Com a conta ativada, informe seu{" "}
                      <strong className="text-white">Usuário</strong> e{" "}
                      <strong className="text-white">Senha</strong> criados lá.
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-2.5 rounded-lg border border-blue-500/20 bg-[#081022]/80 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-400 font-bold text-slate-950">
                    3
                  </span>
                  <div>
                    <p className="font-semibold text-white">Clique em “Testar e Salvar”</p>
                    <p className="mt-0.5 text-slate-300/85">
                      O SAUDADES valida o login na API oficial (
                      <span className="font-mono text-blue-300">ssuserInfos</span>) e salva as
                      credenciais localmente uma única vez (sem precisar logar de novo).
                    </p>
                  </div>
                </li>
              </ol>
            </section>

            {/* Área de Abertura do Portal Oficial: Electron integrado vs Preview Web */}
            <section className="grid gap-3 rounded-xl border border-amber-400/35 bg-[#081124] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Monitor className="h-4 w-4" />
                {bridge.isElectron
                  ? "Portal integrado no App Desktop (Electron)"
                  : "Acesso ao site oficial no navegador (Preview Web)"}
              </div>

              {bridge.isElectron ? (
                <>
                  <p className="text-xs text-slate-300">
                    Clique abaixo para abrir o site oficial do ScreenScraper em uma janela integrada
                    dentro do próprio SAUDADES, com barra de endereço oficial no topo e botão para
                    voltar a <span className="font-mono text-blue-300">screenscraper.fr</span>{" "}
                    enquanto você resolve o CAPTCHA.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      ref={(el) => {
                        portalButtonRef.current = el;
                      }}
                      type="button"
                      disabled={openingPortal}
                      onClick={() => void handleOpenElectronPortal(portalUrl)}
                      className="border border-amber-300/40 bg-blue-600 text-white hover:bg-blue-500"
                    >
                      {openingPortal ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <UserPlus className="h-4 w-4" />
                      )}
                      Abrir página oficial no SAUDADES
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleOpenElectronPortal(SCREENSCRAPER_URLS.home)}
                      className="border-blue-500/40 bg-blue-950/40 text-blue-100 hover:bg-blue-900/50"
                    >
                      <Home className="h-4 w-4" />
                      Voltar para screenscraper.fr
                    </Button>
                    {bridge.openExternalUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void bridge.openExternalUrl?.(portalUrl)}
                        className="text-slate-300 hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Navegador externo
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs leading-relaxed text-slate-300">
                    Por segurança, sites externos bloqueiam abertura em{" "}
                    <span className="font-mono text-blue-300">iframe</span> dentro do navegador.
                    Abra o cadastro oficial em uma nova aba abaixo e, após confirmar o e-mail,
                    preencha seu login no formulário ao lado.{" "}
                    <span className="text-amber-200/90">
                      No App Desktop (Electron), o portal oficial abre embutido dentro do próprio
                      SAUDADES.
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      ref={(el) => {
                        portalButtonRef.current = el;
                      }}
                      href={portalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-amber-300/50 bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      <ExternalLink className="h-4 w-4" />
                      {portalUrl === SCREENSCRAPER_URLS.register
                        ? "Abrir cadastro oficial (screenscraper.fr)"
                        : "Abrir screenscraper.fr em nova aba"}
                    </a>
                    <a
                      href={SCREENSCRAPER_URLS.home}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-blue-500/40 bg-blue-950/50 px-3.5 text-xs font-medium text-blue-100 transition-colors hover:bg-blue-900/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <Home className="h-3.5 w-3.5" />
                      Página inicial (screenscraper.fr)
                    </a>
                  </div>
                </>
              )}
            </section>
          </div>

          {/* Coluna Direita: Formulário Integrado do Passo 2 & 3 */}
          <form
            onSubmit={handleSubmit}
            className="grid content-between gap-4 rounded-xl border border-blue-500/35 bg-[#081022] p-4"
          >
            <div className="grid gap-3.5">
              <div className="flex items-center gap-2 border-b border-blue-500/20 pb-2.5">
                <KeyRound className="h-4 w-4 text-amber-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-white">
                    Conectar conta no SAUDADES
                  </h3>
                  <p className="text-[11px] text-blue-200/75">
                    Passos 2 e 3 — Validação via API oficial e salvamento local único
                  </p>
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="ss-username" className="text-xs text-slate-200">
                  Usuário do ScreenScraper
                </Label>
                <Input
                  ref={usernameInputRef}
                  id="ss-username"
                  type="text"
                  autoComplete="username"
                  placeholder="Seu nome de usuário no screenscraper.fr"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="border-blue-500/35 bg-[#050a16] text-white placeholder:text-slate-500 focus-visible:ring-blue-500"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="ss-password" className="text-xs text-slate-200">
                  Senha
                </Label>
                <div className="relative">
                  <Input
                    id="ss-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Sua senha do ScreenScraper"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="border-blue-500/35 bg-[#050a16] pr-10 text-white placeholder:text-slate-500 focus-visible:ring-blue-500"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute inset-y-0 right-2 flex cursor-pointer items-center text-slate-400 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {serverConfigured !== null && (
                <div
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11px]",
                    serverConfigured
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                      : "border-amber-400/30 bg-amber-400/10 text-amber-200",
                  )}
                >
                  <span>
                    {serverConfigured
                      ? "Servidor ScreenScraper pronto para autenticação"
                      : "Servidor sem SCREENSCRAPER_DEVID configurado (Libretro ativo)"}
                  </span>
                </div>
              )}

              {feedback && (
                <div
                  role="status"
                  className={cn(
                    "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
                    feedback.ok
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                      : feedback.reason === "dev-not-configured"
                        ? "border-amber-400/45 bg-amber-400/10 text-amber-200"
                        : "border-red-500/40 bg-red-500/10 text-red-200",
                  )}
                >
                  {feedback.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle
                      className={cn(
                        "mt-0.5 h-4 w-4 shrink-0",
                        feedback.reason === "dev-not-configured"
                          ? "text-amber-300"
                          : "text-red-400",
                      )}
                    />
                  )}
                  <span>{feedback.message}</span>
                </div>
              )}

              <div className="rounded-lg border border-blue-500/20 bg-blue-950/20 px-3 py-2 text-[11px] text-blue-200/80">
                <strong className="text-amber-300">Privacidade:</strong> Suas credenciais ficam
                salvas apenas neste dispositivo para consultar capas, mídias físicas e prints pelo
                hash da ROM.
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-blue-500/20 pt-3">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                className="text-slate-300 hover:bg-white/10 hover:text-white"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="border border-amber-300/50 bg-gradient-to-r from-blue-600 to-blue-500 text-white hover:from-blue-500 hover:to-blue-400"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-amber-300" />
                )}
                {submitting ? "Testando na API…" : "Testar e Salvar"}
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
