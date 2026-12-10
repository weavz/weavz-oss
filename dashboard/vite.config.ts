import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fetchAuthProviderSnapshot, AUTH_SNAPSHOT_START, AUTH_SNAPSHOT_END } from '../scripts/lib/auth-provider-snapshot.mjs'

export default defineConfig(async ({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = env.VITE_API_URL || ''
  const snapshot = command === 'build' ? await fetchAuthProviderSnapshot(apiBase) : null
  const bootstrap = readFileSync(fileURLToPath(new URL('./src/lib/auth-providers-bootstrap.js', import.meta.url)), 'utf8')
    .replace('__WEAVZ_API_BASE__', () => JSON.stringify(apiBase).replace(/</g, '\\u003c'))
    .replace('__WEAVZ_AUTH_PROVIDER_SNAPSHOT__', () => `${AUTH_SNAPSHOT_START}${JSON.stringify(snapshot).replace(/</g, '\\u003c')}${AUTH_SNAPSHOT_END}`)

  return {
    plugins: [
      {
        name: 'auth-provider-bootstrap',
        transformIndexHtml: (html: string) => html.replace('<!--auth-provider-bootstrap-->', () => `<script>${bootstrap}</script>`),
      },
      react(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@tanstack/react-router': path.resolve(__dirname, './src/lib/router-shim.tsx'),
      },
    },
    server: {
      port: 3001,
      proxy: {
        '/api/': 'http://localhost:3000',
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('/lucide-react/')) {
              return 'icons'
            }
            if (id.includes('/@radix-ui/') || id.includes('/cmdk/') || id.includes('/sonner/')) {
              return 'ui'
            }
            return 'vendor'
          },
        },
      },
    },
  }
})
