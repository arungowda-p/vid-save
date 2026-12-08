import { useEffect, useState, type FormEvent } from 'react';
import type { Format, VideoInfo } from './types.ts';

// yt-dlp format selectors for the one-click options.
const PRESETS = [
  { label: 'Best quality (MP4)', format: 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b' },
  { label: '1080p', format: 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080]/bv*[height<=1080]+ba' },
  { label: '720p', format: 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/bv*[height<=720]+ba' },
  { label: 'Audio only', format: 'ba[ext=m4a]/ba' },
];

const downloadHref = (url: string, format: string) =>
  `/api/download?${new URLSearchParams({ url, format })}`;

function formatBytes(n: number | null) {
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

function formatDuration(s: number | null) {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return [h, m, sec].filter((v, i) => v || i > 0).map((v, i) => (i ? String(v).padStart(2, '0') : v)).join(':');
}

function kind(f: Format) {
  if (f.vcodec && f.acodec) return 'video + audio';
  if (f.vcodec) return 'video only';
  if (f.acodec) return 'audio only';
  return 'file';
}

export default function App() {
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [started, setStarted] = useState(false);
  const [ytdlpVersion, setYtdlpVersion] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then((s) => setYtdlpVersion(s.version ?? null))
      .catch(() => {});
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setLoading(true); setError(''); setInfo(null); setShowAll(false); setStarted(false);
    try {
      const res = await fetch(`/api/info?${new URLSearchParams({ url: url.trim() })}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setInfo(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const src = info?.webpageUrl ?? url.trim();

  return (
    <main>
      <h1>⬇ vid-save</h1>
      <p className="sub">Paste a link to a video page or file and download it.</p>

      <form onSubmit={onSubmit}>
        <input
          type="url"
          required
          placeholder="https://…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoFocus
        />
        <button disabled={loading}>{loading ? 'Looking…' : 'Fetch'}</button>
      </form>

      {error && <p className="error">{error}</p>}

      {info && (
        <section className="card">
          <div className="meta">
            {info.thumbnail && <img src={info.thumbnail} alt="" referrerPolicy="no-referrer" />}
            <div>
              <h2>{info.title}</h2>
              <p className="muted">
                {[info.site, info.uploader, formatDuration(info.duration)].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>

          <div className="presets" onClick={(e) => (e.target as HTMLElement).tagName === 'A' && setStarted(true)}>
            {PRESETS.map((p) => (
              <a key={p.label} className="btn" href={downloadHref(src, p.format)} download>
                {p.label}
              </a>
            ))}
          </div>
          {started && (
            <p className="muted small">
              Preparing your file — the server fetches the video first, so the browser download may
              take a moment to appear.
            </p>
          )}

          {info.formats.length > 0 && (
            <button className="link" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Hide' : 'Show'} formats ({info.formats.length})
            </button>
          )}

          {showAll && (
            <table>
              <thead>
                <tr><th>Resolution</th><th>Type</th><th>Ext</th><th>Size</th><th></th></tr>
              </thead>
              <tbody>
                {info.formats.map((f) => (
                  <tr key={f.id}>
                    <td>{f.resolution}{f.fps ? ` ${Math.round(f.fps)}fps` : ''} <span className="muted">{f.note}</span></td>
                    <td>{kind(f)}</td>
                    <td>{f.ext}</td>
                    <td>{formatBytes(f.filesize)}</td>
                    <td>
                      <a href={downloadHref(src, f.id)} download onClick={() => setStarted(true)}>Download</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <footer className="muted small">
        Powered by yt-dlp{ytdlpVersion ? ` ${ytdlpVersion} (updates automatically)` : ''}. Only download content you have the right to save.
      </footer>
    </main>
  );
}
