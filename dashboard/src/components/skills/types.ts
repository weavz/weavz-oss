export type SkillScope = 'end_user' | 'workspace'
export interface SkillMetadata {
  id: string; workspaceId: string; scope: SkillScope; slug: string; name: string; description: string
  tags: string[]; enabled: boolean; version: number; createdAt: string; updatedAt: string
}
export interface SkillRecord extends SkillMetadata { markdown: string }
export interface SkillLibrary { workspaceId: string; scope: SkillScope }
export interface SkillContent { slug: string; name: string; description: string; markdown: string; tags: string[]; enabled: boolean }
export interface SkillDraftState { dirty: boolean; saving: boolean }
export interface SkillsClient {
  list(input: SkillLibrary & { query?: string; includeDisabled?: boolean; limit?: number; offset?: number }, options?: { signal?: AbortSignal }): Promise<{ skills: SkillMetadata[]; pagination: { limit: number; offset: number; total: number }; permissions: { canWrite: boolean } }>
  get(id: string, library: SkillLibrary, options?: { signal?: AbortSignal }): Promise<{ skill: SkillRecord; permissions: { canWrite: boolean }; instructionNotice?: string }>
  create(input: SkillLibrary & SkillContent): Promise<{ skill: SkillRecord; permissions: { canWrite: boolean } }>
  update(id: string, input: SkillLibrary & Partial<SkillContent> & { expectedVersion: number }): Promise<{ skill: SkillRecord; permissions: { canWrite: boolean } }>
  delete(id: string, input: SkillLibrary & { expectedVersion: number }): Promise<{ deleted: boolean; id: string }>
}
