# SAUDADES

Frontend de emulação com visual de console para **Consoles**, **Portáteis** e **Arcade** — pensado para navegação fluida por **teclado, mouse ou controle (gamepad)**, com catálogo de exemplo, player web integrado, speedrun, conquistas e agente desktop opcional.

<!-- TODO: Substitua pela URL real da Live Demo (ex.: Vercel, Netlify ou Cloudflare Pages) -->
> **Live Demo:** `https://<!-- TODO: sua-url-de-demo -->`

<!-- TODO: Adicione capturas de tela ou GIF de demonstração em docs/ ou URL pública -->
<!--
![Home em carrossel do SAUDADES](docs/home-preview.png)
![Biblioteca de console e detalhes do jogo](docs/console-preview.png)
-->

---

## Principais Funcionalidades

- **Interface em estilo console:** carrossel centralizado com 57 sistemas (Consoles, Portáteis e Arcade), paleta de cores dinâmica por plataforma e telas do Hub em tela cheia (`Configurações`, `Controles`, `Consoles Favoritos`, `Histórico` e `Pesquisar`).
- **Controle universal:** suporte a teclado e gamepad com remapeamento por console, calibração de controles genéricos, navegação em modais e pausa automática durante diálogos.
- **Player Web integrado:** suporte a ROMs locais do próprio usuário via navegador (EmulatorJS), com Turbo por tecla/botão, cronômetro/splits de **Speedrun** (incluindo *Modo Rigoroso*) e persistência de progresso local.
- **Modelos de capa & mídias:** suporte extensível a templates de capa (ex.: SNES e Master System), representação de mídia física (cartucho/disco), galeria de telas e enriquecimento opcional de metadados.
- **Conquistas / Desafios:** criação e acompanhamento manual de conquistas por jogo, com geração automática opcional via servidor quando `GEMINI_API_KEY` está configurada.
- **Google Drive & Agente PC (opcionais):** sincronização de biblioteca/saves com Google Drive (ou **Modo Demonstração Local** sem login) e agente desktop em Electron para execução em emuladores nativos.
- **Modo Demonstração (`VITE_DEMO_MODE=true`):** vitrine segura para portfólio usando os jogos clássicos de exemplo do projeto, com histórico e consoles favoritos pré-carregados, selo discreto e zero chamadas externas pagas ou popups OAuth.

---

## Stack Técnica

- **Frontend:** React 19, TypeScript, TanStack Start, TanStack Router, TanStack Query
- **Estilo:** Tailwind CSS v4, Radix UI, Lucide Icons
- **Build & Testes:** Vite 8, Nitro (`NITRO_PRESET` configurável), Vitest, Testing Library, ESLint, Prettier
- **Desktop / Agente Local (opcional):** Electron (`electron/main.ts` e `electron/local-agent.ts`)

---

## Arquitetura & Segurança

```text
├── src/
│   ├── routes/         # Home, página por console (/sistema/$systemId) e busca (/pesquisar)
│   ├── components/     # UI do console, Hub em tela cheia, controles, player web e speedrun
│   ├── data/           # Catálogo de 57 sistemas, jogos/artes de exemplo e templates de capa
│   ├── lib/            # Biblioteca, preferências, modo demo, sync, scraping e cliente do agente
│   └── server.ts       # Rotas server-side (/api/*) + headers básicos de segurança
├── electron/           # App desktop e agente local HTTP em 127.0.0.1
└── .env.example        # Modelo vazio de variáveis de ambiente
```

### Práticas de segurança aplicadas
- **Nenhuma ROM ou BIOS incluída:** arquivos de jogo pertencem sempre ao usuário.
- **Segredos apenas no servidor:** `GEMINI_API_KEY`, `IGDB_CLIENT_SECRET`, `THEGAMESDB_API_KEY`, `SCREENSCRAPER_DEVID` e `SCREENSCRAPER_DEVPASSWORD` nunca usam prefixo `VITE_` nem vão para o bundle do navegador.
- **Senha do ScreenScraper só em memória:** nunca é salva nem reidratada a partir do `localStorage`.
- **Agente local protegido:** comparação de token em tempo constante (`timingSafeEqual`) e allowlist de CORS em `127.0.0.1`.
- **Headers de segurança nas rotas `/api/*`:** `X-Content-Type-Options: nosniff` e `Referrer-Policy: strict-origin-when-cross-origin`.
- **Clone limpo sem credenciais:** `firebase-applet-config.json` é opcional e ignorado pelo Git; em produção use variáveis `VITE_FIREBASE_*` ou `VITE_GOOGLE_CLIENT_ID`.

---

## Como Rodar Localmente

Pré-requisitos: **Node.js 20+** e **npm**.

```sh
git clone <url-do-repositorio>
cd <pasta-do-repositorio>
npm install
cp .env.example .env
```

### 1. Modo Demonstração (Portfólio / sem chaves externas)
Ideal para avaliação rápida ou hospedagem pública sem OAuth e sem chaves de API:

```sh
VITE_DEMO_MODE=true npm run dev
```

Ou para gerar o build de produção em modo demonstração:

```sh
VITE_DEMO_MODE=true npm run build
```

No modo demo:
- jogos clássicos de exemplo, **Consoles Favoritos** e **Histórico** já vêm populados (se o `localStorage` estiver vazio);
- Google Drive direciona para o **Modo Demonstração Local** (sem popup OAuth);
- geração de conquistas por IA, ScreenScraper/IGDB/TheGamesDB e ping local ao Agente PC ficam desativados sem erros no console;
- clicar em **Jogar** sem ROM exibe aviso de portfólio explicando que nenhuma ROM acompanha a demo, permitindo ao visitante selecionar um arquivo local se desejar testar o player web.

### 2. Modo Completo (com integrações opcionais)
Preencha no `.env` apenas as variáveis que deseja ativar (todas são opcionais — consulte `.env.example`):

```sh
npm run dev
```

### Comandos úteis

```sh
npm run test             # Executa a suíte Vitest
npm run lint             # ESLint + Prettier check
npx tsc --noEmit         # Verificação de tipos TypeScript
npm run build            # Build de produção padrão (node-server)
npm start                # Inicia o servidor compilado na porta 3000
npm run electron:compile # Compila o app/agente Electron
npm run electron:start   # Compila e inicia o Electron localmente
```

---

## Deploy (Vercel, Netlify, Cloudflare Pages ou Node)

O `vite.config.ts` lê a variável `NITRO_PRESET` (padrão: `node-server`):

| Plataforma | Comando de Build |
| :--- | :--- |
| **Vercel** | `NITRO_PRESET=vercel VITE_DEMO_MODE=true npm run build` |
| **Netlify** | `NITRO_PRESET=netlify VITE_DEMO_MODE=true npm run build` |
| **Cloudflare Pages** | `NITRO_PRESET=cloudflare-pages VITE_DEMO_MODE=true npm run build` |
| **Node / Docker / Railway** | `VITE_DEMO_MODE=true npm run build && npm start` |

---

## Aviso Legal

Este é um projeto **educacional e de portfólio**, sem fins comerciais.
- **Nenhuma ROM, ISO ou BIOS** é distribuída, hospedada ou baixada por este repositório.
- Nomes de consoles, logotipos, capas e títulos de jogos mencionados pertencem aos seus respectivos proprietários e são referenciados apenas para fins ilustrativos e de demonstração de interface.
- As artes de exemplo são carregadas dinamicamente a partir de repositórios comunitários do **libretro-thumbnails** quando acessíveis no navegador.

---

## Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [`LICENSE`](./LICENSE) para mais detalhes.
