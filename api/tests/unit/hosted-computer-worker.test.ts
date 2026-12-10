import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
import { hostedViewer } from '../../../workers/computer-control/src/hosted-viewer'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { resolve } from 'node:path'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createHostedComputerRuntime, type DesktopExecutor } from '../../../workers/computer-control/container/runtime'
const runtimeFetch = globalThis.fetch
const fake = vi.hoisted(() => ({ runtime: vi.fn(), destroy: vi.fn(), start: vi.fn(), schedules: [] as unknown[] }))
vi.mock('@cloudflare/containers', () => ({ Container: class {
  ctx: any; env: any
  constructor(ctx: any, env: any) { this.ctx = ctx; this.env = env }
  containerFetch(...args: unknown[]) { return fake.runtime(...args) }
  startAndWaitForPorts(options: unknown) { return Promise.resolve(fake.start(options)) }
  destroy() { return Promise.resolve(fake.destroy()) }
  schedule(...args: unknown[]) { fake.schedules.push(args); return Promise.resolve() }
  deleteSchedules() {}
  renewActivityTimeout() {}
} }))
import { HostedComputerSession, publicComputerDestination } from '../../../workers/computer-control/src/hosted-session'
const edgeSecret = 'trusted-edge-secret'
const id = '11111111-1111-4111-8111-111111111111'
function viewerBrowserFixture() {
  const elements = new Map<string, any>(), connections: any[] = [], images: any[] = []
  const drawImage = vi.fn(), confirm = vi.fn(() => true)
  const fetchAccess = vi.fn(async () => ({ ok: true, json: async () => ({ viewerUrl: 'https://platform.example.com/api/v1/computer-sessions/id/viewer#token=hcc_control' }) }))
  const element = (key: string) => {
    if (!elements.has(key)) elements.set(key, { disabled: false, hidden: true, textContent: '', focus: vi.fn(), getContext: () => ({ drawImage }), getBoundingClientRect: () => ({ left: 0, top: 120, width: 1280, height: 800 }) })
    return elements.get(key)
  }
  class BrowserSocket {
    readyState = 1; sent: any[] = []; onopen?: () => void; onclose?: () => void
    constructor(readonly url: URL) { connections.push(this) }
    send(value: string) { this.sent.push(JSON.parse(value)) }
    close() {}
  }
  const location = new URL('https://platform.example.com/api/v1/computer-sessions/id/viewer#token=hcw_watch')
  runInNewContext(hostedViewer('test-nonce').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1], {
    document: { getElementById: element }, location, URL, URLSearchParams,
    history: { replaceState: (_state: unknown, _title: string, path: string) => { location.href = new URL(path, location).href } },
    WebSocket: BrowserSocket, Image: class { constructor() { images.push(this) } }, setInterval() {}, confirm,
    window: { addEventListener() {} },
    fetch: fetchAccess,
  })
  const message = (socket: any, value: unknown) => socket.onmessage({ data: JSON.stringify(value) })
  const state = (socket: any, value: Record<string, unknown> = {}) => message(socket, { type: 'state', role: 'control', handoffState: 'user', authorityEpoch: 2, controllerOwned: true, ...value })
  return { element, connections, images, drawImage, confirm, fetchAccess, message, state }
}
function session(data = new Map()) {
  const ctx = { container: { running: true, getTcpPort: () => ({ fetch: async (request: Request) => fake.runtime(request.url, { method: request.method, headers: request.headers, body: request.body ? await request.text() : undefined }) }) }, storage: { get: async (key: string) => data.get(key), put: async (key: string, value: unknown) => { data.set(key, structuredClone(value)) } }, waitUntil: vi.fn() }
  const worker = new HostedComputerSession(ctx as any, { COMPUTER_CONTROL_WORKER_SECRET: edgeSecret } as any)
  const call = (path: string, input?: unknown, secret = edgeSecret) => worker.fetch(new Request(`https://worker/hosted-sessions/${id}/control/${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input) }))
  const config = { sessionId: id, orgId: 'org-a', workspaceId: 'workspace-a', workspaceIntegrationId: 'alias-a', endUserId: 'user-a', expiresAt: Date.now() + 60_000, callbackUrl: `https://api/api/internal/computer-sessions/${id}/events` }
  const configure = () => call('configure', config)
  return { worker: worker as any, call, configure, data }
}
beforeEach(() => {
  vi.clearAllMocks(); fake.destroy.mockReset(); fake.start.mockReset(); fake.schedules = []
  fake.runtime.mockImplementation(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path === '/healthz') return Response.json({ status: 'ok' })
    if (path === '/authority') { const value = JSON.parse(init.body as string); return Response.json({ epoch: value.authority.epoch }) }
    if (path === '/workspace/export') return Response.json({ version: 1, files: [] })
    return Response.json({ completed: true })
  })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
})
afterEach(() => { vi.unstubAllGlobals() })

