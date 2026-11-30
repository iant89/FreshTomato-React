import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { ftRouterProxy } from './ft-router-proxy';

export default defineConfig({
  plugins: [react(), ftRouterProxy()],
  // Relative asset paths so the build can be served from any folder on the router (e.g. /www/ext/ui/)
  base: './',
  server: {
    host: true,
    allowedHosts: true,
    proxy: {
      // Fallback target used when Router Connection is left empty
      '/api/router': {
        target: process.env.ROUTER_URL || 'http://10.251.1.1',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/router/, ''),
      },
    },
  },
});
