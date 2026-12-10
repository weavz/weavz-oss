import { describe, it, expect } from 'vitest'
import { addonSubscriptions, usageRecords } from '@weavz/core/db'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { createWeavzApi, executeSandboxCode, type ActionTrace } from '../../src/lib/mcp/sandbox'
import { createMockRuntime } from '../helpers'

// ============================================================================
// Helpers
// ============================================================================

function createCtx() {
  return { logs: [] as string[], actionsExecuted: [] as ActionTrace[] }
}

function emptyWeavz() {
  return {} as Record<string, unknown>
}

function createCodeModeBillingDb(actionExecutions: number) {
  const usageRow = { actionExecutions, codeExecutions: 0, sandboxSeconds: 0 }
  const executeCalls: unknown[] = []
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    executeCalls,
    execute: (query: unknown) => {
      executeCalls.push(query)
      return Promise.resolve([{ action_executions: actionExecutions + executeCalls.length }])
    },
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === usageRecords
          ? [usageRow]
          : selectedTable === addonSubscriptions
            ? []
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    insert: () => chain([]),
    update: () => chain([]),
    delete: () => chain([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any
  return db
}

function registerBillingSandboxIntegration() {
  registerEmbeddedIntegrations({
    'billing-sandbox-test': {
      metadata: () => ({
        displayName: 'Billing Sandbox Test',
        description: '',
        logoUrl: '',
        actions: {
          ping: {
            displayName: 'Ping',
            description: '',
            props: {
              value: {
                type: 'SHORT_TEXT',
                displayName: 'Value',
                required: false,
              },
            },
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'ping'
        ? {
            requireAuth: false,
            props: {
              value: {
                type: 'SHORT_TEXT',
                displayName: 'Value',
                required: false,
              },
            },
            run: async (context: any) => ({ pong: context.propsValue.value }),
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

// ============================================================================
// executeSandboxCode — basic execution
// ============================================================================

describe('executeSandboxCode', () => {
  it('returns explicit return values', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode('return 42', emptyWeavz(), ctx)

    expect(result.success).toBe(true)
    expect(result.output).toBe(42)
    expect(result.error).toBeUndefined()
  })

  it('captures a bare final expression as output', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      '({ test: "return-value-visibility", n: 42, items: [1, 2, 3] });',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ test: 'return-value-visibility', n: 42, items: [1, 2, 3] })
  })

  it('supports object return values', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return { name: "test", value: 123 }',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ name: 'test', value: 123 })
  })

  it('supports async/await', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'const x = await Promise.resolve(7)\nx * 6',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toBe(42)
  })

  it('returns null output and error on syntax error', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'const x = {{{',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.output).toBeNull()
    expect(result.error).toBeDefined()
  })

  it('returns error for runtime errors', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'throw new Error("intentional failure")',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.error).toContain('intentional failure')
  })

  it('captures duration', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode('return 1', emptyWeavz(), ctx)

    expect(result.duration).toBeGreaterThanOrEqual(0)
    expect(typeof result.duration).toBe('number')
  })
})

// ============================================================================
// Console capture
// ============================================================================

describe('console capture', () => {
  it('captures console.log output', async () => {
    const ctx = createCtx()
    await executeSandboxCode(
      'console.log("hello"); console.log("world"); return true',
      emptyWeavz(),
      ctx
    )

    expect(ctx.logs).toEqual(['hello', 'world'])
  })

  it('captures console.warn with prefix', async () => {
    const ctx = createCtx()
    await executeSandboxCode(
      'console.warn("caution"); return true',
      emptyWeavz(),
      ctx
    )

    expect(ctx.logs).toEqual(['[warn] caution'])
  })

  it('captures console.error with prefix', async () => {
    const ctx = createCtx()
    await executeSandboxCode(
      'console.error("bad"); return true',
      emptyWeavz(),
      ctx
    )

    expect(ctx.logs).toEqual(['[error] bad'])
  })

  it('captures console.info', async () => {
    const ctx = createCtx()
    await executeSandboxCode(
      'console.info("info msg"); return true',
      emptyWeavz(),
      ctx
    )

    expect(ctx.logs).toEqual(['info msg'])
  })

  it('stringifies multiple arguments', async () => {
    const ctx = createCtx()
    await executeSandboxCode(
      'console.log("a", 1, true); return true',
      emptyWeavz(),
      ctx
    )

    expect(ctx.logs).toEqual(['a 1 true'])
  })

  it('preserves logs even when code fails', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'console.log("before error"); throw new Error("boom")',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.logs).toEqual(['before error'])
  })
})

