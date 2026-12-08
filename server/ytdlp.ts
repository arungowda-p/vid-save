// Keeps a private copy of yt-dlp installed and up to date, so nobody has to.
//
// - On first use it downloads the official standalone binary for this OS from
//   GitHub releases into ./.yt-dlp/ (no Python or pip needed).
// - It checks for a new release on startup and then every YTDLP_UPDATE_HOURS
//   (default 24; 0 turns the schedule off), and again (at most every 30 min) when
//   an extraction fails, since a failure usually means a site changed.
// - Every download is checked against the release's SHA2-256SUMS, then swapped
//   in atomically, so downloads that are already running are not affected.
//
// Set YTDLP_PATH to use your own yt-dlp instead; it is then never touched.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const REPO = 'https://github.com/yt-dlp/yt-dlp/releases';
const DIR = resolve(import.meta.dirname, '../.yt-dlp');
const UPDATE_HOURS = Number(process.env.YTDLP_UPDATE_HOURS ?? 24);
const ON_FAILURE_MIN_GAP_MS = 30 * 60_000;

function assetName(): string {
  const { platform, arch } = process;
  if (platform === 'win32') return arch === 'arm64' ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  return 'yt-dlp'; // generic zipapp, needs python3
}

const ASSET = assetName();
const MANAGED = resolve(DIR, ASSET);

export interface YtdlpStatus {
  path: string;
  version: string | null;
  managed: boolean;
  lastCheck: string | null;
  lastError: string | null;
}

const state: YtdlpStatus = {
  path: process.env.YTDLP_PATH || MANAGED,
  version: null,
  managed: !process.env.YTDLP_PATH,
  lastCheck: null,
  lastError: null,
};
let lastCheckMs = 0;
let inFlight: Promise<boolean> | null = null;
let ready: Promise<void> | null = null;

const log = (msg: string) => console.log(`[yt-dlp] ${msg}`);

function versionOf(bin: string): Promise<string | null> {
  return new Promise((done) =>
    execFile(bin, ['--version'], { timeout: 30_000 }, (err, out) => done(err ? null : out.trim())),
  );
}

/**
 * The latest release tag, read from where a /latest/download/ link redirects.
 * No GitHub API involved, so there are no rate limits or tokens.
 */
async function latestTag(): Promise<string> {
  const res = await fetch(`${REPO}/latest/download/SHA2-256SUMS`, { method: 'HEAD', redirect: 'manual' });
  const tag = res.headers.get('location')?.match(/\/download\/([^/?#]+)\//)?.[1];
  if (!tag) throw new Error(`could not read the latest release (HTTP ${res.status})`);
  return decodeURIComponent(tag);
}

async function fetchBytes(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function install(tag: string): Promise<void> {
  const base = `${REPO}/download/${tag}`;
  const [bin, sums] = await Promise.all([
    fetchBytes(`${base}/${ASSET}`),
    fetchBytes(`${base}/SHA2-256SUMS`).then((b) => b.toString('utf8')),
  ]);
  const expected = sums.split('\n').find((l) => l.trim().endsWith(` ${ASSET}`))?.split(/\s+/)[0];
  const actual = createHash('sha256').update(bin).digest('hex');
  if (!expected || expected !== actual) throw new Error(`checksum mismatch for ${ASSET} ${tag}`);

  await mkdir(DIR, { recursive: true });
  const tmp = `${MANAGED}.download`;
  await writeFile(tmp, bin);
  await chmod(tmp, 0o755);
  try {
    await rename(tmp, MANAGED); // atomic on POSIX; running processes keep the old file
  } catch {
    // Windows cannot replace a running .exe: move it aside first.
    await rm(`${MANAGED}.old`, { force: true }).catch(() => {});
    await rename(MANAGED, `${MANAGED}.old`);
    await rename(tmp, MANAGED);
  }
}

/** Install yt-dlp if missing, or update it if a newer release exists. Returns true if it changed. */
export function checkForUpdate(reason: string): Promise<boolean> {
  if (!state.managed) return Promise.resolve(false);
  inFlight ??= (async () => {
    lastCheckMs = Date.now();
    state.lastCheck = new Date(lastCheckMs).toISOString();
    try {
      const [tag, current] = await Promise.all([latestTag(), existsSync(MANAGED) ? versionOf(MANAGED) : null]);
      if (current === tag) {
        state.version = current;
        state.lastError = null;
        return false;
      }
      log(current ? `updating ${current} -> ${tag} (${reason})` : `installing ${tag}`);
      await install(tag);
      state.version = await versionOf(MANAGED);
      state.lastError = null;
      log(`ready: ${state.version}`);
      return true;
    } catch (e) {
      state.lastError = e instanceof Error ? e.message : String(e);
      log(`update check failed: ${state.lastError}`);
      if (existsSync(MANAGED)) state.version ??= await versionOf(MANAGED);
      return false;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Called when yt-dlp fails: update if one is available (throttled), and say whether to retry. */
export async function updateAfterFailure(): Promise<boolean> {
  if (!state.managed || Date.now() - lastCheckMs < ON_FAILURE_MIN_GAP_MS) return false;
  return checkForUpdate('a download failed');
}

/**
 * Resolves the yt-dlp binary to run. The first call installs it if needed and
 * starts the update schedule. If the managed copy can't be installed (offline),
 * it falls back to a `yt-dlp` on PATH.
 */
export async function ytdlpPath(): Promise<string> {
  ready ??= (async () => {
    if (!state.managed) {
      state.version = await versionOf(state.path);
      return;
    }
    await checkForUpdate('startup');
    if (UPDATE_HOURS > 0) {
      setInterval(() => void checkForUpdate('scheduled'), UPDATE_HOURS * 3_600_000).unref();
    }
  })();
  await ready;
  if (state.managed && !existsSync(MANAGED)) {
    if (await versionOf('yt-dlp')) return 'yt-dlp';
    throw new Error(`yt-dlp could not be downloaded (${state.lastError ?? 'unknown error'})`);
  }
  return state.path;
}

export function ytdlpStatus(): YtdlpStatus {
  return { ...state };
}
