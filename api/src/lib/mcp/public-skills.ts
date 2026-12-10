import { getSkillTools } from './skill-tools'

export function publicSkillTools() {
  const [search, read, save, remove] = getSkillTools()
  const { skillId, expectedVersion, ...createProperties } = save.inputSchema.properties as Record<string, unknown>
  return [search, read,
    { ...save, name: 'weavz_create_skill', title: 'Create Weavz skill',
      description: 'Create new reusable task instructions in your personal library by default. Does not overwrite a skill, connect apps or grant permissions. Shared writes require owner or admin access.',
      annotations: { ...save.annotations, title: 'Create Weavz skill', destructiveHint: false },
      inputSchema: { ...save.inputSchema, properties: createProperties } },
    { ...save, name: 'weavz_update_skill', title: 'Update Weavz skill',
      annotations: { ...save.annotations, title: 'Update Weavz skill' },
      description: 'Replace a selected skill at its current version after human confirmation in Weavz. Saves instructions only and grants no permissions.',
      inputSchema: { ...save.inputSchema, required: [...save.inputSchema.required!, 'skillId', 'expectedVersion'] } },
    remove].map(tool => ({ ...tool, securitySchemes: [{ type: 'oauth2', scopes: ['mcp:tools'] }] }))
}

export function publicSkillTarget(name: string, args: Record<string, unknown>): string {
  if (name === 'weavz_create_skill') {
    if ('skillId' in args || 'expectedVersion' in args) throw new Error('Creating a skill cannot overwrite one. Use update for an existing skill.')
    return 'weavz_save_skill'
  }
  if (name === 'weavz_update_skill') {
    if (typeof args.skillId !== 'string' || !Number.isInteger(args.expectedVersion)) throw new Error('Updating requires skillId and expectedVersion.')
    return 'weavz_save_skill'
  }
  if (['weavz_search_skills', 'weavz_read_skill', 'weavz_delete_skill'].includes(name)) return name
  throw new Error('Skill operation unavailable in this connector.')
}
