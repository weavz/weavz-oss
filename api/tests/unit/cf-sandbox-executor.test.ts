import { describe, expect, it, vi } from 'vitest'
import { createContext, Script } from 'node:vm'
import { executeCfSandboxCode } from '../../src/lib/sandbox/cf-sandbox-executor'
import { createMockRuntime } from '../helpers'
import type { SandboxClient, SandboxExecuteRequest } from '@weavz/core/sandbox'
import { getExecution } from '../../src/lib/sandbox/callback-registry'
import { createCodeModePoolSandboxId, destroyCodeModeSandboxPool, replenishCodeModeSandboxPool } from '../../src/lib/sandbox/code-mode-pool'

const mockServer = {
  id: '550e8400-e29b-41d4-a716-446655440301',
  orgId: '550e8400-e29b-41d4-a716-446655440099',
  workspaceId: '550e8400-e29b-41d4-a716-446655440001',
  name: 'Code Server',
  description: null,
  mode: 'CODE',
  bearerTokenHash: 'hash',
  createdBy: 'test-user',
  endUserId: null,
  suspended: false,
  suspendedAt: null,
  suspendReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

const mockTools = [{
  id: '550e8400-e29b-41d4-a716-446655440302',
  mcpServerId: mockServer.id,
  integrationName: 'slack',
  integrationAlias: 'team-slack',
  actionName: 'send_message',
  toolType: 'ACTION',
  connectionId: null,
  sourceWorkspaceIntegrationId: null,
  inputDefaults: null,
  displayName: null,
  description: null,
  partialIds: null,
  sortOrder: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
}] as any

function createSpyCache() {
  const setCalls: Array<{ key: string; value: string; ttl: number }> = []
  const deleteCalls: string[] = []

  return {
    setCalls,
    deleteCalls,
    async get() { return null },
    async set(key: string, value: string, ttl: number) {
      setCalls.push({ key, value, ttl })
    },
    async setNx() { return true },
    async delete(key: string) {
      deleteCalls.push(key)
    },
    async incr() { return 1 },
  }
}

describe('executeCfSandboxCode bridge contract', () => {
  it('sends bridge code, callback token, and ephemeral sandbox id to the sandbox worker', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = { ...runtime.config, publicUrl: 'https://api.weavz.test' }
    const cache = createSpyCache()
    runtime.cache = cache

    let captured: SandboxExecuteRequest | null = null
    const destroySandbox = vi.fn(async () => {})
    const client: SandboxClient = {
      async executeCode(request) {
        captured = request
        return {
          output: { ok: true },
          logs: ['ran'],
          actionsExecuted: [{ integration: 'slack', action: 'send_message', duration: 12, success: true }],
          durationMs: 30,
          error: null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      destroySandbox,
    }

    const result = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'return 42', 12_000)

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ ok: true })
    expect(result.logs).toEqual(['ran'])
    expect(result.actionsExecuted).toEqual([
      { integration: 'slack', action: 'send_message', duration: 12, success: true },
    ])
    expect(result.sandboxDurationMs).toBe(30)
    expect(captured).not.toBeNull()
    expect(captured!.sandboxId).toMatch(/^weavz-code-[a-z0-9]+-shared-[a-f0-9]{12}$/)
    expect(captured!.timeout).toBe(12_000)
    expect(captured!.callbackUrl).toBe('https://api.weavz.test/api/internal/sandbox/callback')
    expect(captured!.code).toContain("Object.defineProperty(globalThis, 'weavz'")
    expect(captured!.code).toContain('team_slack')
    expect(captured!.code).toContain('"team-slack":"slack"')
    expect(captured!.code).toContain('const resolvedAlias = alias ||')
    expect(captured!.code).toContain('$schema: __weavzSchema')
    expect(captured!.code).toContain('$validate: __weavzValidate')
    expect(captured!.code).toContain('Bearer \' + __getCallbackToken()')
    expect(captured!.code).toContain('process?.env?.WEAVZ_CALLBACK_TOKEN')
    expect(captured!.code).toContain('delete globalThis.process?.env?.WEAVZ_CALLBACK_TOKEN')
    expect(captured!.code).toContain('const __fetch = globalThis.fetch.bind(globalThis)')
    expect(captured!.code).toContain('globalThis.__weavzRuntime.getActionsExecuted()')
    expect(captured!.code).not.toContain(captured!.callbackToken)

    expect(cache.setCalls).toHaveLength(1)
    expect(cache.setCalls[0].key).toBe(`sandbox-cb:${captured!.callbackToken}`)
    expect(JSON.parse(cache.setCalls[0].value)).toMatchObject({ mcpServerId: mockServer.id })
    expect(cache.setCalls[0].ttl).toBe(300)
    expect(cache.deleteCalls).toEqual([`sandbox-cb:${captured!.callbackToken}`])
    expect(destroySandbox).toHaveBeenCalledWith(captured!.sandboxId)
  })

  it('leases a prewarmed pool sandbox and returns it to the ready pool after success', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      publicUrl: 'https://api.weavz.test',
      mcpCodeSandboxPoolSize: 1,
    }

    const poolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0)
    let captured: SandboxExecuteRequest | null = null
    const warmSandbox = vi.fn(async () => {})
    const destroySandbox = vi.fn(async () => {})
    const client: SandboxClient = {
      async executeCode(request) {
        captured = request
        return {
          output: { ok: true },
          logs: [],
          actionsExecuted: [],
          durationMs: 20,
          error: null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      warmSandbox,
      destroySandbox,
    }

    await replenishCodeModeSandboxPool(client, runtime, mockServer)
    expect(warmSandbox).toHaveBeenCalledWith(poolSandboxId, {})
    warmSandbox.mockClear()

    const result = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'return 42')

    expect(result.success).toBe(true)
    expect(result.sandboxDurationMs).toBe(20)
    expect(captured!.sandboxId).toBe(poolSandboxId)
    expect(captured!.timeout).toBe(300_000)
    expect(destroySandbox).not.toHaveBeenCalled()
    expect(warmSandbox).not.toHaveBeenCalled()

    const secondResult = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'return 43')

    expect(secondResult.success).toBe(true)
    expect(captured!.sandboxId).toBe(poolSandboxId)
    expect(destroySandbox).not.toHaveBeenCalled()
    expect(warmSandbox).not.toHaveBeenCalled()
  })

  it('uses a short default warm pool for connector Code Mode servers', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      publicUrl: 'https://api.weavz.test',
    }
    const connectorServer = {
      ...mockServer,
      endUserId: '550e8400-e29b-41d4-a716-446655440777',
      settings: { connector: { enabled: true, provider: 'chatgpt' } },
    }
    const principalKey = `end_user:${connectorServer.endUserId}`
    const poolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0, 0, principalKey)
    let captured: SandboxExecuteRequest | null = null
    const warmSandbox = vi.fn(async () => {})
    const destroySandbox = vi.fn(async () => {})
    const client: SandboxClient = {
      async executeCode(request) {
        captured = request
        return {
          output: { ok: true },
          logs: [],
          actionsExecuted: [{ integration: 'agent-browser', integrationAlias: 'browser', action: 'screenshot', duration: 23, success: true }],
          durationMs: 35,
          timings: { totalMs: 35, execMs: 30 },
          error: null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      warmSandbox,
      destroySandbox,
    }

    await replenishCodeModeSandboxPool(client, runtime, connectorServer as any)
    expect(warmSandbox).toHaveBeenCalledWith(poolSandboxId, {})
    warmSandbox.mockClear()

    const result = await executeCfSandboxCode(client, runtime, connectorServer as any, mockTools, 'return 42')

    expect(result.success).toBe(true)
    expect(captured!.sandboxId).toBe(poolSandboxId)
    expect(result.sandboxPool).toEqual({ pooled: true, slot: 0, readyTtlSeconds: 90 })
    expect(result.sandboxTimings).toMatchObject({ totalMs: 35, execMs: 30, sandboxWorkerHttpMs: expect.any(Number) })
    expect(destroySandbox).not.toHaveBeenCalled()
    expect(warmSandbox).not.toHaveBeenCalled()
  })

  it('destroys connector pool sandboxes for the known end-user principal even when cache is empty', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      mcpCodeSandboxPoolSize: 1,
    }
    const connectorServer = {
      ...mockServer,
      endUserId: '550e8400-e29b-41d4-a716-446655440777',
      settings: { connector: { enabled: true, provider: 'chatgpt' } },
    }
    const principalKey = `end_user:${connectorServer.endUserId}`
    const userPoolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0, 0, principalKey)
    const sharedPoolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0)
    const destroySandbox = vi.fn(async () => {})
    const client: SandboxClient = {
      async executeCode() { throw new Error('unexpected executeCode') },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      destroySandbox,
    }

    await destroyCodeModeSandboxPool(client, runtime, connectorServer.id, undefined, connectorServer as any)

    expect(destroySandbox).toHaveBeenCalledWith(sharedPoolSandboxId, {})
    expect(destroySandbox).toHaveBeenCalledWith(userPoolSandboxId, {})
  })

  it('keeps pooled sandbox ids isolated by execution principal', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      publicUrl: 'https://api.weavz.test',
      mcpCodeSandboxPoolSize: 1,
    }
    const endUserServer = { ...mockServer, endUserId: '550e8400-e29b-41d4-a716-446655440777' }
    const sharedPoolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0)
    const userPoolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0, 0, `end_user:${endUserServer.endUserId}`)
    const warmSandbox = vi.fn(async () => {})
    let captured: SandboxExecuteRequest | null = null
    const client: SandboxClient = {
      async executeCode(request) {
        captured = request
        return {
          output: { ok: true },
          logs: [],
          actionsExecuted: [],
          durationMs: 18,
          error: null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      warmSandbox,
      async destroySandbox() {},
    }

    await replenishCodeModeSandboxPool(client, runtime, mockServer)
    await replenishCodeModeSandboxPool(client, runtime, endUserServer as any)

    expect(sharedPoolSandboxId).not.toBe(userPoolSandboxId)
    expect(warmSandbox).toHaveBeenCalledWith(sharedPoolSandboxId, {})
    expect(warmSandbox).toHaveBeenCalledWith(userPoolSandboxId, {})

    await executeCfSandboxCode(client, runtime, endUserServer as any, mockTools, 'return 1')

    expect(captured!.sandboxId).toBe(userPoolSandboxId)
  })

  it('rotates a pooled slot after fatal worker output even when destroy fails', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      mcpCodeSandboxPoolSize: 1,
    }

    const poolSandboxId = createCodeModePoolSandboxId(mockServer.id, 0)
    const rotatedSandboxId = createCodeModePoolSandboxId(mockServer.id, 0, 1)
    const warmSandbox = vi.fn(async () => {})
    const destroySandbox = vi.fn(async () => {
      throw new Error('delete failed')
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client: SandboxClient = {
      async executeCode() {
        return {
          output: null,
          logs: ['raw output without marker'],
          actionsExecuted: [],
          durationMs: 20,
          errorKind: 'no_marker',
          error: 'No output from sandbox',
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      warmSandbox,
      destroySandbox,
    }

    try {
      await replenishCodeModeSandboxPool(client, runtime, mockServer)
      warmSandbox.mockClear()

      const result = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'return 42')

      expect(result.success).toBe(false)
      expect(destroySandbox).toHaveBeenCalledWith(poolSandboxId)
      expect(warmSandbox).toHaveBeenCalledWith(rotatedSandboxId, {})
    } finally {
      consoleError.mockRestore()
    }
  })

  it('captures a bare final expression in the generated sandbox runner', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const client: SandboxClient = {
      async executeCode(request) {
        let stdout = ''
        const context = createContext({
          fetch: () => { throw new Error('unexpected fetch') },
          console,
          JSON,
          Date,
          Promise,
          Error,
          process: {
            env: { WEAVZ_CALLBACK_TOKEN: request.callbackToken },
            stdout: { write: (text: string) => { stdout += text } },
          },
        })

        await new Script(request.code).runInContext(context)
        const match = stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)
        expect(match).not.toBeNull()
        const parsed = JSON.parse(match![1])

        return {
          output: parsed.output,
          logs: parsed.logs || [],
          actionsExecuted: parsed.actionsExecuted || [],
          durationMs: 10,
          error: parsed.error || null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(
      client,
      runtime,
      mockServer,
      mockTools,
      'const n = await Promise.resolve(42); ({ ok: true, n })',
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ ok: true, n: 42 })
  })

  it('supports top-level return in the generated sandbox runner', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const client: SandboxClient = {
      async executeCode(request) {
        let stdout = ''
        const context = createContext({
          fetch: () => { throw new Error('unexpected fetch') },
          console,
          JSON,
          Date,
          Promise,
          Error,
          process: {
            env: { WEAVZ_CALLBACK_TOKEN: request.callbackToken },
            stdout: { write: (text: string) => { stdout += text } },
          },
        })

        await new Script(request.code).runInContext(context)
        const match = stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)
        expect(match).not.toBeNull()
        const parsed = JSON.parse(match![1])

        return {
          output: parsed.output,
          logs: parsed.logs || [],
          actionsExecuted: parsed.actionsExecuted || [],
          durationMs: 10,
          error: parsed.error || null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(
      client,
      runtime,
      mockServer,
      mockTools,
      'return await Promise.resolve({ ok: true, mode: "top-level-return" })',
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ ok: true, mode: 'top-level-return' })
  })

  it('bridges $schema and $validate callbacks without recording action traces', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const callbackBodies: any[] = []

    const client: SandboxClient = {
      async executeCode(request) {
        let stdout = ''
        const context = createContext({
          fetch: async (_url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body))
            callbackBodies.push(body)
            return new Response(JSON.stringify({
              result: body.type === 'schema'
                ? { kind: 'schema', alias: body.alias, integration: body.integration, action: body.action, context: body.context }
                : { kind: 'validate', alias: body.alias, integration: body.integration, action: body.action, input: body.input, valid: true },
            }), { status: 200, headers: { 'Content-Type': 'application/json' } })
          },
          Response,
          console,
          JSON,
          Date,
          Promise,
          Error,
          process: {
            env: { WEAVZ_CALLBACK_TOKEN: request.callbackToken },
            stdout: { write: (text: string) => { stdout += text } },
          },
        })

        await new Script(request.code).runInContext(context)
        const match = stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)
        expect(match).not.toBeNull()
        const parsed = JSON.parse(match![1])

        return {
          output: parsed.output,
          logs: parsed.logs || [],
          actionsExecuted: parsed.actionsExecuted || [],
          durationMs: 10,
          error: parsed.error || null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(
      client,
      runtime,
      mockServer,
      mockTools,
      `const schema = await weavz.$schema("team-slack", "send_message", { channel: "C1" })
       const validation = await weavz.$validate("team-slack", "send_message", { text: "hello" })
       return { schema, validation, actions: globalThis.__weavzRuntime.getActionsExecuted() }`,
    )

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      schema: { kind: 'schema', alias: 'team-slack', integration: 'slack', action: 'send_message' },
      validation: { kind: 'validate', alias: 'team-slack', integration: 'slack', action: 'send_message', valid: true },
      actions: [],
    })
    expect(callbackBodies.map(body => body.type)).toEqual(['schema', 'validate'])
    expect(result.actionsExecuted).toEqual([])
  })

  it('removes the callback token from process.env before user code executes', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const client: SandboxClient = {
      async executeCode(request) {
        let stdout = ''
        const context = createContext({
          fetch: () => { throw new Error('unexpected fetch') },
          console,
          JSON,
          Date,
          Promise,
          Error,
          process: {
            env: { WEAVZ_CALLBACK_TOKEN: request.callbackToken },
            stdout: { write: (text: string) => { stdout += text } },
          },
        })

        await new Script(request.code).runInContext(context)
        const match = stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)
        expect(match).not.toBeNull()
        const parsed = JSON.parse(match![1])
        expect(parsed.output).toBeNull()
        expect((context as any).process.env.WEAVZ_CALLBACK_TOKEN).toBeUndefined()

        return {
          output: parsed.output,
          logs: parsed.logs || [],
          actionsExecuted: parsed.actionsExecuted || [],
          durationMs: 10,
          error: parsed.error || null,
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(
      client,
      runtime,
      mockServer,
      mockTools,
      'return globalThis.process.env.WEAVZ_CALLBACK_TOKEN || null',
    )

    expect(result.success).toBe(true)
    expect(result.output).toBeNull()
  })

  it('maps sandbox worker errors into failed sandbox results and still clears callback cache', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const cache = createSpyCache()
    runtime.cache = cache

    let callbackToken = ''
    const client: SandboxClient = {
      async executeCode(request) {
        callbackToken = request.callbackToken
        return {
          output: null,
          logs: ['before failure'],
          actionsExecuted: [{ integration: 'slack', action: 'send_message', duration: 5, success: false, error: 'no auth' }],
          durationMs: 10,
          error: 'sandbox failed',
        }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'throw new Error("x")')

    expect(result.success).toBe(false)
    expect(result.error).toBe('sandbox failed')
    expect(result.logs).toEqual(['before failure'])
    expect(result.actionsExecuted).toEqual([
      { integration: 'slack', action: 'send_message', duration: 5, success: false, error: 'no auth' },
    ])
    expect(cache.deleteCalls).toEqual([`sandbox-cb:${callbackToken}`])
  })

  it('retains setup and HTTP timings and cleans the callback after a worker request fails', async () => {
    const runtime = createMockRuntime()
    const cache = createSpyCache()
    runtime.cache = cache
    let callbackToken = ''
    const client = {
      async executeCode(request: SandboxExecuteRequest) {
        callbackToken = request.callbackToken
        throw new Error('worker unavailable')
      },
      async destroySandbox() {},
    } as unknown as SandboxClient
    const result = await executeCfSandboxCode(client, runtime, mockServer, mockTools, 'return 42')
    expect(result.success).toBe(false)
    expect(result.error).toBe('worker unavailable')
    expect(result.sandboxTimings).toMatchObject({
      authPreResolveMs: 0,
      instanceTrackMs: expect.any(Number), callbackCacheMs: expect.any(Number),
      sandboxWorkerHttpMs: expect.any(Number),
    })
    expect(getExecution(callbackToken)).toBeUndefined()
    expect(cache.deleteCalls).toContain(`sandbox-cb:${callbackToken}`)
  })

  it('starts a large-catalog pure JS run without reading unused credentials', async () => {
    const runtime = createMockRuntime()
    const select = vi.fn(() => { throw new Error('Unused catalog credentials must not be read') })
    runtime.db.select = select as any
    const endUserServer = { ...mockServer, endUserId: 'end-user-1' }
    const catalog = Array.from({ length: 177 }, (_, i) => ({
      ...mockTools[0],
      id: `tool-${i}`,
      integrationAlias: `app_${i % 12}`,
      actionName: `action_${i}`,
      sourceWorkspaceIntegrationId: `workspace-integration-${i % 12}`,
      connectionId: `unused-connection-${i % 12}`,
    })) as any

    const client: SandboxClient = {
      async executeCode(request) {
        const execution = getExecution(request.callbackToken)
        expect(execution?.mcpServer.endUserId).toBe('end-user-1')
        expect(execution?.serverTools).toHaveLength(177)
        expect(execution?.authCache.size).toBe(0)
        expect(select).not.toHaveBeenCalled()
        let stdout = ''
        const context = createContext({
          fetch: () => { throw new Error('Pure JS must not call a tool') },
          console, JSON, Date, Promise, Error,
          process: {
            env: { WEAVZ_CALLBACK_TOKEN: request.callbackToken },
            stdout: { write: (text: string) => { stdout += text } },
          },
        })
        await new Script(request.code).runInContext(context)
        const parsed = JSON.parse(stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)![1])
        return { ...parsed, durationMs: 10, error: parsed.error || null }
      },
      async runCode() { throw new Error('unexpected runCode') },
      async execCommand() { throw new Error('unexpected execCommand') },
      async warmSandbox() {},
      async destroySandbox() {},
    }

    const result = await executeCfSandboxCode(client, runtime, endUserServer, catalog, 'return 6 * 7')
    expect(result.success).toBe(true)
    expect(result.output).toBe(42)
    expect(result.actionsExecuted).toEqual([])
    expect(result.sandboxTimings?.authPreResolveMs).toBe(0)
    expect(select).not.toHaveBeenCalled()
  })
})
