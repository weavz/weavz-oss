import { describe, expect, it } from 'vitest'
import type { PersonalApp } from '../../../dashboard/src/lib/api'
import { appsNeedingAttention, attentionNextStep } from '../../../dashboard/src/lib/personal-apps-attention'

const app = (overrides: Partial<PersonalApp> = {}): PersonalApp => ({
  available: true, advanced: false, workspaceIntegrationId: 'one', alias: 'mail', integrationName: 'gmail', displayName: 'Gmail', logoUrl: null,
  connectionStrategy: 'per_user', requiresConnection: true, connection: { id: 'connection', displayName: 'Account', status: 'EXPIRED' }, connected: false, shared: false, ...overrides,
})

describe('personal account recovery', () => {
  it('surfaces failed and expired accounts while excluding active and account-free apps', () => {
    const expired = app(), failed = app({ connection: { id: 'other', displayName: 'Account', status: 'ERROR' } })
    expect(appsNeedingAttention([expired, failed, app({ connection: null }), app({ connected: true, connection: { id: 'active', displayName: 'Account', status: 'ACTIVE' } }), app({ requiresConnection: false })])).toEqual([expired, failed])
    expect(appsNeedingAttention([app({ available: false, requiresConnection: false })])).toHaveLength(1)
    expect(appsNeedingAttention([app({ connectionAmbiguous: true, connection: null })])).toHaveLength(1)
  })
  it('offers a safe next step for the app state and role', () => {
    expect(attentionNextStep(app({ available: false }), true)).toBe('retry')
    expect(attentionNextStep(app({ shared: true }), false)).toBe('ask-owner')
    expect(attentionNextStep(app({ advanced: true }), true)).toBe('settings')
    expect(attentionNextStep(app({ connectionAmbiguous: true }), false)).toBe('settings')
    expect(attentionNextStep(app({ shared: true }), true)).toBe('reconnect')
    expect(attentionNextStep(app(), false)).toBe('reconnect')
  })
})
