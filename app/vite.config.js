import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const appRoot = fileURLToPath(new URL('.', import.meta.url))
const appPublic = fileURLToPath(new URL('./public', import.meta.url))
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:3000'

function precompressAssets() {
  return {
    name: 'echoclip-precompress',
    apply: 'build',
    closeBundle() {
      const assetsDir = path.join(appRoot, 'dist', 'assets')
      if (!fs.existsSync(assetsDir)) return
      for (const name of fs.readdirSync(assetsDir)) {
        if (!/\.(js|css|svg)$/.test(name)) continue
        const full = path.join(assetsDir, name)
        const raw = fs.readFileSync(full)
        if (raw.length < 1024) continue
        const gz = zlib.gzipSync(raw, { level: 9 })
        if (gz.length < raw.length) fs.writeFileSync(full + '.gz', gz)
        const br = zlib.brotliCompressSync(raw, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          },
        })
        if (br.length < raw.length) fs.writeFileSync(full + '.br', br)
      }
    },
  }
}

export default defineConfig({
  root: appRoot,
  publicDir: appPublic,
  plugins: [react(), precompressAssets()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react-dom/') || id.includes('node_modules/react/') || id.includes('node_modules/scheduler/')) return 'vendor-react'
          if (id.includes('node_modules/react-router')) return 'vendor-router'
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons'
          return undefined
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true, secure: false },
      '/media': { target: apiTarget, changeOrigin: true, secure: false },
      '/api-proxy': { target: apiTarget, changeOrigin: true, secure: false, rewrite: (p) => p.replace(/^\/api-proxy/, '') },
    },
  },
})
