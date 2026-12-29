import {
  EMULATORS,
  type DesktopPlatform,
  type EmulatorId,
  type EmulatorSpec,
} from "@/data/emulators";

export type UpdateStatus = "not-installed" | "up-to-date" | "update-available";

export interface EmulatorUpdateInfo {
  emulatorId: EmulatorId;
  status: UpdateStatus;
  installedVersion: string | null;
  latestVersion: string | null;
  downloadUrl: string | null;
  releaseUrl: string;
  publishedAt: string | null;
  checkedAt: string;
  fromCache: boolean;
  error?: string | undefined;
}

interface CachedReleaseEntry {
  latestVersion: string;
  downloadUrl: string | null;
  releaseUrl: string;
  publishedAt: string | null;
  checkedAt: string;
  etag?: string | undefined;
}

interface UpdateCacheStore {
  version: 1;
  entries: Partial<Record<EmulatorId, CachedReleaseEntry>>;
  rateLimitRemaining?: number | undefined;
  rateLimitResetAt?: number | undefined;
}

const UPDATE_CACHE_KEY = "nexo-emulator-updates-v1";
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 horas

export function detectHostPlatform(platform: DesktopPlatform | "web"): DesktopPlatform {
  if (platform === "win32" || platform === "linux" || platform === "darwin") return platform;
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes("linux")) return "linux";
    if (ua.includes("mac")) return "darwin";
  }
  return "win32";
}

export function normalizeVersion(v: string | null | undefined): string {
  if (!v) return "";
  return v.trim().replace(/^v/i, "");
}

export function computeUpdateStatus(
  installedVersion: string | null,
  latestVersion: string | null,
): UpdateStatus {
  if (!installedVersion) return "not-installed";
  if (!latestVersion) return "up-to-date";
  return normalizeVersion(installedVersion) === normalizeVersion(latestVersion)
    ? "up-to-date"
    : "update-available";
}

function loadCache(): UpdateCacheStore {
  if (typeof window === "undefined") return { version: 1, entries: {} };
  try {
    const raw = window.localStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return { version: 1, entries: {} };
    const parsed = JSON.parse(raw) as Partial<UpdateCacheStore>;
    return {
      version: 1,
      entries: parsed.entries ?? {},
      rateLimitRemaining: parsed.rateLimitRemaining,
      rateLimitResetAt: parsed.rateLimitResetAt,
    };
  } catch {
    return { version: 1, entries: {} };
  }
}

function saveCache(store: UpdateCacheStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors.
  }
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
}

interface GithubReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  assets?: GithubAsset[];
}

function pickMatchingAsset(
  assets: GithubAsset[],
  patterns: string[] | undefined,
): GithubAsset | undefined {
  if (!patterns || patterns.length === 0 || assets.length === 0) return undefined;
  for (const pat of patterns) {
    const lowerPat = pat.toLowerCase();
    const match = assets.find((a) => a.name.toLowerCase().includes(lowerPat));
    if (match) return match;
  }
  return undefined;
}

