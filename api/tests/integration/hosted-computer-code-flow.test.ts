import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { apiKeys, computerSessions, endUsers, mcpServers, mcpServerTools, members, sandboxInstances, sessions, usageRecords, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { computerControl } from '../../../packages/core/src/integrations/computer-control'
import { advancedCode } from '../../../packages/core/src/integrations/advanced-code'
import { runInNewContext } from 'node:vm'
import { withPrepaidCodeSandbox, settleCodeSandboxTime } from '@weavz/core/billing'
import { handleMcpRequest } from '../../src/lib/mcp/protocol'
import { createMockRuntime, createTestApp } from '../helpers'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { SandboxStorageUnavailableError } from '@weavz/core/sandbox'

const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace = `computer_code_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null
const identity = { orgId: '11111111-1111-4111-8111-111111111111', workspaceId: '22222222-2222-4222-8222-222222222222', workspaceIntegrationId: '33333333-3333-4333-8333-333333333333', endUserId: '44444444-4444-4444-8444-444444444444' }
const server = { id: '55555555-5555-4555-8555-555555555555', orgId: identity.orgId, workspaceId: identity.workspaceId, endUserId: identity.endUserId, mode: 'CODE', settings: {}, name: 'Computer fixture' }
const API_KEY = 'wvz_' + 'a'.repeat(64)
const CODE_INTEGRATION_ID = '77777777-7777-4777-8777-777777777777'

function ddl(table: any) {
  const columns = Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()'
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
      : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  })
  return `create table "${getTableName(table)}" (${columns.join(', ')})`
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index usage_period_fixture on usage_records (org_id,period_start)'))
  await db.execute(sql.raw('create unique index sandbox_id_fixture on sandbox_instances (sandbox_id)'))
  registerEmbeddedIntegrations({ 'computer-control': computerControl, 'advanced-code': advancedCode })
  await db.insert(workspaces).values({ id: identity.workspaceId, orgId: identity.orgId, name: 'Computer fixture', slug: 'computer-fixture', settings: {} })
  await db.insert(workspaceIntegrations).values({ id: identity.workspaceIntegrationId, workspaceId: identity.workspaceId, integrationName: 'computer-control', alias: 'cloud_computer', connectionStrategy: 'per_user', settings: {} })
  await db.insert(workspaceIntegrations).values({ id: CODE_INTEGRATION_ID, workspaceId: identity.workspaceId, integrationName: 'advanced-code', alias: 'code_lab', connectionStrategy: 'per_user', settings: { advancedCode: { timeoutSeconds: 300, sandboxPersistence: 'ephemeral', storageMountScope: 'none' } } })
  await db.insert(endUsers).values({ id: identity.endUserId, orgId: identity.orgId, workspaceId: identity.workspaceId, externalId: 'fixture-user', authUserId: 'fixture-dashboard-user' })
  await db.insert(mcpServers).values({ ...server, mode: 'CODE', authMode: 'bearer' })
  await db.insert(mcpServerTools).values({ mcpServerId: server.id, integrationName: 'computer-control', integrationAlias: 'cloud_computer', actionName: 'start_session', toolType: 'ACTION', sourceWorkspaceIntegrationId: identity.workspaceIntegrationId })
  await db.insert(mcpServerTools).values({ mcpServerId: server.id, integrationName: 'advanced-code', integrationAlias: 'code_lab', actionName: 'run_code', toolType: 'ACTION', sourceWorkspaceIntegrationId: CODE_INTEGRATION_ID })
  await db.insert(apiKeys).values({ orgId: identity.orgId, name: 'Local fixture', keyHash: await hashApiKeyForStorage(API_KEY), keyPrefix: 'wvz_fixture', permissions: { scope: 'workspace', workspaceIds: [identity.workspaceId] } })
  await db.insert(sessions).values({ id: 'fixture-session', userId: 'fixture-dashboard-user', activeOrganizationId: identity.orgId, token: 'fixture-cookie', expiresAt: new Date(Date.now() + 60_000) })
  await db.insert(members).values({ id: 'fixture-membership', userId: 'fixture-dashboard-user', organizationId: identity.orgId, role: 'owner' })
})
beforeEach(async () => { if (db) await db.execute(sql.raw('truncate computer_sessions, usage_records, sandbox_instances')) })
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
  vi.restoreAllMocks()
})

describe.skipIf(!db)('actual MCP code to hosted computer action with Free prepaid capacity', () => {
  async function execute(input: string) {
    const runtime = createMockRuntime(); runtime.db = db!
    Object.assign(runtime.config, { stripeSecretKey: 'local-fixture', computerControlWorkerSecret: 'worker-fixture', publicUrl: 'https://platform.example.com' })
    await runtime.cache.set(`plan:${identity.orgId}`, 'free', 300)
    const configured: any[] = []; const reservationsAtConfigure: number[] = []; const states = new Map<string, any>()
    runtime.config.computerControlWorkerBinding = { fetch: async request => {
      expect(request.redirect).toBe('manual')
      expect(request.headers.get('authorization')).toBe('Bearer worker-fixture')
      const parts = new URL(request.url).pathname.split('/'); const id = parts[2]; const operation = parts[4]
      if (operation === 'configure') {
        const body: any = await request.json(); configured.push(body)
        reservationsAtConfigure.push((await db!.select().from(usageRecords))[0].sandboxSeconds)
        states.set(id, { sessionId: id, workspaceId: identity.workspaceId, status: 'active', handoffState: 'agent', authorityEpoch: 0, expiresAt: body.expiresAt })
        return Response.json(states.get(id))
      }
      if (operation === 'state') return Response.json(states.get(id) ?? {})
      if (operation === 'ticket') { expect((await request.json() as any).role).toBe('watch'); return Response.json({ created: true }) }
      if (operation === 'stop') return Response.json({ stoppedAt: Date.now() })
      throw new Error('Unexpected computer operation')
    } }
    const result: any = await handleMcpRequest(db!, runtime, server as any, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code: `return await weavz.cloud_computer.start_session(${input})` } } })
    return { result, configured, reservationsAtConfigure }
  }

  it('keeps omission through both real defaulting boundaries and starts a 300-second computer alongside parent 300', async () => {
    const f = await execute('{}')
    expect(f.result.result.isError, JSON.stringify(f.result)).toBe(false)
    expect(f.configured).toHaveLength(1)
    expect(f.reservationsAtConfigure).toEqual([600])
    const [computer] = await db!.select().from(computerSessions)
    expect((computer.metadata as any).reservation.seconds).toBe(300)
    expect(computer.expiresAt!.getTime() - (computer.metadata as any).reservation.reservedAt).toBe(300_000)
    const [code] = await db!.select().from(sandboxInstances)
    expect((code.metadata as any).reservation.seconds).toBe(300)
    const output = JSON.stringify(f.result.result)
    expect(output).toContain('durationSeconds')
    expect(output).toContain('hcw_')
    expect(output).not.toContain('hcc_')
    const [usage] = await db!.select().from(usageRecords)
    expect(usage.sandboxSeconds).toBeGreaterThanOrEqual(300)
    expect(usage.sandboxSeconds).toBeLessThanOrEqual(600)
  })

  it('preserves an explicit 600-second request and denies it without provisioning when parent holds 300', async () => {
    const f = await execute('{ durationSeconds: 600 }')
    expect(f.result.result.isError).toBe(true)
    expect(JSON.stringify(f.result)).toContain('prepaid sandbox time')
    expect(f.configured).toHaveLength(0)
    expect(await db!.select().from(computerSessions)).toHaveLength(0)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBeLessThanOrEqual(300)
  })

  async function exhaustedRuntime(billingCountPlayground: boolean) {
    const runtime = createMockRuntime(); runtime.db = db!
    Object.assign(runtime.config, { stripeSecretKey: 'local-fixture', billingCountPlayground })
    await runtime.cache.set(`plan:${identity.orgId}`, 'free', 300)
    const now = new Date()
    await db!.insert(usageRecords).values({ orgId: identity.orgId, periodStart: new Date(now.getFullYear(), now.getMonth(), 1), periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1), sandboxSeconds: 600 })
    return runtime
  }

  it.each([false, true])('rejects forged REST playground billing exemptions for API/service credentials (countPlayground=%s)', async count => {
    const runtime = await exhaustedRuntime(count)
    const app = createTestApp(runtime)
    for (const credential of [{ Authorization: `Bearer ${API_KEY}` }, { 'X-Service-Key': runtime.config.serviceKey!, 'X-Org-ID': identity.orgId }]) {
      const response = await app.request(`/api/v1/mcp/servers/${server.id}/execute-code`, { method: 'POST', headers: { ...credential, 'Content-Type': 'application/json', 'X-Source': 'playground' }, body: JSON.stringify({ code: 'return 1', source: 'playground', mcpAuthMethod: 'dashboard' }) })
      expect(response.status, JSON.stringify(await response.clone().json())).toBe(403)
      expect((await response.json() as any).code).toBe('QUOTA_EXCEEDED')
    }
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
    expect(await db!.select().from(sandboxInstances)).toHaveLength(0)
  })

  it.each([false, true])('preserves the configured fresh-dashboard preview behavior (countPlayground=%s)', async count => {
    const runtime = await exhaustedRuntime(count)
    const auth = { api: { getSession: async () => ({ session: { id: 'fixture-session' }, user: { id: 'fixture-dashboard-user' } }) } } as unknown as Auth
    const response = await createTestApp(runtime, { auth }).request(`/api/v1/mcp/servers/${server.id}/execute-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Source': 'playground' }, body: JSON.stringify({ code: 'return 1' }) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(count ? 403 : 200)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
    expect(await db!.select().from(sandboxInstances)).toHaveLength(0)
  })

  it('requires dashboard authority at the actual execution boundary even if an internal caller supplies a playground source string', async () => {
    const runtime = await exhaustedRuntime(false)
    const result: any = await handleMcpRequest(db!, runtime, server as any, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code: 'return 1' } } }, { source: 'playground', mcpAuthMethod: 'api' })
    expect(result.result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('Monthly sandbox time limit reached')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
  })

  async function advancedRuntime(used = 0, reply: 'success' | 'user_error' | 'unknown' | 'unknown_stopped' = 'success') {
    const runtime = createMockRuntime(); runtime.db = db!
    Object.assign(runtime.config, { stripeSecretKey: 'local-fixture', sandboxWorkerSecret: 'advanced-fixture', publicUrl: 'https://platform.example.com' })
    await runtime.cache.set(`plan:${identity.orgId}`, 'free', 300)
    if (used) {
      const now = new Date()
      await db!.insert(usageRecords).values({ orgId: identity.orgId, periodStart: new Date(now.getFullYear(), now.getMonth(), 1), periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1), sandboxSeconds: used })
    }
    const calls: Array<{ path: string; body?: any; prepaid?: number }> = []
    const leases = new Map<string, any>()
    runtime.config.sandboxWorkerBinding = { fetch: async request => {
      expect(request.headers.get('authorization')).toBe('Bearer advanced-fixture')
      const path = new URL(request.url).pathname
      if (path === '/api/storage/capabilities') { calls.push({ path }); return Response.json({ enabled: true }) }
      if (request.method === 'DELETE') { calls.push({ path }); const previous = leases.get(decodeURIComponent(path.split('/').pop()!)); return Response.json({ destroyed: true, lease: reply === 'unknown_stopped' && previous ? { id: previous.id, expiresAt: previous.expiresAt, stoppedAt: previous.reservedAt + 1500 } : { id: 'fixture-stop', expiresAt: Date.now(), stoppedAt: Date.now() } }) }
      const body = await request.json()
      calls.push({ path, body, prepaid: (await db!.select().from(usageRecords))[0].sandboxSeconds })
      if (body.lease) leases.set(body.sandboxId, body.lease)
      if (reply === 'unknown' || reply === 'unknown_stopped') throw new Error('Worker response lost')
      const lease = body.lease ? { id: body.lease.id, expiresAt: body.lease.expiresAt, ...(!body.lease.persistent ? { stoppedAt: body.lease.reservedAt + 1500 } : {}) } : undefined
      if (path === '/api/exec') return Response.json({ success: reply === 'success', stdout: 'done', stderr: reply === 'user_error' ? 'invalid command' : '', exitCode: reply === 'success' ? 0 : 2, durationMs: 1500, lease }, { status: reply === 'success' ? 200 : 500 })
      return Response.json({ output: { ok: true }, results: [], logs: [], durationMs: 1500, lease, error: reply === 'user_error' ? 'invalid code' : null }, { status: reply === 'success' ? 200 : 500 })
    } }
    return { runtime, calls }
  }

  const actionBody = (language = 'javascript') => ({ integrationName: 'advanced-code', actionName: 'run_code', workspaceId: identity.workspaceId, integrationAlias: 'code_lab', endUserId: 'fixture-user', input: { language, code: 'return 1' } })

  it.each(['javascript', 'python', 'shell'])('prepays direct REST %s execution and passes only its remaining allowance as worker timeout', async language => {
    const f = await advancedRuntime(590)
    const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(actionBody(language)) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    const request = f.calls.find(call => call.body)!
    expect(request.prepaid).toBe(600); expect(request.body.timeout).toBeLessThanOrEqual(10_000); expect(request.body.timeout).toBeGreaterThan(9000)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(592)
    const ledger = (await db!.select().from(sandboxInstances)).find(row => row.runtime === 'billing-code-reservation')!
    expect(ledger.metadata).toMatchObject({ reservation: { seconds: 10, consumedSeconds: 2 } })
  })

  it.each([false, true])('denies exhausted direct REST capacity before code runs, including forged playground headers (count=%s)', async count => {
    const f = await advancedRuntime(600)
    f.runtime.config.billingCountPlayground = count
    const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json', 'X-Source': 'playground' }, body: JSON.stringify(actionBody()) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(403)
    expect((await response.json() as any).code).toBe('QUOTA_EXCEEDED')
    expect(f.calls.filter(call => call.body)).toHaveLength(0)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
  })

  it.each([false, true])('retains configured fresh-dashboard preview behavior for advanced code (count=%s)', async count => {
    const f = await advancedRuntime(600); f.runtime.config.billingCountPlayground = count
    const auth = { api: { getSession: async () => ({ session: { id: 'fixture-session' }, user: { id: 'fixture-dashboard-user' } }) } } as unknown as Auth
    const response = await createTestApp(f.runtime, { auth }).request('/api/v1/actions/execute', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Source': 'playground' }, body: JSON.stringify(actionBody()) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(count ? 403 : 200)
    expect(f.calls.filter(call => call.body)).toHaveLength(count ? 0 : 1)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
    expect((await db!.select().from(sandboxInstances)).filter(row => row.runtime === 'billing-code-reservation')).toHaveLength(0)
  })

  it.each(['javascript', 'shell'])('counts completed failing %s runs once and refunds unused time', async language => {
    const f = await advancedRuntime(0, 'user_error')
    const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(actionBody(language)) })
    expect(response.status).toBe(400)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
    expect((await db!.select().from(sandboxInstances)).find(row => row.runtime === 'billing-code-reservation')!.metadata).toMatchObject({ reservation: { consumedSeconds: 2 } })
  })

  it('retains only the prepaid hard bound when the advanced worker response is ambiguous', async () => {
    const f = await advancedRuntime(0, 'unknown')
    const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(actionBody()) })
    expect(response.status).toBe(400)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
    expect((await db!.select().from(sandboxInstances)).find(row => row.runtime === 'billing-code-reservation')!).toMatchObject({ status: 'reserved', metadata: { reservation: { seconds: 300 } } })
  })

  async function nestedAdvanced(used = 0, preview = false, countPreview = false) {
    const f = await advancedRuntime(used)
    f.runtime.config.billingCountPlayground = countPreview
    f.runtime.config.mcpSandboxWorkerSecret = 'mcp-fixture'
    const app = createTestApp(f.runtime)
    const mcpTimeouts: number[] = []
    f.runtime.config.mcpSandboxWorkerBinding = { fetch: async request => {
      expect(request.headers.get('authorization')).toBe('Bearer mcp-fixture')
      if (request.method === 'DELETE') return Response.json({ destroyed: true, lease: { id: 'fixture-stop', expiresAt: Date.now(), stoppedAt: Date.now() } })
      const body: any = await request.json(); mcpTimeouts.push(body.timeout)
      let stdout = ''
      await runInNewContext(body.code, {
        process: { env: { WEAVZ_CALLBACK_TOKEN: body.callbackToken }, stdout: { write: (text: string) => { stdout += text } } },
        console: { log() {}, info() {}, warn() {}, error() {} },
        fetch: (url: string, init: RequestInit) => {
          expect(new URL(url).pathname).toBe('/api/internal/sandbox/callback')
          return app.request(new URL(url).pathname, init)
        },
      })
      const payload = JSON.parse(stdout.match(/__WEAVZ_RESULT__(.*)__WEAVZ_END__/s)![1])
      return Response.json({ output: payload.output, logs: payload.logs, actionsExecuted: payload.actionsExecuted, durationMs: 1000, ...(body.lease ? { lease: { id: body.lease.id, expiresAt: body.lease.expiresAt, stoppedAt: body.lease.reservedAt + 1000 } } : {}), error: payload.success ? null : payload.error })
    } }
    const code = 'return await weavz.code_lab.run_code({ language: "javascript", code: "return 1" })'
    let result: any; let status = 200
    if (preview) {
      const auth = { api: { getSession: async () => ({ session: { id: 'fixture-session' }, user: { id: 'fixture-dashboard-user' } }) } } as unknown as Auth
      const response = await createTestApp(f.runtime, { auth }).request(`/api/v1/mcp/servers/${server.id}/execute-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Source': 'playground' }, body: JSON.stringify({ code }) })
      status = response.status; result = { result: await response.json() }
    } else result = await handleMcpRequest(db!, f.runtime, server as any, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code } } })
    return { f, result, mcpTimeouts, status }
  }

  it('meters nested advanced execution through the real MCP worker bridge and private action callback', async () => {
    const { f, result, mcpTimeouts } = await nestedAdvanced()
    expect(result.result.isError, JSON.stringify(result)).toBe(false)
    expect(mcpTimeouts).toHaveLength(1); expect(mcpTimeouts[0]).toBeLessThanOrEqual(300_000); expect(mcpTimeouts[0]).toBeGreaterThan(299_000)
    expect(f.calls.find(call => call.body)).toMatchObject({ prepaid: 600 }); expect(f.calls.find(call => call.body)!.body.timeout).toBeLessThanOrEqual(300_000)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(3)
    expect((await db!.select().from(sandboxInstances)).filter(row => row.runtime === 'billing-code-reservation')).toHaveLength(2)
  })

  it('refuses nested advanced compute when the parent reservation holds all remaining capacity', async () => {
    const { f, result } = await nestedAdvanced(300)
    expect(result.result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('Monthly sandbox time limit reached')
    expect(f.calls.filter(call => call.body)).toHaveLength(0)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(301)
  })

  it.each([false, true])('propagates only the registered dashboard exemption through the actual private worker callback (count=%s)', async count => {
    const { f, result, status } = await nestedAdvanced(600, true, count)
    expect(status, JSON.stringify(result)).toBe(count ? 403 : 200)
    if (!count) expect(result.result.isError, JSON.stringify(result)).toBe(false)
    expect(f.calls.filter(call => call.body)).toHaveLength(count ? 0 : 1)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
    expect((await db!.select().from(sandboxInstances)).filter(row => row.runtime === 'billing-code-reservation')).toHaveLength(0)
  })
  it('holds persistent runtime time after a fast cell and reuses only the same prepaid deadline', async () => {
    const f = await advancedRuntime()
    let first: any
    const execute = async (_timeout: number, lease: any) => { first ??= lease; expect(lease).toEqual(first); expect(lease.sandboxId.length).toBeLessThanOrEqual(63); return { value: 'ok', completed: true, durationMs: 1, lease: { id: lease.id, expiresAt: lease.expiresAt } } }
    await withPrepaidCodeSandbox(f.runtime, identity, 300_000, execute, { sandboxId: 'persistent-fixture', persistent: true })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
    await withPrepaidCodeSandbox(f.runtime, identity, 300_000, execute, { sandboxId: 'persistent-fixture', persistent: true })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
    const receipts = (await db!.select().from(sandboxInstances)).filter(row => row.runtime === 'billing-code-reservation')
    expect(receipts).toHaveLength(1)
    expect(receipts[0].metadata).toMatchObject({ lease: first, reservation: { seconds: 300 } })
    expect(receipts[0].status).toBe('reserved')
  })

  it('serializes concurrent persistent admission into one physical generation and reservation', async () => {
    const f = await advancedRuntime()
    const leases: any[] = []
    const execute = async (_timeout: number, lease: any) => { leases.push(lease); return { value: 1, completed: true, durationMs: 1 } }
    await Promise.all(Array.from({ length: 4 }, () => withPrepaidCodeSandbox(f.runtime, identity, 300_000, execute, { sandboxId: 'persistent-race', persistent: true })))
    expect(new Set(leases.map(lease => lease.id)).size).toBe(1)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
  })

  it('does not refund on completed cells, wrong-generation or missing native-stop proof', async () => {
    const f = await advancedRuntime()
    await withPrepaidCodeSandbox(f.runtime, identity, 300_000, async (_timeout, lease) => ({ value: 1, completed: true, durationMs: 1, lease: { id: 'foreign-generation', expiresAt: lease!.expiresAt, stoppedAt: lease!.reservedAt + 1 } }), { sandboxId: 'unconfirmed-stop', persistent: false })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
    expect((await db!.select().from(sandboxInstances))[0].status).toBe('reserved')
  })

  it('refunds confirmed native stop by total reserved wall lifetime, including setup and idle', async () => {
    const f = await advancedRuntime()
    await withPrepaidCodeSandbox(f.runtime, identity, 300_000, async (_timeout, lease) => ({ value: 1, completed: true, durationMs: 1, lease: { id: lease!.id, expiresAt: lease!.expiresAt, stoppedAt: lease!.reservedAt + 2300 } }), { sandboxId: 'confirmed-stop', persistent: true })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(3)
    expect((await db!.select().from(sandboxInstances))[0].metadata).toMatchObject({ reservation: { consumedSeconds: 3 } })
  })

  it('preserves execution errors and the full receipt when native stop is unconfirmed', async () => {
    const f = await advancedRuntime()
    await expect(withPrepaidCodeSandbox(f.runtime, identity, 300_000, async () => { throw new Error('stop response lost') }, { sandboxId: 'lost-stop', persistent: false })).rejects.toThrow('stop response lost')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
    expect((await db!.select().from(sandboxInstances))[0].status).toBe('reserved')
  })

  it('retires expired persistent generations and cannot reuse another identity receipt', async () => {
    const f = await advancedRuntime()
    const leases: any[] = []
    const execute = async (_timeout: number, lease: any) => { leases.push(lease); return { value: 1, completed: true, durationMs: 1 } }
    await withPrepaidCodeSandbox(f.runtime, identity, 1000, execute, { sandboxId: 'generation-fixture', persistent: true })
    await new Promise(resolve => setTimeout(resolve, 1100))
    await withPrepaidCodeSandbox(f.runtime, identity, 1000, execute, { sandboxId: 'generation-fixture', persistent: true })
    await withPrepaidCodeSandbox(f.runtime, { ...identity, endUserId: '99999999-9999-4999-8999-999999999999' }, 1000, execute, { sandboxId: 'generation-fixture', persistent: true })
    expect(new Set(leases.map(lease => lease.sandboxId)).size).toBe(3)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(3)
    const receipts = await db!.select().from(sandboxInstances)
    expect(receipts.find(row => row.id === leases[0].id)).toMatchObject({ status: 'destroyed', metadata: { lease: leases[0], targetSandboxId: 'generation-fixture', reservation: { consumedSeconds: 1, completionUncertain: true } } })
  })

  it('refunds actual REST response loss after exact native cleanup confirmation and preserves the error', async () => {
    const f = await advancedRuntime(0, 'unknown_stopped')
    const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(actionBody()) })
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).toContain('Worker response lost')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
    expect((await db!.select().from(sandboxInstances)).find(row => row.runtime === 'billing-code-reservation')).toMatchObject({ metadata: { reservation: { consumedSeconds: 2, completionUncertain: false } } })
  })

  it('refunds actual MCP transport loss after exact native cleanup confirmation', async () => {
    const f = await advancedRuntime()
    f.runtime.config.mcpSandboxWorkerSecret = 'mcp-fixture'
    let lease: any
    f.runtime.config.mcpSandboxWorkerBinding = { fetch: async request => {
      expect(request.headers.get('authorization')).toBe('Bearer mcp-fixture')
      if (request.method === 'DELETE') return Response.json({ destroyed: true, lease: { id: lease.id, expiresAt: lease.expiresAt, stoppedAt: lease.reservedAt + 1500 } })
      lease = (await request.json() as any).lease
      throw new Error('MCP response lost')
    } }
    const result: any = await handleMcpRequest(db!, f.runtime, server as any, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code: 'return 1' } } })
    expect(result.result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('MCP response lost')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
  })

  it('reconciles a late exact stop proof once after conservative expiry settlement', async () => {
    const f = await advancedRuntime()
    let lease: any
    let release!: () => void
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const delayed = new Promise<void>(resolve => { release = resolve })
    const first = withPrepaidCodeSandbox(f.runtime, identity, 3000, async (_timeout, value) => {
      lease = value; entered(); await delayed
      return { value: 'late-completion', completed: true, durationMs: 100, lease: { id: lease.id, expiresAt: lease.expiresAt, stoppedAt: lease.reservedAt + 100 } }
    }, { sandboxId: 'late-proof', persistent: false })
    await ready
    await new Promise(resolve => setTimeout(resolve, 3100))
    await withPrepaidCodeSandbox(f.runtime, identity, 1000, async () => ({ value: 1, completed: false }), { sandboxId: 'later-admission', persistent: false })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(4)
    release(); expect(await first).toBe('late-completion')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
    await settleCodeSandboxTime(f.runtime, lease.id, identity.orgId, 1)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
    expect((await db!.select().from(sandboxInstances)).find(row => row.id === lease.id)).toMatchObject({ metadata: { lease, reservation: { consumedSeconds: 1, completionUncertain: false } } })
  })

  it.each(['javascript', 'python', 'shell'])('rejects unavailable mounted storage before any REST %s reservation despite forged flags', async language => {
    const f = await advancedRuntime()
    await db!.update(workspaceIntegrations).set({ settings: { advancedCode: { storageMountScope: 'workspace' } } }).where(eq(workspaceIntegrations.id, CODE_INTEGRATION_ID))
    const methods: string[] = []
    f.runtime.config.sandboxWorkerBinding = { fetch: async request => {
      methods.push(request.method)
      expect(new URL(request.url).pathname).toBe('/api/storage/capabilities')
      expect((await db!.select().from(usageRecords)).every(row => row.sandboxSeconds === 0 && row.actionExecutions === 0)).toBe(true)
      expect(await db!.select().from(sandboxInstances)).toHaveLength(0)
      return Response.json({ enabled: false })
    } }
    try {
      const body = actionBody(language)
      Object.assign(body.input, { __sandboxConfig: { storagePreflightComplete: true }, __advancedCodeExecutionPlan: { storagePath: undefined }, __advancedCodeSettings: { storageMountScope: 'none' } })
      const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, storagePreflightComplete: true }) })
      expect(response.status, JSON.stringify(await response.clone().json())).toBe(503)
      expect(await response.json()).toMatchObject({ code: 'SANDBOX_STORAGE_UNAVAILABLE' })
      expect(methods).toEqual(['GET'])
      expect(await db!.select().from(sandboxInstances)).toHaveLength(0)
      expect((await db!.select().from(usageRecords)).every(row => row.sandboxSeconds === 0 && row.actionExecutions === 0)).toBe(true)
    } finally { await db!.update(workspaceIntegrations).set({ settings: { advancedCode: { storageMountScope: 'none' } } }).where(eq(workspaceIntegrations.id, CODE_INTEGRATION_ID)) }
  })

  it('preflights an available mounted REST request once before reserving action and sandbox time', async () => {
    const f = await advancedRuntime()
    await db!.update(workspaceIntegrations).set({ settings: { advancedCode: { storageMountScope: 'workspace' } } }).where(eq(workspaceIntegrations.id, CODE_INTEGRATION_ID))
    try {
      const response = await createTestApp(f.runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(actionBody()) })
      expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
      expect(f.calls.filter(call => call.path === '/api/storage/capabilities')).toHaveLength(1)
      expect(f.calls.find(call => call.body)!.body.storageMount.prefix).toBe(`storage/${identity.orgId}/workspace/${identity.workspaceId}/`)
      expect((await db!.select().from(usageRecords))[0]).toMatchObject({ actionExecutions: 1, sandboxSeconds: 2 })
    } finally { await db!.update(workspaceIntegrations).set({ settings: { advancedCode: { storageMountScope: 'none' } } }).where(eq(workspaceIntegrations.id, CODE_INTEGRATION_ID)) }
  })

  it('preflights other trusted executor callers before ledger tracking or sandbox metering', async () => {
    const f = await advancedRuntime()
    const fetch = vi.fn(async () => Response.json({ enabled: false }))
    f.runtime.config.sandboxWorkerBinding = { fetch }
    await expect(executeIntegrationAction(f.runtime, {
      integrationName: 'advanced-code', actionName: 'run_code', orgId: identity.orgId, workspaceId: identity.workspaceId, endUserId: identity.endUserId,
      workspaceIntegrationSettings: { advancedCode: { storageMountScope: 'workspace' } }, auth: null,
      input: { language: 'javascript', code: 'return 1', __sandboxConfig: { storagePreflightComplete: true } },
    })).rejects.toBeInstanceOf(SandboxStorageUnavailableError)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await db!.select().from(sandboxInstances)).toHaveLength(0)
    expect(await db!.select().from(usageRecords)).toHaveLength(0)
  })

})
