# vid-save

A lightweight React + TypeScript app for downloading videos from a URL: YouTube, Vimeo, X/Twitter,
Reddit, TikTok, direct `.mp4` links and [~1800 other sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

- **Frontend:** React 19 + Vite, one component, no UI libraries.
- **Backend:** plain Node with no npm dependencies, wrapping [yt-dlp](https://github.com/yt-dlp/yt-dlp),
  which it installs and keeps up to date by itself.

A backend is required: browsers can't fetch video from other sites (CORS), and most sites don't
expose a direct file URL. yt-dlp handles that part.

## Requirements

- Node.js ≥ 22.6 (runs the TypeScript server directly, without a build step)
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
| `GET /api/status` | The yt-dlp version in use and the result of the last update check |

`format` is any yt-dlp [format selector](https://github.com/yt-dlp/yt-dlp#format-selection), such as a
format id or `bv*+ba/b`. The UI offers one-click presets (Best / 1080p / 720p / Audio) and the full format list.

## yt-dlp updates itself

Sites change often, and an old yt-dlp soon stops working with them. You don't need to install or update it:

- When the server starts for the first time, it downloads the official standalone yt-dlp for your OS from
  [GitHub releases](https://github.com/yt-dlp/yt-dlp/releases) into `.yt-dlp/`. Python is not needed.
- It checks for a new release at every start and then every 24 hours.
- If a download fails, it checks for an update right away (at most every 30 minutes). If there is one, it
  installs it and tries the request again.
- Each new version is checked against the release's SHA-256 checksums, then swapped in without
  interrupting downloads already running.

`GET /api/status` shows the installed version and the last check; the page footer shows the version too.

| Variable | Default | Meaning |
| --- | --- | --- |
| `YTDLP_UPDATE_HOURS` | `24` | Hours between checks for updates; `0` turns the schedule off (startup and failure checks still run) |
| `YTDLP_PATH` | (not set) | Use your own yt-dlp instead. It is then never downloaded or updated. |

If GitHub can't be reached and nothing has been downloaded yet, the server uses a `yt-dlp` on your `PATH`.

> Only download content you own or have permission to save, and respect each site's terms of service.
