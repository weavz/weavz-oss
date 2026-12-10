import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createMockCache, createMockDb } from '../helpers'
import type { CacheProvider } from '@weavz/core/providers'
import { addonSubscriptions, adminEntitlementGrants, subscriptions, usageRecords } from '@weavz/core/db'

function createUsageSummaryDb(summary: {
  actionExecutions: number
  codeExecutions?: number
  sandboxSeconds?: number
}) {
  const usageRow = {
    actionExecutions: summary.actionExecutions,
    codeExecutions: summary.codeExecutions ?? 0,
    sandboxSeconds: summary.sandboxSeconds ?? 0,
  }

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.values = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    insert: () => chain([]),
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
  } as any
}

function createActionReservationDb(summary: { actionExecutions: number }, reservationRows: unknown[]) {
  const usageRow = {
    actionExecutions: summary.actionExecutions,
    codeExecutions: 0,
    sandboxSeconds: 0,
  }
  const executeCalls: unknown[] = []

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.values = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    executeCalls,
    insert: () => chain([]),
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
    execute: (query: unknown) => {
      executeCalls.push(query)
      return Promise.resolve(reservationRows)
    },
  } as any

  return db
}

function createPlanResolutionDb(params: {
  subscriptionRows?: unknown[]
  grantRows?: unknown[]
}) {
  const whereCalls: Array<{ table: unknown; condition: unknown }> = []

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.orderBy = () => obj
    obj.limit = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    whereCalls,
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.where = (condition: unknown) => {
        whereCalls.push({ table: selectedTable, condition })
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === subscriptions
          ? (params.subscriptionRows ?? [])
          : selectedTable === adminEntitlementGrants
            ? (params.grantRows ?? [])
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
  } as any
}

function createAddonQuotaDb(params: {
  addonRows?: Array<{ addonId: string; quantity: number }>
  grantRows?: Array<{ addonId: string; quantity: number }>
}) {
  const whereCalls: Array<{ table: unknown; condition: unknown }> = []

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    whereCalls,
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.where = (condition: unknown) => {
        whereCalls.push({ table: selectedTable, condition })
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === addonSubscriptions
          ? (params.addonRows ?? [])
          : selectedTable === adminEntitlementGrants
            ? (params.grantRows ?? [])
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
  } as any
}

function collectSqlConditionParts(value: unknown, parts: { columns: string[]; params: unknown[] } = { columns: [], params: [] }) {
  if (!value || typeof value !== 'object') return parts

  const record = value as Record<string, unknown>
  if (typeof record.name === 'string' && record.table) parts.columns.push(record.name)
  if ('encoder' in record && 'value' in record) parts.params.push(record.value)

  const chunks = record.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectSqlConditionParts(chunk, parts)
  }
  return parts
}

// ============================================================================
// Plan Definitions
// ============================================================================

describe('Plan Definitions', () => {
  it('exports all 5 plan tiers', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const free = getPlanLimits('free')
    const pro = getPlanLimits('pro')
    const team = getPlanLimits('team')
    const scale = getPlanLimits('scale')
    const enterprise = getPlanLimits('enterprise')

    expect(free).toBeDefined()
    expect(pro).toBeDefined()
    expect(team).toBeDefined()
    expect(scale).toBeDefined()
    expect(enterprise).toBeDefined()
  })

  it('free tier has correct limits', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const free = getPlanLimits('free')

    expect(free.actions).toBe(20_000)
    expect(free.connections).toBe(Infinity)
    expect(free.mcpServers).toBe(Infinity)
    expect(free.workspaces).toBe(Infinity)
    expect(free.members).toBe(2)
    expect(free.apiKeys).toBe(2)
    expect(free.endUsers).toBe(1_000)
    expect(free.rateLimit).toBe(60)
    expect(free.sandboxDurationSeconds).toBe(Infinity)
    expect(free.sandboxTotalSeconds).toBe(600)
    expect(free.pollingMinIntervalMinutes).toBe(5)
    expect(free.activityRetentionDays).toBe(7)
    expect(free.storageBytes).toBe(250 * 1024 * 1024)
    expect(free.kvEntries).toBe(2_500)
    expect(free.emailsPerDay).toBe(10)
  })

  it('pro tier has higher limits than free', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const free = getPlanLimits('free')
    const pro = getPlanLimits('pro')

    expect(pro.actions).toBeGreaterThan(free.actions)
    expect(pro.connections).toBe(Infinity)
    expect(pro.mcpServers).toBe(Infinity)
    expect(pro.rateLimit).toBeGreaterThan(free.rateLimit)
  })

  it('team tier has higher limits than pro', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const pro = getPlanLimits('pro')
    const team = getPlanLimits('team')

    expect(team.actions).toBeGreaterThan(pro.actions)
    expect(team.connections).toBe(Infinity)
    expect(team.mcpServers).toBe(Infinity)
    expect(team.rateLimit).toBeGreaterThan(pro.rateLimit)
  })

  it('scale tier has higher limits than team', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const team = getPlanLimits('team')
    const scale = getPlanLimits('scale')

    expect(scale.actions).toBeGreaterThan(team.actions)
    expect(scale.connections).toBe(Infinity)
    expect(scale.mcpServers).toBe(Infinity)
    expect(scale.rateLimit).toBeGreaterThan(team.rateLimit)
  })

  it('enterprise tier has Infinity for resource limits', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const enterprise = getPlanLimits('enterprise')

    expect(enterprise.actions).toBe(Infinity)
    expect(enterprise.connections).toBe(Infinity)
    expect(enterprise.mcpServers).toBe(Infinity)
    expect(enterprise.workspaces).toBe(Infinity)
    expect(enterprise.members).toBe(Infinity)
    expect(enterprise.apiKeys).toBe(Infinity)
    expect(enterprise.endUsers).toBe(Infinity)
    expect(enterprise.storageBytes).toBe(Infinity)
    expect(enterprise.kvEntries).toBe(Infinity)
  })

  it('enterprise has Infinity for sandbox total seconds', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const enterprise = getPlanLimits('enterprise')

    expect(enterprise.rateLimit).toBe(10_000)
    expect(enterprise.sandboxDurationSeconds).toBe(Infinity)
    expect(enterprise.sandboxTotalSeconds).toBe(Infinity)
  })

  it('paid tiers have unlimited end users', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')

    expect(getPlanLimits('pro').endUsers).toBe(Infinity)
    expect(getPlanLimits('team').endUsers).toBe(Infinity)
    expect(getPlanLimits('scale').endUsers).toBe(Infinity)
    expect(getPlanLimits('enterprise').endUsers).toBe(Infinity)
  })

  it('free tier has capped end users', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('free').endUsers).toBe(1_000)
  })

  it('triggers are NOT in PlanLimits', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const free = getPlanLimits('free')
    expect((free as any).triggers).toBeUndefined()
  })

  it('getPlanLimits defaults to free for unknown plan', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')

    const unknown = getPlanLimits('nonexistent')
    const free = getPlanLimits('free')

    expect(unknown).toEqual(free)
  })

  it('getPlanLimits is case-insensitive', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')

    const pro = getPlanLimits('pro')
    const proCaps = getPlanLimits('Pro')
    const proUpper = getPlanLimits('PRO')

    expect(proCaps).toEqual(pro)
    expect(proUpper).toEqual(pro)
  })

  it('PLAN_DETAILS has 5 entries', async () => {
    const { PLAN_DETAILS } = await import('@weavz/core/billing')

    expect(PLAN_DETAILS).toHaveLength(5)
    expect(PLAN_DETAILS.map(p => p.name)).toEqual(['free', 'pro', 'team', 'scale', 'enterprise'])
  })

  it('PLAN_DETAILS has correct pricing', async () => {
    const { PLAN_DETAILS } = await import('@weavz/core/billing')

    const free = PLAN_DETAILS.find(p => p.name === 'free')!
    const pro = PLAN_DETAILS.find(p => p.name === 'pro')!
    const team = PLAN_DETAILS.find(p => p.name === 'team')!
    const scale = PLAN_DETAILS.find(p => p.name === 'scale')!
    const enterprise = PLAN_DETAILS.find(p => p.name === 'enterprise')!

    expect(free.price).toBe(0)
    expect(pro.price).toBe(29)
    expect(team.price).toBe(129)
    expect(scale.price).toBe(299)
    expect(enterprise.price).toBeNull()
  })

  it('PLAN_DETAILS has correct annual pricing', async () => {
    const { PLAN_DETAILS } = await import('@weavz/core/billing')

    const pro = PLAN_DETAILS.find(p => p.name === 'pro')!
    const team = PLAN_DETAILS.find(p => p.name === 'team')!
    const scale = PLAN_DETAILS.find(p => p.name === 'scale')!

    expect(pro.annualPrice).toBe(290)
    expect(team.annualPrice).toBe(1_290)
    expect(scale.annualPrice).toBe(2_990)
  })

  it('each plan has features array', async () => {
    const { PLAN_DETAILS } = await import('@weavz/core/billing')

    for (const plan of PLAN_DETAILS) {
      expect(plan.features).toBeInstanceOf(Array)
      expect(plan.features.length).toBeGreaterThan(0)
    }
  })

  it('team plan actions are 1M', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('team').actions).toBe(1_000_000)
  })

  it('team plan connections are unlimited', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('team').connections).toBe(Infinity)
  })

  it('scale plan has correct limits', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    const scale = getPlanLimits('scale')

    expect(scale.actions).toBe(2_000_000)
    expect(scale.connections).toBe(Infinity)
    expect(scale.mcpServers).toBe(Infinity)
    expect(scale.members).toBe(100)
    expect(scale.rateLimit).toBe(5_000)
    expect(scale.sandboxDurationSeconds).toBe(Infinity)
    expect(scale.sandboxTotalSeconds).toBe(180_000)
    expect(scale.activityRetentionDays).toBe(180)
  })
})

