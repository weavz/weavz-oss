import type { SkillContent, SkillScope } from './types'

export const MAX_SKILL_BYTES = 64 * 1024
export const emptySkill = (): SkillContent => ({ slug: '', name: '', description: '', markdown: '', tags: [], enabled: true })
export function skillSlug(name: string) {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64)
}
export function importSkillMarkdown(markdown: string, current = emptySkill()): SkillContent {
  if (new TextEncoder().encode(markdown).byteLength > MAX_SKILL_BYTES) throw new Error('Choose a SKILL.md file of 64 KiB or smaller.')
  if (markdown.includes('\0')) throw new Error('Choose a plain-text Markdown file.')
  // Read simple metadata as text only. Never evaluate YAML, HTML or scripts.
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? ''
  const field = (key: string) => frontmatter.match(new RegExp('^' + key + ':\\s*(.+)$', 'mi'))?.[1]?.trim().replace(/^['"]|['"]$/g, '')
  const name = current.name || field('name') || markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || 'New skill'
  return { ...current, name: name.slice(0, 120), slug: current.slug || skillSlug(name) || 'new-skill', description: current.description || (field('description') ?? '').slice(0, 500), markdown }
}
export function validateSkillDraft(draft: SkillContent): string | undefined {
  if (!draft.name.trim() || draft.name.trim().length > 120) return 'Enter a name of 1–120 characters.'
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(draft.slug)) return 'Use a slug of up to 64 lowercase letters, numbers and hyphens.'
  if (draft.description.trim().length > 500) return 'Keep the description to 500 characters.'
  if (!draft.markdown.trim()) return 'Add the task instructions before saving.'
  if (draft.markdown.includes('\0')) return 'Use plain-text Markdown instructions.'
  if (new TextEncoder().encode(draft.markdown).byteLength > MAX_SKILL_BYTES) return 'Keep the instructions to 64 KiB or smaller.'
  if (draft.tags.length > 12 || draft.tags.some(tag => !tag.trim() || tag.trim().length > 32)) return 'Use up to 12 tags, each 1–32 characters.'
}
export function skillContent(record: SkillContent): SkillContent {
  return { slug: record.slug, name: record.name, description: record.description, markdown: record.markdown, tags: [...record.tags], enabled: record.enabled }
}
export function skillContextKey(authorityKey: string, workspaceId: string | undefined, scope: string) {
  return JSON.stringify([authorityKey, workspaceId ?? null, scope])
}
export function canWriteSkill(scope: SkillScope, serverAllowed: boolean, canManageOrganization: boolean) {
  return serverAllowed && (scope === 'end_user' || canManageOrganization)
}