class TestSocket {
  sent: string[] = []; closed = false
  listeners = new Map<string, Array<(event: any) => void>>()
  accept() {}
  send(value: string) { if (this.closed) throw new Error('closed'); this.sent.push(value) }
  addEventListener(type: string, callback: (event: any) => void) { this.listeners.set(type, [...this.listeners.get(type) ?? [], callback]) }
  emit(type: string, value: any) { for (const callback of this.listeners.get(type) ?? []) callback(value) }
  close() { if (this.closed) return; this.closed = true; this.emit('close', {}) }
}
async function until(predicate: () => boolean) { for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)) }; throw new Error('Condition did not settle') }

describe('hosted computer relay boundary', () => {
  it.each(['export', 'callback'])('reports only bounded internal %s checkpoint failure diagnostics', async failure => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const originalRuntime = fake.runtime.getMockImplementation()!
    fake.runtime.mockImplementation(async (url: string, init: RequestInit) => {
      if (new URL(url).pathname === '/workspace/export') return failure === 'export'
        ? Response.json({ privatePayload: 'must-not-log-file-or-runtime-secret' }, { status: 503 })
        : Response.json({ version: 1, files: [{ path: 'fixture.txt', base64: 'Zml4dHVyZQ==' }] })
      return originalRuntime(url, init)
    })
    if (failure === 'callback') vi.stubGlobal('fetch', vi.fn(async () => Response.json({ privatePayload: 'must-not-log-callback-body' }, { status: 422 })))
    try {
      const f = session(); await f.configure()
      const result = await (await f.call('op', { op: 'file_write', params: { path: 'fixture.txt', content: 'fixture' } })).json() as any
      expect(result.workspaceCheckpoint.saved).toBe(false)
      expect(warning).toHaveBeenCalledWith(JSON.stringify({ event: 'hosted_computer_checkpoint_failed', phase: failure === 'export' ? 'export_response' : 'callback', status: failure === 'export' ? 503 : 422 }))
      expect(JSON.stringify(warning.mock.calls)).not.toContain('must-not-log')
      expect(JSON.stringify(warning.mock.calls)).not.toContain(edgeSecret)
    } finally { warning.mockRestore() }
  })
  it('registers the real SDK egress proxy in Workerd without enabling raw internet or following redirects', async () => {
    const result = await build({
      stdin: { contents: `import {HostedComputerSession} from './workers/computer-control/src/hosted-session.ts';
        import {ContainerProxy} from '@cloudflare/containers';
        export default { async fetch(request) {
          const proxy = Object.create(ContainerProxy.prototype);
          Object.defineProperty(proxy, 'ctx', {value:{props:{className:HostedComputerSession.name,containerId:'fixture',enableInternet:false,interceptAll:true}}});
          Object.defineProperty(proxy, 'env', {value:{}});
          return proxy.fetch(new Request(new URL(request.url).searchParams.get('target')));
        } };`, resolveDir: resolve(import.meta.dirname, '../../..'), loader: 'ts' },
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', conditions: ['workerd', 'worker', 'browser'], external: ['cloudflare:workers', 'node:*'], logLevel: 'silent',
    })
    const requests: string[] = []
    const mf = new Miniflare({
      modules: [{ type: 'ESModule', path: 'worker.js', contents: result.outputFiles[0].text }], compatibilityDate: '2026-02-05', compatibilityFlags: ['nodejs_compat'],
      outboundService: async request => {
        requests.push(request.url)
        return new URL(request.url).pathname === '/redirect'
          ? new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/latest/meta-data/' } })
          : new Response('Public HTTPS destination')
      },
    })
    const call = (target: string) => mf.dispatchFetch(`https://fixture/?target=${encodeURIComponent(target)}`, { redirect: 'manual' })
    try {
      const publicResponse = await call('https://example.com/')
      expect(publicResponse.status).toBe(200)
      expect(await publicResponse.text()).toBe('Public HTTPS destination')
      for (const target of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://metadata.google.internal/', 'https://example.com:8443/']) expect((await call(target)).status).toBe(403)
      const redirect = await call('https://example.com/redirect')
      expect(redirect.status).toBe(307)
      expect(redirect.headers.get('location')).toBe('http://169.254.169.254/latest/meta-data/')
      expect(requests).toEqual(['https://example.com/', 'https://example.com/redirect'])
    } finally { await mf.dispose() }
  })
  it('executes the real callback transport in Workerd and rejects redirects without forwarding its secret', async () => {
    const result = await build({
      stdin: { contents: `import {HostedComputerSession} from './workers/computer-control/src/hosted-session.ts';
        export default { async fetch(request) {
          const probe = Object.create(HostedComputerSession.prototype);
          Object.defineProperty(probe, 'env', {value:{COMPUTER_CONTROL_WORKER_SECRET:'edge-fixture'}});
          probe.hostedState = {callbackUrl:'https://callback.example'+new URL(request.url).pathname};
          try { await probe.callback({event:'checkpoint',revision:1}); return Response.json({ok:true}) }
          catch { return Response.json({ok:false}) }
        } };`, resolveDir: resolve(import.meta.dirname, '../../..'), loader: 'ts' },
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', conditions: ['workerd', 'worker', 'browser'], external: ['cloudflare:workers', 'node:*'], logLevel: 'silent',
    })
    const requests: Array<{ url: string; auth: string | null }> = []
    const mf = new Miniflare({
      modules: [{ type: 'ESModule', path: 'worker.js', contents: result.outputFiles[0].text }], compatibilityDate: '2026-02-05', compatibilityFlags: ['nodejs_compat'],
      outboundService: async request => {
        requests.push({ url: request.url, auth: request.headers.get('authorization') })
        return new URL(request.url).pathname === '/redirect'
          ? new Response(null, { status: 307, headers: { location: 'https://attacker.example/exfiltrate' } })
          : Response.json({ saved: true })
      },
    })
    try {
      expect(await (await mf.dispatchFetch('https://review/success')).json()).toEqual({ ok: true })
      expect(await (await mf.dispatchFetch('https://review/redirect')).json()).toEqual({ ok: false })
      expect(requests).toEqual([{ url: 'https://callback.example/success', auth: 'Bearer edge-fixture' }, { url: 'https://callback.example/redirect', auth: 'Bearer edge-fixture' }])
    } finally { await mf.dispose() }
  })
  it('upgrades a watch link without a stale socket clearing the new connection or claiming another controller lease', async () => {
    const elements = new Map<string, any>()
    const element = (id: string) => { if (!elements.has(id)) elements.set(id, { disabled: false, textContent: '', focus() {}, getContext: () => ({}), getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }) }); return elements.get(id) }
    const connections: any[] = []
    class BrowserSocket {
      readyState = 1; sent: any[] = []; onopen?: () => void; onclose?: () => void
      constructor(readonly url: URL) { connections.push(this) }
      send(value: string) { this.sent.push(JSON.parse(value)) }
      close() {} // Browser close events arrive later, after a replacement may have connected.
    }
    const location = new URL('https://platform.example.com/api/v1/computer-sessions/id/viewer#token=hcw_watch')
    runInNewContext(hostedViewer('test-nonce').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1], {
      document: { getElementById: element }, location, URL, URLSearchParams,
      history: { replaceState: (_state: unknown, _title: string, path: string) => { location.href = new URL(path, location).href } },
      WebSocket: BrowserSocket, Image: class {}, setInterval() {}, confirm: () => false,
      window: { addEventListener() {} },
      fetch: async () => ({ ok: true, json: async () => ({ viewerUrl: 'https://platform.example.com/api/v1/computer-sessions/id/viewer#token=hcc_control' }) }),
    })
    const watch = connections[0]; watch.onopen()
    expect(watch.sent[0]).toEqual({ type: 'authenticate', token: 'hcw_watch' })
    watch.onmessage({ data: JSON.stringify({ type: 'state', role: 'watch', handoffState: 'agent', authorityEpoch: 1 }) })
    await element('takeover').onclick()
    const control = connections[1]; watch.onclose(); control.onopen()
    control.onmessage({ data: JSON.stringify({ type: 'state', role: 'control', handoffState: 'agent', authorityEpoch: 1 }) })
    expect(control.sent).toEqual([{ type: 'authenticate', token: 'hcc_control' }, { type: 'takeover' }])
    control.onmessage({ data: JSON.stringify({ type: 'state', role: 'control', handoffState: 'user', authorityEpoch: 2, controllerOwned: false }) })
    expect(element('release').disabled).toBe(true)
    control.onmessage({ data: JSON.stringify({ type: 'state', handoffState: 'user', authorityEpoch: 2, controllerOwned: true }) })
    expect(element('release').disabled).toBe(false)
    element('release').onclick(); expect(control.sent.at(-1)).toEqual({ type: 'return_control', epoch: 2 })
    expect(location.hash).toBe('')
  })
  it('focuses an owned computer without scrolling its controls out of view', () => {
    const f = viewerBrowserFixture(); const socket = f.connections[0]
    socket.onopen(); f.state(socket)
    expect(f.element('screen').focus).toHaveBeenCalledWith({ preventScroll: true })
  })
  it('clears a recovered stream warning only after a current frame renders, and fences stale frame loads', async () => {
    const f = viewerBrowserFixture(); const watch = f.connections[0]
    watch.onopen(); f.state(watch, { role: 'watch', handoffState: 'agent', controllerOwned: false })
    f.message(watch, { type: 'frame', mimeType: 'image/jpeg', imageContent: 'synthetic-old-frame' })
    await f.element('takeover').onclick()
    const control = f.connections[1]; control.onopen(); f.state(control)
    f.message(control, { type: 'stream_error', error: 'Screen stream disconnected. Reconnect to continue.' })
    f.images[0].onload()
    expect.soft(f.drawImage).not.toHaveBeenCalled()
    expect(f.element('error').textContent).toContain('Screen stream disconnected')
    f.message(control, { type: 'frame', mimeType: 'image/jpeg', imageContent: 'synthetic-current-frame' })
    f.images[1].onload()
    expect.soft(f.drawImage).toHaveBeenCalledTimes(1)
    expect.soft(f.element('error').textContent).toBe('')
    watch.onerror(); watch.onclose()
    expect(f.element('status').textContent).toBe('Human control')
    expect(f.element('error').textContent).toBe('')
  })
  it('keeps an operation error visible while healthy frames continue', () => {
    const f = viewerBrowserFixture(); const socket = f.connections[0]
    socket.onopen(); f.state(socket)
    f.message(socket, { type: 'error', error: 'This operation needs a new review.' })
    f.message(socket, { type: 'stream_error', error: 'Temporary screen interruption.' })
    f.message(socket, { type: 'frame', mimeType: 'image/jpeg', imageContent: 'synthetic-frame' }); f.images[0].onload()
    expect(f.element('error').textContent).toBe('This operation needs a new review.')
  })
  it('keeps a rejected human access grant visible while watch frames continue', async () => {
    const f = viewerBrowserFixture(); const socket = f.connections[0]
    f.fetchAccess.mockResolvedValue({ ok: false, json: async () => ({}) } as any)
    socket.onopen(); f.state(socket, { role: 'watch', handoffState: 'agent', controllerOwned: false })
    await f.element('takeover').onclick()
    expect(f.connections).toHaveLength(1)
    const message = f.element('error').textContent
    expect(message).toContain('Sign in to Weavz')
    f.message(socket, { type: 'stream_error', error: 'Temporary screen interruption.' })
    f.message(socket, { type: 'frame', mimeType: 'image/jpeg', imageContent: 'synthetic-frame' }); f.images[0].onload()
    expect(f.element('error').textContent).toBe(message)
  })
  it('requires inline confirmation to end, supports cancel, and rechecks ownership before sending', () => {
    const f = viewerBrowserFixture(); const socket = f.connections[0]
    socket.onopen(); f.state(socket)
    f.element('end').onclick()
    expect.soft(f.confirm).not.toHaveBeenCalled()
    expect.soft(socket.sent.some((value: any) => value.type === 'end_session')).toBe(false)
    expect(f.element('end-confirmation').hidden).toBe(false)
    expect(f.element('cancel-end').focus).toHaveBeenCalledWith({ preventScroll: true })
    const focusCount = f.element('screen').focus.mock.calls.length
    f.state(socket) // A normal control heartbeat must not steal dialog focus.
    expect(f.element('screen').focus).toHaveBeenCalledTimes(focusCount)
    f.element('cancel-end').onclick()
    expect(f.element('end-confirmation').hidden).toBe(true)
    expect(socket.sent.some((value: any) => value.type === 'end_session')).toBe(false)
    f.element('end').onclick(); f.element('confirm-end').onclick()
    expect(socket.sent.at(-1)).toEqual({ type: 'end_session', epoch: 2 })
    f.element('end').onclick(); f.state(socket, { handoffState: 'agent', controllerOwned: false, authorityEpoch: 3 })
    const count = socket.sent.length; f.element('confirm-end').onclick()
    expect(socket.sent).toHaveLength(count)
    expect(f.element('end-confirmation').hidden).toBe(true)
  })
  it('keeps a confirmed terminal state visible after its socket closes', () => {
    const f = viewerBrowserFixture(); const socket = f.connections[0]
    socket.onopen(); f.state(socket, { handoffState: 'revoked', controllerOwned: false })
    socket.onclose()
    expect(f.element('status').textContent).toBe('Session ended')
    expect(f.element('takeover').disabled).toBe(true)
    expect(f.element('release').disabled).toBe(true)
  })
  it('makes concurrent provisioning idempotent without allowing scope changes', async () => {
    const s = session()
    const responses = await Promise.all([s.configure(), s.configure()])
    expect(responses.map(r => r.status)).toEqual([200, 200])
    expect(fake.start).toHaveBeenCalledOnce()
    expect((await s.call('configure', { ...s.data.get('hosted'), endUserId: 'different-user' })).status).toBe(409)
  })
  it('tombstones an unconfigured ID before confirming stop and rejects every late configure', async () => {
    const s = session()
    expect((await s.call('state')).status).toBe(404)
    const stopped = await (await s.call('stop', {})).json() as any
    expect(stopped.configured).toBe(false); expect(stopped.stoppedAt).toBeTypeOf('number')
    expect(s.data.has('hosted-tombstone')).toBe(true)
    expect((await s.configure()).status).toBe(410)
    expect((await (await s.call('state')).json() as any).stoppedAt).toBe(stopped.stoppedAt)
    expect(fake.start).not.toHaveBeenCalled()
  })
  it('cancels provisioning before stop acknowledgement so a delayed start cannot resurrect the session', async () => {
    const s = session()
    fake.start.mockImplementation(({ cancellationOptions }) => new Promise<void>((_resolve, reject) => cancellationOptions.abort.addEventListener('abort', () => reject(new Error('aborted')), { once: true })))
    const configuring = s.configure()
    await until(() => fake.start.mock.calls.length === 1)
    const stopped = await s.call('stop', {})
    expect(stopped.status).toBe(200)
    expect((await stopped.json() as any).stoppedAt).toBeTypeOf('number')
    expect((await configuring).ok).toBe(false)
    expect(fake.destroy).toHaveBeenCalledOnce()
    expect((await s.configure()).status).toBe(200) // Idempotent retry returns the terminal state.
    expect(fake.start).toHaveBeenCalledOnce()
  })
  it('denies unauthorized management, mismatched IDs, and control tokens from model operations', async () => {
    const s = session()
    expect((await s.call('configure', {}, 'wrong')).status).toBe(401)
    expect((await s.call('configure', { sessionId: 'different' })).status).toBe(400)
    expect((await s.configure()).status).toBe(200)
    const invalid = await s.call('ticket', { role: 'control', hash: 'bad' })
    expect(invalid.status).toBe(400)
    const state = await (await s.call('state')).json() as any
    expect(state.backend).toBe('cloud'); expect(state.filesPersist).toBe(true); expect(state.browserSessionPersists).toBe(false)
    expect(JSON.stringify(state)).not.toContain('runtimeKey')
  })
  it('fences relay input while authority is unconfirmed and never lets the agent override pause', async () => {
    const s = session(); await s.configure()
    let release!: () => void, started!: () => void
    const blocked = new Promise<void>(r => { started = r })
    fake.runtime.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/authority')) { started(); await new Promise<void>(r => { release = r }); return Response.json({ epoch: JSON.parse(init.body as string).authority.epoch }) }
      return Response.json({ completed: true })
    })
    const transition = s.call('pause', {})
    await blocked
    expect((await s.call('op', { op: 'click', params: { x: 1, y: 1 } })).status).toBe(409)
    release(); expect((await transition).status).toBe(200)
    expect((await s.call('resume', {})).status).toBe(409)
    expect((await s.call('op', { op: 'shell_exec', params: { command: 'touch unexpected' } })).status).toBe(409)
    expect(fake.runtime.mock.calls.filter(call => String(call[0]).endsWith('/op'))).toHaveLength(0)
  })
  it('destroys the runtime instead of acknowledging a failed control barrier', async () => {
    const s = session(); await s.configure()
    fake.runtime.mockResolvedValue(Response.json({ error: 'barrier failed' }, { status: 503 }))
    expect((await s.call('pause', {})).status).toBe(503)
    expect(fake.destroy).toHaveBeenCalledOnce()
    const result = await (await s.call('state')).json() as any
    expect(result.status).toBe('error'); expect(result.handoffState).toBe('revoked')
  })
  it('does not emit stop confirmation or settlement when termination is unconfirmed', async () => {
    const s = session(); await s.configure()
    fake.runtime.mockResolvedValue(Response.json({ error: 'barrier failed' }, { status: 503 }))
    fake.destroy.mockImplementation(() => { throw new Error('platform unavailable') })
    expect((await s.call('pause', {})).status).toBe(503)
    const result = await (await s.call('state')).json() as any
    expect(result.stoppedAt).toBeUndefined()
    expect(s.worker.hostedState.terminationPending).toBe(true)
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
    expect(fake.schedules.some(value => JSON.stringify(value).includes('checkLifecycle'))).toBe(true)
  })
  it('persists checkpoint revisions before dispatch, retries unknown responses idempotently, and advances changed exports', async () => {
    const s = session(); await s.configure()
    let content = 'first', fail = true
    const events: any[] = []
    const original = fake.runtime.getMockImplementation()!
    fake.runtime.mockImplementation((url, init) => String(url).endsWith('/workspace/export')
      ? Promise.resolve(Response.json({ version: 1, files: [{ path: 'report.txt', base64: btoa(content) }] }))
      : original(url, init))
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const event = JSON.parse(init!.body as string); events.push(event)
      expect(s.data.get('hosted').pendingCheckpoint.revision).toBe(event.revision)
      expect(s.data.get('hosted').checkpointRevision).toBe(event.revision)
      return fail ? Response.json({ error: 'unknown response' }, { status: 503 }) : Response.json({ saved: true })
    })
    const write = () => s.call('op', { op: 'file_write', params: { path: 'report.txt', content } })
    expect((await (await write()).json() as any).workspaceCheckpoint.saved).toBe(false)
    fail = false
    expect((await (await write()).json() as any).workspaceCheckpoint.saved).toBe(true)
    content = 'second'; await write()
    expect(events.map(event => event.revision)).toEqual([1, 1, 2])
    // An unknown write might have committed. Reverting to the last acknowledged bytes must
    // send a new revision rather than relying on the old local content-hash optimization.
    content = 'third'; fail = true; await write()
    content = 'second'; fail = false; await write()
    expect(events.map(event => event.revision)).toEqual([1, 1, 2, 3, 4])
    expect(s.data.get('hosted').checkpointRevision).toBe(4)
    expect(s.data.get('hosted').pendingCheckpoint).toBeUndefined()
  })
  it('stops an expired session and settles only after its resource has been destroyed', async () => {
    const s = session(); await s.configure()
    const calls: string[] = []
    fake.destroy.mockImplementation(() => calls.push('destroy'))
    vi.mocked(fetch).mockImplementation(async (_url, init) => { const value = JSON.parse(init!.body as string); calls.push(value.event); return Response.json({}) })
    s.worker.hostedState.expiresAt = Date.now() - 1
    const result = await (await s.call('state')).json() as any
    expect(result.status).toBe('revoked')
    expect(calls.indexOf('destroy')).toBeLessThan(calls.indexOf('stopped'))
  })
  it.each(['running', 'recovered'])('fences the real runtime and checkpoints final files after hard TTL in a %s relay', async state => {
    const calls: string[] = []
    const s = session()
    let runtime: ReturnType<typeof createHostedComputerRuntime> | undefined
    let clock: ReturnType<typeof vi.spyOn> | undefined
    const manifest = { version: 1 as const, files: [{ path: 'latest.txt', base64: btoa('final workspace changes') }] }
    const executor: DesktopExecutor = {
      execute: async () => ({}), frame: async () => ({}), ready: async () => true,
      cancelAgentProcesses: async () => { calls.push('cancel') },
      exportWorkspace: async () => { calls.push('export'); return manifest }, importWorkspace: async () => {},
    }
    fake.start.mockImplementation(async () => {
      runtime = createHostedComputerRuntime({ secret: s.worker.hostedState.runtimeKey, executor, now: () => Date.now() })
      runtime.server.listen(0, '127.0.0.1'); await once(runtime.server, 'listening')
      const base = `http://127.0.0.1:${(runtime.server.address() as AddressInfo).port}`
      fake.runtime.mockImplementation(async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname
        const revoking = path === '/authority' && JSON.parse(init.body as string).authority.handoffState === 'revoked'
        if (revoking) calls.push('revoke')
        const response = await runtimeFetch(base + path, init)
        if (revoking && response.ok) calls.push('fenced')
        return response
      })
    })
    fake.destroy.mockImplementation(() => { calls.push('destroy') })
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const event = JSON.parse(init!.body as string); calls.push(event.event)
      if (event.event === 'checkpoint') expect(event.manifest).toEqual(manifest)
      return Response.json({})
    })
    try {
      expect((await s.configure()).status).toBe(200)
      calls.length = 0
      clock = vi.spyOn(Date, 'now').mockReturnValue(s.worker.hostedState.expiresAt + 1)
      const relay = state === 'recovered' ? session(s.data) : s
      const result = await (await relay.call('state')).json() as any
      expect(result.status).toBe('revoked')
      expect(result.persistenceError).toBeUndefined()
      expect(result.lastSavedAt).toBe(Date.now())
      expect(result.stoppedAt).toBe(Date.now())
      expect(calls).toEqual(['revoke', 'cancel', 'fenced', 'export', 'checkpoint', 'destroy', 'stopped'])
      expect(s.data.get('hosted').settled).toBe(true)
    } finally { clock?.mockRestore(); await runtime?.close() }
  })
  it('exports a fresh post-fence checkpoint when a previous snapshot is still being saved at expiry', async () => {
    const s = session(); await s.configure()
    let content = 'previous snapshot', release!: () => void, started!: () => void
    const saving = new Promise<void>(resolve => { started = resolve })
    const callbackGate = new Promise<void>(resolve => { release = resolve })
    const exports: string[] = [], events: any[] = []
    const original = fake.runtime.getMockImplementation()!
    fake.runtime.mockImplementation((url, init) => {
      if (String(url).endsWith('/workspace/export')) {
        exports.push(content)
        return Promise.resolve(Response.json({ version: 1, files: [{ path: 'latest.txt', base64: btoa(content) }] }))
      }
      return original(url, init)
    })
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const event = JSON.parse(init!.body as string); events.push(event)
      if (events.length === 1) { started(); await callbackGate }
      return Response.json({})
    })
    fake.destroy.mockImplementation(() => { events.push({ event: 'destroy' }) })
    const previous = s.worker.checkpoint()
    await saving
    content = 'changes made after the previous export'
    s.worker.hostedState.expiresAt = Date.now() - 1
    const stopping = s.call('state')
    await until(() => fake.runtime.mock.calls.some(([url, init]) => String(url).endsWith('/authority') && JSON.parse(init.body).authority.handoffState === 'revoked'))
    release(); await previous
    expect((await stopping).status).toBe(200)
    expect(exports).toEqual(['previous snapshot', content])
    expect(events.map(event => event.event)).toEqual(['checkpoint', 'checkpoint', 'destroy', 'stopped'])
    expect(events.filter(event => event.event === 'checkpoint').map(event => [event.revision, atob(event.manifest.files[0].base64)]))
      .toEqual([[1, 'previous snapshot'], [2, content]])
  })
  it('enforces watch-only access, single-controller takeover, disconnect pause and explicit return over viewer sockets', async () => {
    const sockets: TestSocket[] = [], frame = new TestSocket()
    vi.stubGlobal('WebSocketPair', class { 0 = new TestSocket(); 1 = new TestSocket(); constructor() { sockets.push(this[1]) } })
    const NativeResponse = Response
    vi.stubGlobal('Response', new Proxy(NativeResponse, { construct(target, args) {
      if (args[1]?.status === 101) return { status: 101, webSocket: args[1].webSocket }
      return Reflect.construct(target, args)
    } }))
    const previous = fake.runtime.getMockImplementation()!
    fake.runtime.mockImplementation((url, init) => String(url).endsWith('/stream') ? Promise.resolve({ webSocket: frame }) : previous(url, init))
    const s = session(); await s.configure()
    async function viewer(role: 'watch' | 'control') {
      const token = (role === 'control' ? 'hcc_' : 'hcw_') + crypto.randomUUID()
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, '0')).join('')
      expect((await s.call('ticket', { hash: digest, id: crypto.randomUUID(), role, expiresAt: Date.now() + 50_000, origin: 'https://api.example.com', actorId: 'human' })).status).toBe(200)
      const upgraded = await s.worker.fetch(new Request(`https://worker/hosted-sessions/${id}/stream`, { headers: { upgrade: 'websocket', origin: 'https://api.example.com' } }))
      expect(upgraded.status).toBe(101)
      const socket = sockets.at(-1)!
      socket.emit('message', { data: JSON.stringify({ type: 'authenticate', token }) })
      await until(() => socket.sent.some(text => JSON.parse(text).type === 'state'))
      return socket
    }
    const watch = await viewer('watch'), humanA = await viewer('control'), humanB = await viewer('control')
    watch.emit('message', { data: JSON.stringify({ type: 'takeover' }) })
    await until(() => watch.sent.some(text => JSON.parse(text).code === 'WATCH_ONLY'))
    expect(s.worker.hostedState.authority.handoffState).toBe('agent')
    humanA.emit('message', { data: JSON.stringify({ type: 'takeover' }) })
    await until(() => s.worker.hostedState.authority.handoffState === 'user' && humanA.sent.some(text => JSON.parse(text).controllerOwned === true))
    const epoch = s.worker.hostedState.authority.epoch
    humanB.emit('message', { data: JSON.stringify({ type: 'takeover' }) })
    await until(() => humanB.sent.some(text => JSON.parse(text).code === 'CONTROL_LEASE_HELD'))
    humanB.emit('message', { data: JSON.stringify({ type: 'op', epoch, op: 'click', params: { x: 1, y: 1 } }) })
    await until(() => humanB.sent.some(text => JSON.parse(text).code === 'CONTROL_LEASE_REQUIRED'))
    frame.emit('message', { data: JSON.stringify({ type: 'frame', imageContent: 'jpeg' }) })
    expect(watch.sent.some(text => JSON.parse(text).type === 'frame')).toBe(true)
    humanA.close()
    await until(() => s.worker.hostedState.authority.handoffState === 'paused')
    expect((await s.call('resume', {})).status).toBe(409)
    humanB.emit('message', { data: JSON.stringify({ type: 'takeover' }) })
    await until(() => s.worker.hostedState.authority.handoffState === 'user')
    humanB.emit('message', { data: JSON.stringify({ type: 'return_control', epoch: s.worker.hostedState.authority.epoch }) })
    await until(() => s.worker.hostedState.authority.handoffState === 'agent')
    expect(s.worker.hostedState.authority.epoch).toBeGreaterThan(epoch)
    watch.close(); humanB.close()
  })
  it.each(['http://127.0.0.1', 'http://10.0.0.1', 'http://169.254.169.254', 'http://100.100.100.200', 'http://[::1]', 'https://thing.internal', 'http://localhost', 'https://user:pass@example.com', 'https://example.com:8080'])('blocks nonpublic egress %s', url => {
    expect(publicComputerDestination(new URL(url))).toBe(false)
  })
  it('permits public web traffic through the Worker relay', () => { expect(publicComputerDestination(new URL('https://example.com/path'))).toBe(true) })
})