async function fetchGithubRelease(
  spec: EmulatorSpec,
  hostPlatform: DesktopPlatform,
  cached?: CachedReleaseEntry,
): Promise<{ entry: CachedReleaseEntry; rateRemaining?: number; rateResetAt?: number }> {
  const src = spec.source;
  if (src.kind !== "github-release") {
    return fetchDolphinRelease(spec, hostPlatform, cached);
  }

  const endpoint = src.includePrerelease
    ? `https://api.github.com/repos/${src.owner}/${src.repo}/releases?per_page=1`
    : `https://api.github.com/repos/${src.owner}/${src.repo}/releases/latest`;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
  };
  if (cached?.etag) {
    headers["If-None-Match"] = cached.etag;
  }

  const res = await fetch(endpoint, { headers });
  const remHeader = res.headers.get("x-ratelimit-remaining");
  const resetHeader = res.headers.get("x-ratelimit-reset");
  const rateRemaining = remHeader !== null ? Number(remHeader) : undefined;
  const rateResetAt = resetHeader !== null ? Number(resetHeader) * 1000 : undefined;

  if (res.status === 304 && cached) {
    return {
      entry: { ...cached, checkedAt: new Date().toISOString() },
      ...(rateRemaining !== undefined ? { rateRemaining } : {}),
      ...(rateResetAt !== undefined ? { rateResetAt } : {}),
    };
  }

  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}`);
  }

  const json = (await res.json()) as GithubReleaseResponse | GithubReleaseResponse[];
  const rel = Array.isArray(json) ? json[0] : json;
  if (!rel) throw new Error("Nenhuma release encontrada");

  const rawVersion = rel.tag_name || rel.name || "latest";
  const cleanVersion = normalizeVersion(rawVersion);
  const assets = rel.assets ?? [];
  const matched = pickMatchingAsset(assets, src.assetPatterns[hostPlatform]);

  let downloadUrl = matched?.browser_download_url ?? null;
  if (!downloadUrl && src.portableUrlByPlatform?.[hostPlatform]) {
    downloadUrl = src.portableUrlByPlatform[hostPlatform]!.replace("{version}", cleanVersion);
  }

  return {
    entry: {
      latestVersion: rawVersion,
      downloadUrl,
      releaseUrl: rel.html_url ?? spec.officialUrl,
      publishedAt: rel.published_at ?? null,
      checkedAt: new Date().toISOString(),
      etag: res.headers.get("etag") ?? undefined,
    },
    ...(rateRemaining !== undefined ? { rateRemaining } : {}),
    ...(rateResetAt !== undefined ? { rateResetAt } : {}),
  };
}

async function fetchDolphinRelease(
  spec: EmulatorSpec,
  hostPlatform: DesktopPlatform,
  cached?: CachedReleaseEntry,
): Promise<{ entry: CachedReleaseEntry; rateRemaining?: number; rateResetAt?: number }> {
  if (spec.source.kind !== "dolphin-feed") {
    throw new Error("Fonte inválida para Dolphin");
  }

  // Try official Dolphin JSON feed first (works in Electron; browsers may block CORS).
  try {
    const res = await fetch(spec.source.feedUrl, { headers: { Accept: "application/json" } });
    if (res.ok) {
      const items = (await res.json()) as Array<{
        shortrev?: string;
        date?: string;
        url?: string;
        artifacts?: Array<{ system?: string; url?: string }>;
      }>;
      const latest = items[0];
      if (latest?.shortrev) {
        const sysMap: Record<DesktopPlatform, string> = {
          win32: "Windows x64",
          linux: "Linux",
          darwin: "macOS",
        };
        const artifact = latest.artifacts?.find((a) =>
          (a.system ?? "")
            .toLowerCase()
            .includes(sysMap[hostPlatform].split(" ")[0]!.toLowerCase()),
        );
        return {
          entry: {
            latestVersion: latest.shortrev,
            downloadUrl: artifact?.url ?? null,
            releaseUrl: latest.url ?? spec.officialUrl,
            publishedAt: latest.date ?? null,
            checkedAt: new Date().toISOString(),
          },
        };
      }
    }
  } catch {
    // Browser CORS or offline: fall back to GitHub API tags/releases on dolphin-emu/dolphin.
  }

  const gh = spec.source.fallbackGithub;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
  if (cached?.etag) headers["If-None-Match"] = cached.etag;

  const res = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}/tags?per_page=1`, {
    headers,
  });
  const remHeader = res.headers.get("x-ratelimit-remaining");
  const resetHeader = res.headers.get("x-ratelimit-reset");
  const rateRemaining = remHeader !== null ? Number(remHeader) : undefined;
  const rateResetAt = resetHeader !== null ? Number(resetHeader) * 1000 : undefined;

  if (res.status === 304 && cached) {
    return {
      entry: { ...cached, checkedAt: new Date().toISOString() },
      ...(rateRemaining !== undefined ? { rateRemaining } : {}),
      ...(rateResetAt !== undefined ? { rateResetAt } : {}),
    };
  }
  if (!res.ok) throw new Error(`Dolphin check ${res.status}`);
  const tags = (await res.json()) as Array<{ name?: string }>;
  const ver = tags[0]?.name ?? "master";

  return {
    entry: {
      latestVersion: ver,
      downloadUrl: `https://dl.dolphin-emu.org/releases/${normalizeVersion(ver)}/dolphin-${normalizeVersion(ver)}-x64.7z`,
      releaseUrl: spec.officialUrl,
      publishedAt: null,
      checkedAt: new Date().toISOString(),
      etag: res.headers.get("etag") ?? undefined,
    },
    ...(rateRemaining !== undefined ? { rateRemaining } : {}),
    ...(rateResetAt !== undefined ? { rateResetAt } : {}),
  };
}