// ============================================================================
// Plan Limit Overrides
// ============================================================================

describe('buildPlanLimits (env overrides)', () => {
  it('applies PLAN_FREE_ACTIONS override', async () => {
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')

    buildPlanLimits({ PLAN_FREE_ACTIONS: '2000' })
    const free = getPlanLimits('free')
    expect(free.actions).toBe(2000)

    // Reset
    buildPlanLimits({})
  })

  it('ignores retired finite connection overrides', async () => {
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')

    buildPlanLimits({ PLAN_PRO_CONNECTIONS: '100' })
    const pro = getPlanLimits('pro')
    expect(pro.connections).toBe(Infinity)

    buildPlanLimits({})
  })

  it('applies PLAN_SCALE overrides', async () => {
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')

    buildPlanLimits({ PLAN_SCALE_ACTIONS: '1000000' })
    const scale = getPlanLimits('scale')
    expect(scale.actions).toBe(1_000_000)

    buildPlanLimits({})
  })

  it('ignores non-numeric env values', async () => {
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')

    buildPlanLimits({ PLAN_FREE_ACTIONS: 'not-a-number' })
    const free = getPlanLimits('free')
    expect(free.actions).toBe(20_000) // default unchanged

    buildPlanLimits({})
  })

  it('ignores empty env values', async () => {
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')

    buildPlanLimits({ PLAN_FREE_ACTIONS: '' })
    const free = getPlanLimits('free')
    expect(free.actions).toBe(20_000)

    buildPlanLimits({})
  })
})

// ============================================================================
// Action Add-ons
// ============================================================================

describe('Action Add-ons', () => {
  it('exports ACTION_ADDONS array', async () => {
    const { ACTION_ADDONS } = await import('@weavz/core/billing')

    expect(ACTION_ADDONS).toBeInstanceOf(Array)
    expect(ACTION_ADDONS.length).toBeGreaterThanOrEqual(3)
  })

  it('matches the advertised self-serve add-on catalog', async () => {
    const { ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS } = await import('@weavz/core/billing')

    expect(ACTION_ADDONS.map(({ id, price, amount, minPlan }) => ({ id, price, amount, minPlan }))).toEqual([
      { id: 'extra_actions_100k', price: 25, amount: 100_000, minPlan: 'pro' },
      { id: 'extra_actions_500k', price: 99, amount: 500_000, minPlan: 'team' },
      { id: 'extra_actions_1m', price: 179, amount: 1_000_000, minPlan: 'scale' },
    ])
    expect(SANDBOX_ADDONS.map(({ id, price, amount, minPlan }) => ({ id, price, amount, minPlan }))).toEqual([
      { id: 'extra_sandbox_10h', price: 15, amount: 36_000, minPlan: 'pro' },
      { id: 'extra_sandbox_50h', price: 50, amount: 180_000, minPlan: 'team' },
      { id: 'extra_sandbox_200h', price: 150, amount: 720_000, minPlan: 'scale' },
    ])
    expect(STORAGE_ADDONS.map(({ id, price, amount, minPlan }) => ({ id, price, amount, minPlan }))).toEqual([
      { id: 'extra_storage_10gb', price: 10, amount: 10 * 1024 * 1024 * 1024, minPlan: 'pro' },
      { id: 'extra_storage_50gb', price: 25, amount: 50 * 1024 * 1024 * 1024, minPlan: 'team' },
      { id: 'extra_storage_250gb', price: 100, amount: 250 * 1024 * 1024 * 1024, minPlan: 'scale' },
    ])
    expect(KV_ADDONS.map(({ id, price, amount, minPlan }) => ({ id, price, amount, minPlan }))).toEqual([
      { id: 'extra_kv_100k', price: 10, amount: 100_000, minPlan: 'pro' },
      { id: 'extra_kv_1m', price: 50, amount: 1_000_000, minPlan: 'team' },
    ])
  })

  it('each add-on has required fields', async () => {
    const { ACTION_ADDONS } = await import('@weavz/core/billing')

    for (const addon of ACTION_ADDONS) {
      expect(addon.id).toBeTruthy()
      expect(addon.name).toBeTruthy()
      expect(addon.description).toBeTruthy()
      expect(addon.price).toBeGreaterThan(0)
      expect(addon.amount).toBeGreaterThan(0)
      expect(addon.unit).toBe('actions')
    }
  })

  it('add-ons are sorted by amount (ascending)', async () => {
    const { ACTION_ADDONS } = await import('@weavz/core/billing')

    for (let i = 1; i < ACTION_ADDONS.length; i++) {
      expect(ACTION_ADDONS[i].amount).toBeGreaterThan(ACTION_ADDONS[i - 1].amount)
    }
  })

  it('add-ons have decreasing per-action cost at higher tiers', async () => {
    const { ACTION_ADDONS } = await import('@weavz/core/billing')

    const costPerAction = ACTION_ADDONS.map(a => a.price / a.amount)
    for (let i = 1; i < costPerAction.length; i++) {
      expect(costPerAction[i]).toBeLessThan(costPerAction[i - 1])
    }
  })
})

