import { describe, expect, it } from 'vitest'
import { requestActivitySource } from '../../src/lib/activity/source'
import type { AuthContext } from '@weavz/core/auth'

describe('trusted activity source for billing', () => {
  it.each(['api_key', 'service_key', 'mcp_bearer'] as const)('does not let %s select the playground billing exemption', authMethod => {
    const context: AuthContext = { orgId: 'org', authMethod }
    expect(requestActivitySource(context, { source: 'playground' })).not.toBe('playground')
    expect(requestActivitySource(context, { source: 'playground', weavzSource: 'sdk' })).toBe('sdk')
  })
  it('requires current dashboard identity and membership for the preview source', () => {
    expect(requestActivitySource({ orgId: 'org', authMethod: 'session', userId: 'random-user', role: 'member' }, { source: 'playground' })).toBe('playground')
    expect(requestActivitySource({ orgId: 'org', authMethod: 'session', userId: 'random-user' }, { source: 'playground' })).toBe('dashboard')
    expect(requestActivitySource({ orgId: 'org', authMethod: 'session', role: 'owner' }, { source: 'playground' })).toBe('dashboard')
    expect(requestActivitySource(undefined, { source: 'playground' })).toBe('api')
  })
})
