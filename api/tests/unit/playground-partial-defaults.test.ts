import { describe, expect, it } from 'vitest'
import type { InputPartial } from '../../../dashboard/src/lib/api'
import { mergePartialValues, selectDefaultPartials } from '../../../dashboard/src/lib/partial-utils'

function partial(overrides: Partial<InputPartial>): InputPartial {
  return {
    id: 'base', orgId: 'org', workspaceId: 'workspace', integrationName: 'app',
    workspaceIntegrationId: 'config', integrationAlias: 'app', actionName: null,
    triggerName: null, name: 'saved', description: null, values: {}, enforcedKeys: [],
    isDefault: true, createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  }
}

describe('Testing saved input defaults', () => {
  it('matches server precedence, including historical duplicates and enforced values', () => {
    const defaults = selectDefaultPartials([
      partial({ id: 'action', actionName: 'read', values: { value: 'action' }, enforcedKeys: ['value'] }),
      partial({ id: 'old', values: { value: 'old' } }),
      partial({ id: 'new', updatedAt: '2026-02-01T00:00:00.000Z', values: { value: 'general' } }),
      partial({ id: 'other-alias', integrationAlias: 'other', values: { value: 'wrong' } }),
      partial({ id: 'trigger', triggerName: 'read', values: { value: 'wrong' } }),
    ], 'action', 'read', 'app')
    expect(defaults.map(item => item.id)).toEqual(['new', 'action'])
    expect(mergePartialValues({}, defaults, { value: 'runtime' })).toEqual({ value: 'action' })
  })

  it('selects trigger defaults only and uses the same stable tie break as the server', () => {
    const defaults = selectDefaultPartials([
      partial({ id: 'z', integrationAlias: null, triggerName: 'changed' }),
      partial({ id: 'a', integrationAlias: null, triggerName: 'changed' }),
      partial({ id: 'action', integrationAlias: null, actionName: 'changed' }),
      partial({ id: 'other-alias', triggerName: 'changed' }),
    ], 'trigger', 'changed', null)
    expect(defaults.map(item => item.id)).toEqual(['a'])
  })
})
