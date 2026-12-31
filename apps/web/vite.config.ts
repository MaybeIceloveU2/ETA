import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const api = process.env.API_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  // Two pages: the passenger map, and the admin at /admin/, which does not load MapLibre
  input: {
    main: resolve(import.meta.dirname, 'index.html'),
    admin: resolve(import.meta.dirname, 'admin/index.html'),
  },
  server: {
    port: 5173,
    // Same origin in dev: the browser talks to Vite, Vite forwards to the API
    proxy: {
      '/api': api,
      '/health': api,
      '/socket.io': { target: api, ws: true },
    },
  },
  build: {
    // MapLibre is most of this bundle (~1.3 MB, ~380 kB gzipped); it caches well as one file
    chunkSizeWarningLimit: 1500,
  },
  test: {
    include: ['src/**/*.spec.ts'],
  },
});