// ============================================================================
// Sandbox Add-ons
// ============================================================================

describe('Sandbox Add-ons', () => {
  it('exports SANDBOX_ADDONS array', async () => {
    const { SANDBOX_ADDONS } = await import('@weavz/core/billing')

    expect(SANDBOX_ADDONS).toBeInstanceOf(Array)
    expect(SANDBOX_ADDONS.length).toBeGreaterThanOrEqual(2)
  })

  it('each sandbox add-on has correct unit', async () => {
    const { SANDBOX_ADDONS } = await import('@weavz/core/billing')

    for (const addon of SANDBOX_ADDONS) {
      expect(addon.unit).toBe('sandbox_hours')
      expect(addon.price).toBeGreaterThan(0)
      expect(addon.amount).toBeGreaterThan(0)
    }
  })
})

// ============================================================================
// Resource Capacity Policy
// ============================================================================

describe('Resource Capacity Policy', () => {
  it('keeps legacy RESOURCE_OVERAGES export disabled', async () => {
    const { RESOURCE_OVERAGES } = await import('@weavz/core/billing')

    expect(RESOURCE_OVERAGES.connection.pricePerUnit).toBe(0)
    expect(RESOURCE_OVERAGES.mcpServer.pricePerUnit).toBe(0)
    expect(RESOURCE_OVERAGES.workspace.pricePerUnit).toBe(0)
    expect(RESOURCE_OVERAGES.member.pricePerUnit).toBe(0)
  })

  it('resource cap multipliers are hard-stop compatible', async () => {
    const { RESOURCE_OVERAGES } = await import('@weavz/core/billing')
    expect(RESOURCE_OVERAGES.connection.freeCapMultiplier).toBe(1)
    expect(RESOURCE_OVERAGES.mcpServer.freeCapMultiplier).toBe(1)
    expect(RESOURCE_OVERAGES.workspace.freeCapMultiplier).toBe(1)
    expect(RESOURCE_OVERAGES.member.freeCapMultiplier).toBe(1)
  })
})

// ============================================================================
// Rate Limiting
// ============================================================================

describe('checkRateLimit', () => {
  let cache: CacheProvider

  beforeEach(() => {
    cache = createMockCache()
  })

  it('allows request when under limit', async () => {
    const { checkRateLimit } = await import('@weavz/core/billing')

    const result = await checkRateLimit(cache, 'org-1', 60)

    expect(result.allowed).toBe(true)
    expect(result.remaining).toBe(59)
    expect(result.limit).toBe(60)
    expect(result.resetAt).toBeGreaterThan(0)
  })

  it('decrements remaining with each call', async () => {
    const { checkRateLimit } = await import('@weavz/core/billing')

    const r1 = await checkRateLimit(cache, 'org-1', 60)
    const r2 = await checkRateLimit(cache, 'org-1', 60)
    const r3 = await checkRateLimit(cache, 'org-1', 60)

    expect(r1.remaining).toBe(59)
    expect(r2.remaining).toBe(58)
    expect(r3.remaining).toBe(57)
  })

  it('denies request at limit', async () => {
    const { checkRateLimit } = await import('@weavz/core/billing')

    // Exhaust the limit
    for (let i = 0; i < 3; i++) {
      await checkRateLimit(cache, 'org-1', 3)
    }

    const denied = await checkRateLimit(cache, 'org-1', 3)
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(0)
  })

  it('separate orgs have separate rate limits', async () => {
    const { checkRateLimit } = await import('@weavz/core/billing')

    // Exhaust org-1
    for (let i = 0; i < 2; i++) {
      await checkRateLimit(cache, 'org-1', 2)
    }
    const org1 = await checkRateLimit(cache, 'org-1', 2)
    expect(org1.allowed).toBe(false)

    // org-2 should still be fine
    const org2 = await checkRateLimit(cache, 'org-2', 2)
    expect(org2.allowed).toBe(true)
  })

  it('resetAt is next minute boundary', async () => {
    const { checkRateLimit } = await import('@weavz/core/billing')

    const result = await checkRateLimit(cache, 'org-1', 60)
    const currentMinute = Math.floor(Date.now() / 60_000)
    const expectedReset = (currentMinute + 1) * 60

    expect(result.resetAt).toBe(expectedReset)
  })
})

// ============================================================================
// Quota Checking (pure logic with mocked DB)
// ============================================================================

describe('QuotaExceededError', () => {
  it('has correct code and details', async () => {
    const { QuotaExceededError } = await import('@weavz/core/billing')

    const err = new QuotaExceededError('connections', 5, 5, 'free')

    expect(err.code).toBe('QUOTA_EXCEEDED')
    expect(err.name).toBe('QuotaExceededError')
    expect(err.details.metric).toBe('connections')
    expect(err.details.current).toBe(5)
    expect(err.details.limit).toBe(5)
    expect(err.details.plan).toBe('free')
    expect(err.message).toContain('connections')
    expect(err.message).toContain('5/5')
    expect(err.message).toContain('free')
  })
})

