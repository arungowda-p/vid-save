// Minimal, dependency-free API around yt-dlp.
//   GET /api/info?url=...                 -> video metadata + available formats
//   GET /api/download?url=...&format=...  -> the video file as an attachment
//   GET /api/status                       -> installed yt-dlp version and update status
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateAfterFailure, ytdlpPath, ytdlpStatus } from './ytdlp.ts';

const COMMON_ARGS = ['--no-playlist', '--no-warnings', '--no-progress'];

export interface Format {
  id: string;
  ext: string;
  resolution: string;
  height: number | null;
  fps: number | null;
  filesize: number | null;
  vcodec: string | null;
  acodec: string | null;
  note: string;
}

export interface VideoInfo {
  title: string;
  thumbnail: string | null;
  duration: number | null;
  uploader: string | null;
  site: string;
  webpageUrl: string;
  formats: Format[];
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function parseUrl(raw: string | null): string {
  if (!raw) throw new HttpError(400, 'Missing "url" parameter');
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'Invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new HttpError(400, 'Only http(s) URLs are supported');
  }
  return u.toString();
}

/**
 * Run yt-dlp and collect stdout. If it fails, update yt-dlp when a newer release
 * exists and try once more, because extraction errors usually mean a site changed.
 */
async function run(args: string[], beforeRetry?: () => Promise<void>): Promise<string> {
  try {
    return await runOnce(await ytdlpPath(), args);
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 422 || !(await updateAfterFailure())) throw e;
    await beforeRetry?.();
    return runOnce(await ytdlpPath(), args);
  }
}

/** Run yt-dlp once (no shell, args passed verbatim) and collect stdout. */
function runOnce(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e: NodeJS.ErrnoException) =>
      reject(
        new HttpError(
          500,
          e.code === 'ENOENT' ? `yt-dlp not found at ${bin} (see README)` : e.message,
        ),
      ),
    );
    proc.on('close', (code) => {
      if (code === 0) return resolve(out);
      const msg = err.split('\n').find((l) => l.startsWith('ERROR:')) ?? err.trim();
      const clean = msg.replace(/^ERROR:\s*/, '').replace(/;\s*please report this issue[\s\S]*$/, '');
      reject(new HttpError(422, clean || `yt-dlp exited with ${code}`));
    });
  });
}

async function getInfo(url: string): Promise<VideoInfo> {
  const j = JSON.parse(await run([...COMMON_ARGS, '-J', '--', url]));
  const formats: Format[] = (j.formats ?? [])
    .filter((f: any) => f.format_id && f.ext !== 'mhtml' && f.protocol !== 'mhtml')
    .map((f: any) => ({
      id: String(f.format_id),
      ext: f.ext,
      resolution:
        f.resolution ??
        (f.height ? `${f.width ?? '?'}x${f.height}` : f.vcodec === 'none' ? 'audio only' : 'unknown'),
      height: f.height ?? null,
      fps: f.fps ?? null,
      filesize: f.filesize ?? f.filesize_approx ?? null,
      vcodec: f.vcodec && f.vcodec !== 'none' ? f.vcodec : null,
      acodec: f.acodec && f.acodec !== 'none' ? f.acodec : null,
      note: f.format_note ?? '',
    }))
    .reverse(); // yt-dlp lists worst -> best
  return {
    title: j.title ?? 'video',
    thumbnail: j.thumbnail ?? null,
    duration: j.duration ?? null,
    uploader: j.uploader ?? j.channel ?? null,
    site: j.extractor_key ?? j.extractor ?? 'generic',
    webpageUrl: j.webpage_url ?? url,
    formats,
  };
}

async function download(url: string, format: string, res: ServerResponse) {
  if (!format || format.length > 200) throw new HttpError(400, 'Invalid "format" parameter');
  const dir = await mkdtemp(join(tmpdir(), 'vid-save-'));
  const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => {});
  try {
    const clearDir = async () => {
      for (const f of await readdir(dir)) await rm(join(dir, f), { recursive: true, force: true });
    };
    await run(
      [
        ...COMMON_ARGS,
        '-f', format,
        '--merge-output-format', 'mp4',
        '--restrict-filenames',
        '-o', join(dir, '%(title).150B.%(ext)s'),
        '--', url,
      ],
      clearDir,
    );
    const file = (await readdir(dir)).find((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (!file) throw new HttpError(500, 'Download produced no file');
    const path = join(dir, file);
    const { size } = await stat(path);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': size,
      'Content-Disposition': `attachment; filename="${file.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
    });
    const stream = createReadStream(path);
    stream.pipe(res);
    await new Promise<void>((resolve) => {
      res.on('close', resolve);
      stream.on('error', () => { res.destroy(); resolve(); });
    });
  } finally {
    await cleanup();
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** Handles /api/* requests. Returns false if the request is not for the API. */
export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost');
  if (!pathname.startsWith('/api/')) return false;
  try {
    if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
    if (pathname === '/api/info') {
      sendJson(res, 200, await getInfo(parseUrl(searchParams.get('url'))));
    } else if (pathname === '/api/status') {
      sendJson(res, 200, ytdlpStatus());
    } else if (pathname === '/api/download') {
      await download(parseUrl(searchParams.get('url')), searchParams.get('format') ?? '', res);
    } else {
      throw new HttpError(404, 'Not found');
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    const message = e instanceof Error ? e.message : String(e);
    if (!res.headersSent) sendJson(res, status, { error: message });
    else res.destroy();
  }
  return true;
}
