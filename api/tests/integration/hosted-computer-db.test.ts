import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTableColumns, getTableName, sql } from 'drizzle-orm'
import { computerSessions, endUsers, sandboxInstances, usageRecords, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { reserveCodeSandboxTime, settleCodeSandboxTime, withPrepaidCodeSandbox } from '@weavz/core/billing'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime } from '../helpers'
import { executeHostedComputerAction, saveHostedComputerCheckpoint, settleHostedComputerSession, type HostedScope } from '../../src/lib/computer-control/hosted-session-manager'

const quota = vi.hoisted(() => ({ seconds: 2000 }))
vi.mock('../../../packages/core/src/billing/plans', async original => ({ ...await original<any>(), getOrgPlan: vi.fn(async () => 'free'), getPlanLimits: vi.fn(() => ({ sandboxTotalSeconds: quota.seconds })) }))
vi.mock('../../../packages/core/src/billing/usage', async original => ({ ...await original<any>(), getActiveAddonQuotas: vi.fn(async () => ({ extraSandboxSeconds: 0 })) }))
vi.mock('@weavz/core/billing', async original => ({
  ...await original<any>(),
  getOrgPlan: vi.fn(async () => 'free'),
  getPlanLimits: vi.fn(() => ({ sandboxTotalSeconds: quota.seconds })),
  getActiveAddonQuotas: vi.fn(async () => ({ extraSandboxSeconds: 0 })),
  checkStorageQuota: vi.fn(async () => ({ allowed: true })),
}))

