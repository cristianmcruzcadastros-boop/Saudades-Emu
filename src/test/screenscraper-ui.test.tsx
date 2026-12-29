import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MediaScraperTab } from "@/components/nexo/MediaScraperTab";
import { PreferencesProvider } from "@/lib/preferences";

describe("MediaScraperTab & ScreenScraperModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders ScreenScraper info, cascade sources with Wikipedia/Wikidata, and opens the guided signup modal without iframe", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          libretro: true,
          wikipedia: true,
          igdb: { configured: true },
          thegamesdb: { configured: false },
          screenscraper: { configured: true },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(
      <PreferencesProvider>
        <MediaScraperTab />
      </PreferencesProvider>,
    );

    expect(screen.getByText("O que é o ScreenScraper?")).toBeInTheDocument();
    expect(screen.getByText("Não conectado")).toBeInTheDocument();
    expect(screen.getByText("Libretro Thumbnails")).toBeInTheDocument();
    expect(screen.getByText("Wikipedia / Wikidata")).toBeInTheDocument();
    expect(screen.getByText("TheGamesDB")).toBeInTheDocument();
    expect(screen.getByText("IGDB / Twitch")).toBeInTheDocument();
    expect(screen.getAllByText("Ativo automático · Sem cadastro")).toHaveLength(2);
    expect(await screen.findByText("Ativo automático · Servidor configurado")).toBeInTheDocument();
    expect(screen.getByText("Requer chave no servidor")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /Enriquecimento automático de mídia e metadados/i }),
    ).toBeChecked();

    const signupBtn = screen.getByRole("button", {
      name: /Criar conta grátis no ScreenScraper/i,
    });
    fireEvent.click(signupBtn);

    expect(await screen.findByText(/Site Oficial: screenscraper\.fr/i)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Serviço gratuito de terceiros — sua conta é criada diretamente no ScreenScraper/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Endereço oficial do ScreenScraper")).toHaveTextContent(
      "https://www.screenscraper.fr/membreinscription.php",
    );

    // Web preview must never use an iframe, and must expose a safe target="_blank" link.
    expect(document.querySelector("iframe")).toBeNull();
    const externalLink = screen.getByRole("link", {
      name: /Abrir cadastro oficial \(screenscraper\.fr\)/i,
    });
    expect(externalLink).toHaveAttribute(
      "href",
      "https://www.screenscraper.fr/membreinscription.php",
    );
    expect(externalLink).toHaveAttribute("target", "_blank");
    expect(externalLink).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("validates credentials via /api/screenscraper, displays connected quota, and supports disconnect", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/status")) {
        return new Response(JSON.stringify({ configured: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          status: "verified",
          quota: {
            userId: "77",
            username: "RetroPlayerBR",
            level: "1",
            requestsToday: 120,
            maxRequestsPerDay: 20000,
            remainingRequestsToday: 19880,
            maxThreads: 1,
            checkedAt: "2026-11-26T18:00:00.000Z",
          },
          message: "Conectado como RetroPlayerBR.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    render(
      <PreferencesProvider>
        <MediaScraperTab />
      </PreferencesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Já tenho conta/i }));

    const userInput = await screen.findByLabelText(/Usuário do ScreenScraper/i);
    const passInput = screen.getByLabelText(/^Senha$/i);
    expect(screen.queryByLabelText(/devid|devpassword/i)).toBeNull();

    fireEvent.change(userInput, { target: { value: "RetroPlayerBR" } });
    fireEvent.change(passInput, { target: { value: "minhasenha" } });

    fireEvent.click(screen.getByRole("button", { name: /Testar e Salvar/i }));

    await waitFor(() => {
      expect(screen.getByText("Conectado como: RetroPlayerBR")).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/screenscraper",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText(/120 usadas/i)).toBeInTheDocument();
    expect(screen.getByText(/19\.880 restantes/i)).toBeInTheDocument();
    expect(screen.getByText(/Nível 1/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Desconectar/i }));
    expect(screen.getByText("Não conectado")).toBeInTheDocument();
  });

  it("shows a controlled notice when server dev credentials are not configured", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/status")) {
        return new Response(JSON.stringify({ configured: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          ok: false,
          status: "disconnected",
          quota: null,
          reason: "dev-not-configured",
          message:
            "A integração de desenvolvedor do servidor (ScreenScraper) ainda não foi configurada. O Libretro Thumbnails segue ativo normalmente para capas e telas.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    render(
      <PreferencesProvider>
        <MediaScraperTab />
      </PreferencesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Já tenho conta/i }));
    fireEvent.change(await screen.findByLabelText(/Usuário do ScreenScraper/i), {
      target: { value: "RetroPlayerBR" },
    });
    fireEvent.change(screen.getByLabelText(/^Senha$/i), {
      target: { value: "minhasenha" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Testar e Salvar/i }));

    expect(
      await screen.findByText(/Libretro Thumbnails segue ativo normalmente/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Não conectado")).toBeInTheDocument();
  });

  it("tests an individual source via /api/sources/test and runs the quick cascade test in MediaScraperTab", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/sources/status")) {
        return new Response(
          JSON.stringify({
            libretro: true,
            wikipedia: true,
            igdb: { configured: false },
            thegamesdb: { configured: false },
            screenscraper: { configured: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/sources/test")) {
        return new Response(
          JSON.stringify({
            ok: false,
            source: "igdb",
            configured: false,
            latencyMs: 12,
            message: "IGDB_CLIENT_ID/IGDB_CLIENT_SECRET não configurados no servidor.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    render(
      <PreferencesProvider>
        <MediaScraperTab />
      </PreferencesProvider>,
    );

    const igdbBtn = screen.getByRole("button", {
      name: /Testar fonte agora: IGDB \/ Twitch/i,
    });
    fireEvent.click(igdbBtn);

    expect(
      await screen.findByText(/IGDB_CLIENT_ID\/IGDB_CLIENT_SECRET não configurados no servidor/i),
    ).toBeInTheDocument();

    expect(screen.getByText("Teste rápido e Atividade recente")).toBeInTheDocument();
    const quickTitleInput = screen.getByLabelText("Jogo para teste rápido da cascata");
    expect(quickTitleInput).toHaveValue("Super Mario World");

    fireEvent.click(screen.getByRole("button", { name: /Testar enriquecimento em um jogo/i }));
    expect(
      await screen.findByText(/Resultado passo a passo \(Super Mario World\)/i),
    ).toBeInTheDocument();
  });
});
