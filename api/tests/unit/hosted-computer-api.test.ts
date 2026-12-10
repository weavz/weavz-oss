import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTableColumns, SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { computerSessions, endUsers, usageRecords, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashString } from '@weavz/core/crypto'
import { createMockRuntime } from '../helpers'
import { assertHostedComputerAccess, canonicalHostedFrameOrigin, executeHostedComputerAction, hostedComputerFramePolicy, mintHostedComputerAccess, saveHostedComputerCheckpoint, settleHostedComputerSession, validateHostedManifest, type HostedScope } from '../../src/lib/computer-control/hosted-session-manager'

const billing = vi.hoisted(() => ({ limit: 2000, storageAllowed: true }))
vi.mock('../../../packages/core/src/billing/plans', async original => ({ ...await original<any>(), getOrgPlan: vi.fn(async () => 'free'), getPlanLimits: vi.fn(() => ({ sandboxTotalSeconds: billing.limit })) }))
vi.mock('../../../packages/core/src/billing/usage', async original => ({ ...await original<any>(), getOrCreateUsageRecord: vi.fn(async db => db.__usage()), getActiveAddonQuotas: vi.fn(async () => ({ extraSandboxSeconds: 0 })) }))
vi.mock('@weavz/core/billing', async original => ({
  ...await original<any>(),
  getOrgPlan: vi.fn(async () => 'free'),
  getPlanLimits: vi.fn(() => ({ sandboxTotalSeconds: billing.limit })),
  getActiveAddonQuotas: vi.fn(async () => ({ extraSandboxSeconds: 0 })),
  getOrCreateUsageRecord: vi.fn(async db => db.__usage()),
  checkStorageQuota: vi.fn(async () => ({ allowed: billing.storageAllowed })),
}))

const scope: HostedScope = { orgId: '11111111-1111-4111-8111-111111111111', workspaceId: '22222222-2222-4222-8222-222222222222', workspaceIntegrationId: '33333333-3333-4333-8333-333333333333', endUserId: '44444444-4444-4444-8444-444444444444' }
const otherScope = (n: number): HostedScope => ({ ...scope, workspaceIntegrationId: `${n}`.repeat(8) + '-3333-4333-8333-333333333333' })
const dialect = new PgDialect()

