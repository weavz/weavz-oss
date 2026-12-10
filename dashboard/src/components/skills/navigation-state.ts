import type { SkillDraftState } from './types'

export function skillWorkspaceChange(
  currentId: string,
  requestedId: string,
  availableIds: readonly string[],
  draft: SkillDraftState,
): 'ignore' | 'saving' | 'confirm' | 'switch' {
  if (requestedId === currentId || !availableIds.includes(requestedId)) return 'ignore'
  if (draft.saving) return 'saving'
  return draft.dirty ? 'confirm' : 'switch'
}