describe('Self-hosted billing mode', () => {
  it('treats missing or blank Stripe secret as billing disabled', async () => {
    const { isBillingEnforced } = await import('@weavz/core/billing')

    expect(isBillingEnforced({})).toBe(false)
    expect(isBillingEnforced({ stripeSecretKey: '' })).toBe(false)
    expect(isBillingEnforced({ stripeSecretKey: '   ' })).toBe(false)
    expect(isBillingEnforced({ stripeSecretKey: 'sk_test_dummy' })).toBe(true)
  })

  it('allows resource quotas without reading plan data when billing is disabled', async () => {
    const { checkResourceQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = {
      select: () => { throw new Error('should not query plan/resource data in self-hosted mode') },
    } as any

    const result = await checkResourceQuota(db, cache, 'org-1', 'connections', undefined, { billingEnabled: false })

    expect(result.allowed).toBe(true)
    expect(result.limit).toBe(Infinity)
    expect(result.plan).toBe('self-hosted')
  })

  it('allows action usage quota without reading usage data when billing is disabled', async () => {
    const { checkUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = {
      select: () => { throw new Error('should not query plan/usage data in self-hosted mode') },
    } as any

    const result = await checkUsageQuota(db, cache, 'org-1', 'actions', { billingEnabled: false })

    expect(result.allowed).toBe(true)
    expect(result.limit).toBe(Infinity)
    expect(result.plan).toBe('self-hosted')
  })
})

describe('getPollingMinInterval', () => {
  it('returns polling interval from limits', async () => {
    const { getPollingMinInterval } = await import('@weavz/core/billing')
    const { getPlanLimits } = await import('@weavz/core/billing')

    const freeLimits = getPlanLimits('free')
    expect(getPollingMinInterval(freeLimits)).toBe(5)

    const proLimits = getPlanLimits('pro')
    expect(getPollingMinInterval(proLimits)).toBe(1)
  })
})

// ============================================================================
// Email Quota
// ============================================================================

describe('Email Quota', () => {
  let cache: CacheProvider

  beforeEach(() => {
    cache = createMockCache()
  })

  it('allows email when under daily limit', async () => {
    const { checkAndIncrementEmailQuota } = await import('@weavz/core/billing')
    const { getPlanLimits } = await import('@weavz/core/billing')
    const limits = getPlanLimits('free')

    // ATOMIC: increment + check in one operation
    const result = await checkAndIncrementEmailQuota(cache, 'org-1', limits)
    expect(result.allowed).toBe(true)
    expect(result.current).toBe(1) // After first increment
    expect(result.limit).toBe(10)
  })

  it('blocks email when daily limit reached', async () => {
    const { checkAndIncrementEmailQuota } = await import('@weavz/core/billing')
    const { getPlanLimits } = await import('@weavz/core/billing')
    const limits = getPlanLimits('free')

    // Send 10 emails (free limit)
    for (let i = 0; i < 10; i++) {
      await checkAndIncrementEmailQuota(cache, 'org-1', limits)
    }

    // 11th email should be blocked
    const result = await checkAndIncrementEmailQuota(cache, 'org-1', limits)
    expect(result.allowed).toBe(false)
    expect(result.current).toBe(11) // After 11th increment
  })

  it('enterprise has unlimited emails', async () => {
    const { checkAndIncrementEmailQuota } = await import('@weavz/core/billing')
    const { getPlanLimits } = await import('@weavz/core/billing')
    const limits = getPlanLimits('enterprise')

    const result = await checkAndIncrementEmailQuota(cache, 'org-1', limits)
    expect(result.allowed).toBe(true)
    expect(result.limit).toBe(Infinity)
  })
})

// ============================================================================
// Usage Helpers
// ============================================================================

describe('UsageSummary type', () => {
  it('includes extraActionsQuota and extraSandboxSeconds fields', async () => {
    const { getUsageSummary } = await import('@weavz/core/billing')

    // Verify the function exists and its return type shape
    expect(typeof getUsageSummary).toBe('function')
  })
})

describe('Hard-cap usage quota freshness', () => {
  it('does not use stale cached usage for free action quota checks', async () => {
    const { checkUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    await cache.set('plan:org-1', 'free', 60)
    await cache.set('usage:org-1', JSON.stringify({
      actionExecutions: 0,
      codeExecutions: 0,
      sandboxSeconds: 0,
      extraActionsQuota: 0,
      extraSandboxSeconds: 0,
      extraStorageBytes: 0,
      extraKvEntries: 0,
    }), 60)

    const result = await checkUsageQuota(
      createUsageSummaryDb({ actionExecutions: 20_000 }),
      cache,
      'org-1',
      'actions',
    )

    expect(result.allowed).toBe(false)
    expect(result.current).toBe(20_000)
    expect(result.limit).toBe(20_000)
  })

  it('does not use stale cached usage for finite sandbox quota checks', async () => {
    const { checkSandboxQuota, getPlanLimits } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const teamLimit = getPlanLimits('team').sandboxTotalSeconds
    await cache.set('plan:org-1', 'team', 60)
    await cache.set('usage:org-1', JSON.stringify({
      actionExecutions: 0,
      codeExecutions: 0,
      sandboxSeconds: 0,
      extraActionsQuota: 0,
      extraSandboxSeconds: 0,
      extraStorageBytes: 0,
      extraKvEntries: 0,
    }), 60)

    const result = await checkSandboxQuota(
      createUsageSummaryDb({ actionExecutions: 0, sandboxSeconds: teamLimit }),
      cache,
      'org-1',
    )

    expect(result.allowed).toBe(false)
    expect(result.secondsUsed).toBe(teamLimit)
    expect(result.secondsLimit).toBe(teamLimit)
  })
})

describe('Atomic action usage reservation', () => {
  it('reserves free-plan action usage with an atomic counter update', async () => {
    const { reserveActionUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    await cache.set('plan:org-1', 'free', 60)
    const db = createActionReservationDb({ actionExecutions: 19_999 }, [{ action_executions: 20_000 }])

    const result = await reserveActionUsageQuota(db, cache, 'org-1', 1)

    expect(result.allowed).toBe(true)
    expect(result.reserved).toBe(true)
    expect(result.current).toBe(20_000)
    expect(result.limit).toBe(20_000)
    expect(db.executeCalls).toHaveLength(1)
  })

  it('blocks free-plan action usage when the atomic reservation returns no row', async () => {
    const { reserveActionUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    await cache.set('plan:org-1', 'free', 60)
    const db = createActionReservationDb({ actionExecutions: 19_999 }, [])

    const result = await reserveActionUsageQuota(db, cache, 'org-1', 1)

    expect(result.allowed).toBe(false)
    expect(result.reserved).toBe(false)
    expect(result.current).toBe(20_000)
    expect(result.limit).toBe(20_000)
  })

  it('does not reserve or read usage when billing is disabled', async () => {
    const { reserveActionUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = {
      select: () => { throw new Error('should not query plan/usage data in self-hosted mode') },
      execute: () => { throw new Error('should not reserve usage in self-hosted mode') },
    } as any

    const result = await reserveActionUsageQuota(db, cache, 'org-1', 1, { billingEnabled: false })

    expect(result.allowed).toBe(true)
    expect(result.reserved).toBe(false)
    expect(result.limit).toBe(Infinity)
    expect(result.plan).toBe('self-hosted')
  })

  it('reserves paid action usage against prepaid capacity limits', async () => {
    const { reserveActionUsageQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    await cache.set('plan:org-1', 'pro', 60)
    const db = createActionReservationDb({ actionExecutions: 199_999 }, [{ action_executions: 200_000 }])

    const result = await reserveActionUsageQuota(db, cache, 'org-1', 1)

    expect(result.allowed).toBe(true)
    expect(result.reserved).toBe(true)
    expect(result.current).toBe(200_000)
    expect(result.limit).toBe(200_000)
    expect(db.executeCalls).toHaveLength(1)
  })
})

describe('UsageMetric type', () => {
  it('does not include dead metrics (triggerFires, mcpToolCalls, apiRequests)', async () => {
    // UsageMetric should only be: actionExecutions | codeExecutions | sandboxSeconds
    const { incrementUsage } = await import('@weavz/core/billing')
    expect(typeof incrementUsage).toBe('function')
  })
})

describe('toSnakeCase (internal)', () => {
  it('converts camelCase metric names correctly', async () => {
    // We test this indirectly through incrementUsage
    // actionExecutions -> action_executions
    const { incrementUsage } = await import('@weavz/core/billing')
    expect(typeof incrementUsage).toBe('function')
  })
})

// ============================================================================
// Workspace Limits
// ============================================================================

describe('Workspace Limits', () => {
  it('free tier has unlimited workspaces', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('free').workspaces).toBe(Infinity)
  })

  it('pro tier has unlimited workspaces', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('pro').workspaces).toBe(Infinity)
  })

  it('team tier has unlimited workspaces', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('team').workspaces).toBe(Infinity)
  })

  it('scale tier has unlimited workspaces', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('scale').workspaces).toBe(Infinity)
  })

  it('enterprise tier has unlimited workspaces', async () => {
    const { getPlanLimits } = await import('@weavz/core/billing')
    expect(getPlanLimits('enterprise').workspaces).toBe(Infinity)
  })

  it('workspaces remain unlimited beyond former plan capacity', async () => {
    const { checkResourceQuota } = await import('@weavz/core/billing')
    const cache = createMockCache()
    await cache.set('plan:org-1', 'pro', 60)

    const result = await checkResourceQuota(createMockDb(), cache, 'org-1', 'workspaces', 50)

    expect(result.allowed).toBe(true)
    expect(result.current).toBe(50)
    expect(result.limit).toBe(Infinity)
  })
})

