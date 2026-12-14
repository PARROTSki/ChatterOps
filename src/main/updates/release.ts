/*
  New versions on GitHub, in plain Node (no Electron, unit-tested): comparing versions, reading GitHub's "latest
  release" answer, picking a Mac's disk image, and the Mac's check (GET /repos/{owner}/{repo}/releases/latest).
  Releases are made by .github/workflows/build.yml when a version tag (v1.0.1…) is pushed.
*/

/** Where the releases are (electron-builder.yml's `publish` says the same for Windows). */
export const REPO = { owner: 'PARROTSki', repo: 'ChatterOps' } as const;
export const GITHUB_API = 'https://api.github.com';
export const RELEASES_PAGE = `https://github.com/${REPO.owner}/${REPO.repo}/releases/latest`;

/** The words for a check that couldn't reach the internet (shared with the Windows way: policy.ts). */
export const OFFLINE_WORDS = 'Couldn’t check for updates: there’s no internet connection right now. ChatterOps tries again later.';
export const BUSY_WORDS = 'Couldn’t check for updates right now. ChatterOps tries again later.';

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** "beta.1" → ['beta', '1']; empty for a release. */
  pre: string[];
}

const VERSION = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** "v1.2.3", "1.2.3-beta.1" → its parts; null when it isn't a version. */
export function parseVersion(text: unknown): Version | null {
  if (typeof text !== 'string') return null;
  const m = VERSION.exec(text.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split('.') : [] };
}

/** The version as people read it: "1.2.3" (no v). */
export function versionText(v: Version): string {
  return `${v.major}.${v.minor}.${v.patch}${v.pre.length ? `-${v.pre.join('.')}` : ''}`;
}

function comparePre(a: string[], b: string[]): number {
  // A release (no "-beta…") comes after its own pre-releases.
  if (!a.length || !b.length) return a.length === b.length ? 0 : a.length ? -1 : 1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    const x = a[i];
    const y = b[i];
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    } else if (xn !== yn) {
      // Numbers come before words.
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** -1, 0 or 1, as semantic versioning orders them. A version that can't be read counts as older than any that can. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x === y ? 0 : x ? 1 : -1;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  return comparePre(x.pre, y.pre);
}

/** `candidate` is a newer version than `current`. Pre-releases are never offered (the releases page's "latest" isn't one). */
export function isNewer(candidate: string, current: string): boolean {
  const c = parseVersion(candidate);
  return !!c && !c.pre.length && compareVersions(candidate, current) > 0;
}

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number | null;
}

export interface Release {
  tag: string;
  /** "1.0.1" */
  version: string;
  /** The release's page on GitHub. */
  page: string;
  assets: ReleaseAsset[];
}

const GITHUB = /^https:\/\/github\.com\//i;

/** GitHub's answer to GET /repos/{owner}/{repo}/releases/latest; null when it isn't a release we can offer. */
export function readRelease(json: unknown): Release | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const version = parseVersion(r.tag_name);
  if (!version || version.pre.length) return null;
  const page = typeof r.html_url === 'string' && GITHUB.test(r.html_url) ? r.html_url : RELEASES_PAGE;
  const assets: ReleaseAsset[] = [];
  for (const raw of Array.isArray(r.assets) ? r.assets : []) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Record<string, unknown>;
    // Only GitHub's own download addresses are ever opened.
    if (typeof a.name !== 'string' || typeof a.browser_download_url !== 'string' || !GITHUB.test(a.browser_download_url)) continue;
    assets.push({ name: a.name, url: a.browser_download_url, size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : null });
  }
  return { tag: String(r.tag_name), version: versionText(version), page, assets };
}

/**
 * The disk image for this Mac: Apple Silicon (arm64: M1, M2…) or Intel (x64). An Apple Silicon Mac can also run the
 * Intel one (Rosetta), so it gets that when there's no arm64 image; an Intel Mac never gets an arm64 one. A universal
 * image suits both.
 */
export function dmgFor(release: Release, arch: string): ReleaseAsset | null {
  const dmgs = release.assets.filter((a) => /\.dmg$/i.test(a.name));
  const is = (a: ReleaseAsset, word: string) => new RegExp(`(^|[-_.])${word}([-_.]|$)`, 'i').test(a.name.replace(/\.dmg$/i, ''));
  const arm = dmgs.find((a) => is(a, 'arm64'));
  const intel = dmgs.find((a) => is(a, 'x64') || is(a, 'x86_64') || is(a, 'intel'));
  const universal = dmgs.find((a) => is(a, 'universal'));
  const plain = dmgs.length === 1 && !arm && !intel ? dmgs[0] : undefined;
  if (arch === 'arm64') return arm ?? universal ?? intel ?? plain ?? null;
  return intel ?? universal ?? plain ?? null;
}

export type GitHubCheck =
  | { kind: 'newer'; release: Release; download: string }
  | { kind: 'current'; latest: string | null }
  | { kind: 'error'; words: string; detail: string };

export interface GitHubCheckOptions {
  /** The running version, "1.0.0". */
  version: string;
  /** This Mac's chip, for its disk image. */
  arch: string;
  apiBase?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Asks GitHub for the latest release (the Mac way: it's offered as a download). Never throws. */
export async function checkGitHub(o: GitHubCheckOptions): Promise<GitHubCheck> {
  const base = (o.apiBase ?? GITHUB_API).replace(/\/+$/, '');
  const url = `${base}/repos/${REPO.owner}/${REPO.repo}/releases/latest`;
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        // GitHub refuses requests without one.
        'User-Agent': `ChatterOps/${o.version}`,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
    });
  } catch (err) {
    return { kind: 'error', words: OFFLINE_WORDS, detail: String((err as Error)?.message ?? err) };
  }
  // No release yet: nothing newer.
  if (res.status === 404) return { kind: 'current', latest: null };
  if (!res.ok) return { kind: 'error', words: BUSY_WORDS, detail: `GitHub answered ${res.status}` };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { kind: 'error', words: BUSY_WORDS, detail: 'GitHub’s answer couldn’t be read' };
  }
  const release = readRelease(json);
  if (!release) {
    const r = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
    const tag = parseVersion(r?.tag_name);
    // A draft or a test version ("1.1.0-beta.1") is never offered: nothing newer for everyone. (GitHub's "latest"
    // leaves them out anyway.)
    if (r && (r.draft === true || r.prerelease === true || (tag && tag.pre.length))) return { kind: 'current', latest: null };
    return { kind: 'error', words: BUSY_WORDS, detail: 'GitHub’s latest release has no version number' };
  }
  if (!isNewer(release.version, o.version)) return { kind: 'current', latest: release.version };
  return { kind: 'newer', release, download: dmgFor(release, o.arch)?.url ?? release.page };
}
