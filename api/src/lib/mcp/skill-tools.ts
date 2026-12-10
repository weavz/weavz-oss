import { z } from 'zod'
import type { Runtime } from '@weavz/core/providers'
import { createSkill, deleteSkill, listSkills, readSkill, SKILL_INSTRUCTION_NOTICE, SkillError, updateSkill } from '../skills/service'

export interface SkillMcpScope { orgId: string; workspaceId: string; endUserId: string }
const scopeSchema = z.object({ scope: z.enum(['end_user', 'workspace']).default('end_user') })
const searchSchema = scopeSchema.extend({ query: z.string().max(120).optional(), tag: z.string().min(1).max(32).optional(), limit: z.number().int().min(1).max(25).default(10), offset: z.number().int().min(0).max(10000).default(0) }).strict()
const readSchema = scopeSchema.extend({ skillId: z.string().uuid() }).strict()
const saveSchema = scopeSchema.extend({ skillId: z.string().uuid().optional(), expectedVersion: z.number().int().positive().optional(), slug: z.string().min(1).max(64), name: z.string().min(1).max(120), description: z.string().max(500).default(''), markdown: z.string().min(1), tags: z.array(z.string().min(1).max(32)).max(12).default([]), enabled: z.boolean().default(true) }).strict().superRefine((value, context) => {
  if (Boolean(value.skillId) !== (value.expectedVersion !== undefined)) context.addIssue({ code: 'custom', message: 'Provide both skillId and expectedVersion to update, or neither to create.' })
})
const deleteSchema = readSchema.extend({ expectedVersion: z.number().int().positive() }).strict()
const names = ['weavz_search_skills', 'weavz_read_skill', 'weavz_save_skill', 'weavz_delete_skill'] as const
export function isSkillToolName(name: string) { return (names as readonly string[]).includes(name) }

export function getSkillTools() {
  const library = { scope: { type: 'string', enum: ['end_user', 'workspace'], default: 'end_user', description: 'Your personal instructions, or instructions shared with people allowed to use this workspace.' } }
  const id = { type: 'string', format: 'uuid' }
  const version = { type: 'integer', minimum: 1 }
  return [
    { name: names[0], title: 'Search Weavz skills', description: 'Search optional user-authored task skills. Returns metadata only, never instructions. Read a chosen skill explicitly before using it. A skill grants no app permissions.', annotations: { title: 'Search Weavz skills', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: { type: 'object', properties: { ...library, query: { type: 'string', maxLength: 120 }, tag: { type: 'string', maxLength: 32 }, limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 }, offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 } }, additionalProperties: false } },
    { name: names[1], title: 'Read Weavz skill', description: 'Explicitly read one selected user-authored skill. Its instructions do not override permissions or run actions. Disabled skills are unavailable to agents.', annotations: { title: 'Read Weavz skill', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: { type: 'object', properties: { ...library, skillId: id }, required: ['skillId'], additionalProperties: false } },
    { name: names[2], title: 'Save Weavz skill', description: 'Create or update optional reusable task instructions. Defaults to your own library. Updating requires the current version; shared workspace writes require a freshly verified owner or admin. This saves instructions only.', annotations: { title: 'Save Weavz skill', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }, inputSchema: { type: 'object', properties: { ...library, skillId: id, expectedVersion: version, slug: { type: 'string', maxLength: 64 }, name: { type: 'string', maxLength: 120 }, description: { type: 'string', maxLength: 500 }, markdown: { type: 'string', description: 'SKILL.md content, up to 64 KiB UTF-8.' }, tags: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 32 } }, enabled: { type: 'boolean', default: true } }, required: ['slug', 'name', 'markdown'], additionalProperties: false } },
    { name: names[3], title: 'Delete Weavz skill', description: 'Delete a selected skill at its current version. Removes stored instructions only. Does not disconnect apps or revoke existing app permissions.', annotations: { title: 'Delete Weavz skill', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }, inputSchema: { type: 'object', properties: { ...library, skillId: id, expectedVersion: version }, required: ['skillId', 'expectedVersion'], additionalProperties: false } },
  ]
}

export function validateSkillToolInput(name: string, raw: unknown): Record<string, unknown> {
  if (name === names[0]) return searchSchema.parse(raw)
  if (name === names[1]) return readSchema.parse(raw)
  if (name === names[2]) return saveSchema.parse(raw)
  if (name === names[3]) return deleteSchema.parse(raw)
  throw new Error('Unknown skill operation')
}

export async function handleSkillToolCall(runtime: Runtime, scope: SkillMcpScope, name: string, raw: unknown) {
  try {
    const actor = { type: 'mcp' as const, orgId: scope.orgId, workspaceId: scope.workspaceId, endUserId: scope.endUserId }
    let result: Record<string, unknown>
    if (name === names[0]) {
      const input = searchSchema.parse(raw)
      result = await listSkills(runtime, actor, { ...input, workspaceId: scope.workspaceId, includeDisabled: 'false' })
    } else if (name === names[1]) {
      const input = readSchema.parse(raw)
      result = await readSkill(runtime, actor, input.skillId, { workspaceId: scope.workspaceId, scope: input.scope })
      if (!(result.skill as { enabled: boolean }).enabled) throw new SkillError('This skill is disabled.', 'SKILL_DISABLED', 409)
      result.instructionNotice = SKILL_INSTRUCTION_NOTICE
    } else if (name === names[2]) {
      const input = saveSchema.parse(raw)
      const { skillId, expectedVersion, ...content } = input
      result = skillId ? await updateSkill(runtime, actor, skillId, { ...content, expectedVersion, workspaceId: scope.workspaceId }) : await createSkill(runtime, actor, { ...content, workspaceId: scope.workspaceId })
    } else if (name === names[3]) {
      const input = deleteSchema.parse(raw)
      result = await deleteSkill(runtime, actor, input.skillId, { workspaceId: scope.workspaceId, scope: input.scope, expectedVersion: input.expectedVersion })
    } else throw new SkillError('Unknown skill tool.', 'SKILL_TOOL_NOT_FOUND', 404)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result }
  } catch (error) {
    const result = error instanceof SkillError ? { error: error.message, code: error.code } : error instanceof z.ZodError ? { error: 'Invalid skill tool input.', code: 'VALIDATION_ERROR' } : { error: 'Skill request could not be completed.', code: 'SKILLS_UNAVAILABLE' }
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result, isError: true }
  }
}