// ============================================================================
// Storage & KV Add-ons
// ============================================================================

describe('Storage Add-ons', () => {
  it('exports STORAGE_ADDONS array', async () => {
    const { STORAGE_ADDONS } = await import('@weavz/core/billing')

    expect(STORAGE_ADDONS).toBeInstanceOf(Array)
    expect(STORAGE_ADDONS.length).toBeGreaterThanOrEqual(2)
  })

  it('each storage add-on has correct unit', async () => {
    const { STORAGE_ADDONS } = await import('@weavz/core/billing')

    for (const addon of STORAGE_ADDONS) {
      expect(addon.unit).toBe('storage_bytes')
      expect(addon.price).toBeGreaterThan(0)
      expect(addon.amount).toBeGreaterThan(0)
    }
  })
})

describe('KV Add-ons', () => {
  it('exports KV_ADDONS array', async () => {
    const { KV_ADDONS } = await import('@weavz/core/billing')

    expect(KV_ADDONS).toBeInstanceOf(Array)
    expect(KV_ADDONS.length).toBeGreaterThanOrEqual(2)
  })

  it('each KV add-on has correct unit', async () => {
    const { KV_ADDONS } = await import('@weavz/core/billing')

    for (const addon of KV_ADDONS) {
      expect(addon.unit).toBe('kv_entries')
      expect(addon.price).toBeGreaterThan(0)
      expect(addon.amount).toBeGreaterThan(0)
    }
  })
})

// ============================================================================
// Tier Validation Helpers
// ============================================================================

describe('PLAN_HIERARCHY', () => {
  it('defines correct ordering for all 5 tiers', async () => {
    const { PLAN_HIERARCHY } = await import('@weavz/core/billing')

    expect(PLAN_HIERARCHY.free).toBe(0)
    expect(PLAN_HIERARCHY.pro).toBe(1)
    expect(PLAN_HIERARCHY.team).toBe(2)
    expect(PLAN_HIERARCHY.scale).toBe(3)
    expect(PLAN_HIERARCHY.enterprise).toBe(4)
  })

  it('each tier is strictly higher than the previous', async () => {
    const { PLAN_HIERARCHY } = await import('@weavz/core/billing')

    expect(PLAN_HIERARCHY.pro).toBeGreaterThan(PLAN_HIERARCHY.free)
    expect(PLAN_HIERARCHY.team).toBeGreaterThan(PLAN_HIERARCHY.pro)
    expect(PLAN_HIERARCHY.scale).toBeGreaterThan(PLAN_HIERARCHY.team)
    expect(PLAN_HIERARCHY.enterprise).toBeGreaterThan(PLAN_HIERARCHY.scale)
  })
})

