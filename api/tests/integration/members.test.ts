import { describe, it, expect } from 'vitest'
import {
  createMockRuntime,
  createTestApp,
  createMockAuthSession,
  createMockScheduler,
  VALID_ORG,
} from '../helpers'
import { disableTrigger } from '../../src/lib/triggers/trigger-source'

const AUTH_HEADERS = {
  'Content-Type': 'application/json',
}

const ACTIVE_ORG_RESULT = [{ activeOrganizationId: VALID_ORG }]

function createSessionTestApp(runtime = createMockRuntime({ selectResult: ACTIVE_ORG_RESULT }), userId = 'test-user') {
  return createTestApp(runtime, { auth: createMockAuthSession(userId) })
}

function createSequentialSelectMockDb(selectResults: unknown[][]) {
  let selectCallCount = 0

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.innerJoin = () => obj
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
    select: () => {
      const idx = selectCallCount++
      return chain(selectResults[idx] || [])
    },
    insert: () => chain([]),
    delete: () => chain([]),
    update: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

// ─── PATCH /api/v1/members/:id — Role Validation (Route Level) ─────────────

describe('PATCH /api/v1/members/:id role validation', () => {
  it('rejects invalid role string via the actual Hono route', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/member-123', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'superadmin' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects empty body via the actual Hono route', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/member-123', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('accepts valid role "admin" via the actual Hono route', async () => {
    // Mock DB returns empty for update (member not found) — but no 400 validation error
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/member-123', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'admin' }),
    })
    // Will return 404 (mock DB returns no rows) but NOT 400
    expect(res.status).not.toBe(400)
  })

  it('rejects role "root" (not in enum)', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/member-123', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'root' }),
    })
    expect(res.status).toBe(400)
  })
})

// ─── Member Management Security ────────────────────────────────────────────

