import fs from 'node:fs'
import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'

function excludeHighResModelsPlugin(): Plugin {
  return {
    name: 'exclude-high-res-models',
    closeBundle() {
      if (process.env.VITE_LOW_RES_ONLY !== 'true') return
      const outDir = path.resolve(import.meta.dirname, 'dist/models')
      for (const rel of ['atlas', 'z-anatomy', 'sample.obj']) {
        fs.rmSync(path.join(outDir, rel), { recursive: true, force: true })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), excludeHighResModelsPlugin()],
})
