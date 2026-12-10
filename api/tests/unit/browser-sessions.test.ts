import { describe, expect, it } from 'vitest'
import { hashString } from '@weavz/core/crypto'
import {
  BrowserSessionAccessError,
  assertBrowserSessionAccess,
  createBrowserSession,
  persistKeyFor,
  resolveBrowserSessionPersistence,
} from '../../src/lib/browser-sandbox/session-manager'
import { createMockAuthSession, createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440001'
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440002'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440003'

function withBrowserSandbox(runtime = createMockRuntime()) {
  runtime.config.publicUrl = 'https://platform.weavz.io'
  runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
  runtime.config.browserSandboxWorkerSecret = 'browser-secret'
  runtime.config.browserSandboxWorkerBinding = {
    fetch: async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  }
  return runtime
}

describe('Browser sessions', () => {
  it('returns platform-hosted viewer and CDP URLs for created sessions', async () => {
    const runtime = withBrowserSandbox()

    const session = await createBrowserSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      allowedHosts: ['app.example.com'],
    })

    expect(session.viewerUrl).toMatch(
      /^https:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/viewer\?token=bvt_/,
    )
    expect(session.connectUrl).toMatch(
      /^wss:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/cdp\?token=bct_/,
    )
  })

  it('creates sessions with workspace-integration-scoped profile keys and legacy restore fallback', async () => {
    const insertValues: unknown[] = []
    let configureBody: any
    const runtime = withBrowserSandbox(createMockRuntime({ insertValues }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        configureBody = await request.json()
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    }
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440010'
    const persistence = resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      integrationName: 'agent-browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })
    const legacyKey = persistKeyFor(VALID_ORG, WORKSPACE_ID, END_USER_ID)!
    await runtime.storage.put(legacyKey, '{}', 'application/json')

    await createBrowserSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      ...persistence,
    })

    expect(persistence.persistenceKey).toBe(
      `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${workspaceIntegrationId}/user/${END_USER_ID}/storageState.json`,
    )
    expect(configureBody.persistKey).toBe(persistence.persistenceKey)
    expect(configureBody.restoreFromKey).toBe(legacyKey)
    expect(insertValues[0]).toMatchObject({
      workspaceIntegrationId,
      endUserId: END_USER_ID,
      persistenceScope: 'end_user',
      persistenceKey: persistence.persistenceKey,
    })
  })

  it('does not reuse standard hosted browser legacy profiles for stealth sessions', () => {
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440013'
    const persistence = resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      integrationName: 'agent-browser-stealth',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(persistence).toEqual({
      persistenceScope: 'end_user',
      persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${workspaceIntegrationId}/user/${END_USER_ID}/storageState.json`,
    })
  })

  it('creates local browser sessions with a runner URL and command instead of hosted viewer URLs', async () => {
    const insertValues: unknown[] = []
    let configureBody: any
    const runtime = withBrowserSandbox(createMockRuntime({ insertValues }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        configureBody = await request.json()
        return new Response(JSON.stringify({ ok: true, awaitingLocalRunner: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    }
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440014'
    const persistence = resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      integrationName: 'agent-local-browser-control',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    const session = await createBrowserSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      backend: 'local_chrome',
      ...persistence,
    })

    expect(session.backend).toBe('local_chrome')
    expect(session.viewerUrl).toBeUndefined()
    expect(session.connectUrl).toBeUndefined()
    expect(session.localRunnerUrl).toMatch(
      /^wss:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/local-runtime\?token=blt_/,
    )
    expect(session.localRunnerCommand).toContain('npx -y @weavz-io/local-browser-use connect')
    expect(session.localRunnerCommand).toContain('--profile "wvz-')
    expect(configureBody).toMatchObject({
      backend: 'local_chrome',
      localProfileId: session.localProfileId,
      persistKey: persistence.persistenceKey,
    })
    expect(configureBody.localRunnerTokenHash).toMatch(/^[a-f0-9]{64}$/)
    expect(insertValues[0]).toMatchObject({
      backend: 'local_chrome',
      workspaceIntegrationId,
      persistenceKey: persistence.persistenceKey,
    })
  })

  it('creates Chrome extension browser sessions with a runner URL and no local CLI command', async () => {
    const insertValues: unknown[] = []
    let configureBody: any
    const runtime = withBrowserSandbox(createMockRuntime({ insertValues }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        configureBody = await request.json()
        return new Response(JSON.stringify({ ok: true, awaitingLocalRunner: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    }

    const session = await createBrowserSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      backend: 'chrome_extension',
      allowedHosts: ['app.example.com'],
    })

    expect(session.backend).toBe('chrome_extension')
    expect(session.viewerUrl).toBeUndefined()
    expect(session.connectUrl).toBeUndefined()
    expect(session.localRunnerUrl).toMatch(
      /^wss:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/local-runtime\?token=blt_/,
    )
    expect(session.localRunnerCommand).toBeUndefined()
    expect(session.localProfileId).toBeUndefined()
    expect(configureBody).toMatchObject({
      backend: 'chrome_extension',
      allowedHosts: ['app.example.com'],
    })
    expect(configureBody.localRunnerTokenHash).toMatch(/^[a-f0-9]{64}$/)
    expect(insertValues[0]).toMatchObject({
      backend: 'chrome_extension',
      metadata: { localBrowserRuntime: 'chrome_extension' },
    })
  })

  it('rejects restore keys outside the resolved browser persistence scope', async () => {
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440010'
    const persistence = resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      integrationName: 'agent-browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    await expect(createBrowserSession(withBrowserSandbox(), {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      ...persistence,
      restoreFromKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/other/user/${END_USER_ID}/storageState.json`,
    })).rejects.toThrow('restoreFromKey must match the resolved browser persistence scope')
  })

  it('allows workspace-scoped browser persistence without an end user', () => {
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440011'
    const persistence = resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      workspaceIntegrationId,
      integrationName: 'agent-browser',
      workspaceIntegrationSettings: { persistence: { scope: 'workspace' } },
    })

    expect(persistence).toEqual({
      persistenceScope: 'workspace',
      persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${workspaceIntegrationId}/workspace/storageState.json`,
    })
  })

  it('requires an end user for the default Agent Browser persistence scope', () => {
    expect(() => resolveBrowserSessionPersistence({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440012',
      integrationName: 'agent-browser',
    })).toThrow('endUserId is required when Persistence Scope is "Current end user"')
  })

  it('proxies token-gated viewer requests to the private browser sandbox binding', async () => {
    let proxied: Request | undefined
    const runtime = withBrowserSandbox()
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        proxied = request
        return new Response('viewer html', { status: 200 })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/browser-sessions/${SESSION_ID}/viewer?token=bvt_test`)

    expect(res.status).toBe(200)
    expect(await res.text()).toBe('viewer html')
    expect(proxied).toBeDefined()
    const target = new URL(proxied!.url)
    expect(target.origin).toBe('https://browser-sandbox.internal')
    expect(target.pathname).toBe(`/sessions/${SESSION_ID}/viewer`)
    expect(target.searchParams.get('token')).toBe('bvt_test')
  })

  it('proxies stealth viewer requests to the private stealth browser sandbox binding', async () => {
    let proxied: Request | undefined
    const runtime = withBrowserSandbox(createMockRuntime({
      selectResult: [{ metadata: { browserSandboxFlavor: 'stealth' } }],
    }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async () => new Response('wrong worker', { status: 500 }),
    }
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        proxied = request
        return new Response('stealth viewer html', { status: 200 })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/browser-sessions/${SESSION_ID}/viewer?token=bvt_test`)

    expect(res.status).toBe(200)
    expect(await res.text()).toBe('stealth viewer html')
    expect(proxied).toBeDefined()
    const target = new URL(proxied!.url)
    expect(target.origin).toBe('https://browser-stealth-sandbox.internal')
    expect(target.pathname).toBe(`/sessions/${SESSION_ID}/viewer`)
    expect(target.searchParams.get('token')).toBe('bvt_test')
  })

  it('returns browser control to the agent through the session manager for interactive viewer tokens', async () => {
    let handoffRequest: Request | undefined
    let handoffBody: any
    const runtime = withBrowserSandbox(createMockRuntime({
      selectResult: [{
        orgId: VALID_ORG,
        viewerTokenHash: await hashString('bvt_test'),
        metadata: null,
      }],
    }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        handoffRequest = request
        handoffBody = await request.json()
        return new Response(JSON.stringify({
          ok: true,
          handoffState: 'agent',
          audit: {
            event: 'handoff.to_agent',
            authority: 'agent',
            detail: { source: 'viewer_button' },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/browser-sessions/${SESSION_ID}/viewer/release-control?token=bvt_test`, {
      method: 'POST',
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, handoffState: 'agent' })
    expect(handoffRequest).toBeDefined()
    const target = new URL(handoffRequest!.url)
    expect(target.pathname).toBe(`/sessions/${SESSION_ID}/control/handoff`)
    expect(handoffRequest!.headers.get('authorization')).toBe('Bearer browser-secret')
    expect(handoffBody).toEqual({
      event: 'to_agent',
      detail: { source: 'viewer_button' },
    })
  })

  it('does not allow watch-only live-view tokens to return browser control', async () => {
    let handoffCalled = false
    const runtime = withBrowserSandbox(createMockRuntime({
      selectResult: [{
        orgId: VALID_ORG,
        viewerTokenHash: await hashString('bvt_test'),
        metadata: null,
      }],
    }))
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async () => {
        handoffCalled = true
        return new Response(JSON.stringify({ ok: true, handoffState: 'agent' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/browser-sessions/${SESSION_ID}/viewer/release-control?token=blv_test`, {
      method: 'POST',
    })

    expect(res.status).toBe(403)
    expect(handoffCalled).toBe(false)
  })

  it('proxies token-gated local runtime websocket requests to the private browser sandbox binding', async () => {
    let proxied: Request | undefined
    const runtime = withBrowserSandbox()
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        proxied = request
        return new Response('upgrade required', { status: 426 })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/browser-sessions/${SESSION_ID}/local-runtime?token=blt_test`)

    expect(res.status).toBe(426)
    expect(proxied).toBeDefined()
    const target = new URL(proxied!.url)
    expect(target.origin).toBe('https://browser-sandbox.internal')
    expect(target.pathname).toBe(`/sessions/${SESSION_ID}/local-runtime`)
    expect(target.searchParams.get('token')).toBe('blt_test')
  })

  it('pairs a signed-in Chrome extension with the next waiting extension session', async () => {
    const sessionRow = {
      id: SESSION_ID,
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      workspaceIntegrationId: null,
      endUserId: null,
      persistenceScope: null,
      persistenceKey: null,
      status: 'active',
      handoffState: 'agent',
      backend: 'chrome_extension',
      allowedHosts: ['app.example.com'],
      metadata: { localBrowserRuntime: 'chrome_extension' },
      lastActiveAt: new Date(),
    }
    const runtime = withBrowserSandbox(createMockRuntime())
    runtime.config.localBrowserExtensionInstallUrl = 'https://chromewebstore.google.com/detail/weavz/example'
    const selectResults = [
      [{ orgId: VALID_ORG }],
      [sessionRow],
    ]
    const chain = (result: unknown[]) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.set = () => obj
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    runtime.db.select = () => chain(selectResults.shift() ?? [])
    runtime.db.update = () => chain([])
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const url = new URL(request.url)
        if (url.pathname.endsWith('/control/state')) {
          return new Response(JSON.stringify({
            configured: true,
            backend: 'chrome_extension',
            handoffState: 'agent',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
          }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.pathname.endsWith('/control/set-tokens')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.localRunnerTokenHash).toMatch(/^[a-f0-9]{64}$/)
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response(JSON.stringify({ error: 'unexpected path' }), { status: 404 })
      },
    }
    const app = createTestApp(runtime, { auth: createMockAuthSession() })

    const res = await app.request('/api/internal/browser-extension/sessions/next')

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.session).toMatchObject({
      id: SESSION_ID,
      workspaceId: WORKSPACE_ID,
      allowedHosts: ['app.example.com'],
      connectionState: 'waiting_for_connection',
      extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
    })
    expect(json.session.localRunnerUrl).toMatch(
      /^wss:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/local-runtime\?token=blt_/,
    )
  })

  it('returns a no-workspace reason for signed-in extension users without workspace membership', async () => {
    const runtime = withBrowserSandbox(createMockRuntime())
    runtime.db.select = () => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.where = () => obj
      obj.then = (resolve: any, reject: any) => Promise.resolve([]).then(resolve, reject)
      return obj
    }
    const app = createTestApp(runtime, { auth: createMockAuthSession() })

    const res = await app.request('/api/internal/browser-extension/sessions/next')

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      session: null,
      reason: 'no_workspace_access',
    })
  })

  it('does not expose raw browser session management routes', async () => {
    const app = createTestApp(withBrowserSandbox())

    expect((await app.request('/api/v1/browser-sessions')).status).toBe(404)
    expect((await app.request('/api/v1/browser-sessions', { method: 'POST' })).status).toBe(404)
    expect((await app.request(`/api/v1/browser-sessions/${SESSION_ID}/handoff`, { method: 'POST' })).status).toBe(404)
    expect((await app.request(`/api/v1/browser-sessions/${SESSION_ID}/revoke`, { method: 'POST' })).status).toBe(404)
  })

  it('rejects explicit action access to an end-user session without matching end-user context', async () => {
    const runtime = withBrowserSandbox(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        endUserId: END_USER_ID,
      }],
    }))

    await expect(assertBrowserSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })).rejects.toBeInstanceOf(BrowserSessionAccessError)

    await expect(assertBrowserSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: '550e8400-e29b-41d4-a716-446655440004',
    })).rejects.toBeInstanceOf(BrowserSessionAccessError)

    await expect(assertBrowserSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })).resolves.toMatchObject({ id: SESSION_ID, endUserId: END_USER_ID })
  })

  it('rejects explicit action access to sessions from a different browser persistence scope', async () => {
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440013'
    const runtime = withBrowserSandbox(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId,
        endUserId: END_USER_ID,
        persistenceKey: 'browser-profiles/current/storageState.json',
      }],
    }))

    await expect(assertBrowserSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId,
      persistenceKey: 'browser-profiles/other/storageState.json',
    })).rejects.toBeInstanceOf(BrowserSessionAccessError)
  })
})
