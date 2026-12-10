import { useCallback, useEffect, useRef, useState } from 'react'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Workspace } from '@/lib/api'
import { setWorkspaceIdInUrl, subscribeWorkspaceScopeChange } from '@/lib/workspace-url'
import { SkillsManager } from './skills-manager'
import { skillWorkspaceChange } from './navigation-state'
import type { SkillDraftState, SkillsClient } from './types'

type SkillsWorkspaceProps = {
  authorityKey: string
  workspaces: Workspace[]
  initialWorkspaceId: string
  initialWorkspaceUnavailable?: boolean
  client: SkillsClient
}
const cleanDraft: SkillDraftState = { dirty: false, saving: false }

export function SkillsWorkspace(props: SkillsWorkspaceProps) {
  // Identity changes bypass draft confirmation and immediately remove private content.
  return <ScopedSkillsWorkspace key={props.authorityKey} {...props} />
}

function ScopedSkillsWorkspace({ authorityKey, workspaces, initialWorkspaceId, initialWorkspaceUnavailable, client }: SkillsWorkspaceProps) {
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId)
  const [draftState, setDraftState] = useState(cleanDraft)
  const [pendingWorkspace, setPendingWorkspace] = useState<string>()
  const [notice, setNotice] = useState('')
  const activeWorkspace = useRef(initialWorkspaceId)
  const draft = useRef(cleanDraft)
  const onDraftChange = useCallback((state: SkillDraftState) => {
    draft.current = state
    setDraftState(state)
  }, [])

  const commitWorkspace = useCallback((value: string) => {
    // Set the ref before emitting the URL event, so our own change is not guarded twice.
    activeWorkspace.current = value
    setWorkspaceId(value)
    setPendingWorkspace(undefined)
    setNotice('')
    onDraftChange(cleanDraft)
    setWorkspaceIdInUrl(value)
  }, [onDraftChange])

  const requestWorkspace = useCallback((value: string) => {
    const action = skillWorkspaceChange(activeWorkspace.current, value, workspaces.map(workspace => workspace.id), draft.current)
    if (action === 'ignore') {
      if (value !== activeWorkspace.current) setWorkspaceIdInUrl(activeWorkspace.current)
      return
    }
    if (action === 'switch') { commitWorkspace(value); return }
    // A browser Back or scope event may already have changed the URL. Keep it aligned
    // with the visible draft until the user explicitly chooses to discard it.
    setWorkspaceIdInUrl(activeWorkspace.current)
    if (action === 'saving') setNotice('Wait for this skill to finish saving before switching workspaces.')
    else setPendingWorkspace(value)
  }, [workspaces, commitWorkspace])

  useEffect(() => subscribeWorkspaceScopeChange(requestWorkspace), [requestWorkspace])
  useEffect(() => { if (!draftState.saving) setNotice('') }, [draftState.saving])

  return <div className="space-y-5">
    {initialWorkspaceUnavailable && !workspaceId && <p role="alert" className="text-sm leading-7 text-muted-foreground">The linked workspace is unavailable in this project. Choose an available workspace below, or switch projects from the sidebar.</p>}
    {(workspaces.length > 1 || (!workspaceId && workspaces.length > 0)) && <fieldset disabled={draftState.saving} className="flex min-w-0 flex-wrap items-center gap-3" aria-label="Workspace selection">
      <legend className="sr-only">Workspace</legend>
      <span className="text-sm text-muted-foreground">Workspace</span>
      <WorkspaceSelector workspaces={workspaces} value={workspaceId} onValueChange={requestWorkspace} />
    </fieldset>}
    {notice && <p role="status" className="text-sm leading-6 text-muted-foreground">{notice}</p>}
    <SkillsManager workspaceId={workspaceId || undefined} authorityKey={authorityKey} client={client} onDraftChange={onDraftChange} />
    <Dialog open={Boolean(pendingWorkspace)} onOpenChange={value => !value && setPendingWorkspace(undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Discard this draft and switch workspaces?</DialogTitle>
          <DialogDescription>Your skill has unsaved changes. Keep editing, or export SKILL.md before switching to keep a copy.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPendingWorkspace(undefined)}>Keep editing</Button>
          <Button variant="destructive" onClick={() => pendingWorkspace && commitWorkspace(pendingWorkspace)}>Discard and switch</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