// An explicitly opted-in, disposable LOCAL database only. Never use the admin
// read-only database variable, dev tenant database, or a hosted connection URL.
const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('Hosted computer SQL tests require a local weavz_computer_fixture database')
const namespace = `computer_fixture_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null
const scope: HostedScope = { orgId: '11111111-1111-4111-8111-111111111111', workspaceId: '22222222-2222-4222-8222-222222222222', workspaceIntegrationId: '33333333-3333-4333-8333-333333333333', endUserId: '44444444-4444-4444-8444-444444444444' }
const scopes = [scope, { ...scope, workspaceIntegrationId: '55555555-5555-4555-8555-555555555555' }, { ...scope, workspaceIntegrationId: '66666666-6666-4666-8666-666666666666' }]

// Minimal fixture tables mirror the real ORM column names/types. There are no
// customer records, foreign databases or production migrations in this suite.
function tableDdl(table: any) {
  const columns = Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.getSQLType()
    const defaultValue = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()'
      : ['created_at', 'updated_at', 'last_active_at'].includes(column.name) ? ' default now()'
      : column.name === 'status' ? " default 'pending'"
      : column.name === 'handoff_state' ? " default 'agent'"
      : type === 'integer' ? ' default 0'
      : type === 'boolean' ? ' default false' : ''
    return `"${column.name}" ${type}${defaultValue}`
  })
  return `create table "${getTableName(table)}" (${columns.join(', ')})`
}

beforeAll(async () => {
  if (!admin || !db) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  for (const table of [computerSessions, endUsers, sandboxInstances, usageRecords, workspaceIntegrations, workspaces]) await db.execute(sql.raw(tableDdl(table)))
  await db.execute(sql.raw('create unique index usage_period_fixture on usage_records (org_id,period_start)'))
  await db.execute(sql.raw("create unique index live_scope_fixture on computer_sessions (org_id,workspace_id,coalesce(workspace_integration_id::text,''),coalesce(end_user_id::text,'')) where status in ('pending','active','paused')"))
  await db.insert(workspaces).values({ id: scope.workspaceId, orgId: scope.orgId, name: 'Computer fixture', slug: 'computer-fixture' })
  await db.insert(workspaceIntegrations).values(scopes.map((s, index) => ({ id: s.workspaceIntegrationId, workspaceId: s.workspaceId, integrationName: 'computer-control', alias: `computer_${index}`, connectionStrategy: 'per_user' as const })))
  await db.insert(endUsers).values({ id: scope.endUserId, orgId: scope.orgId, workspaceId: scope.workspaceId, externalId: 'fixture-user' })
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
})
beforeEach(async () => { quota.seconds = 2000; if (db) await db.execute(sql.raw('truncate computer_sessions, usage_records, sandbox_instances')) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function fixture() {
  const runtime = createMockRuntime(); runtime.db = db!
  Object.assign(runtime.config, { stripeSecretKey: 'local-fixture', computerControlWorkerSecret: 'local-worker-fixture', publicUrl: 'https://platform.example.com' })
  const configurations: any[] = []; const states = new Map<string, any>()
  runtime.config.computerControlWorkerBinding = { fetch: async request => {
    const parts = new URL(request.url).pathname.split('/'); const id = parts[2]; const operation = parts[4]
    if (operation === 'configure') { const body = await request.json(); configurations.push(body); states.set(id, { status: 'active' }); return Response.json(states.get(id)) }
    if (operation === 'state') return states.has(id) ? Response.json(states.get(id)) : Response.json({ error: 'Not configured' }, { status: 404 })
    if (operation === 'stop') return Response.json({ stoppedAt: Date.now() })
    return Response.json({ created: true })
  } }
  return { runtime, configurations }
}

describe.skipIf(!db)('hosted computer transactions in disposable PostgreSQL', () => {
  it('admits exactly two concurrent aliases and prepays their full durations', async () => {
    const f = fixture()
    const results = await Promise.allSettled(scopes.map(s => executeHostedComputerAction(f.runtime, s, 'start_session', {})))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'COMPUTER_CONCURRENCY_LIMIT' } })
    expect(await db!.select().from(computerSessions)).toHaveLength(2)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(1200)
    expect(f.configurations).toHaveLength(2)
  })

  it('conditionally rejects capacity overflow without provisioning', async () => {
    quota.seconds = 700; const f = fixture()
    await executeHostedComputerAction(f.runtime, scope, 'start_session', { durationSeconds: 400 })
    await expect(executeHostedComputerAction(f.runtime, scopes[1], 'start_session', { durationSeconds: 400 })).rejects.toMatchObject({ code: 'SANDBOX_QUOTA_EXCEEDED' })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(400)
    expect(f.configurations).toHaveLength(1)
  })

  it('rolls back usage when the session insert fails before provisioning', async () => {
    const f = fixture()
    await db!.execute(sql.raw("create function reject_session_fixture() returns trigger language plpgsql as $$ begin raise exception 'fixture insert rejected'; end $$"))
    await db!.execute(sql.raw('create trigger reject_session_fixture before insert on computer_sessions for each row execute function reject_session_fixture()'))
    try {
      await expect(executeHostedComputerAction(f.runtime, scope, 'start_session', {})).rejects.toMatchObject({ cause: { message: 'fixture insert rejected' } })
      expect(await db!.select().from(usageRecords)).toHaveLength(0)
      expect(await db!.select().from(computerSessions)).toHaveLength(0)
      expect(f.configurations).toHaveLength(0)
    } finally { await db!.execute(sql.raw('drop trigger reject_session_fixture on computer_sessions')); await db!.execute(sql.raw('drop function reject_session_fixture()')) }
  })

  it('settles concurrent duplicate stops once in the original monthly record', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 30, 23, 59, 50))
    const f = fixture(); const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const [row] = await db!.select().from(computerSessions)
    const reservedAt = (row.metadata as any).reservation.reservedAt
    vi.setSystemTime(new Date(2026, 11, 1, 0, 0, 20))
    await db!.insert(usageRecords).values({ orgId: scope.orgId, periodStart: new Date(2026, 11, 1), periodEnd: new Date(2027, 0, 1), sandboxSeconds: 200 })
    await Promise.all([1, 2, 3].map(() => settleHostedComputerSession(f.runtime, String(first.sessionId), reservedAt + 25_001)))
    const rows = await db!.select().from(usageRecords).orderBy(usageRecords.periodStart)
    expect(rows.map(record => record.sandboxSeconds)).toEqual([26, 200])
  })

  it('keeps the committed checkpoint unchanged when its metadata update fails', async () => {
    const f = fixture(); const first = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const old = { version: 1, files: [{ path: 'report.txt', base64: btoa('old') }] }
    await saveHostedComputerCheckpoint(f.runtime, String(first.sessionId), old, 1)
    const [before] = await db!.select().from(computerSessions); const key = (before.metadata as any).checkpointKey
    await db!.execute(sql.raw("create function reject_checkpoint_fixture() returns trigger language plpgsql as $$ begin raise exception 'fixture update rejected'; end $$"))
    await db!.execute(sql.raw('create trigger reject_checkpoint_fixture before update on computer_sessions for each row execute function reject_checkpoint_fixture()'))
    try {
      await expect(saveHostedComputerCheckpoint(f.runtime, String(first.sessionId), { version: 1, files: [{ path: 'report.txt', base64: btoa('new') }] }, 2)).rejects.toMatchObject({ cause: { message: 'fixture update rejected' } })
      expect((await db!.select().from(computerSessions))[0].metadata).toEqual(before.metadata)
      expect(JSON.parse(new TextDecoder().decode((await f.runtime.storage.get(key))!))).toEqual(old)
    } finally { await db!.execute(sql.raw('drop trigger reject_checkpoint_fixture on computer_sessions')); await db!.execute(sql.raw('drop function reject_checkpoint_fixture()')) }
  })

  it('keeps the latest checkpoint across delayed and duplicate callback transactions', async () => {
    const f = fixture(); const started = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
    const latest = { version: 1, files: [{ path: 'report.txt', base64: btoa('latest') }] }
    await saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), latest, 3)
    const [before] = await db!.select().from(computerSessions)
    await Promise.all([saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), { version: 1, files: [] }, 2), saveHostedComputerCheckpoint(f.runtime, String(started.sessionId), latest, 3)])
    expect((await db!.select().from(computerSessions))[0].metadata).toEqual(before.metadata)
    expect(JSON.parse(new TextDecoder().decode((await f.runtime.storage.get((before.metadata as any).checkpointKey))!))).toEqual(latest)
  })

  it('arbitrates hosted and ordinary code reservations against the same prepaid allowance', async () => {
    quota.seconds = 700; const f = fixture()
    const outcomes = await Promise.allSettled([
      executeHostedComputerAction(f.runtime, scope, 'start_session', { durationSeconds: 600 }),
      reserveCodeSandboxTime(f.runtime, scope, 300_000),
    ])
    expect(outcomes[1].status).toBe('fulfilled')
    const [usage] = await db!.select().from(usageRecords)
    expect(usage.sandboxSeconds).toBeLessThanOrEqual(700)
    const ledgers = await db!.select().from(sandboxInstances)
    expect(ledgers).toHaveLength(1)
    const codeSeconds = (ledgers[0].metadata as any).reservation.seconds
    expect(usage.sandboxSeconds).toBe(codeSeconds + (outcomes[0].status === 'fulfilled' ? 600 : 0))
    expect(codeSeconds).toBeGreaterThan(0)
  })

  it('clips code runtime to remaining prepaid time and refunds completed unused seconds', async () => {
    quota.seconds = 7; const f = fixture()
    const result = await withPrepaidCodeSandbox(f.runtime, scope, 300_000, async timeout => {
      expect(timeout).toBe(7000)
      expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(7)
      return { value: 'completed', completed: true, durationMs: 1500 }
    })
    expect(result).toBe('completed')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(2)
    expect((await db!.select().from(sandboxInstances))[0].metadata).toMatchObject({ reservation: { seconds: 7, consumedSeconds: 2 } })
  })

  it('fits an omitted default hosted duration inside the active parent code reservation', async () => {
    quota.seconds = 600; const f = fixture()
    const hosted = await withPrepaidCodeSandbox(f.runtime, scope, 300_000, async timeout => {
      expect(timeout).toBe(300_000)
      const value = await executeHostedComputerAction(f.runtime, scope, 'start_session', {})
      expect(value.durationSeconds).toBe(300)
      expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(600)
      const [computer] = await db!.select().from(computerSessions)
      expect(computer.expiresAt!.getTime() - (computer.metadata as any).reservation.reservedAt).toBe(300_000)
      return { value, completed: true, durationMs: 1500 }
    })
    expect(hosted.role).toBe('watch')
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(302)
  })

  it('retains the bounded full amount after an ambiguous worker error and cannot refund it twice', async () => {
    const f = fixture()
    await expect(withPrepaidCodeSandbox(f.runtime, scope, 300_000, async () => { throw new Error('worker response lost') })).rejects.toThrow('worker response lost')
    const [receipt] = await db!.select().from(sandboxInstances)
    expect(receipt.status).toBe('destroyed')
    expect(receipt.metadata).toMatchObject({ reservation: { consumedSeconds: 300, completionUncertain: true } })
    await settleCodeSandboxTime(f.runtime, receipt.id, scope.orgId, 0)
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(300)
  })

  it('settles ordinary code only once in its original month after rollover', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 30, 23, 59, 50))
    const f = fixture(); const receipt = await reserveCodeSandboxTime(f.runtime, scope, 300_000)
    vi.setSystemTime(new Date(2026, 11, 1, 0, 0, 20))
    await db!.insert(usageRecords).values({ orgId: scope.orgId, periodStart: new Date(2026, 11, 1), periodEnd: new Date(2027, 0, 1), sandboxSeconds: 200 })
    await Promise.all([1, 2, 3].map(() => settleCodeSandboxTime(f.runtime, receipt.id, scope.orgId, 2)))
    expect((await db!.select().from(usageRecords).orderBy(usageRecords.periodStart)).map(row => row.sandboxSeconds)).toEqual([2, 200])
  })

  it('closes abandoned code receipts after the hard deadline without inventing refunds or holding a permanent reservation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); const now = Date.now(); vi.setSystemTime(now)
    const f = fixture(); const first = await reserveCodeSandboxTime(f.runtime, scope, 10_000)
    vi.setSystemTime(now + 21_000)
    await reserveCodeSandboxTime(f.runtime, scope, 10_000)
    const rows = await db!.select().from(sandboxInstances)
    const abandoned = rows.find(row => row.id === first.id)!
    expect(abandoned.status).toBe('destroyed')
    expect(abandoned.metadata).toMatchObject({ reservation: { consumedSeconds: 10, completionUncertain: true } })
    expect((await db!.select().from(usageRecords))[0].sandboxSeconds).toBe(20)
  })
})
