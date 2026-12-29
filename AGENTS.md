<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Game library lives in browser storage via `src/lib/library.tsx`; pure rules sit in `src/lib/library-core.ts` (tested) so a cloud/Drive sync can later replace storage without touching UI.
- Per-console colors live in each system's `palette` (`src/data/systems.ts`) and are applied as inline CSS vars (`--brand`, `--brand-2`, `--console-base`) via `consoleStyle()` in `src/lib/console-theme.ts`; utilities must read those vars directly (not :root-composed tokens) so nested scopes recolor.
- Saved libraries track `seededSystems` so consoles added later get sample games once, without reviving samples the user deleted.
- Keyboard and gamepad input go through `useControls` (`src/hooks/use-controls.ts`); it pauses while any dialog is open.
- Console photos must have transparent backgrounds: use Commons PNGs, or a locally cut-out WebP in `src/assets/consoles/` when Commons has none or the user supplies a photo, because the UI draws them straight on the themed background with no frame.
- Game screens are stored as fixed slots in `SCREENSHOT_SLOTS` order (Menu, Gameplay 1–5) with "" for an empty slot, so a screen keeps its position when earlier ones are missing.
- Sample game art (box, title screen, gameplay) comes from the libretro-thumbnails GitHub repos via `src/data/seed-art.ts`; thumbnails.libretro.com refused browser image requests. Bump the library storage version and migrate with `addSeedArt` when seed art changes.
- Physical media is drawn as the cartridge or disc (chosen by each system's `media`) layered in front of the box; a full photo in `mediaUrl` replaces the drawing.
- The home carousel keeps the active console centered (side padding of half the track) and selects whichever card sits in the middle after a wheel, drag or swipe; console photos appear only in the carousel on the home page.
