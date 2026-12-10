import { describe, expect, it } from 'vitest'
import { skillWorkspaceChange } from '../../../dashboard/src/components/skills/navigation-state'

const available = ['personal-workspace', 'team-workspace']
describe('Skills workspace navigation guard', () => {
  it('requires explicit discard for a dirty draft before switching to an available workspace', () => {
    expect(skillWorkspaceChange(available[0], available[1], available, { dirty: true, saving: false })).toBe('confirm')
    expect(skillWorkspaceChange(available[0], available[1], available, { dirty: false, saving: false })).toBe('switch')
  })
  it('never opens a discard prompt for the same workspace or an unavailable workspace', () => {
    const dirty = { dirty: true, saving: false }
    expect(skillWorkspaceChange(available[0], available[0], available, dirty)).toBe('ignore')
    expect(skillWorkspaceChange(available[0], 'foreign-workspace', available, dirty)).toBe('ignore')
    expect(skillWorkspaceChange(available[0], '', available, dirty)).toBe('ignore')
  })
  it('keeps the current workspace during a pending save, even when the draft was clean', () => {
    expect(skillWorkspaceChange(available[0], available[1], available, { dirty: true, saving: true })).toBe('saving')
    expect(skillWorkspaceChange(available[0], available[1], available, { dirty: false, saving: true })).toBe('saving')
  })
})
