import { z } from 'zod'

export const MAX_SKILL_MARKDOWN_BYTES = 64 * 1024
export const MAX_SKILLS_PER_LIBRARY = 200
export const MAX_SKILLS_PER_ORG = 1000

const markdown = z.string().min(1).refine(value => new TextEncoder().encode(value).byteLength <= MAX_SKILL_MARKDOWN_BYTES, 'Skill instructions must be 64 KiB or smaller')
const slug = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, numbers and hyphens')
const name = z.string().trim().min(1).max(120)
const description = z.string().trim().max(500)
const tags = z.array(z.string().trim().min(1).max(32)).max(12).transform(values => [...new Set(values)])

export const skillScopeSchema = z.enum(['end_user', 'workspace'])
export const skillLibrarySchema = z.object({
  workspaceId: z.string().uuid(),
  scope: skillScopeSchema.default('end_user'),
  endUserId: z.string().trim().min(1).max(255).optional(),
})

export const skillContentSchema = z.object({
  slug,
  name,
  description: description.default(''),
  markdown,
  tags: tags.default([]),
  enabled: z.boolean().default(true),
})
export const createSkillSchema = skillLibrarySchema.extend(skillContentSchema.shape).strict()
export const updateSkillSchema = skillLibrarySchema.extend({
  expectedVersion: z.number().int().positive(),
  slug: slug.optional(),
  name: name.optional(),
  description: description.optional(),
  markdown: markdown.optional(),
  tags: tags.optional(),
  enabled: z.boolean().optional(),
}).strict().refine(value => ['slug', 'name', 'description', 'markdown', 'tags', 'enabled'].some(key => key in value), 'Include a field to update')
export const deleteSkillSchema = skillLibrarySchema.extend({ expectedVersion: z.number().int().positive() }).strict()
export const listSkillsSchema = skillLibrarySchema.extend({
  query: z.string().trim().max(120).optional(),
  tag: z.string().trim().min(1).max(32).optional(),
  includeDisabled: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
}).strict()

export type SkillLibrary = z.infer<typeof skillLibrarySchema>
export type CreateSkillInput = z.infer<typeof createSkillSchema>
export type UpdateSkillInput = z.infer<typeof updateSkillSchema>
export type DeleteSkillInput = z.infer<typeof deleteSkillSchema>
export type ListSkillsInput = z.infer<typeof listSkillsSchema>
