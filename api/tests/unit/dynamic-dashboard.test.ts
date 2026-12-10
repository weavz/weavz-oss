import { describe, expect, it } from 'vitest'
import { getIntegrationMetadata, isIntegrationRegistered } from '@weavz/core/integrations'
import {
  DYNAMIC_DASHBOARD_TYPE,
  isDynamicDashboardEnvelope,
  profileData,
  renderDashboard,
  validateDashboard,
} from '@weavz/dashboard-core'
import { handleMcpRequest } from '../../src/lib/mcp/protocol'

const datasets = [
  {
    id: 'sales',
    label: 'Sales',
    role: 'primary' as const,
    source: { alias: 'crm', action: 'list_deals' },
    data: [
      { stage: 'Qualified', amount: 42000, createdAt: '2026-06-01', token: 'secret-token-value' },
      { stage: 'Proposal', amount: 78000, createdAt: '2026-06-02', token: 'secret-token-value' },
      { stage: 'Qualified', amount: 11000, createdAt: '2026-06-03', token: 'secret-token-value' },
    ],
  },
]

function dashboardDbStub(hasDashboard: boolean) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => hasDashboard ? [{ id: 'tool_dashboard' }] : [],
        }),
      }),
    }),
  } as any
}

function runtimeStub(hasDashboard: boolean) {
  return {
    db: dashboardDbStub(hasDashboard),
    config: {
      publicUrl: 'http://localhost:3000',
      dashboardUrl: 'http://localhost:3001',
    },
  } as any
}

function mcpServerStub() {
  return {
    id: '550e8400-e29b-41d4-a716-446655440100',
    orgId: 'org_test',
    workspaceId: '550e8400-e29b-41d4-a716-446655440101',
    mode: 'TOOL',
    authMode: 'bearer',
  } as any
}

