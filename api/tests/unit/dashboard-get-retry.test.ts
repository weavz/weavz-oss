import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { build } from 'esbuild'
import { createServer, type Server } from 'node:http'
import { Hono } from 'hono'

let client: typeof import('../../../dashboard/src/lib/api')
let server: Server
let fixtureRequests = 0
const nativeFetch = globalThis.fetch

beforeAll(async () => {
  const app = new Hono()
  app.get('/api/v1/workspaces', c => c.json({ workspaces: [], total: 0 }))
  server = createServer(async (req, res) => {
    fixtureRequests += 1
    if (fixtureRequests === 1) { req.socket.destroy(); return }
    const response = await app.fetch(new Request(`http://fixture${req.url}`))
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(await response.text())
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const dashboard = new URL('../../../dashboard/src/', import.meta.url).pathname
  const compiled = await build({
    entryPoints: [`${dashboard}lib/api.ts`], bundle: true, write: false, format: 'esm', platform: 'node',
    alias: { '@': dashboard }, define: { 'import.meta.env.VITE_API_URL': JSON.stringify(`http://127.0.0.1:${port}`) },
    logLevel: 'silent',
  })
  client = await import(`data:text/javascript;base64,${Buffer.from(`${compiled.outputFiles[0].text}\n//# sourceURL=dashboard-api-transport-fixture.js`).toString('base64')}`)
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
})
beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { href: 'https://dashboard.example/approvals', origin: 'https://dashboard.example' } }))
})
afterEach(() => vi.unstubAllGlobals())

const workspaces = () => client.api.workspaces.list({ cache: 'no-store' })
const response = () => Response.json({ workspaces: [], total: 0 })

describe('actual dashboard API transport retry', () => {
  it('recovers a real reset socket through the actual HTTP/Hono read path', async () => {
    vi.stubGlobal('fetch', nativeFetch)
    expect(await workspaces()).toEqual({ workspaces: [], total: 0 })
    expect(fixtureRequests).toBe(2)
  })

  it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])('retries a browser transport error once: %s', async message => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError(message)).mockResolvedValueOnce(response())
    vi.stubGlobal('fetch', fetch)
    expect(await workspaces()).toEqual({ workspaces: [], total: 0 })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls.every(([, init]) => init.method === 'GET' && init.credentials === 'include' && init.cache === 'no-store')).toBe(true)
    expect(new Headers(fetch.mock.calls[1][1].headers).get('X-Requested-With')).toBe('XMLHttpRequest')
  })

  it('bounds persistent transport failure to two attempts and preserves the original error', async () => {
    const error = new TypeError('Failed to fetch')
    const fetch = vi.fn().mockRejectedValue(error)
    vi.stubGlobal('fetch', fetch)
    await expect(workspaces()).rejects.toBe(error)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('also retries a transport reset while consuming a successful response body', async () => {
    const first = response()
    vi.spyOn(first, 'json').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const fetch = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(response())
    vi.stubGlobal('fetch', fetch)
    expect(await workspaces()).toEqual({ workspaces: [], total: 0 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('preserves explicit caller options and headers through both attempts', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(response())
    vi.stubGlobal('fetch', fetch)
    await client.api.workspaces.list({ signal: controller.signal, cache: 'reload', credentials: 'same-origin', headers: { 'X-Requested-With': 'fixture', 'X-Fixture': 'retained' } })
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ signal: controller.signal, cache: 'reload', credentials: 'same-origin', method: 'GET' })
      expect(new Headers(init.headers).get('X-Requested-With')).toBe('fixture')
      expect(new Headers(init.headers).get('X-Fixture')).toBe('retained')
    }
  })

  it.each([400, 401, 403, 429, 500, 503])('preserves HTTP %s without retry', async status => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ code: 'FIXTURE_STATUS', error: 'Read denied' }, { status }))
    vi.stubGlobal('fetch', fetch)
    await expect(workspaces()).rejects.toMatchObject({ name: 'ApiError', status, code: 'FIXTURE_STATUS' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['POST', 'PATCH', 'DELETE'])('never retries a %s mutation', async method => {
    const error = new TypeError('Failed to fetch')
    const fetch = vi.fn().mockRejectedValue(error)
    vi.stubGlobal('fetch', fetch)
    const operation = method === 'POST' ? client.api.workspaces.create({ name: 'Fixture', slug: 'fixture' })
      : method === 'DELETE' ? client.api.workspaces.delete('fixture')
      : client.api.approvalPolicies.update('fixture', { name: 'Fixture' })
    await expect(operation).rejects.toBe(error)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry a reset body for an HTTP error or malformed successful JSON', async () => {
    for (const status of [200, 403]) {
      const first = Response.json({}, { status })
      vi.spyOn(first, 'json').mockRejectedValueOnce(status === 200 ? new SyntaxError('Unexpected end of JSON input') : new TypeError('Failed to fetch'))
      const fetch = vi.fn().mockResolvedValue(first)
      vi.stubGlobal('fetch', fetch)
      await expect(workspaces()).rejects.toMatchObject({ name: status === 200 ? 'SyntaxError' : 'ApiError' })
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  it.each([new DOMException('Aborted', 'AbortError'), new TypeError('Invalid URL'), new SyntaxError('Unexpected end of JSON input')])('does not retry cancellation or non-transport errors: %s', async error => {
    const fetch = vi.fn().mockRejectedValue(error)
    vi.stubGlobal('fetch', fetch)
    await expect(workspaces()).rejects.toBe(error)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('cancels the retry delay when the caller aborts', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    const pending = client.api.workspaces.list({ signal: controller.signal, cache: 'no-store' })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort()
    await rejected
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not start an aborted read or retry when cancellation races a transport failure', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockImplementationOnce(() => {
      controller.abort()
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    vi.stubGlobal('fetch', fetch)
    await expect(client.api.workspaces.list({ signal: controller.signal })).rejects.toBeInstanceOf(TypeError)
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(client.api.workspaces.list({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
