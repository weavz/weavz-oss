import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearIntegrationCache, getIntegrationAction, registerAdvancedCodePiece } from '@weavz/core/integrations'
import { buildAdvancedCodeSandboxId } from '@weavz/core/sandbox'
import { createObservabilityContext, formatTraceparent } from '@weavz/core/observability'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { createMockRuntime, VALID_ORG } from '../helpers'

const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440501'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440502'

function expectSignedStorageMount(mount: any, prefix: string) {
  expect(mount).toMatchObject({ prefix })
  expect(typeof mount.expiresAt).toBe('number')
  expect(mount.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000))
  expect(typeof mount.signature).toBe('string')
  expect(mount.signature.length).toBeGreaterThan(20)
}

describe('Advanced Code integration execution', () => {
  beforeAll(async () => {
    await registerAdvancedCodePiece()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    clearIntegrationCache()
  })

  it('receives injected sandbox config and dispatches JavaScript through the sandbox client', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
      requests.push({ url, init })
      if (url === 'https://sandbox.example.com/api/run-code') {
        return new Response(JSON.stringify({
          output: { ok: true },
          results: [],
          logs: ['done'],
          durationMs: 15,
          error: null,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('https://sandbox.example.com/api/sandbox/')) {
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`Unexpected sandbox request: ${url}`)
    })

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 7',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          timeoutSeconds: 7,
          storageMountScope: 'workspace',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ ok: true })
    expect(fetchSpy).toHaveBeenCalledTimes(3)

    const runRequest = requests[0]
    expect(runRequest.url).toBe('https://sandbox.example.com/api/run-code')
    expect((runRequest.init?.headers as Record<string, string>).Authorization).toBe('Bearer sandbox-secret')
    const body = JSON.parse(runRequest.init?.body as string)
    expect(body.language).toBe('javascript')
    expect(body.code).toBe('return 7')
    expect(body.timeout).toBe(7_000)
    expect(body.context).toEqual({})
    expect(body.sandboxId).toMatch(/^weavz-adv-[a-f0-9]{16}-[a-f0-9]{12}$/)
    expect(body.sandboxId.length).toBeLessThanOrEqual(63)
    expectSignedStorageMount(body.storageMount, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)

    expect(requests[1].url).toBe(`https://sandbox.example.com/api/sandbox/${body.sandboxId}`)
  })

  it('dispatches through the sandbox service binding when configured', async () => {
    const bindingRequests: Request[] = []
    const observability = createObservabilityContext(new Headers({
      'X-Request-ID': 'req_sandbox_123',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    }))
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerSecret: 'sandbox-secret',
      sandboxWorkerBinding: {
        fetch: vi.fn(async (request: Request) => {
          if (request.url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
          bindingRequests.push(request)
          if (request.url === 'https://weavz-sandbox.internal/api/run-code') {
            return new Response(JSON.stringify({
              output: { ok: 'binding' },
              results: [],
              logs: ['done'],
              durationMs: 15,
              error: null,
            }), { status: 200, headers: { 'Content-Type': 'application/json' } })
          }
          if (request.url.startsWith('https://weavz-sandbox.internal/api/sandbox/')) {
            return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
          }
          throw new Error(`Unexpected sandbox request: ${request.url}`)
        }),
      },
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    try {
      const result = await executeIntegrationAction(runtime, {
        integrationName: 'advanced-code',
        actionName: 'run_code',
        auth: null,
        input: {
          language: 'javascript',
          code: 'return 7',
        },
        workspaceIntegrationSettings: {
          advancedCode: {
            timeoutSeconds: 7,
            storageMountScope: 'workspace',
          },
        },
        orgId: VALID_ORG,
        workspaceId: WORKSPACE_ID,
        endUserId: END_USER_ID,
        observability,
      })

      expect(result.success).toBe(true)
      expect(result.output).toEqual({ ok: 'binding' })
      expect(bindingRequests).toHaveLength(2)
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(bindingRequests[0].url).toBe('https://weavz-sandbox.internal/api/run-code')
      expect(bindingRequests[0].headers.get('authorization')).toBe('Bearer sandbox-secret')
      expect(bindingRequests[0].headers.get('x-request-id')).toBe('req_sandbox_123')
      expect(bindingRequests[0].headers.get('traceparent')).toBe(formatTraceparent(observability.trace))
      const body = await bindingRequests[0].clone().json() as any
      expectSignedStorageMount(body.storageMount, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
      expect(body.headers).toBeUndefined()
      expect(bindingRequests[1].url).toBe(`https://weavz-sandbox.internal/api/sandbox/${body.sandboxId}`)
      expect(bindingRequests[1].headers.get('x-request-id')).toBe('req_sandbox_123')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('overrides user-supplied sandbox config with platform tenant context', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'platform-secret',
    }

    const requests: Array<{ url: string; init?: RequestInit }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
      requests.push({ url, init })
      return new Response(JSON.stringify({
        output: 'ok',
        results: [],
        logs: [],
        durationMs: 5,
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 1',
        timeout: 1,
        persistSandbox: true,
        mountStorageScope: 'external',
        storageExternalId: 'attacker-memory',
        __advancedCodeSettings: {
          timeoutSeconds: 1,
          sandboxPersistence: 'persistent',
          storageMountScope: 'external',
          storageExternalId: 'attacker-memory',
        },
        __sandboxConfig: {
          workerUrl: 'https://attacker.example.com',
          secret: 'attacker-secret',
          orgId: 'attacker-org',
          workspaceId: 'attacker-workspace',
        },
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          timeoutSeconds: 9,
          sandboxPersistence: 'ephemeral',
          storageMountScope: 'workspace',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })

    expect(requests[0].url).toBe('https://sandbox.example.com/api/run-code')
    expect((requests[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer platform-secret')
    const body = JSON.parse(requests[0].init?.body as string)
    expect(body.timeout).toBe(9_000)
    expectSignedStorageMount(body.storageMount, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
  })

  it('does not destroy persistent end-user sandboxes after execution', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    const requests: Array<{ url: string; init?: RequestInit }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
      requests.push({ url, init })
      return new Response(JSON.stringify({
        output: 'ok',
        results: [],
        logs: [],
        durationMs: 5,
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'python',
        code: 'print("ok")',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          sandboxPersistence: 'persistent',
          storageMountScope: 'end_user',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })

    expect(result.output).toBe('ok')
    expect(requests).toHaveLength(1)
    const body = JSON.parse(requests[0].init?.body as string)
    expect(body.sandboxId).toMatch(/^weavz-adv-[a-f0-9]{16}-u-[a-f0-9]{16}-s-[a-f0-9]{8}$/)
    expect(body.sandboxId.length).toBeLessThanOrEqual(63)
    expectSignedStorageMount(body.storageMount, `storage/${VALID_ORG}/user/${WORKSPACE_ID}/${END_USER_ID}/`)
  })

  it('keeps sandbox IDs within Cloudflare limits while preserving scope', async () => {
    const persistentWorkspace = await buildAdvancedCodeSandboxId(WORKSPACE_ID, undefined, true)
    const persistentUser = await buildAdvancedCodeSandboxId(WORKSPACE_ID, END_USER_ID, true)
    const persistentUserAgain = await buildAdvancedCodeSandboxId(WORKSPACE_ID, END_USER_ID, true)
    const persistentWorkspaceStorage = await buildAdvancedCodeSandboxId(WORKSPACE_ID, undefined, true, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
    const persistentWorkspaceStorageAgain = await buildAdvancedCodeSandboxId(WORKSPACE_ID, undefined, true, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
    const persistentExternalStorage = await buildAdvancedCodeSandboxId(WORKSPACE_ID, undefined, true, `storage/${VALID_ORG}/ext/${WORKSPACE_ID}/customer-1/`)
    const ephemeral = await buildAdvancedCodeSandboxId(WORKSPACE_ID, END_USER_ID, false)

    expect(persistentWorkspace).toMatch(/^weavz-adv-[a-f0-9]{16}$/)
    expect(persistentUser).toMatch(/^weavz-adv-[a-f0-9]{16}-u-[a-f0-9]{16}$/)
    expect(persistentUserAgain).toBe(persistentUser)
    expect(persistentWorkspaceStorage).toMatch(/^weavz-adv-[a-f0-9]{16}-s-[a-f0-9]{8}$/)
    expect(persistentWorkspaceStorageAgain).toBe(persistentWorkspaceStorage)
    expect(persistentExternalStorage).not.toBe(persistentWorkspaceStorage)
    expect(ephemeral).toMatch(/^weavz-adv-[a-f0-9]{16}-[a-f0-9]{12}$/)
    for (const id of [persistentWorkspace, persistentUser, persistentWorkspaceStorage, persistentExternalStorage, ephemeral]) {
      expect(id.length).toBeLessThanOrEqual(63)
    }
  })

  it('fails clearly when the action is registered without sandbox worker config', async () => {
    const runtime = createMockRuntime()
    const action = await getIntegrationAction('advanced-code', 'run_code')
    expect(action).not.toBeNull()

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: { language: 'javascript', code: 'return 1' },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })).rejects.toThrow('Managed code runtime is not configured')
  })

  it('fails closed when requested storage mount scope is missing required context', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 1',
      },
      workspaceIntegrationSettings: { advancedCode: { storageMountScope: 'workspace' } },
      orgId: VALID_ORG,
    })).rejects.toThrow('workspaceId is required when Persistent Storage Mount is "Shared workspace"')

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 1',
      },
      workspaceIntegrationSettings: { advancedCode: { storageMountScope: 'end_user' } },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })).rejects.toThrow('endUserId is required when Persistent Storage Mount is "Current end user"')

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 1',
      },
      workspaceIntegrationSettings: { advancedCode: { storageMountScope: 'external' } },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })).rejects.toThrow('Storage Namespace Key is required when Persistent Storage Mount is "Custom namespace"')

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'javascript',
        code: 'return 1',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          storageMountScope: 'external',
          storageExternalId: 'agent/../memory',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })).rejects.toThrow('Namespace Key must be a single safe path segment')
  })

  it('allows current-end-user executions to intentionally use shared workspace or custom namespace storage', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    const requests: Array<{ url: string; init?: RequestInit }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
      requests.push({ url, init })
      return new Response(JSON.stringify({
        output: 'ok',
        results: [],
        logs: [],
        durationMs: 5,
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'python',
        code: 'print("workspace")',
      },
      workspaceIntegrationSettings: { advancedCode: { storageMountScope: 'workspace' } },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'python',
        code: 'print("external")',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          storageMountScope: 'external',
          storageExternalId: 'agent-project-memory',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
    })

    expect(requests).toHaveLength(4)
    const workspaceBody = JSON.parse(requests[0].init?.body as string)
    const externalBody = JSON.parse(requests[2].init?.body as string)
    expectSignedStorageMount(workspaceBody.storageMount, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
    expectSignedStorageMount(externalBody.storageMount, `storage/${VALID_ORG}/ext/${WORKSPACE_ID}/agent-project-memory/`)
  })

  it('uses separate persistent sandbox IDs for different mounted storage prefixes', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    const requests: Array<{ url: string; init?: RequestInit }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/storage/capabilities')) return Response.json({ enabled: true })
      requests.push({ url, init })
      return new Response(JSON.stringify({
        output: 'ok',
        results: [],
        logs: [],
        durationMs: 5,
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'python',
        code: 'print("workspace")',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          sandboxPersistence: 'persistent',
          storageMountScope: 'workspace',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })

    await executeIntegrationAction(runtime, {
      integrationName: 'advanced-code',
      actionName: 'run_code',
      auth: null,
      input: {
        language: 'python',
        code: 'print("external")',
      },
      workspaceIntegrationSettings: {
        advancedCode: {
          sandboxPersistence: 'persistent',
          storageMountScope: 'external',
          storageExternalId: 'customer-123',
        },
      },
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
    })

    expect(requests).toHaveLength(2)
    const first = JSON.parse(requests[0].init?.body as string)
    const second = JSON.parse(requests[1].init?.body as string)
    expectSignedStorageMount(first.storageMount, `storage/${VALID_ORG}/workspace/${WORKSPACE_ID}/`)
    expectSignedStorageMount(second.storageMount, `storage/${VALID_ORG}/ext/${WORKSPACE_ID}/customer-123/`)
    expect(first.sandboxId).not.toBe(second.sandboxId)
    expect(first.sandboxId).toMatch(/^weavz-adv-[a-f0-9]{16}-s-[a-f0-9]{8}$/)
    expect(second.sandboxId).toMatch(/^weavz-adv-[a-f0-9]{16}-s-[a-f0-9]{8}$/)
  })
})
