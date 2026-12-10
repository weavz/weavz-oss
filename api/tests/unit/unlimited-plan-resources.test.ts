import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildPlanLimits, checkResourceQuota, getPlanLimits, suspendOverLimitResources } from '@weavz/core/billing'
import { mcpServers } from '@weavz/core/db'
import { createMockCache, createMockDb } from '../helpers'

afterEach(() => buildPlanLimits({}))

describe('unlimited connected accounts and workspaces', () => {
  it.each(['free', 'pro', 'team', 'scale', 'enterprise'])('%s allows all MCP Workspace resources beyond former caps without counting rows', async plan => {
    const db = createMockDb()
    const select = vi.spyOn(db, 'select')
    const cache = createMockCache()
    await cache.set('plan:org-1', plan, 300)
    for (const metric of ['connections', 'workspaces', 'mcpServers'] as const) {
      expect(await checkResourceQuota(db, cache, 'org-1', metric, 1_000_001)).toMatchObject({ allowed: true, current: 1_000_001, limit: Infinity, plan })
    }
    expect(select).not.toHaveBeenCalled()
  })

  it('does not allow retired finite overrides to restore either cap', () => {
    const overrides = Object.fromEntries(['FREE', 'PRO', 'TEAM', 'SCALE', 'ENTERPRISE'].flatMap(plan => [[`PLAN_${plan}_CONNECTIONS`, '1'], [`PLAN_${plan}_WORKSPACES`, '1'], [`PLAN_${plan}_MCP_SERVERS`, '1']]))
    buildPlanLimits({ ...overrides, PLAN_FREE_ACTIONS: '12345' })
    for (const plan of ['free', 'pro', 'team', 'scale', 'enterprise']) expect(getPlanLimits(plan)).toMatchObject({ connections: Infinity, workspaces: Infinity, mcpServers: Infinity })
    expect(getPlanLimits('free').actions).toBe(12345)
  })

  it('keeps the other prepaid resource limits enforced', async () => {
    const cache = createMockCache()
    await cache.set('plan:org-1', 'free', 300)
    expect(await checkResourceQuota(createMockDb(), cache, 'org-1', 'apiKeys', 2)).toMatchObject({ allowed: false, limit: 2, current: 2 })
  })

  it('does not suspend MCP Workspaces or accounts on downgrade or read unlimited collections', async () => {
    const db = createMockDb({ selectResult: Array.from({ length: 26 }, (_, i) => ({ id: `server-${i}`, createdAt: new Date() })) })
    const from = vi.fn()
    const select = db.select
    db.select = (...args: unknown[]) => {
      const chain = select(...args)
      const original = chain.from
      chain.from = (table: unknown) => { from(table); return original(table) }
      return chain
    }
    const update = vi.spyOn(db, 'update')
    expect(await suspendOverLimitResources(db, 'org-1', 'free')).toEqual({ workspaces: 0, connections: 0, mcpServers: 0 })
    expect(from.mock.calls.map(call => call[0])).toEqual([])
    expect(update.mock.calls.map(call => call[0])).toEqual([])
  })
})
