import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApi } from './server/api.ts';
import { ytdlpPath } from './server/ytdlp.ts';

// Serve /api/* from the same dev server, so `npm run dev` is all you need.
const api = (): Plugin => ({
  name: 'vid-save-api',
  configureServer(server) {
    ytdlpPath().catch((e) => console.error(`[yt-dlp] ${e.message}`));
    server.middlewares.use(async (req, res, next) => {
      if (!(await handleApi(req, res))) next();
    });
  },
});

export default defineConfig({ plugins: [react(), api()] });
