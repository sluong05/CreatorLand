/**
 * Build of the iPhone app's web layer (mobile/): the same React/TypeScript core
 * and render code as the desktop renderer, bundled for Capacitor's WKWebView.
 * Output: mobile/dist, which `npx cap sync ios` copies into ios/App.
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

export default defineConfig({
  root: here,
  base: './',
  resolve: {
    alias: {
      '@core': resolve(root, 'src/core'),
      '@shared': resolve(root, 'src/shared'),
      '@renderer': resolve(root, 'src/renderer/src'),
      '@mobile': resolve(here, 'src')
    }
  },
  plugins: [react()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'safari16',
    chunkSizeWarningLimit: 4000
  }
})