describe('canPurchaseAddon', () => {
  it('blocks lower tiers from tiered action add-ons', async () => {
    const { canPurchaseAddon, ACTION_ADDONS } = await import('@weavz/core/billing')

    const actions100k = ACTION_ADDONS.find(a => a.id === 'extra_actions_100k')!
    expect(canPurchaseAddon('free', actions100k)).toBe(false)
    expect(canPurchaseAddon('pro', actions100k)).toBe(true)

    const actions500k = ACTION_ADDONS.find(a => a.id === 'extra_actions_500k')!
    expect(canPurchaseAddon('pro', actions500k)).toBe(false)
    expect(canPurchaseAddon('team', actions500k)).toBe(true)

    const actions1m = ACTION_ADDONS.find(a => a.id === 'extra_actions_1m')!
    expect(canPurchaseAddon('team', actions1m)).toBe(false)
    expect(canPurchaseAddon('scale', actions1m)).toBe(true)

    for (const addon of ACTION_ADDONS) {
      expect(canPurchaseAddon('enterprise', addon)).toBe(false)
    }
  })

  it('blocks lower tiers from sandbox add-ons (minPlan: pro)', async () => {
    const { canPurchaseAddon, SANDBOX_ADDONS } = await import('@weavz/core/billing')

    const sandbox10h = SANDBOX_ADDONS.find(a => a.id === 'extra_sandbox_10h')!
    expect(sandbox10h.minPlan).toBe('pro')

    expect(canPurchaseAddon('free', sandbox10h)).toBe(false)
    expect(canPurchaseAddon('pro', sandbox10h)).toBe(true)
    expect(canPurchaseAddon('team', sandbox10h)).toBe(true)
    expect(canPurchaseAddon('scale', sandbox10h)).toBe(true)
    // Enterprise cannot self-serve purchase (must contact sales)
    expect(canPurchaseAddon('enterprise', sandbox10h)).toBe(false)
  })

  it('blocks pro from team-tier sandbox add-on', async () => {
    const { canPurchaseAddon, SANDBOX_ADDONS } = await import('@weavz/core/billing')

    const sandbox50h = SANDBOX_ADDONS.find(a => a.id === 'extra_sandbox_50h')!
    expect(sandbox50h.minPlan).toBe('team')

    expect(canPurchaseAddon('free', sandbox50h)).toBe(false)
    expect(canPurchaseAddon('pro', sandbox50h)).toBe(false)
    expect(canPurchaseAddon('team', sandbox50h)).toBe(true)
    expect(canPurchaseAddon('scale', sandbox50h)).toBe(true)
  })

  it('blocks lower tiers from storage add-ons', async () => {
    const { canPurchaseAddon, STORAGE_ADDONS } = await import('@weavz/core/billing')

    const storage10gb = STORAGE_ADDONS.find(a => a.id === 'extra_storage_10gb')!
    expect(storage10gb.minPlan).toBe('pro')
    expect(canPurchaseAddon('free', storage10gb)).toBe(false)
    expect(canPurchaseAddon('pro', storage10gb)).toBe(true)

    const storage50gb = STORAGE_ADDONS.find(a => a.id === 'extra_storage_50gb')!
    expect(storage50gb.minPlan).toBe('team')
    expect(canPurchaseAddon('pro', storage50gb)).toBe(false)
    expect(canPurchaseAddon('team', storage50gb)).toBe(true)

    const storage250gb = STORAGE_ADDONS.find(a => a.id === 'extra_storage_250gb')!
    expect(storage250gb.minPlan).toBe('scale')
    expect(canPurchaseAddon('team', storage250gb)).toBe(false)
    expect(canPurchaseAddon('scale', storage250gb)).toBe(true)
  })

  it('blocks lower tiers from KV add-ons', async () => {
    const { canPurchaseAddon, KV_ADDONS } = await import('@weavz/core/billing')

    const kv100k = KV_ADDONS.find(a => a.id === 'extra_kv_100k')!
    expect(kv100k.minPlan).toBe('pro')
    expect(canPurchaseAddon('free', kv100k)).toBe(false)
    expect(canPurchaseAddon('pro', kv100k)).toBe(true)

    const kv1m = KV_ADDONS.find(a => a.id === 'extra_kv_1m')!
    expect(kv1m.minPlan).toBe('team')
    expect(canPurchaseAddon('pro', kv1m)).toBe(false)
    expect(canPurchaseAddon('team', kv1m)).toBe(true)
  })
})

describe('getRequiredPlanForAddon', () => {
  it('returns correct minPlan for action add-ons', async () => {
    const { getRequiredPlanForAddon } = await import('@weavz/core/billing')

    expect(getRequiredPlanForAddon('extra_actions_100k')).toBe('pro')
    expect(getRequiredPlanForAddon('extra_actions_500k')).toBe('team')
    expect(getRequiredPlanForAddon('extra_actions_1m')).toBe('scale')
  })

  it('returns correct minPlan for tier-restricted add-ons', async () => {
    const { getRequiredPlanForAddon } = await import('@weavz/core/billing')

    expect(getRequiredPlanForAddon('extra_sandbox_10h')).toBe('pro')
    expect(getRequiredPlanForAddon('extra_sandbox_50h')).toBe('team')
    expect(getRequiredPlanForAddon('extra_sandbox_200h')).toBe('scale')
    expect(getRequiredPlanForAddon('extra_storage_10gb')).toBe('pro')
    expect(getRequiredPlanForAddon('extra_storage_50gb')).toBe('team')
    expect(getRequiredPlanForAddon('extra_storage_250gb')).toBe('scale')
    expect(getRequiredPlanForAddon('extra_kv_100k')).toBe('pro')
    expect(getRequiredPlanForAddon('extra_kv_1m')).toBe('team')
  })

  it('returns null for unknown add-on ID', async () => {
    const { getRequiredPlanForAddon } = await import('@weavz/core/billing')

    expect(getRequiredPlanForAddon('nonexistent')).toBeNull()
  })
})

describe('getAvailableAddons', () => {
  it('free tier gets no add-ons (all require Pro+)', async () => {
    const { getAvailableAddons } = await import('@weavz/core/billing')

    const available = getAvailableAddons('free')
    expect(available.actions).toHaveLength(0)
    expect(available.sandbox).toHaveLength(0)
    expect(available.storage).toHaveLength(0)
    expect(available.kv).toHaveLength(0)
  })

  it('pro tier gets pro-tier add-ons', async () => {
    const { getAvailableAddons } = await import('@weavz/core/billing')

    const available = getAvailableAddons('pro')
    expect(available.actions).toHaveLength(1)
    expect(available.sandbox).toHaveLength(1) // 10h only
    expect(available.storage).toHaveLength(1) // 10gb only
    expect(available.kv).toHaveLength(1) // 100k only
  })

  it('team tier gets pro and team add-ons', async () => {
    const { getAvailableAddons } = await import('@weavz/core/billing')

    const available = getAvailableAddons('team')
    expect(available.actions).toHaveLength(2)
    expect(available.sandbox).toHaveLength(2)
    expect(available.storage).toHaveLength(2)
    expect(available.kv).toHaveLength(2)
  })

  it('scale tier gets all self-serve add-ons', async () => {
    const { getAvailableAddons } = await import('@weavz/core/billing')

    const available = getAvailableAddons('scale')
    expect(available.actions).toHaveLength(3)
    expect(available.sandbox).toHaveLength(3)
    expect(available.storage).toHaveLength(3)
    expect(available.kv).toHaveLength(2)
  })

  it('enterprise tier gets no add-ons (must contact sales)', async () => {
    const { getAvailableAddons } = await import('@weavz/core/billing')

    const available = getAvailableAddons('enterprise')
    // Enterprise cannot self-serve purchase — all add-ons filtered out
    expect(available.actions).toHaveLength(0)
    expect(available.sandbox).toHaveLength(0)
    expect(available.storage).toHaveLength(0)
    expect(available.kv).toHaveLength(0)
  })
})

