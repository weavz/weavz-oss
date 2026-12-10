import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findCatalogApps } from '../../../dashboard/src/lib/app-discovery'
import type { IntegrationSummary } from '../../../dashboard/src/lib/api'

describe('discovery task evaluation', () => {
  it('measures exact and task queries against checked-in app metadata', () => {
    const metadata = JSON.parse(readFileSync(new URL('../../../packages/core/src/integrations/integration-metadata-cache.json', import.meta.url), 'utf8')) as Record<string, IntegrationSummary>
    const catalog = Object.values(metadata).map(item => ({ ...item, categories: item.categories ?? [], authOptions: item.authOptions ?? [], logoUrl: '', actionCount: 0, triggerCount: 0 }))
    const cases = JSON.parse(readFileSync(new URL('../fixtures/app-discovery-task-evaluation.json', import.meta.url), 'utf8')) as Array<{ query: string; relevant: string[] }>
    expect(cases.every(item => item.relevant.every(name => catalog.some(app => app.name === name)))).toBe(true)
    const labeled = cases.filter(item => item.relevant.length)
    const results = labeled.map(item => {
      const text = item.query.toLowerCase()
      const baseline = catalog.filter(app => `${app.displayName} ${app.name} ${app.description}`.toLowerCase().includes(text))
      const current = findCatalogApps(catalog, item.query, 'all', null)
      return { query: item.query, baseline: baseline.some(app => item.relevant.includes(app.name)), found: current.some(app => item.relevant.includes(app.name)), top3: current.slice(0, 3).some(app => item.relevant.includes(app.name)) }
    })
    const metrics = { total: results.length, baseline: results.filter(item => item.baseline).length, found: results.filter(item => item.found).length, top3: results.filter(item => item.top3).length, misses: results.filter(item => !item.found).map(item => item.query) }
    console.log('discovery evaluation:', JSON.stringify(metrics))
    expect(findCatalogApps(catalog, cases[cases.length - 1].query, 'all', null)).toEqual([])
    expect(metrics.found).toBe(19)
    expect(metrics.top3).toBe(19)
  })
})