export async function checkEmulatorUpdate(
  spec: EmulatorSpec,
  installedVersion: string | null,
  platform: DesktopPlatform | "web",
  options: { force?: boolean } = {},
): Promise<EmulatorUpdateInfo> {
  const store = loadCache();
  const cached = store.entries[spec.id];
  const hostPlatform = detectHostPlatform(platform);

  if (cached && !options.force) {
    const age = Date.now() - new Date(cached.checkedAt).getTime();
    if (age >= 0 && age < UPDATE_CHECK_INTERVAL_MS) {
      return {
        emulatorId: spec.id,
        status: computeUpdateStatus(installedVersion, cached.latestVersion),
        installedVersion,
        latestVersion: cached.latestVersion,
        downloadUrl: cached.downloadUrl,
        releaseUrl: cached.releaseUrl,
        publishedAt: cached.publishedAt,
        checkedAt: cached.checkedAt,
        fromCache: true,
      };
    }
  }

  try {
    const { entry, rateRemaining, rateResetAt } = await fetchGithubRelease(
      spec,
      hostPlatform,
      cached,
    );
    store.entries[spec.id] = entry;
    if (rateRemaining !== undefined) store.rateLimitRemaining = rateRemaining;
    if (rateResetAt !== undefined) store.rateLimitResetAt = rateResetAt;
    saveCache(store);

    return {
      emulatorId: spec.id,
      status: computeUpdateStatus(installedVersion, entry.latestVersion),
      installedVersion,
      latestVersion: entry.latestVersion,
      downloadUrl: entry.downloadUrl,
      releaseUrl: entry.releaseUrl,
      publishedAt: entry.publishedAt,
      checkedAt: entry.checkedAt,
      fromCache: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cached) {
      return {
        emulatorId: spec.id,
        status: computeUpdateStatus(installedVersion, cached.latestVersion),
        installedVersion,
        latestVersion: cached.latestVersion,
        downloadUrl: cached.downloadUrl,
        releaseUrl: cached.releaseUrl,
        publishedAt: cached.publishedAt,
        checkedAt: cached.checkedAt,
        fromCache: true,
        error: msg,
      };
    }
    return {
      emulatorId: spec.id,
      status: installedVersion ? "up-to-date" : "not-installed",
      installedVersion,
      latestVersion: null,
      downloadUrl: null,
      releaseUrl: spec.officialUrl,
      publishedAt: null,
      checkedAt: new Date().toISOString(),
      fromCache: false,
      error: msg,
    };
  }
}

export async function checkAllEmulatorUpdates(
  installedVersions: Partial<Record<EmulatorId, string>>,
  platform: DesktopPlatform | "web",
  options: { force?: boolean } = {},
): Promise<{
  results: Record<EmulatorId, EmulatorUpdateInfo>;
  rateLimitRemaining: number | null;
}> {
  const list = await Promise.all(
    EMULATORS.map((spec) =>
      checkEmulatorUpdate(spec, installedVersions[spec.id] ?? null, platform, options),
    ),
  );
  const results = {} as Record<EmulatorId, EmulatorUpdateInfo>;
  for (const item of list) {
    results[item.emulatorId] = item;
  }
  const store = loadCache();
  return {
    results,
    rateLimitRemaining: store.rateLimitRemaining ?? null,
  };
}
