import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const alias = {
  '@core': resolve(__dirname, 'src/core'),
  '@shared': resolve(__dirname, 'src/shared')
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        // Native ONNX runtime (raw model sessions in the AI worker); shipped unpacked by electron-builder.yml.
        external: ['onnxruntime-node'],
        // ai-worker runs local AI models in an Electron utility process (src/main/ai/worker.ts).
        // stabilize-worker measures camera motion in a worker thread (src/main/analysis/stabilizeWorker.ts).
        // ball-worker tracks a tennis ball for the Follow ball camera (src/main/analysis/ballWorker.ts).
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'ai-worker': resolve(__dirname, 'src/main/ai/worker.ts'),
          'stabilize-worker': resolve(__dirname, 'src/main/analysis/stabilizeWorker.ts'),
          'ball-worker': resolve(__dirname, 'src/main/analysis/ballWorker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: { ...alias, '@renderer': resolve(__dirname, 'src/renderer/src') }
    },
    plugins: [react()],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') }
    }
  }
})