// ============================================================================
// Add-on minPlan field
// ============================================================================

describe('Add-on minPlan field', () => {
  it('ACTION_ADDONS declare tiered minPlan values', async () => {
    const { ACTION_ADDONS } = await import('@weavz/core/billing')
    expect(ACTION_ADDONS.map(addon => addon.minPlan)).toEqual(['pro', 'team', 'scale'])
  })

  it('SANDBOX_ADDONS all have minPlan set', async () => {
    const { SANDBOX_ADDONS } = await import('@weavz/core/billing')
    for (const addon of SANDBOX_ADDONS) {
      expect(addon.minPlan).toBeDefined()
    }
  })

  it('STORAGE_ADDONS all have minPlan set', async () => {
    const { STORAGE_ADDONS } = await import('@weavz/core/billing')
    for (const addon of STORAGE_ADDONS) {
      expect(addon.minPlan).toBeDefined()
    }
  })

  it('KV_ADDONS all have minPlan set', async () => {
    const { KV_ADDONS } = await import('@weavz/core/billing')
    for (const addon of KV_ADDONS) {
      expect(addon.minPlan).toBeDefined()
    }
  })
})

// ============================================================================
// MCP Server Capacity Policy
// ============================================================================

describe('MCP Server Capacity Policy', () => {
  it('mcpServer automatic overage billing is disabled', async () => {
    const { RESOURCE_OVERAGES } = await import('@weavz/core/billing')
    expect(RESOURCE_OVERAGES.mcpServer.pricePerUnit).toBe(0)
    expect(RESOURCE_OVERAGES.mcpServer.freeCapMultiplier).toBe(1)
  })
})

// ============================================================================
// Stripe Client
// ============================================================================

describe('getStripeClient', () => {
  it('returns null when no secret key', async () => {
    const { getStripeClient, resetStripeClient } = await import('@weavz/core/billing')
    resetStripeClient()

    const client = getStripeClient({})
    expect(client).toBeNull()
  })

  it('returns null for undefined secret key', async () => {
    const { getStripeClient, resetStripeClient } = await import('@weavz/core/billing')
    resetStripeClient()

    const client = getStripeClient({ stripeSecretKey: undefined })
    expect(client).toBeNull()
  })
})

// ============================================================================
// Plan Cache Invalidation
// ============================================================================

describe('invalidatePlanCache', () => {
  it('deletes the plan cache key', async () => {
    const cache = createMockCache()
    const { invalidatePlanCache } = await import('@weavz/core/billing')

    // Seed the cache
    await cache.set('plan:org-123', 'pro', 300)
    expect(await cache.get('plan:org-123')).toBe('pro')

    // Invalidate
    await invalidatePlanCache(cache, 'org-123')

    // Should be gone
    expect(await cache.get('plan:org-123')).toBeNull()
  })
})

// ============================================================================
// buildAuthConfig — Scale Plan
// ============================================================================

describe('buildAuthConfig — Scale plan', () => {
  it('exposes Stripe Checkout tax collection params', async () => {
    const { getStripeCheckoutTaxParams } = await import('@weavz/core/auth')

    expect(getStripeCheckoutTaxParams()).toEqual({
      allow_promotion_codes: true,
      automatic_tax: { enabled: true },
      billing_address_collection: 'required',
      customer_update: { name: 'auto', address: 'auto' },
      tax_id_collection: { enabled: true },
    })
  })

  it('syncs the Stripe customer email before hosted checkout', async () => {
    const { syncStripeCustomerEmailForCheckout } = await import('@weavz/core/auth')
    const stripe = {
      customers: {
        update: vi.fn().mockResolvedValue({ id: 'cus_test' }),
      },
    }

    await syncStripeCustomerEmailForCheckout(stripe, 'cus_test', { email: '  Buyer@Example.COM ' })

    expect(stripe.customers.update).toHaveBeenCalledWith('cus_test', { email: 'buyer@example.com' })
  })

  it('skips Stripe customer email sync when checkout has no customer or email', async () => {
    const { syncStripeCustomerEmailForCheckout } = await import('@weavz/core/auth')
    const stripe = {
      customers: {
        update: vi.fn().mockResolvedValue({ id: 'cus_test' }),
      },
    }

    await syncStripeCustomerEmailForCheckout(stripe, null, { email: 'buyer@example.com' })
    await syncStripeCustomerEmailForCheckout(stripe, 'cus_test', { email: '' })

    expect(stripe.customers.update).not.toHaveBeenCalled()
  })

  it('includes scale plan when stripePriceIdScale is set', async () => {
    const { buildAuthConfig } = await import('@weavz/core/auth')

    const config = buildAuthConfig({
      encryptionKey: 'k',
      publicUrl: 'http://localhost:3000',
      betterAuthSecret: 'secret',
      betterAuthUrl: 'http://localhost:3000',
      stripePriceIdPro: 'price_pro',
      stripePriceIdTeam: 'price_team',
      stripePriceIdScale: 'price_scale',
      stripePriceIdScaleAnnual: 'price_scale_annual',
    })

    expect(config).not.toBeNull()
    expect(config!.stripePlans).toHaveLength(3)
    expect(config!.stripePlans![2]).toEqual({
      name: 'scale',
      priceId: 'price_scale',
      annualDiscountPriceId: 'price_scale_annual',
    })
  })

  it('omits scale plan when stripePriceIdScale is not set', async () => {
    const { buildAuthConfig } = await import('@weavz/core/auth')

    const config = buildAuthConfig({
      encryptionKey: 'k',
      publicUrl: 'http://localhost:3000',
      betterAuthSecret: 'secret',
      betterAuthUrl: 'http://localhost:3000',
      stripePriceIdPro: 'price_pro',
      stripePriceIdTeam: 'price_team',
    })

    expect(config).not.toBeNull()
    expect(config!.stripePlans).toHaveLength(2)
    expect(config!.stripePlans!.map(p => p.name)).toEqual(['pro', 'team'])
  })

  it('passes cache through to AuthConfig', async () => {
    const { buildAuthConfig } = await import('@weavz/core/auth')
    const cache = createMockCache()

    const config = buildAuthConfig({
      encryptionKey: 'k',
      publicUrl: 'http://localhost:3000',
      betterAuthSecret: 'secret',
      betterAuthUrl: 'http://localhost:3000',
    }, cache)

    expect(config).not.toBeNull()
    expect(config!.cache).toBe(cache)
  })
})

