import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'

const appRoot = fileURLToPath(new URL('.', import.meta.url))
const appPublic = fileURLToPath(new URL('./public', import.meta.url))
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:3000'

function precompressAssets() {
  return {
    name: 'echoclip-precompress',
    apply: 'build',
    closeBundle() {
      const distDir = path.join(appRoot, 'dist')
      const assetsDir = path.join(distDir, 'assets')
      const manifestAssets = []
      if (fs.existsSync(assetsDir)) {
        for (const name of fs.readdirSync(assetsDir).sort()) {
          if (name.endsWith('.br') || name.endsWith('.gz')) continue
          manifestAssets.push('/assets/' + name)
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
      }
      const publicFiles = [
        '/registerSW.js', '/manifest.webmanifest', '/favicon.svg',
        '/logo-32.png', '/logo-180.png', '/logo-192.png', '/logo-512.png', '/logo-512.svg',
        '/icon-maskable-192.png', '/icon-maskable-512.png',
      ].filter((p) => fs.existsSync(path.join(distDir, p.slice(1))))
      const avatarsDir = path.join(distDir, 'avatars')
      if (fs.existsSync(avatarsDir)) {
        for (const name of fs.readdirSync(avatarsDir).sort()) {
          if (/\.(svg|png|webp|jpg)$/i.test(name)) publicFiles.push('/avatars/' + name)
        }
      }
      const verHash = crypto.createHash('sha1').update(manifestAssets.join('\n')).digest('hex').slice(0, 12)
      const manifest = { version: verHash, assets: manifestAssets, publicFiles }
      fs.writeFileSync(path.join(distDir, 'app-shell-manifest.json'), JSON.stringify(manifest, null, 2))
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
