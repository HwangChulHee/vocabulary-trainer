import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

function offline(): Plugin {
  return {
    name: 'trainer-offline', apply: 'build', enforce: 'post',
    transformIndexHtml: { order: 'pre', handler: html => html.replace('<meta name="theme-color"',
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'\"><meta name=\"theme-color\"") },
    generateBundle(_options, bundle) {
      const worker = readFileSync('scripts/sw.js', 'utf8')
      const entries = [...new Set(['index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', ...Object.keys(bundle)])]
      const version = createHash('sha256').update(worker + JSON.stringify(bundle)).digest('hex').slice(0, 16)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker.replace('__VERSION__', version)
        .replace('/*__ENTRIES__*/[]', JSON.stringify(entries)) })
    }
  }
}
export default defineConfig({ base: '/vocabulary-trainer/', plugins: [react(), tailwind(), offline()] })
