import { describe, it, expect, beforeAll } from 'vitest'
import type { InputPartial } from '@weavz/core/db'

// ============================================================================
// Test helpers
// ============================================================================

function makePartial(overrides: Partial<InputPartial> = {}): InputPartial {
  return {
    id: overrides.id || crypto.randomUUID(),
    orgId: overrides.orgId || crypto.randomUUID(),
    workspaceId: overrides.workspaceId || crypto.randomUUID(),
    integrationName: overrides.integrationName || 'slack',
    workspaceIntegrationId: overrides.workspaceIntegrationId ?? null,
    integrationAlias: overrides.integrationAlias ?? null,
    actionName: overrides.actionName ?? null,
    triggerName: overrides.triggerName ?? null,
    name: overrides.name || 'test-partial',
    description: overrides.description ?? null,
    values: overrides.values ?? {},
    enforcedKeys: overrides.enforcedKeys ?? [],
    isDefault: overrides.isDefault ?? false,
    createdAt: overrides.createdAt || new Date(),
    updatedAt: overrides.updatedAt || new Date(),
  }
}

// ============================================================================
// mergePartialValues
// ============================================================================

describe('mergePartialValues', () => {
  let mergePartialValues: typeof import('../../src/lib/partials/resolve').mergePartialValues

  beforeAll(async () => {
    const mod = await import('../../src/lib/partials/resolve')
    mergePartialValues = mod.mergePartialValues
  })

  it('returns empty object when all inputs are empty', () => {
    const result = mergePartialValues({}, [], {})
    expect(result).toEqual({})
  })

  it('passes through inputDefaults when no partials or runtime input', () => {
    const result = mergePartialValues({ channel: '#general' }, [], {})
    expect(result).toEqual({ channel: '#general' })
  })

  it('passes through runtime input when no partials', () => {
    const result = mergePartialValues({}, [], { channel: '#support' })
    expect(result).toEqual({ channel: '#support' })
  })

  it('merges non-enforced partial values', () => {
    const partial = makePartial({
      values: { channel: '#alerts', username: 'Bot' },
      enforcedKeys: [],
    })
    const result = mergePartialValues({}, [partial], {})
    expect(result).toEqual({ channel: '#alerts', username: 'Bot' })
  })

  it('runtime input overrides non-enforced partial values', () => {
    const partial = makePartial({
      values: { channel: '#alerts', username: 'Bot' },
      enforcedKeys: [],
    })
    const result = mergePartialValues({}, [partial], { channel: '#support' })
    expect(result).toEqual({ channel: '#support', username: 'Bot' })
  })

  it('enforced values override runtime input', () => {
    const partial = makePartial({
      values: { channel: '#locked', username: 'Bot' },
      enforcedKeys: ['channel'],
    })
    const result = mergePartialValues({}, [partial], { channel: '#override-attempt', username: 'User' })
    expect(result).toEqual({ channel: '#locked', username: 'User' })
  })

  it('enforced values override inputDefaults', () => {
    const partial = makePartial({
      values: { channel: '#locked' },
      enforcedKeys: ['channel'],
    })
    const result = mergePartialValues({ channel: '#default' }, [partial], {})
    expect(result).toEqual({ channel: '#locked' })
  })

  it('shallow merge confirmed — nested objects are replaced not deep-merged', () => {
    const partial = makePartial({
      values: { fields: { a: 1 } },
      enforcedKeys: [],
    })
    const result = mergePartialValues({}, [partial], { fields: { b: 2 } })
    expect(result).toEqual({ fields: { b: 2 } })
  })

  it('multiple partials stack correctly — later overrides earlier', () => {
    const p1 = makePartial({
      values: { channel: '#general', unfurl_links: false },
      enforcedKeys: [],
    })
    const p2 = makePartial({
      values: { channel: '#support', username: 'SupportBot' },
      enforcedKeys: [],
    })
    const result = mergePartialValues({}, [p1, p2], {})
    expect(result).toEqual({ channel: '#support', unfurl_links: false, username: 'SupportBot' })
  })

  it('enforced keys from multiple partials all apply', () => {
    const p1 = makePartial({
      values: { channel: '#locked1' },
      enforcedKeys: ['channel'],
    })
    const p2 = makePartial({
      values: { username: 'LockedBot' },
      enforcedKeys: ['username'],
    })
    const result = mergePartialValues({}, [p1, p2], { channel: '#try', username: 'try' })
    expect(result).toEqual({ channel: '#locked1', username: 'LockedBot' })
  })

  it('full merge order: inputDefaults → partials → runtime → enforced', () => {
    const partial = makePartial({
      values: { a: 'partial', b: 'partial', c: 'partial-enforced' },
      enforcedKeys: ['c'],
    })
    const result = mergePartialValues(
      { a: 'default', d: 'default' },
      [partial],
      { a: 'runtime', c: 'runtime-attempt' },
    )
    expect(result).toEqual({ a: 'runtime', b: 'partial', c: 'partial-enforced', d: 'default' })
  })
})

// ============================================================================
// getEnforcedKeys
// ============================================================================