describe('dynamic dashboard integration', () => {
  it('is registered as an auth-free built-in with the intended actions', async () => {
    expect(isIntegrationRegistered('weavz-dynamic-dashboard')).toBe(true)

    const metadata = await getIntegrationMetadata('weavz-dynamic-dashboard')
    expect(metadata?.auth?.type ?? 'NONE').toBe('NONE')
    expect(Object.keys(metadata?.actions || {})).toEqual([
      'profile_data',
      'suggest_dashboard',
      'validate_dashboard',
      'render_dashboard',
    ])
  })

  it('profiles dimensions, metrics, time fields, suggestions, and redacts sensitive fields', () => {
    const profile = profileData({ datasets })
    const sales = profile.datasets[0]

    expect(sales.candidateDimensions).toContain('stage')
    expect(sales.candidateMetrics).toContain('amount')
    expect(sales.candidateTimeFields).toContain('createdAt')
    expect(profile.suggestions.map(suggestion => suggestion.widgetType)).toContain('line')
    expect(sales.fields.map(field => field.name)).not.toContain('token')
    expect(sales.fields.find(field => field.name === '[redacted_field]')?.sensitive).toBe(true)
  })

  it('renders a bounded dashboard envelope with charts and table display data', () => {
    const dashboard = renderDashboard({
      title: 'Pipeline Dashboard',
      intent: 'comparison',
      primaryMetric: 'amount',
      primaryDimension: 'stage',
      datasets,
    })

    expect(isDynamicDashboardEnvelope(dashboard)).toBe(true)
    expect(dashboard.type).toBe(DYNAMIC_DASHBOARD_TYPE)
    expect(dashboard.spec.widgets.length).toBeGreaterThan(1)
    expect(dashboard.spec.widgets.some(widget => widget.type === 'bar')).toBe(true)
    expect(JSON.stringify(dashboard)).not.toContain('secret-token-value')
    expect(JSON.stringify(dashboard)).not.toContain('"token"')
    expect(JSON.stringify(dashboard)).toContain('[redacted_field]')
  })

  it('redacts sensitive keys inside nested arrays and objects', () => {
    const dashboard = renderDashboard({
      title: 'Nested Data',
      datasets: [{
        id: 'events',
        data: [{
          name: 'Login',
          details: [{ token: 'leak-me', authorization: 'Bearer leak-me-too', safe: 'kept' }],
          meta: { cookie: 'leak-cookie', safe: 'kept' },
        }],
      }],
    })
    const serialized = JSON.stringify(dashboard)

    expect(serialized).not.toContain('leak-me')
    expect(serialized).not.toContain('leak-me-too')
    expect(serialized).not.toContain('leak-cookie')
    expect(serialized).not.toContain('"token"')
    expect(serialized).not.toContain('"authorization"')
    expect(serialized).not.toContain('"cookie"')
    expect(serialized).toContain('[redacted_field]')
    expect(serialized).toContain('kept')
  })

  it('keeps very wide dashboard envelopes under the serialized size limit', () => {
    const wideRows = Array.from({ length: 120 }, (_, rowIndex) => Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [`field_${index}`, `row_${rowIndex}_value_${index}_${'x'.repeat(2000)}`]),
    ))
    const dashboard = renderDashboard({
      title: 'Wide Data',
      datasets: [{ id: 'wide', data: wideRows }],
    })
    const bytes = new TextEncoder().encode(JSON.stringify(dashboard)).byteLength

    expect(bytes).toBeLessThanOrEqual(256 * 1024)
    expect(dashboard.warnings.join('\n')).toContain('256 KB')
  })

  it('validates dashboard specs and reports repair hints', () => {
    const result = validateDashboard({
      datasets,
      spec: {
        layout: { sections: [{ id: 'main', columns: 1, widgetIds: ['missing'] }] },
        widgets: [{ id: 'w1', type: 'unknown' as any, title: 'Bad', datasetId: 'missing' }],
      },
    })

    expect(result.valid).toBe(false)
    expect(result.blockingIssues.join('\n')).toContain('Unknown widget type')
    expect(result.blockingIssues.join('\n')).toContain('unknown dataset')
  })

  it('rejects invalid explicit specs during rendering', () => {
    expect(() => renderDashboard({
      title: 'Bad Dashboard',
      datasets,
      spec: {
        layout: { sections: [{ id: 'main', columns: 1, widgetIds: ['missing'] }] },
        widgets: [{ id: 'w1', type: 'unknown' as any, title: 'Bad', datasetId: 'missing' }],
      },
    })).toThrow(/Unknown widget type/)
  })

  it('emits warnings when dataset limits are applied', () => {
    const manyDatasets = Array.from({ length: 11 }, (_, index) => ({
      id: `dataset_${index + 1}`,
      data: [{ name: `Row ${index + 1}`, value: index }],
    }))

    const profile = profileData({ datasets: manyDatasets })

    expect(profile.stats.datasetCount).toBe(10)
    expect(profile.warnings).toContain('Only the first 10 datasets were used.')
  })

  it('lists and reads the MCP UI resource only when the dashboard integration is configured', async () => {
    const listed = await handleMcpRequest(
      dashboardDbStub(true),
      runtimeStub(true),
      mcpServerStub(),
      { jsonrpc: '2.0', id: 1, method: 'resources/list', params: {} },
    ) as any
    expect(listed.result.resources.some((resource: any) => resource.uri === 'ui://weavz/dynamic-dashboard-v2.html')).toBe(true)

    const read = await handleMcpRequest(
      dashboardDbStub(true),
      runtimeStub(true),
      mcpServerStub(),
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'ui://weavz/dynamic-dashboard.html' } },
    ) as any
    expect(read.result.contents[0].mimeType).toBe('text/html;profile=mcp-app')
    expect(read.result.contents[0].text).toContain('weavz.dynamic_dashboard')

    const missing = await handleMcpRequest(
      dashboardDbStub(false),
      runtimeStub(false),
      mcpServerStub(),
      { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://weavz/dynamic-dashboard.html' } },
    ) as any
    expect(missing.error.message).toBe('Resource not found')
  })
})
