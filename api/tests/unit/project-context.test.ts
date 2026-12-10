import { describe, expect, it } from 'vitest'
import { isProjectManager, parseProjectMetadata } from '../../src/lib/workspaces/project-context'

describe('Project settings metadata boundary', () => {
  it('accepts empty metadata and preserves unrelated fields in both namespaces', () => {
    expect(parseProjectMetadata(null)).toEqual({ metadata: {}, dashboard: {} })
    const metadata = { spendCapCents: 1200, custom: { keep: true }, weavzDashboard: { theme: 'paper', defaultWorkspaceId: '10000000-0000-4000-8000-000000000001' } }
    expect(parseProjectMetadata(JSON.stringify(metadata))).toEqual({ metadata, dashboard: metadata.weavzDashboard, defaultWorkspaceId: metadata.weavzDashboard.defaultWorkspaceId })
  })
  it.each(['', 'opaque', 'null', '[]', '"legacy"', '123', '{"weavzDashboard":null}', '{"weavzDashboard":[]}'])('rejects unsupported metadata without inventing a default: %s', value => {
    expect(() => parseProjectMetadata(value)).toThrow('review')
  })
  it.each([false, 'bad', null])('marks malformed references unavailable while keeping supported metadata repairable', reference => {
    const metadata = { weavzDashboard: { defaultWorkspaceId: reference, retained: true } }
    expect(parseProjectMetadata(JSON.stringify(metadata))).toEqual({ metadata, dashboard: metadata.weavzDashboard, invalidDefault: true })
  })
  it('uses exact current role tokens', () => {
    expect(isProjectManager('member, admin')).toBe(true)
    expect(isProjectManager('owner')).toBe(true)
    expect(isProjectManager('administrator')).toBe(false)
    expect(isProjectManager()).toBe(false)
  })
})
