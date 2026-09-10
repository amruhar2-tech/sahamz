import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Static build, served by the nginx already running (`ADR-004`, `ARCHITECTURE.md §4`).
 * No SSR: the VPS has ~2.4 GB free and this is a data dashboard, not a page that needs
 * SEO or first-paint HTML.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    // `API_PORT` in `.env`. Proxied in development so the app calls `/api/*` in both
    // places and no code branches on the environment.
    proxy: { '/api': { target: 'http://127.0.0.1:8080', changeOrigin: true } },
  },
  build: { outDir: 'dist', sourcemap: true },
})
