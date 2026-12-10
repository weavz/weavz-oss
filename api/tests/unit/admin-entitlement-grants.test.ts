import { describe, expect, it, vi } from 'vitest'
import type { Auth } from '@weavz/core/auth'
import { activityLog, adminEntitlementGrants, organizations } from '@weavz/core/db'
import { createMockCache, createMockRuntime, createTestApp } from '../helpers'

const ADMIN_USER = {
  id: 'admin-user-1',
  name: 'Admin User',
  email: 'admin@example.com',
  image: null,
}

function createAuth(email = ADMIN_USER.email): Auth {
  return {
    api: {
      getSession: vi.fn(async () => ({
        session: { id: 'session-1' },
        user: { ...ADMIN_USER, email },
      })),
    },
  } as unknown as Auth
}

function createTrackedCache() {
  const cache = createMockCache() as ReturnType<typeof createMockCache> & { deleted: string[] }
  const deleteKey = cache.delete.bind(cache)
  cache.deleted = []
  cache.delete = async (key: string) => {
    cache.deleted.push(key)
    await deleteKey(key)
  }
  return cache
}

function createAdminGrantDb(params: {
  orgRows?: Array<{ id: string; name: string }>
  existingGrantRows?: Array<Record<string, any>>
} = {}) {
  const orgRows = params.orgRows ?? [{ id: 'org-1', name: 'Acme' }]
  const existingGrantRows = params.existingGrantRows ?? []
  const adminInsertValues: Record<string, any>[] = []
  const updateValues: Record<string, any>[] = []
  const activityValues: Record<string, any>[] = []
  let insertedGrant: Record<string, any> | null = null
  let updatedGrant: Record<string, any> | null = null

  const serializeGrantDetail = (grant: Record<string, any>) => ({
    ...grant,
    orgName: orgRows[0]?.name ?? 'Acme',
    grantedByEmail: ADMIN_USER.email,
    revokedByEmail: grant.revokedBy ? ADMIN_USER.email : null,
  })

  const chain = (resolveRows: () => unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.values = () => obj
    obj.set = () => obj
    obj.returning = () => Promise.resolve(resolveRows())
    obj.then = (resolve: any, reject: any) => Promise.resolve(resolveRows()).then(resolve, reject)
    return obj
  }

  const db = {
    adminInsertValues,
    updateValues,
    activityValues,
    select: () => {
      let selectedTable: unknown
      const obj = chain(() => {
        if (selectedTable === organizations) return orgRows
        if (selectedTable === adminEntitlementGrants) return existingGrantRows
        return []
      })
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      return obj
    },
    insert: (table: unknown) => {
      const obj = chain(() => {
        if (table === adminEntitlementGrants && insertedGrant) return [insertedGrant]
        return []
      })
      obj.values = (values: Record<string, any>) => {
        if (table === adminEntitlementGrants) {
          adminInsertValues.push(values)
          insertedGrant = {
            id: 'grant-1',
            ...values,
            plan: values.plan ?? null,
            addonId: values.addonId ?? null,
            revokedAt: null,
            revokedBy: null,
            createdAt: new Date(),
          }
        } else if (table === activityLog) {
          activityValues.push(values)
        }
        return obj
      }
      return obj
    },
    update: (table: unknown) => {
      const obj = chain(() => {
        if (table === adminEntitlementGrants && updatedGrant) return [updatedGrant]
        return []
      })
      obj.set = (values: Record<string, any>) => {
        updateValues.push(values)
        updatedGrant = {
          ...(existingGrantRows[0] ?? {}),
          ...values,
        }
        return obj
      }
      return obj
    },
    execute: vi.fn(async () => {
      const grant = updatedGrant ?? insertedGrant
      return grant ? [serializeGrantDetail(grant)] : []
    }),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

function createAdminApp(db: any, cache = createTrackedCache(), email = ADMIN_USER.email) {
  const runtime = createMockRuntime()
  runtime.db = db
  runtime.cache = cache
  runtime.config = {
    ...runtime.config,
    productAdminEmails: [ADMIN_USER.email],
  }
  return {
    app: createTestApp(runtime, { auth: createAuth(email) }),
    cache,
  }
}

function postJson(app: ReturnType<typeof createTestApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('admin entitlement grant routes', () => {
  it('rejects non-product-admin users', async () => {
    const db = createAdminGrantDb()
    const { app } = createAdminApp(db, createTrackedCache(), 'member@example.com')

    const res = await postJson(app, '/api/internal/admin/orgs/org-1/entitlement-grants', {
      type: 'plan',
      plan: 'team',
      months: 1,
    })
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.code).toBe('PRODUCT_ADMIN_REQUIRED')
    expect(db.adminInsertValues).toHaveLength(0)
  })

  it('rejects invalid grant payloads before writing', async () => {
    const db = createAdminGrantDb()
    const { app } = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/orgs/org-1/entitlement-grants', {
      type: 'plan',
      plan: 'team',
      months: 0,
    })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(db.adminInsertValues).toHaveLength(0)
  })

  it('creates a temporary plan grant and invalidates billing caches', async () => {
    const db = createAdminGrantDb()
    const cache = createTrackedCache()
    const { app } = createAdminApp(db, cache)

    const res = await postJson(app, '/api/internal/admin/orgs/org-1/entitlement-grants', {
      type: 'plan',
      plan: 'team',
      months: 1,
      reason: 'Pilot',
    })
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.grant).toMatchObject({
      id: 'grant-1',
      orgId: 'org-1',
      orgName: 'Acme',
      type: 'plan',
      plan: 'team',
      quantity: 1,
      reason: 'Pilot',
      grantedByEmail: ADMIN_USER.email,
    })
    expect(db.adminInsertValues[0]).toMatchObject({
      orgId: 'org-1',
      type: 'plan',
      plan: 'team',
      quantity: 1,
      reason: 'Pilot',
      grantedBy: ADMIN_USER.id,
    })
    expect(db.adminInsertValues[0].startsAt).toBeInstanceOf(Date)
    expect(db.adminInsertValues[0].expiresAt).toBeInstanceOf(Date)
    expect(db.adminInsertValues[0].expiresAt.getTime()).toBeGreaterThan(db.adminInsertValues[0].startsAt.getTime())
    expect(cache.deleted).toEqual(expect.arrayContaining(['plan:org-1', 'usage:org-1']))
    expect(db.activityValues[0]).toMatchObject({
      orgId: 'org-1',
      type: 'admin.entitlement_granted',
      resourceId: 'grant-1',
      userId: ADMIN_USER.id,
    })
  })

  it('creates a temporary add-on grant with quantity', async () => {
    const db = createAdminGrantDb()
    const { app } = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/orgs/org-1/entitlement-grants', {
      type: 'addon',
      addonId: 'extra_actions_100k',
      quantity: 2,
      months: 3,
      reason: 'Migration credit',
    })
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.grant).toMatchObject({
      id: 'grant-1',
      type: 'addon',
      addonId: 'extra_actions_100k',
      quantity: 2,
      reason: 'Migration credit',
    })
    expect(db.adminInsertValues[0]).toMatchObject({
      orgId: 'org-1',
      type: 'addon',
      addonId: 'extra_actions_100k',
      quantity: 2,
      reason: 'Migration credit',
      grantedBy: ADMIN_USER.id,
    })
    expect(db.adminInsertValues[0].plan).toBeUndefined()
  })

  it('returns 404 when creating a grant for an unknown org', async () => {
    const db = createAdminGrantDb({ orgRows: [] })
    const { app } = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/orgs/missing-org/entitlement-grants', {
      type: 'plan',
      plan: 'team',
      months: 1,
    })
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.code).toBe('NOT_FOUND')
    expect(db.adminInsertValues).toHaveLength(0)
  })

  it('revokes an active grant and invalidates billing caches', async () => {
    const expiresAt = new Date(Date.now() + 86_400_000)
    const db = createAdminGrantDb({
      existingGrantRows: [{
        id: 'grant-1',
        orgId: 'org-1',
        type: 'addon',
        plan: null,
        addonId: 'extra_actions_100k',
        quantity: 2,
        expiresAt,
        revokedAt: null,
      }],
    })
    const cache = createTrackedCache()
    const { app } = createAdminApp(db, cache)

    const res = await postJson(app, '/api/internal/admin/entitlement-grants/grant-1/revoke', {})
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.grant).toMatchObject({
      id: 'grant-1',
      orgId: 'org-1',
      type: 'addon',
      addonId: 'extra_actions_100k',
      revokedBy: ADMIN_USER.id,
      revokedByEmail: ADMIN_USER.email,
    })
    expect(db.updateValues[0].revokedAt).toBeInstanceOf(Date)
    expect(db.updateValues[0].revokedBy).toBe(ADMIN_USER.id)
    expect(cache.deleted).toEqual(expect.arrayContaining(['plan:org-1', 'usage:org-1']))
    expect(db.activityValues[0]).toMatchObject({
      orgId: 'org-1',
      type: 'admin.entitlement_revoked',
      resourceId: 'grant-1',
      userId: ADMIN_USER.id,
    })
  })

  it('returns 404 when revoking an unknown grant', async () => {
    const db = createAdminGrantDb({ existingGrantRows: [] })
    const { app } = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/entitlement-grants/missing-grant/revoke', {})
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.code).toBe('NOT_FOUND')
    expect(db.updateValues).toHaveLength(0)
  })

  it('does not revoke an already revoked grant', async () => {
    const db = createAdminGrantDb({
      existingGrantRows: [{
        id: 'grant-1',
        orgId: 'org-1',
        type: 'plan',
        plan: 'team',
        quantity: 1,
        expiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: new Date(),
      }],
    })
    const { app } = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/entitlement-grants/grant-1/revoke', {})
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('ALREADY_REVOKED')
    expect(db.updateValues).toHaveLength(0)
  })
})
