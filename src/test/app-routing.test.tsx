import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });
  it("matches routes for Arcade, Neo Geo AES/CD, PS4, N-Gage, and Channel F", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    for (const path of [
      "/sistema/arcade",
      "/sistema/neogeo-aes",
      "/sistema/neogeocd",
      "/sistema/ps4",
      "/sistema/ngage",
      "/sistema/channelf",
    ]) {
      const matches = router.matchRoutes(path);
      expect(matches.at(-1)?.routeId).toBe("/sistema/$systemId");
    }
  });

  it("matches /pesquisar and deep-linked /sistema/snes?game= routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const searchMatches = router.matchRoutes("/pesquisar");
    expect(searchMatches.at(-1)?.routeId).toBe("/pesquisar");

    const deepLinkMatches = router.matchRoutes("/sistema/snes", { game: "seed-snes-0" });
    expect(deepLinkMatches.at(-1)?.routeId).toBe("/sistema/$systemId");
  });
});