// This fixture evaluates the actual Drizzle predicates (including all four
// scope values) and implements advisory-lock acquisition independently of
// transaction entry. Removing the production lock permits raced admissions.
function fixture() {
  const runtime = createMockRuntime()
  const data = new Map<any, any[]>([
    [computerSessions, []], [workspaces, [{ id: scope.workspaceId, orgId: scope.orgId }]],
    [workspaceIntegrations, [scope, otherScope(5), otherScope(6)].map(s => ({ id: s.workspaceIntegrationId, workspaceId: s.workspaceId, integrationName: 'computer-control' }))],
    [endUsers, [{ id: scope.endUserId, workspaceId: scope.workspaceId, orgId: scope.orgId }]],
    [usageRecords, [{ id: 'usage-old', orgId: scope.orgId, periodStart: new Date('2026-10-01Z'), sandboxSeconds: 0 }]],
  ])
  const equal = (a: any, b: any) => a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : a === b
  function matches(table: any, row: any, where?: SQL) {
    if (!where) return true
    const query = dialect.sqlToQuery(where)
    const fields = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, col]: any) => [col.name, key]))
    for (const match of query.sql.matchAll(/"[^"]+"\."([^"]+)"\s*=\s*\$(\d+)/g)) if (!equal(row[fields[match[1]]], query.params[Number(match[2]) - 1])) return false
    for (const match of query.sql.matchAll(/"[^"]+"\."([^"]+)"\s+in\s*\(([^)]+)\)/g)) if (![...match[2].matchAll(/\$(\d+)/g)].some(m => equal(row[fields[match[1]]], query.params[Number(m[1]) - 1]))) return false
    const cap = query.sql.match(/"sandbox_seconds"\s*\+\s*\$(\d+)\s*<=\s*\$(\d+)/)
    if (cap && row.sandboxSeconds + Number(query.params[Number(cap[1]) - 1]) > Number(query.params[Number(cap[2]) - 1])) return false
    if (query.sql.includes("->>'backend' = 'cloud'") && row.metadata?.backend !== 'cloud') return false
    if (query.sql.includes("->>'checkpointKey' is not null") && !row.metadata?.checkpointKey) return false
    return true
  }
  const project = (row: any, fields: any) => fields ? Object.fromEntries(Object.entries(fields).map(([key, col]: any) => [key, row[Object.keys(getTableColumns(col.table)).find(k => (getTableColumns(col.table) as any)[k] === col)!]])) : structuredClone(row)
  function query(table: any, action: 'select' | 'insert' | 'update', fields?: any) {
    let where: SQL | undefined; let values: any; let maximum = Infinity; let ordered = false
    const run = async () => {
      await Promise.resolve()
      if (action === 'insert') {
        const row = { id: crypto.randomUUID(), createdAt: new Date(), lastActiveAt: new Date(), ...values }
        data.get(table)!.push(row); return [project(row, fields)]
      }
      const rows = data.get(table)!.filter(row => matches(table, row, where))
      if (ordered) rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      if (action === 'update') for (const row of rows) for (const [key, value] of Object.entries(values)) {
        if (value instanceof SQL) {
          const compiled = dialect.sqlToQuery(value); const amount = Number(compiled.params[0])
          row[key] = compiled.sql.includes('greatest') ? Math.max(0, row[key] - amount) : row[key] + amount
        } else row[key] = structuredClone(value)
      }
      return rows.slice(0, maximum).map(row => project(row, fields))
    }
    const chain: any = {
      where(value: SQL) { where = value; return chain }, orderBy() { ordered = true; return chain }, limit(value: number) { maximum = value; return chain },
      values(value: any) { values = value; return chain }, set(value: any) { values = value; return chain }, returning(value?: any) { fields = value; return run() }, then(resolve: any, reject: any) { return run().then(resolve, reject) },
    }
    return chain
  }
  const lockTail = new Map<string, Promise<void>>()
  const db: any = {
    select: (fields: any) => ({ from: (table: any) => query(table, 'select', fields) }),
    insert: (table: any) => query(table, 'insert'), update: (table: any) => query(table, 'update'),
    __usage: () => structuredClone(data.get(usageRecords)!.at(-1)),
    transaction: async (action: any) => {
      let release: (() => void) | undefined; let snapshot: Map<any, any[]> | undefined
      const tx = { ...db, execute: async (statement: SQL) => {
        const compiled = dialect.sqlToQuery(statement)
        expect(compiled.sql).toContain('pg_advisory_xact_lock')
        const key = String(compiled.params[0]); const previous = lockTail.get(key) ?? Promise.resolve()
        const next = new Promise<void>(resolve => { release = resolve }); lockTail.set(key, previous.then(() => next))
        await previous; snapshot = new Map([...data].map(([table, rows]) => [table, structuredClone(rows)])); return []
      } }
      try { return await action(tx) } catch (error) { if (snapshot) for (const [table, rows] of snapshot) data.set(table, rows); throw error } finally { release?.() }
    },
  }
  runtime.db = db
  Object.assign(runtime.config, { stripeSecretKey: 'fixture', computerControlWorkerSecret: 'worker-fixture', publicUrl: 'https://platform.example.com' })
  const states = new Map<string, any>(); const tickets: any[] = []; const calls: Array<{ operation: string; id: string; body: any }> = []
  runtime.config.computerControlWorkerBinding = { fetch: vi.fn(async request => {
    expect(request.headers.get('authorization')).toBe('Bearer worker-fixture')
    expect(request.redirect).toBe('manual')
    const parts = new URL(request.url).pathname.split('/'); const id = parts[2]; const operation = parts[4]; const body = request.method === 'GET' ? null : await request.json()
    calls.push({ operation, id, body })
    if (operation === 'configure') {
      expect(data.get(usageRecords)![0].sandboxSeconds).toBeGreaterThanOrEqual(1)
      states.set(id, { sessionId: id, status: 'active', filesPersist: true, browserSessionPersists: false }); return Response.json(states.get(id))
    }
    if (operation === 'ticket') { tickets.push(body); return Response.json({ created: true }) }
    if (operation === 'state') return states.has(id) ? Response.json(states.get(id)) : Response.json({ error: 'Not configured' }, { status: 404 })
    if (operation === 'stop') { const state = { stoppedAt: Date.now(), status: 'revoked' }; states.set(id, state); return Response.json(state) }
    return Response.json({ ok: true })
  }) }
  return { runtime, data, calls, tickets, states, rows: () => data.get(computerSessions)!, usage: () => data.get(usageRecords)! }
}