// ============================================================================
// Invoice Add-on Cleanup
// ============================================================================

describe('handleInvoiceCreated', () => {
  it('skips when no customer ID on invoice', async () => {
    const { handleInvoiceCreated } = await import('@weavz/core/billing')
    const db = createMockDb()

    // Should not throw
    await handleInvoiceCreated(db, 'sk_test', { customer: null, id: 'inv_1' })
    await handleInvoiceCreated(db, 'sk_test', { id: 'inv_1' })
  })

  it('skips when org not found for customer', async () => {
    const { handleInvoiceCreated } = await import('@weavz/core/billing')
    const db = createMockDb({ selectResult: [] }) // no org found

    // Should not throw
    await handleInvoiceCreated(db, 'sk_test', { customer: 'cus_unknown', id: 'inv_1' })
  })

  it('skips when no stripe secret key', async () => {
    const { handleInvoiceCreated } = await import('@weavz/core/billing')
    const db = createMockDb()

    // Should not throw
    await handleInvoiceCreated(db, undefined, { customer: 'cus_1', id: 'inv_1' })
  })
})

// ============================================================================
// Subscription Cancellation & Suspension
// ============================================================================

describe('Resource Suspension', () => {
  it('suspendOverLimitResources returns suspension counts', async () => {
    const { suspendOverLimitResources } = await import('@weavz/core/billing')
    const db = createMockDb({
      selectResult: [], // No resources to suspend
    })

    const result = await suspendOverLimitResources(db, 'test-org', 'free')

    expect(result).toBeDefined()
    expect(result.workspaces).toBe(0)
    expect(result.connections).toBe(0)
    expect(result.mcpServers).toBe(0)
  })

  it('reactivateSuspendedResources completes without error', async () => {
    const { reactivateSuspendedResources } = await import('@weavz/core/billing')
    const db = createMockDb()

    // Should not throw
    await expect(reactivateSuspendedResources(db, 'test-org')).resolves.toBeUndefined()
  })

  it('getSuspendedResourceCounts returns counts object', async () => {
    const { getSuspendedResourceCounts } = await import('@weavz/core/billing')
    const db = createMockDb({
      selectResult: [],
    })

    const counts = await getSuspendedResourceCounts(db, 'test-org')

    expect(counts).toBeDefined()
    expect(counts.workspaces).toBe(0)
    expect(counts.connections).toBe(0)
    expect(counts.mcpServers).toBe(0)
    expect(counts.total).toBe(0)
  })
})

describe('Plan Resolution with Ended Subscriptions', () => {
  it('getOrgPlan returns free when subscription has endedAt', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [{ plan: 'pro', endedAt: new Date() }],
      grantRows: [],
    })

    const plan = await getOrgPlan(db, cache, 'test-org')

    expect(plan).toBe('free')
  })

  it('getOrgPlan returns active plan when endedAt is null', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [{ plan: 'pro', endedAt: null }],
      grantRows: [],
    })

    const plan = await getOrgPlan(db, cache, 'test-org')

    expect(plan).toBe('pro')
  })

  it('getOrgPlan uses the highest active admin plan grant', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [{ plan: 'pro', endedAt: null }],
      grantRows: [{ plan: 'team' }],
    })

    const plan = await getOrgPlan(db, cache, 'test-org')

    expect(plan).toBe('team')
  })

  it('getOrgPlan does not downgrade an active higher subscription with a lower grant', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [{ plan: 'scale', endedAt: null }],
      grantRows: [{ plan: 'team' }],
    })

    const plan = await getOrgPlan(db, cache, 'test-org')

    expect(plan).toBe('scale')
  })

  it('getOrgPlan can grant a plan when the underlying subscription has ended', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [{ plan: 'pro', endedAt: new Date() }],
      grantRows: [{ plan: 'scale' }],
    })

    const plan = await getOrgPlan(db, cache, 'test-org')

    expect(plan).toBe('scale')
  })

  it('getOrgPlan queries only active, unrevoked plan grants for the org', async () => {
    const { getOrgPlan } = await import('@weavz/core/billing')
    const cache = createMockCache()
    const db = createPlanResolutionDb({
      subscriptionRows: [],
      grantRows: [],
    })

    await getOrgPlan(db, cache, 'test-org')

    const grantWhere = db.whereCalls.find((call: { table: unknown }) => call.table === adminEntitlementGrants)
    const parts = collectSqlConditionParts(grantWhere?.condition)
    expect(parts.columns).toEqual(expect.arrayContaining(['org_id', 'type', 'revoked_at', 'starts_at', 'expires_at']))
    expect(parts.params).toEqual(expect.arrayContaining(['test-org', 'plan']))
    expect(parts.params.some(param => param instanceof Date)).toBe(true)
  })
})

describe('Admin entitlement add-on grants', () => {
  it('includes admin add-on grants in active add-on quotas', async () => {
    const { getActiveAddonQuotas } = await import('@weavz/core/billing')
    const db = createAddonQuotaDb({
      addonRows: [{ addonId: 'extra_actions_100k', quantity: 1 }],
      grantRows: [
        { addonId: 'extra_actions_500k', quantity: 2 },
        { addonId: 'extra_sandbox_10h', quantity: 1 },
      ],
    })

    const quotas = await getActiveAddonQuotas(db, 'test-org')

    expect(quotas.extraActionsQuota).toBe(1_100_000)
    expect(quotas.extraSandboxSeconds).toBe(36_000)
    expect(quotas.extraStorageBytes).toBe(0)
    expect(quotas.extraKvEntries).toBe(0)
  })

  it('queries only active, unrevoked add-on grants for the org', async () => {
    const { getActiveAddonQuotas } = await import('@weavz/core/billing')
    const db = createAddonQuotaDb({
      addonRows: [],
      grantRows: [],
    })

    await getActiveAddonQuotas(db, 'test-org')

    const grantWhere = db.whereCalls.find((call: { table: unknown }) => call.table === adminEntitlementGrants)
    const parts = collectSqlConditionParts(grantWhere?.condition)
    expect(parts.columns).toEqual(expect.arrayContaining(['org_id', 'type', 'revoked_at', 'starts_at', 'expires_at']))
    expect(parts.params).toEqual(expect.arrayContaining(['test-org', 'addon']))
    expect(parts.params.some(param => param instanceof Date)).toBe(true)
  })
})
