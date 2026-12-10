import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import authRoutes from '../../src/routes/auth'
import { getPublicAuthProviders } from '../../src/lib/auth-providers'
import {
  registerNodeDashboardFallbackRoutes,
  registerNodeDashboardIndexRoutes,
  seedNodeDashboardHtml,
} from '../../src/lib/node-dashboard'

const START = '/*weavz-auth-providers:start*/'
const END = '/*weavz-auth-providers:end*/'
const runtimeConfig = {
  githubClientId: 'github-id',
  githubClientSecret: 'github-secret-must-not-leak',
  googleClientId: 'google-id', // Missing secret disables Google.
  microsoftClientId: 'microsoft-id',
  microsoftClientSecret: 'microsoft-secret-must-not-leak',
  appleClientSecret: 'apple-secret-without-id',
}
const providers = {
  email: true as const,
  github: true,
  google: false,
  microsoft: true,
  apple: false,
}
const indexTemplate = `<!doctype html><html><head><script>const apiBase = ""; const initialSnapshot = ${START}null${END};</script></head><body><div id="root"></div></body></html>`

let server: ReturnType<typeof serve> | undefined
let fixtureDir: string | undefined

afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()))
  server = undefined
  if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true })
  fixtureDir = undefined
})

describe('public auth provider flags', () => {
  it('enables a social provider only when both credentials are present', () => {
    expect(getPublicAuthProviders(runtimeConfig)).toEqual(providers)
  })
})

describe('Node dashboard provider bootstrap', () => {
  it('seeds root, index and SPA documents while preserving static assets and API boundaries', async () => {
    fixtureDir = mkdtempSync(join(tmpdir(), 'weavz-node-dashboard-'))
    mkdirSync(join(fixtureDir, 'assets'))
    writeFileSync(join(fixtureDir, 'index.html'), indexTemplate)
    writeFileSync(join(fixtureDir, 'assets', 'app.js'), 'window.staticAsset = true;')

    const app = new Hono()
    app.use('*', async (c, next) => {
      c.set('runtime' as never, { config: runtimeConfig } as never)
      await next()
    })
    const renderIndex = () => seedNodeDashboardHtml(readFileSync(join(fixtureDir!, 'index.html'), 'utf8'), providers)
    registerNodeDashboardIndexRoutes(app as never, renderIndex)
    app.route('/', authRoutes as never)
    app.get('/', (c) => c.json({ status: 'ok', service: 'api' }))
    app.get('/health', (c) => c.json({ status: 'healthy' }))
    app.all('/api/*', (c) => c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404))
    registerNodeDashboardFallbackRoutes(app as never, fixtureDir, renderIndex)

    let origin = ''
    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => {
      origin = `http://127.0.0.1:${info.port}`
    })
    await viWaitFor(() => expect(origin).not.toBe(''))

    const expectedSeed = { apiBase: '', providers, generatedAt: expect.any(Number) }
    for (const path of ['/', '/index.html', '/login', '/workspaces/connections']) {
      const response = await fetch(`${origin}${path}`)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/html')
      expect(response.headers.get('cache-control')).toBe('no-store')
      const html = await response.text()
      const match = html.match(/\/\*weavz-auth-providers:start\*\/([\s\S]*?)\/\*weavz-auth-providers:end\*\//)
      expect(match, path).not.toBeNull()
      expect(JSON.parse(match![1]), path).toEqual(expectedSeed)
      expect(html).not.toContain('github-secret-must-not-leak')
      expect(html).not.toContain('microsoft-secret-must-not-leak')
    }

    const head = await fetch(`${origin}/login`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')

    const asset = await fetch(`${origin}/assets/app.js`)
    expect(await asset.text()).toBe('window.staticAsset = true;')
    expect(asset.headers.get('content-type')).not.toContain('text/html')

    const publicResponse = await fetch(`${origin}/api/v1/auth/providers`)
    expect(publicResponse.status).toBe(200)
    expect(publicResponse.headers.get('cache-control')).toBe('max-age=60')
    expect(await publicResponse.json()).toEqual(providers)

    const apiMiss = await fetch(`${origin}/api/missing`)
    expect(apiMiss.status).toBe(404)
    expect(apiMiss.headers.get('content-type')).toContain('application/json')
    expect(await apiMiss.json()).toEqual({ error: 'Not found', code: 'NOT_FOUND' })
    expect((await fetch(`${origin}/health`)).headers.get('content-type')).toContain('application/json')
  })

  it('leaves cross-origin and markerless legacy HTML unchanged', () => {
    const remoteHtml = indexTemplate
      .replace('const apiBase = ""', 'const apiBase = "https://platform.example.com"')
      .replace(`${START}null${END}`, `${START}{"apiBase":"https://platform.example.com"}${END}`)
    expect(seedNodeDashboardHtml(remoteHtml, providers, 123)).toBe(remoteHtml)
    const remoteNullHtml = indexTemplate.replace('const apiBase = ""', 'const apiBase = "https://platform.example.com"')
    expect(seedNodeDashboardHtml(remoteNullHtml, providers, 123)).toBe(remoteNullHtml)
    const unrelatedEmptyApiBase = `<script>const apiBase = "";</script><script>const initialSnapshot = ${START}null${END};</script>`
    expect(seedNodeDashboardHtml(unrelatedEmptyApiBase, providers, 123)).toBe(unrelatedEmptyApiBase)

    const legacyHtml = '<!doctype html><html><body><div id="root"></div></body></html>'
    expect(seedNodeDashboardHtml(legacyHtml, providers, 123)).toBe(legacyHtml)
  })

  it('refuses a partial marker rather than emitting a broken bootstrap', () => {
    expect(() => seedNodeDashboardHtml(`<script>${START}null</script>`, providers)).toThrow('Malformed dashboard auth-provider seed markers')
  })
})

async function viWaitFor(assertion: () => void) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { assertion(); return } catch { await new Promise((resolve) => setTimeout(resolve, 5)) }
  }
  assertion()
}
