import { describe, expect, it } from 'vitest'
import {
  getIntegrationAction,
  getIntegrationMetadata,
  isIntegrationRegistered,
} from '@weavz/core/integrations'
import {
  ComputerSessionAccessError,
  assertComputerSessionAccess,
  createComputerSession,
} from '../../src/lib/computer-control/session-manager'
import { ComputerSession as ComputerControlDurableSession } from '../../../workers/computer-control/src/index'
import { sanitizeComputerIntent } from '@weavz/computer-core'
import { hashString } from '@weavz/core/crypto'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { redactSensitiveTokens } from '../../src/lib/security/redact'
import { createMockAuthSession, createMockRuntime, createTestApp, VALID_ORG, VALID_USER } from '../helpers'

const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440071'
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440072'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440073'
const WORKSPACE_INTEGRATION_ID = '550e8400-e29b-41d4-a716-446655440074'

function withComputerControl(runtime = createMockRuntime()) {
  runtime.config.publicUrl = 'https://platform.weavz.io'
  runtime.config.computerControlWorkerUrl = 'https://computer-control.internal'
  runtime.config.computerControlWorkerSecret = 'computer-secret'
  runtime.config.computerControlWorkerBinding = {
    fetch: async () => Response.json({ ok: true }),
  }
  return runtime
}

function createDurableSession() {
  const values = new Map<string, unknown>()
  const state = {
    storage: {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: unknown) => { values.set(key, value) },
    },
  } as any
  return new ComputerControlDurableSession(state, {
    COMPUTER_CONTROL_WORKER_SECRET: 'computer-secret',
    COMPUTER_SESSION: {} as any,
  })
}

