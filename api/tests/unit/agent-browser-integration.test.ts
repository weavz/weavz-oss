import { describe, expect, it } from 'vitest'
import {
  getIntegrationMetadata,
  isIntegrationRegistered,
} from '@weavz/core/integrations'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { createMockRuntime, VALID_ORG } from '../helpers'

const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440061'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440062'
const WORKSPACE_INTEGRATION_ID = '550e8400-e29b-41d4-a716-446655440063'

describe('Agent Browser integrations', () => {
  it('keeps Agent Browser auth-free', async () => {
    expect(isIntegrationRegistered('agent-browser')).toBe(true)
    const meta = await getIntegrationMetadata('agent-browser')

    expect(meta).not.toBeNull()
    expect(meta!.auth).toBeUndefined()
  })

  it('registers Agent Browser Stealth as an auth-free hosted browser option with the hosted action surface', async () => {
    expect(isIntegrationRegistered('agent-browser-stealth')).toBe(true)
    const hosted = await getIntegrationMetadata('agent-browser')
    const stealth = await getIntegrationMetadata('agent-browser-stealth')

    expect(stealth).not.toBeNull()
    expect(stealth!.auth).toBeUndefined()
    expect(stealth!.displayName).toBe('Agent Browser (Stealth)')
    expect(stealth!.description).toContain('hosted browser tuned for tougher web workflows')
    expect(stealth!.description).toContain('governed navigation')
    expect(stealth!.description).toContain('human handoff')
    expect(stealth!.description).not.toContain('Camoufox')
    expect(stealth!.description).not.toContain('CAPTCHA bypass')
    expect(Object.keys(stealth!.actions).sort()).toEqual(Object.keys(hosted!.actions).sort())
    expect(Object.keys(stealth!.actions)).not.toEqual(expect.arrayContaining(['act', 'extract', 'observe']))
  })

  it('registers Local Browser for Agents as an auth-free user-approved browser integration', async () => {
    expect(isIntegrationRegistered('agent-local-browser-control')).toBe(true)
    const meta = await getIntegrationMetadata('agent-local-browser-control')

    expect(meta).not.toBeNull()
    expect(meta!.auth).toBeUndefined()
    expect(meta!.displayName).toBe('Local Browser for Agents')
    expect(meta!.description).toContain('user-approved Chrome session')
    expect(Object.keys(meta!.actions)).toEqual(expect.arrayContaining([
      'start_session',
      'snapshot',
      'navigate',
      'run_steps',
      'click',
      'show_live_view',
      'request_human',
      'resume',
      'ensure_connected',
      'end_session',
    ]))
  })

  it('does not expose internal local runner token props on local browser actions', async () => {
    const meta = await getIntegrationMetadata('agent-local-browser-control')
    const actions = meta!.actions as unknown as Record<string, { props?: Record<string, unknown> }>

    expect(actions.start_session.props).toHaveProperty('allowedHosts')
    expect(actions.start_session.props).toHaveProperty('headless')
    expect(actions.start_session.props).not.toHaveProperty('localRunnerToken')
    expect(actions.start_session.props).not.toHaveProperty('localRunnerUrl')
  })

  it('does not expose internal profile restore keys on Agent Browser actions', async () => {
    const meta = await getIntegrationMetadata('agent-browser')
    const actions = meta!.actions as unknown as Record<string, { props?: Record<string, unknown> }>

    expect(actions.start_session.props).toHaveProperty('allowedHosts')
    expect(actions.start_session.props).toHaveProperty('headless')
    expect(actions.start_session.props).not.toHaveProperty('restoreFromKey')
  })

  it('uses provider-aware model dropdown auth for Agent Browser AI', async () => {
    expect(isIntegrationRegistered('agent-browser-ai')).toBe(true)
    const meta = await getIntegrationMetadata('agent-browser-ai')

    expect(meta).not.toBeNull()
    expect(meta!.auth?.type).toBe('CUSTOM_AUTH')
    const props = (meta!.auth as unknown as { props: Record<string, any> }).props
    expect(props.provider.type).toBe('STATIC_DROPDOWN')
    expect(props.apiKey.type).toBe('SECRET_TEXT')
    expect(props.model.type).toBe('DROPDOWN')
    expect(props.model.refreshers).toEqual(['provider'])
    expect(Object.keys(meta!.actions)).toEqual(expect.arrayContaining([
      'start_session',
      'ensure_connected',
      'session_status',
      'screenshot',
      'run_steps',
      'show_live_view',
      'act',
      'extract',
      'observe',
    ]))
  })

  it('registers Agent Browser Stealth AI with stealth controls plus provider-aware AI actions', async () => {
    expect(isIntegrationRegistered('agent-browser-stealth-ai')).toBe(true)
    const stealth = await getIntegrationMetadata('agent-browser-stealth')
    const stealthAi = await getIntegrationMetadata('agent-browser-stealth-ai')

    expect(stealthAi).not.toBeNull()
    expect(stealthAi!.displayName).toBe('Agent Browser (Stealth AI)')
    expect(stealthAi!.description).toContain('goal-level browser tasks')
    expect(stealthAi!.description).toContain('tougher hosted browser')
    expect(stealthAi!.description).toContain('credential boundaries')
    expect(stealthAi!.description).not.toContain('Camoufox')
    expect(stealthAi!.description).not.toContain('CAPTCHA bypass')
    expect(stealthAi!.auth?.type).toBe('CUSTOM_AUTH')
    const props = (stealthAi!.auth as unknown as { props: Record<string, any> }).props
    expect(props.provider.type).toBe('STATIC_DROPDOWN')
    expect(props.apiKey.type).toBe('SECRET_TEXT')
    expect(props.model.type).toBe('DROPDOWN')
    expect(props.model.refreshers).toEqual(['provider'])
    expect(Object.keys(stealthAi!.actions)).toEqual(expect.arrayContaining([
      ...Object.keys(stealth!.actions),
      'act',
      'extract',
      'observe',
    ]))
  })

  it('returns the local companion command when a managed-profile browser action creates the session first', async () => {
    const runtime = createMockRuntime()
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) {
          return Response.json({ ok: true, awaitingLocalRunner: true })
        }
        if (path.endsWith('/control/op')) {
          return Response.json({
            error: 'local browser companion is not connected; run the local browser companion command from start_session',
          }, { status: 409 })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'agent-local-browser-control',
      actionName: 'navigate',
      auth: null,
      input: { url: 'https://example.com' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: {
        persistence: { scope: 'end_user' },
        localBrowser: { runtime: 'managed_profile' },
      },
    })).rejects.toThrow(/npx -y @weavz-io\/local-browser-use connect --url "wss:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/local-runtime\?token=blt_/)
  })

  it('ensure_connected returns Chrome extension readiness for new local sessions by default', async () => {
    const runtime = createMockRuntime()
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.localBrowserExtensionInstallUrl = 'https://chromewebstore.google.com/detail/weavz/example'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) {
          return Response.json({ ok: true, awaitingLocalRunner: true })
        }
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            backend: 'chrome_extension',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-local-browser-control',
      actionName: 'ensure_connected',
      auth: null,
      input: { timeoutSeconds: 0 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      backend: 'chrome_extension',
      runtime: 'chrome_extension',
      connectionState: 'waiting_for_connection',
      browserReady: false,
      ready: false,
      canExecuteBrowserActions: false,
      browserControlState: 'needs_connection',
      nextAction: 'connect',
      recommendedNextCommand: 'agent_local_browser_control.ensure_connected',
      connectionAction: 'open_extension',
      localRunnerConnected: false,
      extensionConnected: false,
      extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
      control: {
        holder: 'none',
        agentCanAct: false,
        requiredAction: 'connect',
        reason: 'local_runtime_not_connected',
      },
      recovery: {
        code: 'browser_recovery_required',
        recoverable: true,
        recommendedAction: 'connect',
        recommendedNextCommand: 'agent_local_browser_control.ensure_connected',
      },
    })
    expect(JSON.stringify(result.output)).not.toContain('npx -y @weavz-io/local-browser-use connect')
  })

  it('session_status mints a fresh runner command for disconnected existing local sessions', async () => {
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440064',
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${WORKSPACE_INTEGRATION_ID}/user/${END_USER_ID}/storageState.json`,
        status: 'active',
        handoffState: 'agent',
        backend: 'local_chrome',
        allowedHosts: [],
        metadata: { localProfileId: 'wvz-existing-profile' },
      }],
    })
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            backend: 'local_chrome',
            localRunnerConnectionState: 'disconnected',
            localRunnerConnected: false,
            localRunnerLastSeenAt: '2026-06-14T00:00:00.000Z',
            localRunnerDisconnectReason: 'local browser disconnected',
            localProfileId: 'wvz-existing-profile',
          })
        }
        if (path.endsWith('/control/set-tokens')) {
          const body = await request.json() as { localRunnerTokenHash?: string }
          expect(body.localRunnerTokenHash).toMatch(/^[a-f0-9]{64}$/)
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-local-browser-control',
      actionName: 'session_status',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: {
        persistence: { scope: 'end_user' },
        localBrowser: { runtime: 'managed_profile' },
      },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      backend: 'local_chrome',
      connectionState: 'disconnected',
      browserReady: false,
      ready: false,
      canExecuteBrowserActions: false,
      browserControlState: 'needs_connection',
      nextAction: 'connect',
      recommendedNextCommand: 'agent_local_browser_control.ensure_connected',
      connectionAction: 'run_local_companion',
      lastSeenAt: '2026-06-14T00:00:00.000Z',
      disconnectReason: 'local browser disconnected',
      localProfileId: 'wvz-existing-profile',
      control: {
        holder: 'none',
        agentCanAct: false,
        requiredAction: 'connect',
        reason: 'local_runtime_not_connected',
      },
      recovery: {
        code: 'browser_recovery_required',
        recoverable: true,
        recommendedAction: 'connect',
        recommendedNextCommand: 'agent_local_browser_control.ensure_connected',
      },
    })
    expect(JSON.stringify(result.output)).toContain('npx -y @weavz-io/local-browser-use connect')
  })

  it('session_status separates browser readiness from action authority during human handoff', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440064'
    const runtime = createMockRuntime({
      selectResult: [{
        id: sessionId,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${WORKSPACE_INTEGRATION_ID}/user/${END_USER_ID}/storageState.json`,
        status: 'active',
        handoffState: 'user',
        backend: 'container',
        allowedHosts: [],
        metadata: { browserSandboxFlavor: 'stealth' },
      }],
    })
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'user',
            backend: 'container',
          })
        }
        if (path.endsWith('/control/op')) {
          return Response.json({ error: 'agent does not hold control' }, { status: 409 })
        }
        return Response.json({ error: `unexpected stealth path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth',
      actionName: 'session_status',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      integrationAlias: 'stealth_browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      sessionId,
      backend: 'container',
      connectionState: 'connected',
      browserReady: true,
      ready: false,
      canExecuteBrowserActions: false,
      browserControlState: 'human_control',
      nextAction: 'resume',
      recommendedNextCommand: 'stealth_browser.resume',
      handoffState: 'user',
      control: {
        holder: 'user',
        agentCanAct: false,
        requiredAction: 'resume',
        reason: 'human_handoff',
      },
      recovery: {
        code: 'browser_control_required',
        recoverable: true,
        recommendedAction: 'resume',
        recommendedNextCommand: 'stealth_browser.resume',
        command: 'weavz run stealth_browser.resume',
      },
    })
  })

  it('returns structured browser-control recovery when an action runs during human handoff', async () => {
    const runtime = createMockRuntime()
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/op')) {
          return Response.json({ error: 'agent does not hold control' }, { status: 409 })
        }
        return Response.json({ error: `unexpected stealth path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth',
      actionName: 'navigate',
      auth: null,
      input: { url: 'https://example.com' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      integrationAlias: 'stealth_browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })).rejects.toMatchObject({
      code: 'browser_control_required',
      recoverable: true,
      recommendedAction: 'resume',
      recovery: {
        code: 'browser_control_required',
        recoverable: true,
        recommendedAction: 'resume',
        recommendedNextCommand: 'stealth_browser.resume',
        command: 'weavz run stealth_browser.resume',
      },
    })
  })

  it('returns structured start-session recovery when a hosted browser action uses a revoked session', async () => {
    const runtime = createMockRuntime()
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/op')) {
          return Response.json({ error: 'session revoked' }, { status: 410 })
        }
        return Response.json({ error: `unexpected stealth path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth',
      actionName: 'navigate',
      auth: null,
      input: { url: 'https://example.com' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      integrationAlias: 'stealth_browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })).rejects.toMatchObject({
      code: 'browser_recovery_required',
      recoverable: true,
      recommendedAction: 'start_session',
      recovery: {
        code: 'browser_recovery_required',
        recoverable: true,
        recommendedAction: 'start_session',
        recommendedNextCommand: 'stealth_browser.start_session',
        command: 'weavz run stealth_browser.start_session',
      },
    })
  })

  it('does not mark an unavailable hosted session_status as executable', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440065'
    const runtime = createMockRuntime({
      selectResult: [{
        id: sessionId,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${WORKSPACE_INTEGRATION_ID}/user/${END_USER_ID}/storageState.json`,
        status: 'active',
        handoffState: 'agent',
        backend: 'container',
        allowedHosts: [],
        metadata: { browserSandboxFlavor: 'stealth' },
      }],
    })
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({ configured: false, error: 'session is not configured' })
        }
        return Response.json({ error: `unexpected stealth path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth',
      actionName: 'session_status',
      auth: null,
      input: { sessionId },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      integrationAlias: 'stealth_browser',
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      browserReady: false,
      ready: false,
      canExecuteBrowserActions: false,
      browserControlState: 'error',
      nextAction: 'start_session',
      recommendedNextCommand: 'stealth_browser.start_session',
      control: {
        holder: 'none',
        agentCanAct: false,
        requiredAction: 'start_session',
        reason: 'browser_runtime_unavailable',
      },
      recovery: {
        code: 'browser_recovery_required',
        recommendedAction: 'start_session',
        recommendedNextCommand: 'stealth_browser.start_session',
      },
    })
  })

  it('screenshot returns inline image content without writing Filesystem URLs by default', async () => {
    const runtime = createMockRuntime()
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) {
          return Response.json({ ok: true })
        }
        if (path.endsWith('/control/op')) {
          const body = await request.json() as { op?: string; params?: Record<string, unknown> }
          expect(body.op).toBe('screenshot')
          expect(body.params?.mode).toBe('fast_viewport')
          return Response.json({
            mimeType: 'image/jpeg',
            width: 10,
            height: 8,
            imageContent: 'ZmFrZS1qcGVn',
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser',
      actionName: 'screenshot',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      mimeType: 'image/jpeg',
      width: 10,
      height: 8,
      imageContent: 'ZmFrZS1qcGVn',
    })
    expect((result.output as Record<string, unknown>).url).toBeUndefined()
    await expect(runtime.storage.list(`storage/${VALID_ORG}/temp/`)).resolves.toHaveLength(0)
  })

  it('screenshot writes a Filesystem URL only when requested', async () => {
    const runtime = createMockRuntime()
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/op')) {
          return Response.json({
            mimeType: 'image/jpeg',
            width: 10,
            height: 8,
            imageContent: 'ZmFrZS1qcGVn',
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser',
      actionName: 'screenshot',
      auth: null,
      input: { saveToFilesystem: true },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect((result.output as Record<string, unknown>).url).toMatch(/^http:\/\/localhost:3000\/api\/v1\/files\?/)
    await expect(runtime.storage.list(`storage/${VALID_ORG}/temp/`)).resolves.toHaveLength(1)
  })

  it('run_steps executes deterministic browser steps in one browser operation', async () => {
    const runtime = createMockRuntime()
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    let opBody: { op?: string; params?: Record<string, unknown> } | undefined
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/op')) {
          opBody = await request.json() as { op?: string; params?: Record<string, unknown> }
          return Response.json({
            ok: true,
            completedSteps: 2,
            totalSteps: 2,
            results: [
              { index: 0, op: 'navigate', ok: true, output: { url: 'https://example.com/', title: 'Example Domain' } },
              { index: 1, op: 'snapshot', ok: true, output: { snapshot: '- page [ref=e1]' } },
            ],
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser',
      actionName: 'run_steps',
      auth: null,
      input: {
        steps: [
          { op: 'navigate', params: { url: 'https://example.com' } },
          { op: 'snapshot' },
        ],
        includeFinalSnapshot: true,
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(opBody).toMatchObject({
      op: 'run_steps',
      params: {
        steps: [
          { op: 'navigate', params: { url: 'https://example.com' } },
          { op: 'snapshot' },
        ],
        includeFinalSnapshot: true,
      },
    })
    expect(result.output).toMatchObject({ ok: true, completedSteps: 2, totalSteps: 2 })
  })

  it('show_live_view mints a watch-only viewer URL without handing control to the human', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440064'
    const runtime = createMockRuntime({
      selectResult: [{
        id: sessionId,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        persistenceKey: `browser-profiles/${VALID_ORG}/${WORKSPACE_ID}/workspace-integrations/${WORKSPACE_INTEGRATION_ID}/user/${END_USER_ID}/storageState.json`,
        status: 'active',
        handoffState: 'agent',
        backend: 'container',
        allowedHosts: [],
        metadata: {},
      }],
    })
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    let handoffCalled = false
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            backend: 'container',
          })
        }
        if (path.endsWith('/control/set-tokens')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.viewerTokenHash).toBeUndefined()
          expect(body.liveViewTokenHash).toMatch(/^[a-f0-9]{64}$/)
          expect(body.cdpTokenHash).toBeUndefined()
          return Response.json({ ok: true })
        }
        if (path.endsWith('/control/handoff')) {
          handoffCalled = true
          return Response.json({ error: 'show_live_view must not change handoff state' }, { status: 500 })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser',
      actionName: 'show_live_view',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      sessionId,
      handoffState: 'agent',
      controlMode: 'watch_only',
    })
    expect((result.output as Record<string, unknown>).viewerUrl).toMatch(
      new RegExp(`^https://platform\\.weavz\\.io/api/v1/browser-sessions/${sessionId}/viewer\\?token=blv_`),
    )
    expect(handoffCalled).toBe(false)
  })

  it('uses the stealth browser sandbox worker and returns handoff viewer URLs for Agent Browser Stealth', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({ insertValues })
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async () => Response.json({ error: 'standard browser worker should not be used' }, { status: 500 }),
    }
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const url = new URL(request.url)
        if (url.pathname.endsWith('/control/configure')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.backend).toBe('container')
          expect(body.persistKey).toContain(`/workspace-integrations/${WORKSPACE_INTEGRATION_ID}/user/${END_USER_ID}/storageState.json`)
          return Response.json({ ok: true })
        }
        if (url.pathname.endsWith('/control/handoff')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.event).toBe('to_user')
          return Response.json({
            handoffState: 'user',
            audit: { event: 'handoff.to_user', authority: 'user' },
          })
        }
        if (url.pathname.endsWith('/control/set-tokens')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.viewerTokenHash).toMatch(/^[a-f0-9]{64}$/)
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected stealth path ${url.pathname}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth',
      actionName: 'request_human',
      auth: null,
      input: { reason: 'Login required' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      handoffState: 'user',
      sessionId: expect.any(String),
    })
    expect((result.output as Record<string, unknown>).viewerUrl).toMatch(
      /^https:\/\/platform\.weavz\.io\/api\/v1\/browser-sessions\/[0-9a-f-]+\/viewer\?token=bvt_/,
    )
    expect(insertValues[0]).toMatchObject({
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      metadata: { browserSandboxFlavor: 'stealth' },
    })
  })

  it('uses the stealth browser sandbox worker for deterministic Agent Browser Stealth AI actions', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({ insertValues })
    runtime.config.publicUrl = 'https://platform.weavz.io'
    runtime.config.browserSandboxWorkerUrl = 'https://browser-sandbox.internal'
    runtime.config.browserSandboxWorkerSecret = 'browser-secret'
    runtime.config.browserSandboxWorkerBinding = {
      fetch: async () => Response.json({ error: 'standard browser worker should not be used' }, { status: 500 }),
    }
    runtime.config.browserStealthSandboxWorkerUrl = 'https://browser-stealth-sandbox.internal'
    runtime.config.browserStealthSandboxWorkerSecret = 'stealth-secret'
    runtime.config.browserStealthSandboxWorkerBinding = {
      fetch: async (request: Request) => {
        const url = new URL(request.url)
        if (url.pathname.endsWith('/control/configure')) {
          const body = await request.json() as Record<string, unknown>
          expect(body.backend).toBe('container')
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected stealth path ${url.pathname}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'agent-browser-stealth-ai',
      actionName: 'start_session',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'end_user' } },
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      backend: 'container',
      browserReady: true,
      ready: true,
      canExecuteBrowserActions: true,
      browserControlState: 'agent_control',
      nextAction: 'proceed',
    })
    expect(insertValues[0]).toMatchObject({
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      metadata: { browserSandboxFlavor: 'stealth' },
    })
  })
})
