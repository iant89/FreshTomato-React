import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the build can be served from any folder on the router (e.g. /www/ext/ui/)
  base: './',
  server: {
    host: true,
    allowedHosts: true,
    proxy: {
      '/api/router': {
        target: process.env.ROUTER_URL || 'http://10.251.1.1',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/router/, ''),
      },
    },
  },
});
