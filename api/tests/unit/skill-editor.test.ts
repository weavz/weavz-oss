import { describe, expect, it } from 'vitest'
import { canWriteSkill, emptySkill, importSkillMarkdown, skillContent, skillContextKey, skillSlug, validateSkillDraft } from '../../../dashboard/src/components/skills/editor-state'

describe('Skills editor import and validation', () => {
  it('imports SKILL.md as text and ignores permission-like frontmatter', () => {
    const markdown = '---\nname: Account brief\ndescription: Prepare for a customer call\nscope: workspace\nendUserId: another-user\nenabled: false\n---\n# Task\n<script>globalThis.compromised=true</script>'
    const draft = importSkillMarkdown(markdown)
    expect(draft).toMatchObject({ name: 'Account brief', slug: 'account-brief', description: 'Prepare for a customer call', markdown, enabled: true })
    expect('scope' in draft).toBe(false)
    expect('endUserId' in draft).toBe(false)
    expect((globalThis as any).compromised).toBeUndefined()
  })
  it('preserves explicitly edited metadata when importing replacement instructions', () => {
    const current = { ...emptySkill(), name: 'My name', slug: 'my-slug', description: 'My description' }
    expect(importSkillMarkdown('---\nname: Other name\n---\n# Other task', current)).toMatchObject({ name: 'My name', slug: 'my-slug', description: 'My description' })
  })
  it('accepts the exact UTF-8 byte limit and rejects larger or binary-like imports', () => {
    expect(importSkillMarkdown('é'.repeat(32768)).markdown).toHaveLength(32768)
    expect(() => importSkillMarkdown('é'.repeat(32769))).toThrow('64 KiB')
    expect(() => importSkillMarkdown('# Task\0binary')).toThrow('plain-text')
  })
  it('validates the draft without sending an empty or oversized instruction document', () => {
    expect(validateSkillDraft(emptySkill())).toContain('name')
    const valid = importSkillMarkdown('# Prepare a brief\nRead the selected records.')
    expect(validateSkillDraft(valid)).toBeUndefined()
    expect(validateSkillDraft({ ...valid, slug: '../escape' })).toContain('slug')
    expect(validateSkillDraft({ ...valid, markdown: ' ' })).toContain('instructions')
    expect(validateSkillDraft({ ...valid, tags: Array(13).fill('tag') })).toContain('12 tags')
  })
  it('keeps authority, workspace and library distinct for asynchronous UI context fences', () => {
    const key = skillContextKey('org:user', 'workspace', 'end_user')
    expect(skillContextKey('org:other-user', 'workspace', 'end_user')).not.toBe(key)
    expect(skillContextKey('org:user', 'other-workspace', 'end_user')).not.toBe(key)
    expect(skillContextKey('org:user', 'workspace', 'workspace')).not.toBe(key)
    expect(skillContextKey('a:b', 'c', 'end_user')).not.toBe(skillContextKey('a', 'b:c', 'end_user'))
  })
  it('copies only authored content, never scope, identity or version selectors', () => {
    const content = skillContent({ ...importSkillMarkdown('# Brief'), scope: 'workspace', endUserId: 'foreign', version: 99 } as any)
    expect(Object.keys(content).sort()).toEqual(['description', 'enabled', 'markdown', 'name', 'slug', 'tags'])
    expect(skillSlug('Café Account / Brief')).toBe('cafe-account-brief')
  })
  it('clamps delayed server permissions with current workspace authority', () => {
    // A manager response can arrive after a fresh role refresh demotes the viewer.
    expect(canWriteSkill('workspace', true, false)).toBe(false)
    expect(canWriteSkill('workspace', true, true)).toBe(true)
    expect(canWriteSkill('workspace', false, true)).toBe(false)
    expect(canWriteSkill('end_user', true, false)).toBe(true)
    expect(canWriteSkill('end_user', false, true)).toBe(false)
  })
})
