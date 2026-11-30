import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  plugins: [react()],
  base: './',
  build: {
    outDir: path.resolve(here, '../simulator/public'),
    emptyOutDir: true,
  },
  server: {
    port: 5174,
    fs: { allow: [path.resolve(here, '..')] },
    proxy: {
      '/__sim__': { target: 'http://localhost:8123', changeOrigin: true },
    },
  },
});
