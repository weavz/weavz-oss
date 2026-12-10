import { describe, expect, it, vi } from 'vitest'
import { activityLog, adminEntitlementGrants, connections, mcpServers, members, organizations, subscriptions, workspaces } from '@weavz/core/db'
import { processSelfServeTrials } from '@weavz/core/billing'
import { createMockCache } from '../helpers'

function chain(resolveRows: (table: unknown) => unknown[], hooks: {
  onValues?: (table: unknown, values: Record<string, unknown>) => void
  onSet?: (table: unknown, values: Record<string, unknown>) => void
} = {}) {
  let selectedTable: unknown
  const obj: Record<string, any> = {}
  obj.from = (table: unknown) => {
    selectedTable = table
    return obj
  }
  obj.where = () => obj
  obj.limit = () => obj
  obj.orderBy = () => obj
  obj.innerJoin = () => obj
  obj.values = (values: Record<string, unknown>) => {
    hooks.onValues?.(selectedTable, values)
    return obj
  }
  obj.set = (values: Record<string, unknown>) => {
    hooks.onSet?.(selectedTable, values)
    return obj
  }
  obj.returning = () => Promise.resolve(resolveRows(selectedTable))
  obj.then = (resolve: any, reject: any) => Promise.resolve(resolveRows(selectedTable)).then(resolve, reject)
  return obj
}

function createTrialSweepDb(grant: Record<string, unknown>) {
  let entitlementSelects = 0
  const inserts: Array<{ table: unknown; values: Record<string, unknown> }> = []
  const updates: Array<{ table: unknown; values: Record<string, unknown> }> = []
  const transactionCalls: string[] = []

  const rowsFor = (table: unknown): unknown[] => {
    if (table === adminEntitlementGrants) {
      entitlementSelects += 1
      if (entitlementSelects === 1) return []
      if (entitlementSelects === 2) return [grant]
      return []
    }
    if (table === activityLog) return []
    if (table === subscriptions) return []
    if (table === organizations) return []
    if (table === members) return []
    if (table === workspaces || table === connections || table === mcpServers) return []
    return []
  }

  const db = {
    inserts,
    updates,
    transactionCalls,
    select: () => chain(rowsFor),
    insert: (table: unknown) => chain(
      rowsFor,
      { onValues: (_selectedTable, values) => inserts.push({ table, values }) },
    ),
    update: (table: unknown) => chain(
      rowsFor,
      { onSet: (_selectedTable, values) => updates.push({ table, values }) },
    ),
    execute: vi.fn(async () => []),
    transaction: async (callback: (tx: any) => Promise<unknown>) => {
      transactionCalls.push('suspend')
      return callback(db)
    },
  } as any

  return db
}

describe('self-serve billing trials', () => {
  it('retries expiry side effects for a previously revoked trial without an expired marker', async () => {
    const expiresAt = new Date(Date.now() - 60_000)
    const grant = {
      id: '550e8400-e29b-41d4-a716-446655440777',
      orgId: 'org-1',
      type: 'plan',
      plan: 'team',
      startsAt: new Date(expiresAt.getTime() - 7 * 24 * 60 * 60 * 1000),
      expiresAt,
      revokedAt: new Date(expiresAt.getTime() + 1_000),
      reason: 'self_serve_plan_trial',
      grantedBy: 'user-1',
      quantity: 1,
      addonId: null,
      createdAt: expiresAt,
    }
    const db = createTrialSweepDb(grant)
    const cache = createMockCache()
    const deletedKeys: string[] = []
    const deleteKey = cache.delete.bind(cache)
    cache.delete = async (key: string) => {
      deletedKeys.push(key)
      await deleteKey(key)
    }
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const result = await processSelfServeTrials({
        db,
        cache,
        config: {},
      } as any)

      expect(result).toEqual({ reminded: 0, expired: 1 })
      expect(db.updates).toEqual([])
      expect(deletedKeys).toContain('plan:org-1')
      expect(db.transactionCalls).toEqual(['suspend'])
      expect(db.inserts).toContainEqual({
        table: activityLog,
        values: expect.objectContaining({
          orgId: 'org-1',
          type: 'billing.trial.expired',
          resourceId: grant.id,
          status: 'success',
        }),
      })
    } finally {
      consoleWarn.mockRestore()
      consoleLog.mockRestore()
    }
  })
})