beforeEach(() => { billing.limit = 2000; billing.storageAllowed = true })
afterEach(() => vi.restoreAllMocks())

describe('hosted computer admission and settlement', () => {
  it('reserves before provisioning, returns only a watch capability, and reuses its exact scope', async () => {
    const f = fixture()
    const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const second = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    expect(second.sessionId).toBe(first.sessionId)
    expect(f.usage()[0].sandboxSeconds).toBe(600)
    expect(f.calls.filter(c => c.operation === 'configure')).toHaveLength(1)
    expect(first).toMatchObject({ role: 'watch', filesPersist: true, browserSessionPersists: false, lastSavedAt: null })
    expect(first.viewerUrl).toMatch(/\/viewer#token=hcw_/)
    expect(JSON.stringify(first)).not.toContain('hcc_')
    const token = new URL(String(first.viewerUrl)).hash.slice('#token='.length)
    expect(f.tickets[0]).toMatchObject({ hash: await hashString(token), role: 'watch', origin: 'https://platform.example.com' })
    expect(JSON.stringify(f.tickets)).not.toContain(token)
  })

  it('serializes concurrent cross-alias admissions at two per organization', async () => {
    const f = fixture()
    const result = await Promise.allSettled([scope, otherScope(5), otherScope(6)].map(s => executeHostedComputerAction(f.runtime, s, 'start_session', {})))
    expect(result.filter(r => r.status === 'fulfilled')).toHaveLength(2)
    expect(result.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'COMPUTER_CONCURRENCY_LIMIT' } })
    expect(f.rows()).toHaveLength(2)
    expect(f.usage()[0].sandboxSeconds).toBe(1200)
  })

  it('rejects a prepaid reservation exceeding remaining capacity without provisioning', async () => {
    billing.limit = 599; const f = fixture()
    await expect(executeHostedComputerAction(f.runtime, scope, 'start_session', { durationSeconds: 600 })).rejects.toMatchObject({ code: 'SANDBOX_QUOTA_EXCEEDED' })
    expect(f.rows()).toHaveLength(0); expect(f.usage()[0].sandboxSeconds).toBe(0); expect(f.calls).toHaveLength(0)
  })

  it('does not reserve when hosted infrastructure is not configured and rolls back a failed session insert', async () => {
    const missing = fixture(); delete missing.runtime.config.computerControlWorkerSecret
    await expect(executeHostedComputerAction(missing.runtime, scope, 'start_session', {})).rejects.toMatchObject({ code: 'HOSTED_COMPUTER_UNAVAILABLE' })
    expect(missing.usage()[0].sandboxSeconds).toBe(0); expect(missing.rows()).toHaveLength(0)
    const failed = fixture(); const insert = failed.runtime.db.insert.bind(failed.runtime.db)
    failed.runtime.db.insert = ((table: any) => {
      if (table === computerSessions) throw new Error('fixture insert failed')
      return insert(table)
    }) as any
    await expect(executeHostedComputerAction(failed.runtime, scope, 'start_session', {})).rejects.toThrow('fixture insert failed')
    expect(failed.usage()[0].sandboxSeconds).toBe(0); expect(failed.rows()).toHaveLength(0); expect(failed.calls).toHaveLength(0)
  })

  it('refunds unused seconds once against the original month after rollover', async () => {
    const f = fixture(); const start = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const reservedAt = f.rows()[0].metadata.reservation.reservedAt
    f.usage().push({ id: 'usage-new', orgId: scope.orgId, periodStart: new Date('2026-11-01Z'), sandboxSeconds: 200 })
    vi.spyOn(Date, 'now').mockReturnValue(reservedAt + 30_000)
    const responses = await Promise.all([1, 2, 3].map(() => settleHostedComputerSession(f.runtime, String(start.sessionId), reservedAt + 25_001)))
    expect(responses.every(result => result.consumedSeconds === 26)).toBe(true)
    expect(f.usage().map(row => row.sandboxSeconds)).toEqual([26, 200])
    expect(f.rows()[0]).toMatchObject({ status: 'revoked', metadata: { reservation: { consumedSeconds: 26 } } })
  })

  it('retains reservations after ambiguous provision/stop failures and recovers a lost successful response', async () => {
    const f = fixture(); const binding = f.runtime.config.computerControlWorkerBinding!
    const original = binding.fetch
    binding.fetch = vi.fn(async request => {
      if (/\/(configure|stop)$/.test(new URL(request.url).pathname)) return Response.json({ error: 'Unavailable' }, { status: 503 })
      return original(request)
    })
    await expect(executeHostedComputerAction(f.runtime, scope, 'start_session', {})).rejects.toMatchObject({ status: 503 })
    expect(f.usage()[0].sandboxSeconds).toBe(600); expect(f.rows()[0].status).toBe('pending')
    const id = f.rows()[0].id; f.states.set(id, { sessionId: id, status: 'active' }); binding.fetch = original
    const recovered = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    expect(recovered.sessionId).toBe(id); expect(f.rows()[0].status).toBe('active'); expect(f.usage()[0].sandboxSeconds).toBe(600)
  })

  it('retries an idempotent configure after a crash before provisioning without charging twice', async () => {
    const f = fixture(); const binding = f.runtime.config.computerControlWorkerBinding!; const original = binding.fetch
    binding.fetch = async () => Response.json({ error: 'Unavailable' }, { status: 503 })
    await expect(executeHostedComputerAction(f.runtime, scope, 'start_session', {})).rejects.toThrow()
    binding.fetch = original
    const recovered = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    expect(recovered.sessionId).toBe(f.rows()[0].id); expect(f.usage()[0].sandboxSeconds).toBe(600)
    expect(f.calls.filter(call => call.operation === 'configure')).toHaveLength(1)
  })

  it('fully refunds an expired admission only after a durable never-started stop proof', async () => {
    const f = fixture(); const binding = f.runtime.config.computerControlWorkerBinding!; const original = binding.fetch
    binding.fetch = async () => Response.json({ error: 'Unknown provisioning state' }, { status: 503 })
    await expect(executeHostedComputerAction(f.runtime, scope, 'start_session', {})).rejects.toThrow()
    const reservedAt = f.rows()[0].metadata.reservation.reservedAt
    vi.spyOn(Date, 'now').mockReturnValue(reservedAt + 601_000)
    binding.fetch = async request => new URL(request.url).pathname.endsWith('/stop') ? Response.json({ configured: false, status: 'revoked', stoppedAt: Date.now() }) : original(request)
    const recovered = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    expect(f.rows()[0].metadata.reservation.consumedSeconds).toBe(0)
    expect(f.usage()[0].sandboxSeconds).toBe(600)
    expect(recovered.sessionId).not.toBe(f.rows()[0].id)
  })

  it('reconciles an idle-stopped session before admitting another alias', async () => {
    const f = fixture()
    const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    await executeHostedComputerAction(f.runtime, otherScope(5), 'start_session', {})
    f.states.set(String(first.sessionId), { status: 'revoked', stoppedAt: Date.now() })
    const third = await executeHostedComputerAction(f.runtime, otherScope(6), 'start_session', {})
    expect(third.sessionId).toBeTruthy(); expect(f.rows().filter(row => row.status === 'active')).toHaveLength(2)
    expect(f.rows()[0].metadata.reservation.settledAt).toBeTruthy()
  })

  it.each(['orgId', 'workspaceId', 'workspaceIntegrationId', 'endUserId'] as const)('denies a foreign %s before worker access', async key => {
    const f = fixture(); const started = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    await expect(assertHostedComputerAccess(f.runtime, String(started.sessionId), { ...scope, [key]: '99999999-9999-4999-8999-999999999999' })).rejects.toMatchObject({ code: 'COMPUTER_SESSION_NOT_FOUND' })
    await expect(assertHostedComputerAccess(f.runtime, String(started.sessionId), { ...scope, [key]: '' })).rejects.toMatchObject({ code: 'COMPUTER_SCOPE_REQUIRED' })
  })

  it('bounds access and sends only hashes to the worker; control is explicit', async () => {
    const f = fixture(); const start = await executeHostedComputerAction(f.runtime, scope, 'start_session', { durationSeconds: 30 })
    const control = await mintHostedComputerAccess(f.runtime, String(start.sessionId), { scope, role: 'control', origin: 'https://platform.example.com', actorId: 'trusted-backend', ttlSeconds: 300 })
    expect(control.viewerUrl).toContain('#token=hcc_'); expect(new Date(control.expiresAt).getTime()).toBe(f.rows()[0].expiresAt.getTime())
    await expect(mintHostedComputerAccess(f.runtime, String(start.sessionId), { scope, role: 'control', origin: 'https://platform.example.com', actorId: 'user', ttlSeconds: 301 })).rejects.toMatchObject({ code: 'INVALID_COMPUTER_ACCESS' })
  })

  it('refuses private-worker redirects without following or forwarding its shared credential', async () => {
    const f = fixture(); const started = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const redirected = vi.fn(async () => Response.redirect('https://other.example/collect', 307))
    f.runtime.config.computerControlWorkerBinding!.fetch = redirected
    const outbound = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No external fetch is allowed'))
    await expect(mintHostedComputerAccess(f.runtime, String(started.sessionId), { scope, role: 'watch', origin: 'https://platform.example.com', actorId: 'user' })).rejects.toMatchObject({ code: 'HOSTED_COMPUTER_REDIRECT' })
    expect(redirected).toHaveBeenCalledOnce(); expect(outbound).not.toHaveBeenCalled()
  })

  it('uses the current exact scoped computer when sessionId is omitted and excludes private worker fields', async () => {
    const f = fixture(); const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    f.states.set(String(first.sessionId), { sessionId: first.sessionId, status: 'active', handoffState: 'agent', authorityEpoch: 7, runtimeKey: 'private-key', ticket: 'hcc_private' })
    const status = await executeHostedComputerAction(f.runtime, scope, 'session_status', {})
    expect(status).toMatchObject({ sessionId: first.sessionId, backend: 'cloud', platform: 'linux', status: 'active', handoffState: 'agent', authorityEpoch: 7 })
    expect(JSON.stringify(status)).not.toMatch(/private-key|hcc_private/)
    await executeHostedComputerAction(f.runtime, scope, 'screenshot', {})
    expect(f.calls.at(-1)).toMatchObject({ operation: 'op', id: first.sessionId, body: { op: 'screenshot' } })
    await expect(executeHostedComputerAction(f.runtime, otherScope(5), 'screenshot', {})).rejects.toMatchObject({ code: 'COMPUTER_SESSION_NOT_FOUND' })
  })

  it('grants only canonical exact embedding origins for the ticket lifetime and expires them', async () => {
    const f = fixture(); const start = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const access = await mintHostedComputerAccess(f.runtime, String(start.sessionId), { scope, role: 'watch', origin: 'https://platform.example.com', actorId: 'trusted-backend', frameOrigin: 'https://App.Example.com:443', ttlSeconds: 20 })
    expect(access.frameOrigin).toBe('https://app.example.com')
    const policy = await hostedComputerFramePolicy(f.runtime, String(start.sessionId))
    expect(policy.origins).toContain('https://app.example.com'); expect(policy.directive).not.toContain('*')
    expect(f.rows()[0].metadata.frameGrants).toEqual([{ origin: 'https://app.example.com', expiresAt: new Date(access.expiresAt).getTime() }])
    vi.spyOn(Date, 'now').mockReturnValue(new Date(access.expiresAt).getTime() + 1)
    expect((await hostedComputerFramePolicy(f.runtime, String(start.sessionId))).origins).not.toContain('https://app.example.com')
  })

  it.each(['https://*.example.com', 'https://example.com/a', 'https://example.com?x=1', 'https://example.com#x', 'https://user:password@example.com', 'http://localhost:3000', 'https://example.com;script-src', 'null'])('rejects unsafe embedding origin %s', value => {
    const f = fixture(); expect(() => canonicalHostedFrameOrigin(f.runtime, value)).toThrow()
  })

  it('allows HTTP loopback development only and caps active embedding grants', async () => {
    const f = fixture(); f.runtime.config.publicUrl = 'http://localhost:3000'
    expect(canonicalHostedFrameOrigin(f.runtime, 'http://127.0.0.1:3001')).toBe('http://127.0.0.1:3001')
    expect(() => canonicalHostedFrameOrigin(f.runtime, 'http://customer.example.com')).toThrow()
    const start = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    for (let i = 0; i < 8; i++) await mintHostedComputerAccess(f.runtime, String(start.sessionId), { scope, role: 'watch', origin: 'http://localhost:3000', actorId: 'trusted', frameOrigin: `https://app${i}.example.com` })
    await expect(mintHostedComputerAccess(f.runtime, String(start.sessionId), { scope, role: 'watch', origin: 'http://localhost:3000', actorId: 'trusted', frameOrigin: 'https://app8.example.com' })).rejects.toMatchObject({ code: 'COMPUTER_FRAME_LIMIT' })
  })
})