describe('getEnforcedKeys', () => {
  let getEnforcedKeys: typeof import('../../src/lib/partials/resolve').getEnforcedKeys

  beforeAll(async () => {
    const mod = await import('../../src/lib/partials/resolve')
    getEnforcedKeys = mod.getEnforcedKeys
  })

  it('returns empty set for no partials', () => {
    const result = getEnforcedKeys([])
    expect(result.size).toBe(0)
  })

  it('collects keys from single partial', () => {
    const partial = makePartial({ enforcedKeys: ['a', 'b'] })
    const result = getEnforcedKeys([partial])
    expect(result).toEqual(new Set(['a', 'b']))
  })

  it('deduplicates across partials', () => {
    const p1 = makePartial({ enforcedKeys: ['a', 'b'] })
    const p2 = makePartial({ enforcedKeys: ['b', 'c'] })
    const result = getEnforcedKeys([p1, p2])
    expect(result).toEqual(new Set(['a', 'b', 'c']))
  })

  it('handles partials with empty enforcedKeys', () => {
    const partial = makePartial({ enforcedKeys: [] })
    const result = getEnforcedKeys([partial])
    expect(result.size).toBe(0)
  })
})

// ============================================================================
// validatePartialsForOperation
// ============================================================================

describe('validatePartialsForOperation', () => {
  let validatePartialsForOperation: typeof import('../../src/lib/partials/resolve').validatePartialsForOperation
  let PartialScopeMismatchError: typeof import('../../src/lib/partials/resolve').PartialScopeMismatchError

  beforeAll(async () => {
    const mod = await import('../../src/lib/partials/resolve')
    validatePartialsForOperation = mod.validatePartialsForOperation
    PartialScopeMismatchError = mod.PartialScopeMismatchError
  })

  it('allows integration-wide partials for an operation', () => {
    const partial = makePartial({ integrationName: 'slack', actionName: null })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).not.toThrow()
  })

  it('allows action-specific partials for the matching action', () => {
    const partial = makePartial({ integrationName: 'slack', actionName: 'send_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).not.toThrow()
  })

  it('allows trigger-specific partials for the matching trigger', () => {
    const partial = makePartial({ integrationName: 'slack', triggerName: 'new_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'trigger', 'new_message')).not.toThrow()
  })

  it('allows alias-scoped partials for the matching alias', () => {
    const partial = makePartial({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message', 'slack_bot')).not.toThrow()
  })

  it('rejects unaliased partials for aliased executions', () => {
    const partial = makePartial({ integrationName: 'slack', integrationAlias: null, actionName: 'send_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message', 'slack_bot')).toThrow(PartialScopeMismatchError)
  })

  it('rejects alias-scoped partials for a different alias', () => {
    const partial = makePartial({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message', 'slack_user')).toThrow(PartialScopeMismatchError)
  })

  it('rejects alias-scoped partials when no alias target is resolved', () => {
    const partial = makePartial({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).toThrow(PartialScopeMismatchError)
  })

  it('rejects partials from a different integration', () => {
    const partial = makePartial({ integrationName: 'gmail', actionName: null, name: 'gmail-defaults' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).toThrow(PartialScopeMismatchError)
  })

  it('rejects action partials for a different action', () => {
    const partial = makePartial({ integrationName: 'slack', actionName: 'archive_channel', name: 'archive-only' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).toThrow(PartialScopeMismatchError)
  })

  it('rejects trigger partials during action execution', () => {
    const partial = makePartial({ integrationName: 'slack', triggerName: 'new_message', name: 'trigger-only' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'action', 'send_message')).toThrow(PartialScopeMismatchError)
  })

  it('rejects action partials during trigger execution', () => {
    const partial = makePartial({ integrationName: 'slack', actionName: 'send_message', name: 'action-only' })
    expect(() => validatePartialsForOperation([partial], 'slack', 'trigger', 'new_message')).toThrow(PartialScopeMismatchError)
  })
})

// ============================================================================
// Error classes
// ============================================================================

describe('Error classes', () => {
  it('PartialNotFoundError has correct message', async () => {
    const { PartialNotFoundError } = await import('../../src/lib/partials/resolve')
    const err = new PartialNotFoundError('test-ref')
    expect(err.message).toBe('Input partial not found: test-ref')
    expect(err.name).toBe('PartialNotFoundError')
  })

  it('PartialAccessDeniedError has correct message', async () => {
    const { PartialAccessDeniedError } = await import('../../src/lib/partials/resolve')
    const err = new PartialAccessDeniedError('test-ref')
    expect(err.message).toBe('Access denied to input partial: test-ref')
    expect(err.name).toBe('PartialAccessDeniedError')
  })

  it('PartialScopeMismatchError has correct message', async () => {
    const { PartialScopeMismatchError } = await import('../../src/lib/partials/resolve')
    const err = new PartialScopeMismatchError('test-partial', 'targets gmail, not slack')
    expect(err.message).toBe("Input partial 'test-partial' targets gmail, not slack")
    expect(err.name).toBe('PartialScopeMismatchError')
  })
})
