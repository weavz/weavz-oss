import { describe, expect, it, vi } from 'vitest'
import type { Auth } from '@weavz/core/auth'
import { activityLog, adminEntitlementGrants, organizations, subscriptions, voucherCodes, voucherRedemptions } from '@weavz/core/db'
import { hashVoucherCode, normalizeVoucherCode, redeemVoucherCode, voucherCodePrefix, VoucherError } from '@weavz/core/billing'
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

function chain(resolveRows: () => unknown[]) {
  const obj: Record<string, any> = {}
  obj.from = () => obj
  obj.where = () => obj
  obj.limit = () => obj
  obj.orderBy = () => obj
  obj.values = () => obj
  obj.set = () => obj
  obj.onConflictDoNothing = () => obj
  obj.returning = () => Promise.resolve(resolveRows())
  obj.then = (resolve: any, reject: any) => Promise.resolve(resolveRows()).then(resolve, reject)
  return obj
}

function createAdminVoucherDb() {
  const voucherInsertValues: Record<string, any>[] = []
  const updateValues: Record<string, any>[] = []
  const activityValues: Record<string, any>[] = []
  let insertedVoucher: Record<string, any> | null = null
  let updatedVoucher: Record<string, any> | null = null
  const existingVoucher = {
    id: '550e8400-e29b-41d4-a716-446655440111',
    codePrefix: '6-char code',
    name: 'Product Hunt',
    redemptionMode: 'generic',
    type: 'plan',
    plan: 'pro',
    addonId: null,
    quantity: 1,
    durationMonths: 1,
    validFrom: new Date(),
    validUntil: null,
    maxRedemptions: null,
    redemptionCount: 0,
    targetOrgId: null,
    reason: 'Launch',
    createdBy: ADMIN_USER.id,
    revokedAt: null,
    revokedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }

  const db = {
    voucherInsertValues,
    updateValues,
    activityValues,
    select: () => {
      let selectedTable: unknown
      const obj = chain(() => {
        if (selectedTable === organizations) return [{ id: 'org-1' }]
        if (selectedTable === voucherCodes) return [updatedVoucher ?? existingVoucher]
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
        if (table === voucherCodes && insertedVoucher) return [insertedVoucher]
        return []
      })
      obj.values = (values: Record<string, any>) => {
        if (table === voucherCodes) {
          voucherInsertValues.push(values)
          insertedVoucher = {
            id: '550e8400-e29b-41d4-a716-446655440222',
            ...values,
            revokedAt: null,
            revokedBy: null,
            redemptionCount: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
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
        if (table === voucherCodes && updatedVoucher) return [updatedVoucher]
        return []
      })
      obj.set = (values: Record<string, any>) => {
        updateValues.push(values)
        updatedVoucher = {
          ...existingVoucher,
          ...values,
        }
        return obj
      }
      return obj
    },
    execute: vi.fn(async () => [updatedVoucher ?? insertedVoucher ?? existingVoucher]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

function createAdminApp(db: any, email = ADMIN_USER.email) {
  const runtime = createMockRuntime()
  runtime.db = db
  runtime.config = {
    ...runtime.config,
    productAdminEmails: [ADMIN_USER.email],
  }
  return createTestApp(runtime, { auth: createAuth(email) })
}

function createRedeemDb() {
  const now = new Date()
  const inserts: Record<string, any[]> = {
    voucherRedemptions: [],
    adminEntitlementGrants: [],
  }
  const voucher = {
    id: '550e8400-e29b-41d4-a716-446655440333',
    codeHash: 'hash',
    codePrefix: '6-char code',
    name: 'Product Hunt',
    redemptionMode: 'generic',
    type: 'plan',
    plan: 'pro',
    addonId: null,
    quantity: 1,
    durationMonths: 1,
    validFrom: now,
    validUntil: null,
    maxRedemptions: null,
    redemptionCount: 1,
    targetOrgId: null,
    reason: 'Launch',
    createdBy: ADMIN_USER.id,
    revokedAt: null,
    revokedBy: null,
    createdAt: now,
    updatedAt: now,
  }
  const redemption = {
    id: '550e8400-e29b-41d4-a716-446655440444',
    voucherId: voucher.id,
    orgId: 'org-1',
    redeemedBy: 'user-1',
    grantId: null,
    redeemedAt: now,
  }
  const grant = {
    id: '550e8400-e29b-41d4-a716-446655440555',
    orgId: 'org-1',
    type: 'plan',
    plan: 'pro',
    addonId: null,
    quantity: 1,
    startsAt: now,
    expiresAt: new Date(now.getTime() + 2_678_400_000),
    reason: 'Launch',
    grantedBy: ADMIN_USER.id,
    revokedAt: null,
    revokedBy: null,
    createdAt: now,
  }

  const db = {
    inserts,
    select: () => {
      let selectedTable: unknown
      const obj = chain(() => {
        if (selectedTable === subscriptions) return []
        if (selectedTable === adminEntitlementGrants) return []
        if (selectedTable === voucherCodes) return [voucher]
        return []
      })
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      return obj
    },
    update: (table: unknown) => {
      const obj = chain(() => {
        if (table === voucherCodes) return [voucher]
        return []
      })
      obj.set = () => obj
      return obj
    },
    insert: (table: unknown) => {
      const obj = chain(() => {
        if (table === voucherRedemptions) return [redemption]
        if (table === adminEntitlementGrants) return [grant]
        return []
      })
      obj.values = (values: Record<string, any>) => {
        if (table === voucherRedemptions) inserts.voucherRedemptions.push(values)
        if (table === adminEntitlementGrants) inserts.adminEntitlementGrants.push(values)
        return obj
      }
      return obj
    },
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any
  return db
}

function postJson(app: ReturnType<typeof createTestApp>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('voucher helpers', () => {
  it('normalizes codes and hashes them without storing the raw code', async () => {
    expect(normalizeVoucherCode(' ph-2026 ')).toBe('PH-2026')
    await expect(hashVoucherCode('ph-2026')).resolves.toBe(await hashVoucherCode(' PH-2026 '))
  })

  it('never uses the full voucher code as the persisted display hint', () => {
    expect(voucherCodePrefix('PH1')).toBe('3-char code')
    expect(voucherCodePrefix('PH2026')).toBe('6-char code')
    expect(voucherCodePrefix('PRODUCTHUNT')).toBe('11-char code')
    expect(voucherCodePrefix('PROMO-PRODUCTHUNT2026')).toBe('PROMO-PR...26')
  })
})

describe('admin voucher routes', () => {
  it('rejects non-product-admin voucher creation', async () => {
    const db = createAdminVoucherDb()
    const app = createAdminApp(db, 'member@example.com')

    const res = await postJson(app, '/api/internal/admin/vouchers', {
      type: 'plan',
      name: 'Product Hunt',
      code: 'PH2026',
      redemptionMode: 'generic',
      plan: 'pro',
      durationMonths: 1,
    })
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.code).toBe('PRODUCT_ADMIN_REQUIRED')
    expect(db.voucherInsertValues).toHaveLength(0)
  })

  it('creates a generic plan voucher with a hashed code', async () => {
    const db = createAdminVoucherDb()
    const app = createAdminApp(db)

    const res = await postJson(app, '/api/internal/admin/vouchers', {
      type: 'plan',
      name: 'Product Hunt',
      code: 'ph2026',
      redemptionMode: 'generic',
      plan: 'pro',
      durationMonths: 1,
      reason: 'Launch',
    })
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.code).toBe('PH2026')
    expect(db.voucherInsertValues[0]).toMatchObject({
      codePrefix: '6-char code',
      name: 'Product Hunt',
      redemptionMode: 'generic',
      type: 'plan',
      plan: 'pro',
      quantity: 1,
      durationMonths: 1,
      maxRedemptions: null,
      reason: 'Launch',
      createdBy: ADMIN_USER.id,
    })
    expect(db.voucherInsertValues[0].codeHash).not.toContain('PH2026')
  })
})

describe('voucher redemption', () => {
  it('creates an entitlement grant and invalidates billing caches', async () => {
    const db = createRedeemDb()
    const cache = createTrackedCache()

    const result = await redeemVoucherCode({
      db,
      cache,
      orgId: 'org-1',
      userId: 'user-1',
      code: 'PH2026',
    })

    expect(result.voucher.name).toBe('Product Hunt')
    expect(db.inserts.voucherRedemptions[0]).toMatchObject({
      voucherId: '550e8400-e29b-41d4-a716-446655440333',
      orgId: 'org-1',
      redeemedBy: 'user-1',
    })
    expect(db.inserts.adminEntitlementGrants[0]).toMatchObject({
      orgId: 'org-1',
      type: 'plan',
      plan: 'pro',
      quantity: 1,
      grantedBy: ADMIN_USER.id,
    })
    expect(cache.deleted).toEqual(expect.arrayContaining(['plan:org-1', 'usage:org-1']))
  })

  it('rejects malformed voucher codes before writing', async () => {
    const db = createRedeemDb()
    const cache = createTrackedCache()

    await expect(redeemVoucherCode({
      db,
      cache,
      orgId: 'org-1',
      userId: 'user-1',
      code: '!bad',
    })).rejects.toBeInstanceOf(VoucherError)
    expect(db.inserts.adminEntitlementGrants).toHaveLength(0)
  })
})
