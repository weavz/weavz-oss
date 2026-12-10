import { describe, expect, it } from 'vitest'
import { savedInputEditorPatch } from '../../../dashboard/src/lib/saved-input-editor'
import type { InputPartial } from '../../../dashboard/src/lib/api'
const prior = { name: 'Support channel', description: null, values: { channel: 'support', nullable: null, empty: [], enabled: false, count: 0 }, enforcedKeys: ['channel', 'nullable'], isDefault: false } as unknown as InputPartial
const draft = () => ({ name: prior.name, description: '', values: { ...prior.values }, enforcedKeys: [...prior.enforcedKeys], isDefault: false })
describe('saved input editor preservation', () => {
  it('does not write anything for a no-op, including empty values and existing locks', () => {
    expect(savedInputEditorPatch(prior, draft())).toEqual({})
  })
  it('changes only the name while keeping unrepresented values and locks', () => {
    expect(savedInputEditorPatch(prior, { ...draft(), name: 'Renamed' })).toEqual({ name: 'Renamed' })
  })
  it('edits one field while preserving unrelated null/empty/false/zero values', () => {
    expect(savedInputEditorPatch(prior, { ...draft(), values: { ...prior.values, channel: 'finance' } })).toEqual({ values: { ...prior.values, channel: 'finance' } })
  })
  it('removes a deliberately cleared value and its lock', () => {
    const result = savedInputEditorPatch(prior, { ...draft(), values: { ...prior.values, channel: '' } })
    expect(result.values).toEqual({ nullable: null, empty: [], enabled: false, count: 0 })
    expect(result.enforcedKeys).toEqual(['nullable'])
  })
  it('only enables automatic application on explicit opt-in', () => {
    expect(savedInputEditorPatch(prior, { ...draft(), isDefault: true })).toEqual({ isDefault: true })
  })
})
