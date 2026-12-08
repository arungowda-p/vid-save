import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApi } from './server/api.ts';

// Serve /api/* from the same dev server, so `npm run dev` is all you need.
const api = (): Plugin => ({
  name: 'vid-save-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!(await handleApi(req, res))) next();
    });
  },
});

export default defineConfig({ plugins: [react(), api()] });