// ============================================================================
// weavz API access
// ============================================================================

describe('weavz API access in sandbox', () => {
  it('can call weavz namespace functions', async () => {
    const ctx = createCtx()
    const mockWeavz = {
      slack: {
        send_message: async (input: Record<string, unknown>) => ({
          ok: true,
          channel: input.channel,
        }),
      },
    }

    const result = await executeSandboxCode(
      'return await weavz.slack.send_message({ channel: "#test" })',
      mockWeavz,
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ ok: true, channel: '#test' })
  })

  it('meters each QuickJS Code Mode internal action call', async () => {
    registerBillingSandboxIntegration()
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    const db = createCodeModeBillingDb(0)
    runtime.db = db
    const orgId = '550e8400-e29b-41d4-a716-446655440099'
    await runtime.cache.set(`plan:${orgId}`, 'free', 60)
    const mcpServer = {
      id: '550e8400-e29b-41d4-a716-446655440201',
      orgId,
      workspaceId: null,
      endUserId: null,
    } as any
    const serverTools = [{
      id: '550e8400-e29b-41d4-a716-446655440202',
      mcpServerId: mcpServer.id,
      integrationName: 'billing-sandbox-test',
      integrationAlias: 'billing_sandbox',
      actionName: 'ping',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: null,
      partialIds: null,
      sortOrder: 0,
    }] as any

    try {
      const ctx = createCtx()
      const weavzApi = await createWeavzApi(runtime, mcpServer, serverTools, ctx)
      const result = await executeSandboxCode(
        `await weavz.billing_sandbox.ping({ value: "one" });
         await weavz.billing_sandbox.ping({ value: "two" });
         return "done"`,
        weavzApi,
        ctx,
      )

      expect(result.success, result.error).toBe(true)
      expect(result.output).toBe('done')
      expect(ctx.actionsExecuted).toHaveLength(2)
      expect(db.executeCalls).toHaveLength(2)
    } finally {
      clearIntegrationCache()
    }
  })

  it('handles errors from weavz calls gracefully', async () => {
    const ctx = createCtx()
    const mockWeavz = {
      slack: {
        send_message: async () => { throw new Error('auth failed') },
      },
    }

    const result = await executeSandboxCode(
      'return await weavz.slack.send_message({})',
      mockWeavz,
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.error).toContain('auth failed')
  })

  it('can catch errors from weavz calls within user code', async () => {
    const ctx = createCtx()
    const mockWeavz = {
      slack: {
        send_message: async () => { throw new Error('auth failed') },
      },
    }

    const result = await executeSandboxCode(
      `try {
        await weavz.slack.send_message({})
      } catch (e) {
        console.log("caught: " + e.message)
      }
      return "handled"`,
      mockWeavz,
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toBe('handled')
    expect(ctx.logs).toEqual(['caught: auth failed'])
  })
})

// ============================================================================
// Sandbox restrictions (Node.js vm)
// ============================================================================

describe('sandbox restrictions', () => {
  it('denies access to require', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return require("fs")',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })

  it('denies access to process', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return process.env',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })

  it('denies access to fetch', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return typeof fetch',
      emptyWeavz(),
      ctx
    )

    // fetch is set to undefined in the sandbox context
    expect(result.success).toBe(true)
    expect(result.output).toBe('undefined')
  })

  it('denies access to setTimeout', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return typeof setTimeout',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toBe('undefined')
  })

  it('allows JSON operations', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return JSON.parse(JSON.stringify({ a: 1 }))',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual({ a: 1 })
  })

  it('allows Math operations', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return Math.max(1, 2, 3)',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toBe(3)
  })

  it('allows Array/Object operations', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'return [1,2,3].map(x => x * 2).filter(x => x > 2)',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toEqual([4, 6])
  })

  it('allows Map and Set', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'const s = new Set([1, 2, 2, 3]); return s.size',
      emptyWeavz(),
      ctx
    )

    expect(result.success).toBe(true)
    expect(result.output).toBe(3)
  })
})

// ============================================================================
// Timeout
// ============================================================================

describe('timeout', () => {
  it('times out long-running code', async () => {
    const ctx = createCtx()
    const result = await executeSandboxCode(
      'while(true) {}',
      emptyWeavz(),
      ctx,
      100 // 100ms timeout
    )

    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
    // The error could be "timed out" from vm or our Promise.race
  }, 5_000)
})