describe('hosted workspace persistence', () => {
  const manifest = { version: 1, files: [{ path: 'reports/result.txt', base64: btoa('saved report') }] }
  it('saves per session inside end-user and alias scope, restores only that scope, and keeps old callbacks isolated', async () => {
    const f = fixture(); const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const saved = await saveHostedComputerCheckpoint(f.runtime, String(first.sessionId), manifest, 1)
    expect(saved).toMatchObject({ saved: true })
    const keys = await f.runtime.storage.list('storage/')
    expect(keys[0]).toBe(`storage/${scope.orgId}/user/${scope.workspaceId}/${scope.endUserId}/computer/${scope.workspaceIntegrationId}/${first.sessionId}/checkpoints/${await hashString(JSON.stringify(manifest))}.json`)
    const other = await executeHostedComputerAction(f.runtime, otherScope(5), 'start_session', {})
    expect(f.calls.find(call => call.operation === 'configure' && call.id === other.sessionId)?.body.restore).toBeUndefined()
    await executeHostedComputerAction(f.runtime, scope, 'end_session', { sessionId: first.sessionId })
    const second = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    expect(f.calls.find(call => call.operation === 'configure' && call.id === second.sessionId)?.body.restore).toEqual(manifest)
    expect(await saveHostedComputerCheckpoint(f.runtime, String(first.sessionId), manifest, 2)).toMatchObject({ saved: false, reason: 'session_stopped' })
    expect(await f.runtime.storage.list('storage/')).toEqual(keys)
  })

  it('retains the last saved checkpoint on storage quota or provider failure', async () => {
    const f = fixture(); const started = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    await saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), manifest, 1)
    const before = structuredClone(f.rows()[0].metadata)
    billing.storageAllowed = false
    await expect(saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), { version: 1, files: [] }, 2)).rejects.toMatchObject({ code: 'STORAGE_QUOTA_EXCEEDED' })
    expect(f.rows()[0].metadata).toEqual(before)
  })

  it('ignores old or duplicated checkpoint revisions without rolling back files and rejects conflicting replays', async () => {
    const f = fixture(); const started = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    await saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), manifest, 2)
    const committed = structuredClone(f.rows()[0].metadata)
    expect(await saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), { version: 1, files: [] }, 1)).toMatchObject({ saved: true, duplicate: true })
    expect(await saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), manifest, 2)).toMatchObject({ saved: true, duplicate: true })
    await expect(saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), { version: 1, files: [] }, 2)).rejects.toMatchObject({ code: 'CHECKPOINT_REVISION_CONFLICT' })
    expect(f.rows()[0].metadata).toEqual(committed)
    expect(await f.runtime.storage.list('storage/')).toEqual([committed.checkpointKey])
  })

  it.each(['/etc/passwd', '../secret', 'a/../b', 'a//b', 'a\\b', '.ssh/key', 'C:/secret', 'nul\0file'])('rejects non-workspace path %s', path => {
    expect(() => validateHostedManifest({ version: 1, files: [{ path, base64: '' }] })).toThrow()
  })
  it('rejects symlinks, duplicate/conflicting paths, malformed/noncanonical base64 and bounds files and bytes', () => {
    for (const files of [
      [{ path: 'a', base64: '', symlink: '/etc' }], [{ path: 'a', base64: '' }, { path: 'a', base64: '' }],
      [{ path: 'a', base64: '' }, { path: 'a/b', base64: '' }], [{ path: 'a', base64: 'AB==' }], [{ path: 'a', base64: '###' }],
      Array.from({ length: 257 }, (_, i) => ({ path: String(i), base64: '' })),
      [{ path: 'a', base64: btoa('x'.repeat(1024 * 1024 + 1)) }],
      Array.from({ length: 9 }, (_, i) => ({ path: String(i), base64: btoa('x'.repeat(1024 * 1024)) })),
    ]) expect(() => validateHostedManifest({ version: 1, files })).toThrow()
    expect(validateHostedManifest({ version: 1, files: [] })).toEqual({ version: 1, files: [] })
    expect(validateHostedManifest({ version: 1, files: [{ path: 'maximum.bin', base64: btoa('x'.repeat(1024 * 1024)) }] }).files).toHaveLength(1)
  })
})
