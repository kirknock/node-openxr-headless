import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The prebuilt keyboard page. Run from the package root (npm run build / web:dev), so paths are relative to this file.
export default defineConfig({
  root: here('.'),
  // The page is served at /keyboard and its files under /keyboard/ (src/keyboard-page.ts).
  base: '/keyboard/',
  cacheDir: here('../node_modules/.vite-web'),
  plugins: [react()],
  build: {
    // The page carries every XKB layout's keys (xkb-layouts.json), about 0.8 MB minified.
    chunkSizeWarningLimit: 1000,
    outDir: here('../dist/keyboard-page'),
    emptyOutDir: true,
  },
  server: { port: 5174 },
})
