import path from 'node:path'
import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts: vitest bundles its own Vite types, which clash with the app's Vite 8 plugin types.
export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
})