describe('member management security', () => {
  it('blocks admins from changing owner access', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([
      ACTIVE_ORG_RESULT,
      [{ role: 'admin' }],
      [{ id: 'owner-member', userId: 'owner-user', role: 'owner' }],
    ])

    const testApp = createSessionTestApp(runtime, 'admin-user')
    const res = await testApp.request('/api/v1/members/owner-member', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'member' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('FORBIDDEN')
  })

  it('blocks demoting the last owner', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([
      ACTIVE_ORG_RESULT,
      [{ role: 'owner' }],
      [{ id: 'owner-member', userId: 'owner-user', role: 'owner' }],
      [{ id: 'owner-member', role: 'owner' }],
    ])

    const testApp = createSessionTestApp(runtime, 'actor-owner')
    const res = await testApp.request('/api/v1/members/owner-member', {
      method: 'PATCH',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'admin' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('LAST_OWNER')
  })

  it('blocks deleting your own member access', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([
      ACTIVE_ORG_RESULT,
      [{ role: 'admin' }],
      [{ id: 'admin-member', userId: 'admin-user', role: 'admin' }],
    ])

    const testApp = createSessionTestApp(runtime, 'admin-user')
    const res = await testApp.request('/api/v1/members/admin-member', {
      method: 'DELETE',
      headers: AUTH_HEADERS,
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('FORBIDDEN')
  })

  it('blocks admins from revoking owner invitations', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([
      ACTIVE_ORG_RESULT,
      [{ role: 'admin' }],
      [{ role: 'owner' }],
    ])

    const testApp = createSessionTestApp(runtime, 'admin-user')
    const res = await testApp.request('/api/v1/members/invitations/inv-owner', {
      method: 'DELETE',
      headers: AUTH_HEADERS,
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('FORBIDDEN')
  })
})

// ─── POST /api/v1/members/invite — Validation (Route Level) ────────────────

describe('POST /api/v1/members/invite validation', () => {
  it('rejects missing email via the actual Hono route', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/invite', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ role: 'member' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects invalid email format via the actual Hono route', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/invite', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ email: 'not-valid' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects invalid role via the actual Hono route', async () => {
    const testApp = createSessionTestApp()
    const res = await testApp.request('/api/v1/members/invite', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ email: 'test@example.com', role: 'god' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('accepts valid invite with role "member"', async () => {
    const testApp = createSessionTestApp(createMockRuntime({
      selectResult: ACTIVE_ORG_RESULT,
      insertResult: [{
        id: 'inv-1',
        email: 'test@example.com',
        organizationId: VALID_ORG,
        role: 'member',
        status: 'pending',
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
      }],
    }))
    const res = await testApp.request('/api/v1/members/invite', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ email: 'test@example.com', role: 'member' }),
    })
    // Should succeed (201) or fail for non-validation reasons, NOT 400
    expect(res.status).not.toBe(400)
  })
})

// ─── POST /api/v1/members/invitations/:id/accept — IDOR Prevention ────────

describe('POST /api/v1/members/invitations/:id/accept — IDOR prevention', () => {
  it('blocks accept when user email does not match invitation email', async () => {
    const invitation = {
      id: 'inv-1',
      email: 'alice@example.com',
      organizationId: VALID_ORG,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      createdAt: new Date(),
      inviterId: 'inviter-1',
    }
    const user = { email: 'bob@example.com' }

    const runtime = createMockRuntime()
    // Override DB with sequential results: invitation found, then user with different email
    runtime.db = createSequentialSelectMockDb([ACTIVE_ORG_RESULT, [invitation], [user]])

    const testApp = createSessionTestApp(runtime, 'user-bob')
    const res = await testApp.request('/api/v1/members/invitations/inv-1/accept', {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('FORBIDDEN')
    expect(json.error).toContain('not for your email')
  })

  it('allows accept when user email matches invitation email', async () => {
    const invitation = {
      id: 'inv-1',
      email: 'alice@example.com',
      organizationId: VALID_ORG,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      createdAt: new Date(),
      inviterId: 'inviter-1',
    }
    const user = { email: 'alice@example.com' }
    const member = {
      id: 'member-1',
      organizationId: VALID_ORG,
      userId: 'user-alice',
      role: 'member',
      createdAt: new Date(),
    }

    const runtime = createMockRuntime()
    // select invitation → select user → then insert returns member
    runtime.db = createSequentialSelectMockDb([ACTIVE_ORG_RESULT, [invitation], [user]])
    // Override insert to return the member
    const origInsert = runtime.db.insert
    runtime.db.insert = () => {
      const obj: Record<string, any> = {}
      obj.values = () => obj
      obj.returning = () => Promise.resolve([member])
      return obj
    }

    const testApp = createSessionTestApp(runtime, 'user-alice')
    const res = await testApp.request('/api/v1/members/invitations/inv-1/accept', {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.member).toBeDefined()
    expect(json.member.id).toBe('member-1')
  })

  it('allows accept with case-insensitive email match', async () => {
    const invitation = {
      id: 'inv-1',
      email: 'Alice@Example.COM',
      organizationId: VALID_ORG,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      createdAt: new Date(),
      inviterId: 'inviter-1',
    }
    const user = { email: 'alice@example.com' }
    const member = {
      id: 'member-1',
      organizationId: VALID_ORG,
      userId: 'user-alice',
      role: 'member',
      createdAt: new Date(),
    }

    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([ACTIVE_ORG_RESULT, [invitation], [user]])
    runtime.db.insert = () => {
      const obj: Record<string, any> = {}
      obj.values = () => obj
      obj.returning = () => Promise.resolve([member])
      return obj
    }

    const testApp = createSessionTestApp(runtime, 'user-alice')
    const res = await testApp.request('/api/v1/members/invitations/inv-1/accept', {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    expect(res.status).toBe(200)
  })

  it('returns 404 for expired invitation', async () => {
    const expiredInvitation = {
      id: 'inv-1',
      email: 'alice@example.com',
      organizationId: VALID_ORG,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() - 1000), // expired
      createdAt: new Date(),
      inviterId: 'inviter-1',
    }

    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([ACTIVE_ORG_RESULT, [expiredInvitation]])

    const testApp = createSessionTestApp(runtime, 'user-alice')
    const res = await testApp.request('/api/v1/members/invitations/inv-1/accept', {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('EXPIRED')
  })

  it('returns 404 when invitation does not exist', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequentialSelectMockDb([ACTIVE_ORG_RESULT, []])

    const testApp = createSessionTestApp(runtime, 'user-alice')
    const res = await testApp.request('/api/v1/members/invitations/nonexistent/accept', {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })
})

// ─── disableTrigger — Scheduler Cleanup ────────────────────────────────────

describe('disableTrigger scheduler cleanup', () => {
  it('calls scheduler.removeRepeatingJob for polling job on disable', async () => {
    const scheduler = createMockScheduler()
    // Pre-populate a scheduler job
    scheduler.jobs.set('polling:trigger-1', { jobId: 'polling:trigger-1' })

    const triggerSource = {
      id: 'trigger-1',
      orgId: VALID_ORG,
      triggerType: 'POLLING',
      integrationName: 'test',
      triggerName: 'test_trigger',
      schedulerJobId: 'polling:trigger-1',
      renewalJobId: null,
      webhookPath: null,
      schedule: null,
      renewalCron: null,
      pollingIntervalMinutes: 5,
      lastPolledAt: null,
      simulate: false,
      callbackUrl: 'https://example.com/cb',
      callbackHeaders: null,
      callbackMetadata: null,
      connectionResolve: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    const runtime = createMockRuntime({ selectResult: [triggerSource] })
    runtime.scheduler = scheduler

    await disableTrigger(runtime.db, runtime, 'trigger-1')

    // Scheduler job should have been removed
    expect(scheduler.jobs.has('polling:trigger-1')).toBe(false)
  })

  it('calls scheduler.removeRepeatingJob for both polling and renewal jobs', async () => {
    const scheduler = createMockScheduler()
    scheduler.jobs.set('polling:trigger-2', { jobId: 'polling:trigger-2' })
    scheduler.jobs.set('renewal:trigger-2', { jobId: 'renewal:trigger-2' })

    const triggerSource = {
      id: 'trigger-2',
      orgId: VALID_ORG,
      triggerType: 'WEBHOOK',
      integrationName: 'github',
      triggerName: 'new_push',
      schedulerJobId: 'polling:trigger-2',
      renewalJobId: 'renewal:trigger-2',
      webhookPath: null,
      schedule: null,
      renewalCron: '0 * * * *',
      pollingIntervalMinutes: null,
      lastPolledAt: null,
      simulate: false,
      callbackUrl: 'https://example.com/cb',
      callbackHeaders: null,
      callbackMetadata: null,
      connectionResolve: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    const runtime = createMockRuntime({ selectResult: [triggerSource] })
    runtime.scheduler = scheduler

    await disableTrigger(runtime.db, runtime, 'trigger-2')

    expect(scheduler.jobs.has('polling:trigger-2')).toBe(false)
    expect(scheduler.jobs.has('renewal:trigger-2')).toBe(false)
  })

  it('does not crash when no scheduler jobs exist', async () => {
    const scheduler = createMockScheduler()

    const triggerSource = {
      id: 'trigger-3',
      orgId: VALID_ORG,
      triggerType: 'WEBHOOK',
      integrationName: 'slack',
      triggerName: 'new_message',
      schedulerJobId: null,
      renewalJobId: null,
      webhookPath: 'abc/def',
      schedule: null,
      renewalCron: null,
      pollingIntervalMinutes: null,
      lastPolledAt: null,
      simulate: false,
      callbackUrl: 'https://example.com/cb',
      callbackHeaders: null,
      callbackMetadata: null,
      connectionResolve: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    const runtime = createMockRuntime({ selectResult: [triggerSource] })
    runtime.scheduler = scheduler

    // Should not throw
    await disableTrigger(runtime.db, runtime, 'trigger-3')
    expect(scheduler.jobs.size).toBe(0)
  })
})
