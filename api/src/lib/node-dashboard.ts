import { serveStatic } from '@hono/node-server/serve-static'
import type { Hono } from 'hono'
import type { PublicAuthProviders } from './auth-providers'

const START_MARKER = '/*weavz-auth-providers:start*/'
const END_MARKER = '/*weavz-auth-providers:end*/'

/** Seed only a same-origin dashboard build; legacy and remote builds stay intact. */
export function seedNodeDashboardHtml(
  html: string,
  providers: PublicAuthProviders,
  generatedAt = Date.now(),
): string {
  const start = html.indexOf(START_MARKER)
  const end = html.indexOf(END_MARKER)
  if (start === -1 && end === -1) return html
  if (start === -1 || end === -1 || html.indexOf(START_MARKER, start + START_MARKER.length) !== -1 || html.indexOf(END_MARKER, end + END_MARKER.length) !== -1 || end < start) {
    throw new Error('Malformed dashboard auth-provider seed markers')
  }

  const payloadStart = start + START_MARKER.length
  if (html.slice(payloadStart, end) !== 'null') return html

  // An empty API base is the explicit same-origin build sentinel. Never replace
  // a cross-origin or malformed artifact with this Node server's capabilities.
  const scriptStart = html.lastIndexOf('<script', start)
  const scriptEnd = html.indexOf('</script>', end)
  if (scriptStart === -1 || scriptEnd === -1) return html
  const bootstrapScript = html.slice(scriptStart, scriptEnd)
  const apiBaseMatch = bootstrapScript.match(/\bconst\s+apiBase\s*=\s*("(?:[^"\\]|\\.)*")\s*;/)
  if (!apiBaseMatch || JSON.parse(apiBaseMatch[1]) !== '') return html

  const seed = JSON.stringify({ apiBase: '', providers, generatedAt })
  return `${html.slice(0, payloadStart)}${seed}${html.slice(end)}`
}

type DashboardApp = Hono<any>

/** Register document routes before the API app so `/` serves the dashboard. */
export function registerNodeDashboardIndexRoutes(app: DashboardApp, renderIndex: () => string): void {
  app.on(['GET', 'HEAD'], ['/', '/index.html'], (c) => {
    c.header('Cache-Control', 'no-store')
    return c.html(renderIndex())
  })
}

/** Register assets and the SPA fallback after API routes and the API 404 guard. */
export function registerNodeDashboardFallbackRoutes(
  app: DashboardApp,
  publicRoot: string,
  renderIndex: () => string,
): void {
  app.use('*', serveStatic({ root: publicRoot }))
  app.on(['GET', 'HEAD'], '*', (c) => {
    c.header('Cache-Control', 'no-store')
    return c.html(renderIndex())
  })
}