function workerRequest(path: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Request(`https://computer-control.internal/sessions/${SESSION_ID}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function configureDurableSession(session: ComputerControlDurableSession, token = 'clt_test') {
  return session.fetch(workerRequest('/control/configure', {
    orgId: VALID_ORG,
    workspaceId: WORKSPACE_ID,
    sessionId: SESSION_ID,
    localRunnerTokenHash: await hashString(token),
    localRunnerTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    handoffState: 'agent',
    targetScope: 'app_window',
    allowedApplications: [],
    autoPauseOnFocusLoss: true,
  }, { Authorization: 'Bearer computer-secret' }))
}

describe('Local Computer Control', () => {
  it('registers as an auth-free supervised local workspace integration', async () => {
    expect(isIntegrationRegistered('local-computer-control')).toBe(true)
    const meta = await getIntegrationMetadata('local-computer-control')

    expect(meta).not.toBeNull()
    expect(meta!.auth).toBeUndefined()
    expect(meta!.displayName).toBe('Local Computer Control')
    expect(meta!.description).toContain('approved apps on a signed-in Mac')
    expect(meta!.description).toContain('visible sessions')
    expect(meta!.description).toContain('human takeover')
    expect(Object.keys(meta!.actions)).toEqual([
      'start_session',
      'ensure_connected',
      'session_status',
      'snapshot',
      'observe',
      'screenshot',
      'list_targets',
      'activate_target',
      'focus_ref',
      'press_ref',
      'set_text_ref',
      'select_ref',
      'scroll_ref',
      'move_mouse',
      'click',
      'drag',
      'type',
      'press_key',
      'scroll',
      'wait',
      'wait_for',
      'run_steps',
      'request_human',
      'resume',
      'end_session',
    ])
  })

  it('registers Local Desktop Agent with provider-aware auth and managed driver actions', async () => {
    expect(isIntegrationRegistered('local-computer-control-agent')).toBe(true)
    const meta = await getIntegrationMetadata('local-computer-control-agent')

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
      'observe',
      'press_ref',
      'run_steps',
      'act',
      'plan',
      'observe_goal',
      'extract_from_screen',
      'run_recipe',
      'stop_task',
    ]))
  })

  it('keeps transitional runtime aliases for old local computer slugs', async () => {
    expect(isIntegrationRegistered('agent-local-computer-control')).toBe(true)
    expect(isIntegrationRegistered('agent-local-computer-ai')).toBe(true)
    expect(await getIntegrationAction('agent-local-computer-control', 'observe')).not.toBeNull()
    expect(await getIntegrationAction('agent-local-computer-ai', 'act')).not.toBeNull()
  })

  it('exposes only public action props and no runner internals', async () => {
    const meta = await getIntegrationMetadata('local-computer-control')
    const actions = meta!.actions as unknown as Record<string, { props?: Record<string, unknown> }>

    expect(actions.start_session.props ?? {}).not.toHaveProperty('targetScope')
    expect(actions.start_session.props ?? {}).not.toHaveProperty('allowedApplications')
    expect(actions.start_session.props ?? {}).not.toHaveProperty('autoPauseOnFocusLoss')
    expect(actions.start_session.props).not.toHaveProperty('localRunnerToken')
    expect(actions.start_session.props).not.toHaveProperty('localRunnerTokenHash')
    expect(actions.start_session.props).not.toHaveProperty('workerUrl')
    expect(actions.start_session.props).not.toHaveProperty('__computerControlConfig')
    expect(actions.observe.props).toHaveProperty('includeScreenshot')
    expect(actions.observe.props).toHaveProperty('quality')
    expect(actions.press_ref.props).toHaveProperty('observationId')
    expect(actions.press_ref.props).toHaveProperty('ref')
    expect(actions.set_text_ref.props).toHaveProperty('text')
    expect(actions.activate_target.props).toHaveProperty('targetRef')
    expect(actions.wait_for.props).toHaveProperty('condition')
    expect(actions.click.props).toHaveProperty('intent')
    expect(actions.press_ref.props).toHaveProperty('intent')
    expect(actions.run_steps.props).toHaveProperty('intent')
  })

  it('redacts Weavz runner and session tokens from error-safe strings', () => {
    const redacted = redactSensitiveTokens(
      [
        'Run npx --url "wss://platform.weavz.io/api/v1/computer-sessions/x/local-runtime?token=clt_secret"',
        'browser view https://platform.weavz.io/api/v1/browser-sessions/x/viewer?token=bvt_secret',
        'watch https://platform.weavz.io/api/v1/browser-sessions/x/viewer?token=blv_secret',
        'connect wss://platform.weavz.io/api/v1/browser-sessions/x/cdp?token=bct_secret',
        'local browser wss://platform.weavz.io/api/v1/browser-sessions/x/local-runtime?token=blt_secret',
        'connect flow https://platform.weavz.io/connect?token=cst_secret',
        'portal https://platform.weavz.io/connect/portal?token=eut_secret',
        'device access lca_secret refresh lcr_secret bearer mcp_secret oauth mcpo_secret api wvz_secret approval apr_link_secret',
      ].join(' '),
    )

    expect(redacted.match(/token=\[redacted\]/g)?.length).toBe(7)
    for (const token of ['clt_secret', 'bvt_secret', 'blv_secret', 'bct_secret', 'blt_secret', 'cst_secret', 'eut_secret', 'lca_secret', 'lcr_secret', 'mcp_secret', 'mcpo_secret', 'wvz_secret', 'apr_link_secret']) {
      expect(redacted).not.toContain(token)
    }
  })

  it('requires explicit task grants for high-risk Local Desktop Agent recipe operations', async () => {
    const opBodies: any[] = []
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/op')) {
          opBodies.push(await request.json())
          return Response.json({ ok: true, stdout: 'user' })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }
    const params = {
      integrationName: 'local-computer-control-agent',
      actionName: 'run_recipe',
      auth: {
        id: 'conn_ai',
        orgId: VALID_ORG,
        integrationName: 'local-computer-control-agent',
        value: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      } as any,
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    }

    await expect(executeIntegrationAction(runtime, {
      ...params,
      input: { recipe: { steps: [{ op: 'shell_exec', params: { command: 'whoami' } }] } },
    })).rejects.toThrow(/requires shell capability/)
    expect(opBodies).toEqual([])

    await expect(executeIntegrationAction(runtime, {
      ...params,
      input: { recipe: { allowedCapabilities: ['full_computer'], steps: [{ op: 'shell_exec', params: { command: 'whoami' } }] } },
    })).rejects.toThrow(/requires shell capability/)
    expect(opBodies).toEqual([])

    const result = await executeIntegrationAction(runtime, {
      ...params,
      input: { recipe: { allowedCapabilities: ['shell'], steps: [{ op: 'shell_exec', params: { command: 'whoami' } }] } },
    })

    expect(result.success).toBe(true)
    expect(opBodies).toEqual([
      expect.objectContaining({
        op: 'shell_exec',
        params: { command: 'whoami' },
      }),
    ])
  })

  it('redacts header-style secrets from local computer intent captions', () => {
    expect(sanitizeComputerIntent('Opening Authorization: Basic abc123 Cookie: sid=secret password: hunter2')).toBe(
      'Opening Authorization: [redacted] Cookie: [redacted] password: [redacted]',
    )
  })

  it('creates a macOS session with a local runner command and neutral server policy', async () => {
    const insertValues: unknown[] = []
    let configureBody: any
    const runtime = withComputerControl(createMockRuntime({ insertValues }))
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        configureBody = await request.json()
        return Response.json({ ok: true, awaitingLocalRunner: true })
      },
    }

    const session = await createComputerSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      targetScope: 'display',
      allowedApplications: ['com.apple.TextEdit'],
      autoPauseOnFocusLoss: false,
    })

    expect(session.platform).toBe('macos')
    expect(session.targetScope).toBe('app_window')
    expect(session.localRunnerUrl).toMatch(
      /^wss:\/\/platform\.weavz\.io\/api\/v1\/computer-sessions\/[0-9a-f-]+\/local-runtime\?token=clt_/,
    )
    expect(session.localRunnerCommand).toContain('npx -y @weavz-io/local-computer-control connect')
    expect(configureBody).toMatchObject({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      platform: 'macos',
      targetScope: 'app_window',
      allowedApplications: [],
      autoPauseOnFocusLoss: true,
    })
    expect(configureBody.localRunnerTokenHash).toMatch(/^[a-f0-9]{64}$/)
    expect(insertValues[0]).toMatchObject({
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
      endUserId: END_USER_ID,
      status: 'pending',
      handoffState: 'agent',
      platform: 'macos',
      targetScope: 'app_window',
      allowedApplications: [],
      autoPauseOnFocusLoss: true,
    })
  })

  it('does not require custom-url opt-in for IPv6 loopback companion URLs', async () => {
    const runtime = withComputerControl()
    runtime.config.publicUrl = 'http://[::1]:3000'
    runtime.config.computerControlWorkerBinding = {
      fetch: async () => Response.json({ ok: true, awaitingLocalRunner: true }),
    }

    const session = await createComputerSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(session.localRunnerUrl).toMatch(/^ws:\/\/\[::1\]:3000\/api\/v1\/computer-sessions\//)
    expect(session.localRunnerCommand).not.toContain('--allow-custom-url')
  })

  it('revokes the previous active scope session before creating a replacement', async () => {
    const paths: string[] = []
    const runtime = withComputerControl(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        status: 'active',
        handoffState: 'agent',
      }],
    }))
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        paths.push(path)
        return Response.json({ ok: true })
      },
    }

    const session = await createComputerSession(runtime, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(session.sessionId).not.toBe(SESSION_ID)
    expect(paths[0]).toBe(`/sessions/${SESSION_ID}/control/revoke`)
    expect(paths[1]).toMatch(/^\/sessions\/[0-9a-f-]+\/control\/configure$/)
  })

  it('rejects unsupported batched local computer operations before reaching the worker op endpoint', async () => {
    let opCalled = false
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
          })
        }
        if (path.endsWith('/control/op')) {
          opCalled = true
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'run_steps',
      auth: null,
      input: { steps: [{ op: 'shell', params: { command: 'open -a Terminal' } }] },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).rejects.toThrow(/unsupported operation/)

    expect(opCalled).toBe(false)
  })

  it('rejects malformed batched local computer operations before reaching the worker op endpoint', async () => {
    let opCalled = false
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
          })
        }
        if (path.endsWith('/control/op')) {
          opCalled = true
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'run_steps',
      auth: null,
      input: { steps: [{ op: 'click', params: { x: 120 } }] },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).rejects.toThrow(/click requires finite x and y coordinates/)

    expect(opCalled).toBe(false)
  })

  it('rejects malformed direct select_ref operations before reaching the worker op endpoint', async () => {
    let opCalled = false
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
          })
        }
        if (path.endsWith('/control/op')) {
          opCalled = true
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'select_ref',
      auth: null,
      input: { observationId: 'obs_1', ref: 'el_1', selection: 'press-anyway' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).rejects.toThrow(/select_ref selection is invalid/)

    expect(opCalled).toBe(false)
  })

  it('ensure_connected returns waiting state and a fresh companion command', async () => {
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
            permissions: { screenRecording: 'missing', accessibility: 'missing' },
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'ensure_connected',
      auth: null,
      input: { timeoutSeconds: 0 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      platform: 'macos',
      targetScope: 'app_window',
      connectionState: 'waiting_for_connection',
      ready: false,
      nextAction: 'run_local_companion',
      localRunnerConnected: false,
      localRunnerCommandRole: 'setup_recovery_fallback',
      permissions: { screenRecording: 'missing', accessibility: 'missing' },
    })
    expect(result.output.oneTimeFallbackCommand).toBe(result.output.localRunnerCommand)
    expect(result.output.oneTimeFallbackUrl).toBe(result.output.localRunnerUrl)
    expect(JSON.stringify(result.output)).toContain('npx -y @weavz-io/local-computer-control connect')
  })

  it('ensure_connected points agents to the signed-in companion when one is online', async () => {
    const runtime = withComputerControl()
    const companion = {
      id: '550e8400-e29b-41d4-a716-446655440081',
      name: 'Test Mac',
      platform: 'macos',
      lastSeenAt: new Date(),
    }
    const baseDb = runtime.db as any
    const chain = (result: unknown[]) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.returning = () => Promise.resolve(result)
      obj.values = () => obj
      obj.set = () => obj
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    baseDb.select = (selection?: Record<string, unknown>) => {
      if (selection && 'lastSeenAt' in selection && 'name' in selection) return chain([companion])
      if (selection && 'handoffState' in selection) {
        return chain([{ orgId: VALID_ORG, handoffState: 'agent', userReclaimLock: false }])
      }
      return chain([])
    }
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'ensure_connected',
      auth: null,
      input: { timeoutSeconds: 0 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      ready: false,
      nextAction: 'open_signed_in_companion',
      signedInCompanion: {
        available: true,
        name: 'Test Mac',
      },
      localRunnerCommandRole: 'setup_recovery_fallback',
    })
  })

  it('ensure_connected uses proceed instruction when signed-in companion is connected and ready', async () => {
    const runtime = withComputerControl()
    const companion = {
      id: '550e8400-e29b-41d4-a716-446655440081',
      name: 'Test Mac',
      platform: 'macos',
      lastSeenAt: new Date(),
    }
    const baseDb = runtime.db as any
    const chain = (result: unknown[]) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.returning = () => Promise.resolve(result)
      obj.values = () => obj
      obj.set = () => obj
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    baseDb.select = (selection?: Record<string, unknown>) => {
      if (selection && 'lastSeenAt' in selection && 'name' in selection) return chain([companion])
      if (selection && 'handoffState' in selection) {
        return chain([{ orgId: VALID_ORG, handoffState: 'agent', userReclaimLock: false }])
      }
      return chain([])
    }
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'ensure_connected',
      auth: null,
      input: { timeoutSeconds: 0 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      connectionState: 'connected',
      ready: true,
      nextAction: 'proceed',
      signedInCompanion: {
        available: true,
        name: 'Test Mac',
      },
      instruction: 'The local computer companion is connected. Desktop actions can proceed.',
    })
    expect(String(result.output.instruction)).not.toContain('turn on "Allow Weavz to control this computer"')
  })

  it('ensure_connected reports grant_permissions when the connected companion is missing permissions', async () => {
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'missing', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'ensure_connected',
      auth: null,
      input: { timeoutSeconds: 0 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      connectionState: 'connected',
      ready: false,
      nextAction: 'grant_permissions',
      missingPermissions: ['Screen & System Audio Recording'],
    })
  })

  it('Local Desktop Agent act returns readiness block when the signed-in companion is not connected', async () => {
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
          })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control-agent',
      actionName: 'act',
      auth: {
        id: 'conn_ai',
        orgId: VALID_ORG,
        integrationName: 'local-computer-control-agent',
        value: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      } as any,
      input: { instruction: 'Open Chrome and check the current page', maxSteps: 1 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      done: false,
      blocked: true,
      requiresHuman: false,
      currentState: {
        ready: false,
        connectionState: 'waiting_for_connection',
      },
      steps: [],
    })
  })

  it('sends sanitized top-level intent without leaking it into click params', async () => {
    let opBody: any
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        if (path.endsWith('/control/op')) {
          opBody = await request.json()
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'click',
      auth: null,
      input: { x: 10, y: 20, intent: 'Opening\nLinkedIn clt_secret token=abc123' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(opBody).toMatchObject({
      op: 'click',
      intent: 'Opening LinkedIn [redacted] token=[redacted]',
      params: { x: 10, y: 20 },
    })
    expect(opBody.params.intent).toBeUndefined()
  })

  it('forwards semantic ref actions and wait conditions to the connected companion', async () => {
    const opBodies: any[] = []
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        if (path.endsWith('/control/op')) {
          opBodies.push(await request.json())
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'press_ref',
      auth: null,
      input: { observationId: 'obs-1', ref: 'el_1', intent: 'Opening Settings' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'wait_for',
      auth: null,
      input: { condition: 'element_enabled', observationId: 'obs-1', ref: 'el_1', timeoutSeconds: 2 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(opBodies).toEqual([
      expect.objectContaining({
        op: 'press_ref',
        intent: 'Opening Settings',
        params: { observationId: 'obs-1', ref: 'el_1' },
      }),
      expect.objectContaining({
        op: 'wait_for',
        params: {
          condition: 'element_enabled',
          observationId: 'obs-1',
          ref: 'el_1',
          timeoutSeconds: 2,
        },
      }),
    ])
  })

  it('passes semantic run_steps extras while keeping per-step captions out of params', async () => {
    let opBody: any
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        if (path.endsWith('/control/op')) {
          opBody = await request.json()
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'run_steps',
      auth: null,
      input: {
        intent: 'Filling the selected app',
        steps: [
          { op: 'observe', params: { includeScreenshot: true, quality: 45 }, delayMs: 150 },
          {
            op: 'set_text_ref',
            params: { observationId: 'obs-1', ref: 'el_1', text: 'hello', intent: 'nested' },
            waitUntil: { condition: 'text_present', text: 'hello', timeoutSeconds: 3 },
          },
        ],
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(opBody).toMatchObject({
      op: 'run_steps',
      intent: 'Filling the selected app',
      params: {
        steps: [
          { op: 'observe', params: { includeScreenshot: true, quality: 45 }, delayMs: 150 },
          {
            op: 'set_text_ref',
            params: { observationId: 'obs-1', ref: 'el_1', text: 'hello' },
            waitUntil: { condition: 'text_present', text: 'hello', timeoutSeconds: 3 },
          },
        ],
      },
    })
    expect(opBody.params.steps[1].params.intent).toBeUndefined()
  })

  it('strips nested run_steps intent fields before worker execution', async () => {
    let opBody: any
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        if (path.endsWith('/control/op')) {
          opBody = await request.json()
          return Response.json({ ok: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'run_steps',
      auth: null,
      input: {
        intent: 'Using Xcode to build a project',
        steps: [
          { op: 'click', intent: 'nested', params: { x: 10, y: 20, intent: 'nested params' } },
        ],
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(opBody.intent).toBe('Using Xcode to build a project')
    expect(opBody.params.steps[0].intent).toBeUndefined()
    expect(opBody.params.steps[0].params.intent).toBeUndefined()
    expect(opBody.params.steps[0].params).toMatchObject({ x: 10, y: 20 })
  })

  it('blocks desktop operations until the companion is connected and agent has authority', async () => {
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/configure')) return Response.json({ ok: true })
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'waiting_for_connection',
            localRunnerConnected: false,
          })
        }
        if (path.endsWith('/control/op')) {
          throw new Error('control op should not be called before readiness')
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'click',
      auth: null,
      input: { x: 10, y: 20 },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).rejects.toThrow(/Use the fresh one-time command from start_session or ensure_connected only as a setup or recovery fallback/)
  })

  it('resume reports local confirmation when the user reclaimed control', async () => {
    const runtime = withComputerControl(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        status: 'paused',
        handoffState: 'paused',
        platform: 'macos',
        targetScope: 'app_window',
      }],
    }))
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'paused',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            userReclaimLock: true,
          })
        }
        if (path.endsWith('/control/handoff')) {
          return Response.json({
            handoffState: 'paused',
            userReclaimLock: true,
            requiresLocalConfirmation: true,
            error: 'local user confirmation is required before agent control can resume',
          }, { status: 409 })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control',
      actionName: 'resume',
      auth: null,
      input: {},
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      ready: false,
      nextAction: 'local_confirmation',
      requiresLocalConfirmation: true,
      userReclaimLock: true,
    })
  })

  it('Local Desktop Agent stop_task hands control back to the local user', async () => {
    let handoffBody: any
    const runtime = withComputerControl(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
        status: 'active',
        handoffState: 'agent',
        platform: 'macos',
        targetScope: 'app_window',
      }],
    }))
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname
        if (path.endsWith('/control/state')) {
          return Response.json({
            configured: true,
            handoffState: 'agent',
            localRunnerConnectionState: 'connected',
            localRunnerConnected: true,
            permissions: { screenRecording: 'granted', accessibility: 'granted', inputMonitoring: 'not_required' },
          })
        }
        if (path.endsWith('/control/handoff')) {
          handoffBody = await request.json()
          return Response.json({ ok: true, handoffState: 'paused', userReclaimLock: true })
        }
        return Response.json({ error: `unexpected path ${path}` }, { status: 500 })
      },
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'local-computer-control-agent',
      actionName: 'stop_task',
      auth: {
        id: 'conn_ai',
        orgId: VALID_ORG,
        integrationName: 'local-computer-control-agent',
        value: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      } as any,
      input: { reason: 'User requested pause' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })

    expect(result.success).toBe(true)
    expect(handoffBody).toEqual({ event: 'to_user', detail: { reason: 'User requested pause' } })
    expect(result.output).toMatchObject({
      stopped: true,
      requiresHuman: true,
      currentState: {
        ready: false,
        handoffState: 'paused',
      },
    })
  })

  it('proxies token-gated local runtime requests to the private worker binding', async () => {
    let proxied: Request | undefined
    const runtime = withComputerControl()
    runtime.config.computerControlWorkerBinding = {
      fetch: async (request: Request) => {
        proxied = request
        return new Response('upgrade required', { status: 426 })
      },
    }
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/computer-sessions/${SESSION_ID}/local-runtime?token=clt_test`)

    expect(res.status).toBe(426)
    expect(proxied).toBeDefined()
    const target = new URL(proxied!.url)
    expect(target.origin).toBe('https://computer-control.internal')
    expect(target.pathname).toBe(`/sessions/${SESSION_ID}/local-runtime`)
    expect(target.searchParams.get('token')).toBe('clt_test')
  })

  it('does not expose raw computer session management routes', async () => {
    const app = createTestApp(withComputerControl())

    expect((await app.request('/api/v1/computer-sessions')).status).toBe(404)
    expect((await app.request('/api/v1/computer-sessions', { method: 'POST' })).status).toBe(404)
    expect((await app.request(`/api/v1/computer-sessions/${SESSION_ID}/handoff`, { method: 'POST' })).status).toBe(404)
    expect((await app.request(`/api/v1/computer-sessions/${SESSION_ID}/revoke`, { method: 'POST' })).status).toBe(404)
    expect((await app.request('/api/v1/local-computer/device/code', { method: 'POST' })).status).toBe(404)
  })

  it('issues local computer device codes without storing raw codes', async () => {
    const insertValues: unknown[] = []
    const runtime = withComputerControl(createMockRuntime({ insertValues }))
    const app = createTestApp(runtime)

    const res = await app.request('/local-computer/device/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'macos', deviceName: 'Test Mac', deviceKey: 'mac-device-key' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as Record<string, string>
    expect(json.device_code).toMatch(/^wvlcd_/)
    expect(json.user_code).toMatch(/^WVZ-MAC-/)
    expect(json.verification_uri).toBe('https://platform.weavz.io/local-computer/device/authorize')
    expect(json.verification_uri_complete).toBe(`https://platform.weavz.io/local-computer/device/authorize?user_code=${json.user_code}`)
    expect(insertValues[0]).toMatchObject({
      platform: 'macos',
      deviceName: 'Test Mac',
      status: 'pending',
    })
    const row = insertValues[0] as Record<string, unknown>
    expect(row.deviceCodeHash).toMatch(/^[a-f0-9]{64}$/)
    expect(row.userCodeHash).toMatch(/^[a-f0-9]{64}$/)
    expect(row.deviceKeyHash).toMatch(/^[a-f0-9]{64}$/)
    expect(row.deviceCodeHash).not.toBe(json.device_code)
    expect(row.userCodeHash).not.toBe(json.user_code)
  })

  it('keeps local computer device token polling pending until browser approval', async () => {
    const deviceCode = 'wvlcd_pending_device'
    const runtime = withComputerControl(createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440091',
        deviceCodeHash: await hashString(deviceCode),
        status: 'pending',
        intervalSeconds: 1,
        lastPolledAt: null,
        pollCount: 0,
        expiresAt: new Date(Date.now() + 60_000),
      }],
    }))
    const app = createTestApp(runtime)

    const res = await app.request('/local-computer/device/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_code: deviceCode }),
    })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: 'authorization_pending',
      error_description: 'device_code_pending',
    })
  })

  it('does not approve a denied local computer device code from a stale consent form', async () => {
    const userCode = 'WVZ-MAC-ABCDE-23456'
    const codeRow = {
      id: '550e8400-e29b-41d4-a716-446655440091',
      userCodeHash: await hashString(userCode),
      status: 'pending',
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      deviceName: 'Test Mac',
    }
    const workspaceChoice = {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Test Workspace',
      workspaceSlug: 'test-workspace',
      orgId: VALID_ORG,
      orgName: 'Test Org',
      orgSlug: 'test-org',
    }
    const updateValues: Array<Record<string, unknown>> = []
    const chain = (result: unknown[]) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.innerJoin = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.set = (values: Record<string, unknown>) => {
        updateValues.push(values)
        return obj
      }
      obj.values = () => obj
      obj.onConflictDoUpdate = () => obj
      obj.returning = () => Promise.resolve(result)
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    const db = {
      select: (selection?: Record<string, unknown>) => {
        if (selection && 'workspaceId' in selection) return chain([workspaceChoice])
        if (selection && Object.keys(selection).length === 1 && 'id' in selection) return chain([{ id: END_USER_ID }])
        return chain([codeRow])
      },
      update: () => chain([]),
      insert: () => chain([{ id: END_USER_ID }]),
      delete: () => chain([]),
      execute: () => Promise.resolve([]),
      transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
    } as any
    const runtime = withComputerControl(createMockRuntime())
    runtime.db = db
    const app = createTestApp(runtime, { auth: createMockAuthSession(VALID_USER) })
    const authorizePath = `/local-computer/device/authorize?user_code=${encodeURIComponent(userCode)}`
    const page = await app.request(authorizePath)
    const html = await page.text()
    const consent = html.match(/name="consent_token" value="([^"]+)"/)?.[1]
    const returnUrl = html.match(/name="return_url" value="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&')

    expect(page.status).toBe(200)
    expect(consent).toBeTruthy()
    expect(returnUrl).toBeTruthy()

    codeRow.status = 'denied'
    const res = await app.request('/local-computer/device/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        return_url: returnUrl!,
        consent_token: consent!,
        decision: 'approve',
      }),
    })
    const body = await res.text()

    expect(res.status).toBe(400)
    expect(body).toContain('Mac sign-in denied')
    expect(updateValues).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'approved' }),
    ]))
  })

  it('revalidates signed-in device access before returning a long-poll runtime URL', async () => {
    const accessToken = 'lca_poll_token'
    const device = {
      id: '550e8400-e29b-41d4-a716-446655440082',
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      authUserId: VALID_USER,
      platform: 'macos',
      name: 'Test Mac',
    }
    const workspaceChoice = {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Test Workspace',
      workspaceSlug: 'test-workspace',
      orgId: VALID_ORG,
      orgName: 'Test Org',
      orgSlug: 'test-org',
    }
    let deviceSelectCount = 0
    const chain = (result: unknown[]) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.innerJoin = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.set = () => obj
      obj.values = () => obj
      obj.returning = () => Promise.resolve(result)
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    const db = {
      select: (selection?: Record<string, unknown>) => {
        if (selection && 'workspaceId' in selection) return chain([workspaceChoice])
        deviceSelectCount += 1
        return chain(deviceSelectCount === 1 ? [device] : [])
      },
      update: () => chain([]),
      insert: () => chain([]),
      delete: () => chain([]),
      execute: () => Promise.resolve([]),
      transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
    } as any
    const runtime = withComputerControl(createMockRuntime())
    runtime.db = db
    const app = createTestApp(runtime)

    const res = await app.request('/local-computer/device/poll-session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ waitSeconds: 0 }),
    })

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toMatchObject({ code: 'DEVICE_AUTH_INVALID' })
    expect(deviceSelectCount).toBe(2)
  })

  it('rejects explicit action access outside the end-user and workspace-integration scope', async () => {
    const runtime = withComputerControl(createMockRuntime({
      selectResult: [{
        id: SESSION_ID,
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
        endUserId: END_USER_ID,
      }],
    }))

    await expect(assertComputerSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440075',
    })).rejects.toBeInstanceOf(ComputerSessionAccessError)

    await expect(assertComputerSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: '550e8400-e29b-41d4-a716-446655440076',
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).rejects.toBeInstanceOf(ComputerSessionAccessError)

    await expect(assertComputerSessionAccess(runtime, SESSION_ID, {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      workspaceIntegrationId: WORKSPACE_INTEGRATION_ID,
    })).resolves.toMatchObject({ id: SESSION_ID, endUserId: END_USER_ID })
  })

  it('computer-control worker rejects unauthenticated control calls', async () => {
    const session = createDurableSession()
    const res = await session.fetch(workerRequest('/control/state'))

    expect(res.status).toBe(401)
  })

  it('computer-control worker ignores server-provided target policy on configure', async () => {
    const session = createDurableSession()
    const token = 'clt_test'
    const configure = await session.fetch(workerRequest('/control/configure', {
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      sessionId: SESSION_ID,
      localRunnerTokenHash: await hashString(token),
      localRunnerTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      handoffState: 'agent',
      targetScope: 'display',
      allowedApplications: ['com.apple.TextEdit'],
      autoPauseOnFocusLoss: false,
    }, { Authorization: 'Bearer computer-secret' }))
    expect(configure.status).toBe(200)

    const state = await session.fetch(workerRequest('/control/state', {}, { Authorization: 'Bearer computer-secret' }))
    const body = await state.json() as any

    expect(body.targetScope).toBe('app_window')
    expect(body.allowedApplications).toEqual([])
    expect(body.autoPauseOnFocusLoss).toBe(true)
  })

  it('computer-control worker rejects invalid local runtime tokens before upgrade', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)

    const res = await session.fetch(new Request(
      `https://computer-control.internal/sessions/${SESSION_ID}/local-runtime?token=clt_wrong`,
      { headers: { Upgrade: 'websocket' } },
    ))

    expect(res.status).toBe(403)
  })

  it('computer-control worker validates op names before forwarding to the companion', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)

    const res = await session.fetch(workerRequest('/control/op', {
      op: 'shell',
      params: { command: 'open -a Terminal' },
    }, { Authorization: 'Bearer computer-secret' }))
    const body = await res.json() as { error: string }

    expect(res.status).toBe(400)
    expect(body.error).toMatch(/unsupported/)
  })

  it('computer-control worker validates batched op parameters before forwarding to the companion', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)

    const res = await session.fetch(workerRequest('/control/op', {
      op: 'run_steps',
      params: { steps: [{ op: 'move_mouse', params: { x: 1 } }] },
    }, { Authorization: 'Bearer computer-secret' }))
    const body = await res.json() as { error: string }

    expect(res.status).toBe(400)
    expect(body.error).toMatch(/move_mouse requires finite x and y coordinates/)
  })

  it('computer-control worker validates semantic op parameters before forwarding to the companion', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)

    const missingRef = await session.fetch(workerRequest('/control/op', {
      op: 'press_ref',
      params: { observationId: 'obs-1' },
    }, { Authorization: 'Bearer computer-secret' }))
    const missingRefBody = await missingRef.json() as { error: string }
    expect(missingRef.status).toBe(400)
    expect(missingRefBody.error).toMatch(/press_ref requires ref/)

    const invalidWait = await session.fetch(workerRequest('/control/op', {
      op: 'wait_for',
      params: { condition: 'element_exists', observationId: 'obs-1' },
    }, { Authorization: 'Bearer computer-secret' }))
    const invalidWaitBody = await invalidWait.json() as { error: string }
    expect(invalidWait.status).toBe(400)
    expect(invalidWaitBody.error).toMatch(/element_exists requires ref/)

    const invalidBatch = await session.fetch(workerRequest('/control/op', {
      op: 'run_steps',
      params: {
        steps: [{
          op: 'press_ref',
          params: { observationId: 'obs-1' },
          waitUntil: { condition: 'screen_stable', timeoutSeconds: 1 },
        }],
      },
    }, { Authorization: 'Bearer computer-secret' }))
    const invalidBatchBody = await invalidBatch.json() as { error: string }
    expect(invalidBatch.status).toBe(400)
    expect(invalidBatchBody.error).toMatch(/run_steps step 1: press_ref requires ref/)
  })

  it('computer-control worker requires local confirmation after user handoff', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)

    const toUser = await session.fetch(workerRequest('/control/handoff', {
      event: 'to_user',
    }, { Authorization: 'Bearer computer-secret' }))
    expect(toUser.status).toBe(200)

    const toAgent = await session.fetch(workerRequest('/control/handoff', {
      event: 'to_agent',
    }, { Authorization: 'Bearer computer-secret' }))
    const body = await toAgent.json() as { requiresLocalConfirmation?: boolean }

    expect(toAgent.status).toBe(409)
    expect(body.requiresLocalConfirmation).toBe(true)
  })

  it('computer-control worker cancels pending local operations when handing control to the user', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)
    const sent: any[] = []
    ;(session as any).localRunnerWs = {
      readyState: 1,
      send: (message: string) => sent.push(JSON.parse(message)),
    }

    let pendingError: Error | undefined
    let resolvePending!: (error: Error) => void
    const pending = new Promise<Error>((resolve) => { resolvePending = resolve })
    ;(session as any).pendingLocalOps.set('op-1', {
      resolve: () => {},
      reject: (error: Error) => {
        pendingError = error
        resolvePending(error)
      },
      timeout: setTimeout(() => {}, 60_000),
    })

    const toUser = await session.fetch(workerRequest('/control/handoff', {
      event: 'to_user',
    }, { Authorization: 'Bearer computer-secret' }))
    const error = await pending

    expect(toUser.status).toBe(200)
    expect(error).toBe(pendingError)
    expect(error.message).toMatch(/handed to the local user/)
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'authority', authority: 'user', handoffState: 'user' }),
      expect.objectContaining({ type: 'cancel_op', id: 'op-1' }),
    ]))
    expect((session as any).pendingLocalOps.size).toBe(0)
  })

  it('computer-control worker reports handoff-cancelled operations as conflicts', async () => {
    const session = createDurableSession()
    expect((await configureDurableSession(session)).status).toBe(200)
    const sent: any[] = []
    ;(session as any).localRunnerWs = {
      readyState: 1,
      send: (message: string) => sent.push(JSON.parse(message)),
    }

    const opResponsePromise = session.fetch(workerRequest('/control/op', {
      op: 'wait',
      params: { seconds: 10 },
    }, { Authorization: 'Bearer computer-secret' }))
    for (let i = 0; i < 10 && (session as any).pendingLocalOps.size === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'op', op: 'wait' }),
    ]))

    const toUser = await session.fetch(workerRequest('/control/handoff', {
      event: 'to_user',
    }, { Authorization: 'Bearer computer-secret' }))
    const opResponse = await opResponsePromise
    const body = await opResponse.json() as { error: string }

    expect(toUser.status).toBe(200)
    expect(opResponse.status).toBe(409)
    expect(body.error).toMatch(/handed to the local user/)
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'cancel_op' }),
    ]))
  })
})
