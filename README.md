# vid-save

A lightweight React + TypeScript app for downloading videos from a URL: YouTube, Vimeo, X/Twitter,
Reddit, TikTok, direct `.mp4` links and [~1800 other sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

- **Frontend:** React 19 + Vite, one component, no UI libraries.
- **Backend:** ~150 lines of plain Node (no npm dependencies) that wrap [yt-dlp](https://github.com/yt-dlp/yt-dlp).

A backend is required: browsers can't fetch video from other sites (CORS), and most sites don't
expose a direct file URL. yt-dlp handles that part.

## Requirements

- Node.js ≥ 22.6 (runs the TypeScript server directly, without a build step)
- `yt-dlp` on your `PATH`: `pip install yt-dlp` or `brew install yt-dlp`
- `ffmpeg` (optional, but needed to merge separate video and audio streams for best quality)

## Run

```bash
npm install
npm run dev        # dev: http://localhost:5173 (the API is served by the same Vite server)

npm run build
npm start          # production: http://localhost:8787 (PORT=… to change)
```

## How it works

| Endpoint | What it does |
| --- | --- |
| `GET /api/info?url=…` | `yt-dlp -J`: returns the title, thumbnail and list of formats |
| `GET /api/download?url=…&format=…` | Downloads to a temp dir, streams the file back as an attachment, then deletes it |

`format` is any yt-dlp [format selector](https://github.com/yt-dlp/yt-dlp#format-selection), such as a
format id or `bv*+ba/b`. The UI offers one-click presets (Best / 1080p / 720p / Audio) and the full format list.

Set `YTDLP_PATH` if yt-dlp isn't on your `PATH`. Run `yt-dlp -U` from time to time, because sites change
often.

> Only download content you own or have permission to save, and respect each site's terms of service.
