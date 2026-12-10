import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookOpen, Check, ChevronLeft, ChevronRight, Copy, Download, FileUp, Loader2, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { canWriteSkill, emptySkill, importSkillMarkdown, MAX_SKILL_BYTES, skillContent, skillContextKey, skillSlug, validateSkillDraft } from './editor-state'
import type { SkillContent, SkillDraftState, SkillMetadata, SkillRecord, SkillScope, SkillsClient } from './types'

type Editor = { scope: SkillScope; record?: SkillRecord; draft: SkillContent; canWrite: boolean; dirty: boolean; tagsText: string }
const pageSize = 25
const failure = (error: unknown) => error instanceof Error ? error.message : 'Skills could not be loaded. Try again.'
const code = (error: unknown) => (error as { code?: string })?.code

type SkillsManagerProps = { workspaceId?: string; authorityKey: string; client: SkillsClient; onDraftChange?: (state: SkillDraftState) => void }
export function SkillsManager(props: SkillsManagerProps) {
  return <SkillsLibrary key={skillContextKey(props.authorityKey, props.workspaceId, 'library')} {...props} />
}

function SkillsLibrary({ workspaceId, authorityKey, client, onDraftChange }: SkillsManagerProps) {
  const canManageOrganization = useCanManageOrganization()
  const [scope, setScope] = useState<SkillScope>('end_user')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [rows, setRows] = useState<SkillMetadata[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(Boolean(workspaceId))
  const [reading, setReading] = useState(false)
  const [canWrite, setCanWrite] = useState(false)
  const [error, setError] = useState('')
  const [editorError, setEditorError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [pendingChange, setPendingChange] = useState<(() => void) | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const readRun = useRef(0)
  const editorRun = useRef(0)
  const context = useRef('')
  const currentContext = skillContextKey(authorityKey, workspaceId, scope)
  context.current = currentContext
  const canEditLibrary = canWriteSkill(scope, canWrite, canManageOrganization)
  const canEditEditor = Boolean(editor && canWriteSkill(editor.scope, editor.canWrite, canManageOrganization))

  useEffect(() => { onDraftChange?.({ dirty: Boolean(editor?.dirty), saving }) }, [editor?.dirty, saving, onDraftChange])
  useEffect(() => () => { onDraftChange?.({ dirty: false, saving: false }) }, [onDraftChange])
  useEffect(() => { if (!canEditEditor) setDeleteOpen(false) }, [canEditEditor])

  useEffect(() => {
    context.current = currentContext
    return () => {
      if (context.current === currentContext) context.current = ''
      readRun.current++; editorRun.current++
    }
  }, [currentContext])

  useEffect(() => {
    setEditor(undefined); setEditorError(''); setConflict(false); setDeleteOpen(false); setPendingChange(null)
    setRows([]); setTotal(0); setCanWrite(false); setNotice(''); setReading(false); setSaving(false); setError(''); setSearch(''); setQuery(''); setOffset(0)
    readRun.current++; editorRun.current++
  }, [authorityKey, workspaceId, scope])

  useEffect(() => {
    if (!workspaceId) { setLoading(false); return }
    const abort = new AbortController()
    const key = currentContext
    const run = ++readRun.current
    setLoading(true); setError('')
    client.list({ workspaceId, scope, query: query || undefined, includeDisabled: true, limit: pageSize, offset }, { signal: abort.signal }).then(result => {
      if (context.current !== key || readRun.current !== run) return
      setRows(result.skills); setTotal(result.pagination.total); setCanWrite(result.permissions.canWrite)
    }).catch(error => {
      if (abort.signal.aborted || context.current !== key || readRun.current !== run) return
      setRows([]); setTotal(0); setCanWrite(false); setError(failure(error))
    }).finally(() => { if (context.current === key && readRun.current === run) setLoading(false) })
    return () => abort.abort()
  }, [workspaceId, authorityKey, scope, query, offset, refresh, client, canManageOrganization])

  function change(action: () => void) {
    if (saving) return
    if (editor?.dirty) setPendingChange(() => action)
    else action()
  }
  function create() {
    if (!canEditLibrary) return
    change(() => { editorRun.current++; setReading(false); setEditor({ scope, draft: emptySkill(), canWrite: canEditLibrary, dirty: false, tagsText: '' }); setEditorError(''); setConflict(false) })
  }
  async function open(skill: SkillMetadata) {
    if (!workspaceId) return
    const key = context.current; const run = ++editorRun.current
    setReading(true); setEditorError(''); setConflict(false)
    try {
      const result = await client.get(skill.id, { workspaceId, scope: skill.scope })
      if (context.current !== key || editorRun.current !== run) return
      setEditor({ scope: result.skill.scope, record: result.skill, draft: skillContent(result.skill), canWrite: result.permissions.canWrite, dirty: false, tagsText: result.skill.tags.join(', ') })
    } catch (error) { if (context.current === key && editorRun.current === run) setEditorError(failure(error)) }
    finally { if (context.current === key && editorRun.current === run) setReading(false) }
  }
  function edit<K extends keyof SkillContent>(key: K, value: SkillContent[K]) {
    setEditor(current => current && ({ ...current, dirty: true, draft: { ...current.draft, [key]: value } }))
    setEditorError('')
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!editor || !workspaceId || !canEditEditor || saving) return
    const problem = validateSkillDraft(editor.draft)
    if (problem) { setEditorError(problem); return }
    const key = context.current; const run = editorRun.current
    setSaving(true); setEditorError(''); setConflict(false)
    try {
      const body = { workspaceId, scope: editor.scope, ...skillContent(editor.draft) }
      if (editor.record) await client.update(editor.record.id, { ...body, expectedVersion: editor.record.version })
      else await client.create(body)
      if (context.current !== key || editorRun.current !== run) return
      setNotice(editor.record ? 'Skill updated.' : 'Skill created.'); setEditor(undefined); setScope(editor.scope); setOffset(0); setRefresh(value => value + 1)
    } catch (error) {
      if (context.current !== key || editorRun.current !== run) return
      setEditorError(failure(error)); setConflict(code(error) === 'SKILL_CONFLICT')
      if (code(error) === 'SKILL_MANAGER_REQUIRED') setEditor(current => current && ({ ...current, canWrite: false }))
      if (code(error) === 'SKILL_ACCESS_DENIED') setEditor(undefined)
    } finally { if (context.current === key && editorRun.current === run) setSaving(false) }
  }
  async function copy(target: SkillScope) {
    if (!editor || !workspaceId || saving) return
    if (!canWriteSkill(target, true, canManageOrganization)) { setEditorError('A project owner or admin can create shared workspace skills.'); return }
    const original = editor; const key = context.current; const run = ++editorRun.current
    setReading(true); setEditorError('')
    try {
      const access = await client.list({ workspaceId, scope: target, limit: 1 })
      if (context.current !== key || editorRun.current !== run) return
      if (!access.permissions.canWrite) { setEditorError('A project owner or admin can create shared workspace skills.'); return }
      setEditor({ scope: target, canWrite: true, dirty: true, tagsText: original.draft.tags.join(', '), draft: { ...skillContent(original.draft), slug: original.draft.slug.slice(0, 59) + '-copy', name: (original.draft.name + ' (copy)').slice(0, 120) } })
      setConflict(false)
    } catch (error) { if (context.current === key && editorRun.current === run) setEditorError(failure(error)) }
    finally { if (context.current === key && editorRun.current === run) setReading(false) }
  }
  async function importFile(file?: File) {
    if (!file || !editor || !canEditEditor) return
    const key = context.current; const run = editorRun.current
    try {
      if (file.size > MAX_SKILL_BYTES) throw new Error('Choose a SKILL.md file of 64 KiB or smaller.')
      const markdown = await file.text()
      if (context.current !== key || editorRun.current !== run) return
      const imported = importSkillMarkdown(markdown)
      setEditor(current => current && ({ ...current, dirty: true, draft: { ...current.draft, markdown: imported.markdown, name: current.draft.name || imported.name, slug: current.draft.slug || imported.slug, description: current.draft.description || imported.description } })); setEditorError('')
    } catch (error) { if (context.current === key && editorRun.current === run) setEditorError(failure(error)) }
    finally { if (fileInput.current) fileInput.current.value = '' }
  }
  function download() {
    if (!editor) return
    const url = URL.createObjectURL(new Blob([editor.draft.markdown], { type: 'text/markdown;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'SKILL.md'; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function remove() {
    if (!editor?.record || !workspaceId || !canEditEditor || saving) return
    const key = context.current; const run = editorRun.current
    setSaving(true); setEditorError('')
    try {
      await client.delete(editor.record.id, { workspaceId, scope: editor.scope, expectedVersion: editor.record.version })
      if (context.current !== key || editorRun.current !== run) return
      setDeleteOpen(false); setEditor(undefined); setNotice('Skill deleted.'); setOffset(0); setRefresh(value => value + 1)
    } catch (error) { if (context.current === key && editorRun.current === run) { setDeleteOpen(false); setEditorError(failure(error)); setConflict(code(error) === 'SKILL_CONFLICT') } }
    finally { if (context.current === key && editorRun.current === run) setSaving(false) }
  }

  if (!workspaceId) return <section className="rounded-xl border border-dashed p-10 text-center"><BookOpen className="mx-auto size-8 text-muted-foreground" aria-hidden="true" /><h2 className="mt-4 text-lg font-semibold">Choose a workspace for your skills</h2><p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-muted-foreground">Skills store optional instructions for recurring tasks. Select a workspace to open your personal or shared library.</p></section>

  return <section className="space-y-6" aria-label="Skills library">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><h1 className="text-2xl font-semibold tracking-tight">Skills</h1><p className="mt-2 max-w-2xl text-sm leading-7 text-muted-foreground">Reusable task instructions you can read, edit and use with your agent. Skills do not connect apps or grant permissions.</p></div><Button onClick={create} disabled={loading || !canEditLibrary || saving}><Plus className="mr-2 size-4" />Add skill</Button></div>
    <div><div className="inline-flex rounded-lg border p-1" role="group" aria-label="Skill library">{([{ scope: 'end_user', label: 'My skills' }, { scope: 'workspace', label: 'Workspace skills' }] as const).map(item => <Button key={item.scope} variant={scope === item.scope ? 'secondary' : 'ghost'} size="sm" aria-pressed={scope === item.scope} onClick={() => change(() => { setScope(item.scope); setOffset(0) })} disabled={saving}>{item.label}</Button>)}</div><p className="mt-3 text-sm leading-6 text-muted-foreground">{scope === 'end_user' ? 'Your personal instructions in this workspace.' : 'Shared with people allowed to use this workspace. An owner or admin can make changes.'}</p></div>
    {notice && <p role="status" className="flex items-center gap-2 text-sm"><Check className="size-4 text-primary" aria-hidden="true" />{notice}</p>}
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.4fr)]">
      <div className="min-w-0"><form onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setOffset(0) }} className="flex gap-2"><Label htmlFor="skill-search" className="sr-only">Search skills</Label><Input id="skill-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names and descriptions" maxLength={120} /><Button type="submit" variant="outline" aria-label="Search skills"><Search className="size-4" /></Button><Button type="button" variant="ghost" aria-label="Refresh skills" onClick={() => setRefresh(value => value + 1)}><RefreshCw className="size-4" /></Button></form>
        {error ? <div role="alert" className="mt-4 rounded-lg border p-5"><p className="text-sm leading-6">{error}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => setRefresh(value => value + 1)}>Try again</Button></div> : loading ? <div className="mt-4 flex items-center gap-2 p-5 text-sm text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />Loading skills…</div> : rows.length ? <ul className="mt-4 divide-y rounded-xl border">{rows.map(skill => <li key={skill.id}><button type="button" onClick={() => change(() => void open(skill))} className={cn('w-full px-4 py-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', editor?.record?.id === skill.id && 'bg-muted/60')} aria-pressed={editor?.record?.id === skill.id}><div className="flex items-start justify-between gap-3"><span className="break-words text-sm font-semibold">{skill.name}</span><Badge variant={skill.enabled ? 'secondary' : 'outline'} className="shrink-0">{skill.enabled ? 'Enabled' : 'Disabled'}</Badge></div>{skill.description && <p className="mt-2 line-clamp-2 break-words text-sm leading-6 text-muted-foreground">{skill.description}</p>}<span className="mt-3 block text-xs text-muted-foreground">Version {skill.version}{skill.tags.length ? ' · ' + skill.tags.join(', ') : ''}</span></button></li>)}</ul> : <div className="mt-4 rounded-xl border border-dashed px-5 py-10 text-center"><BookOpen className="mx-auto size-7 text-muted-foreground" aria-hidden="true" /><h2 className="mt-3 text-base font-semibold">{query ? 'No matching skills' : 'No skills in this library yet'}</h2><p className="mt-2 text-sm leading-7 text-muted-foreground">{query ? 'Try a different name or description.' : canEditLibrary ? 'Add instructions for a task you repeat, or import a SKILL.md file in the editor.' : 'An owner or admin can add skills for this workspace.'}</p>{canEditLibrary && !query && <Button variant="outline" size="sm" className="mt-4" onClick={create}>Add your first skill</Button>}</div>}
        <div className="mt-4 flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{loading ? 'Loading…' : total ? Math.min(offset + 1, total) + '–' + Math.min(offset + pageSize, total) + ' of ' + total : '0 skills'}</span><div className="flex gap-1"><Button variant="ghost" size="sm" aria-label="Previous skills page" disabled={offset === 0 || loading} onClick={() => setOffset(value => Math.max(0, value - pageSize))}><ChevronLeft className="size-4" /></Button><Button variant="ghost" size="sm" aria-label="Next skills page" disabled={offset + pageSize >= total || loading} onClick={() => setOffset(value => value + pageSize)}><ChevronRight className="size-4" /></Button></div></div>
      </div>
      <div className="min-w-0 rounded-xl border">{reading ? <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />Opening skill…</div> : editor ? <form onSubmit={save} className="space-y-5 p-5 sm:p-6"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{editor.record ? editor.record.name : 'New skill'}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{editor.scope === 'workspace' ? 'Shared with people allowed to use this workspace.' : 'Saved to your personal library in this workspace.'}</p>{editor.record && <p className="mt-1 text-xs text-muted-foreground">Version {editor.record.version} · {canEditEditor ? 'Editable' : 'Read only'}</p>}</div><Button type="button" variant="ghost" size="sm" onClick={() => change(() => { editorRun.current++; setEditor(undefined); setEditorError('') })} disabled={saving}>Close</Button></div>
        {editorError && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm leading-7"><p>{editorError}</p>{conflict && <><p className="mt-2">Your draft is still below. Export it before loading the latest version if you want to keep both.</p><Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => editor.record && void open(editor.record)}>Load latest version</Button></>}</div>}
        {editor.scope === 'workspace' && !canManageOrganization && <p role="status" className="rounded-lg border bg-muted/40 p-4 text-sm leading-7">Workspace skills are read only with your current role.{editor.dirty ? ' Your unsaved draft is still here. Export SKILL.md to keep a copy.' : ''}</p>}
        {editor.canWrite && <fieldset disabled={saving || !canEditEditor} className="min-w-0 space-y-4"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="skill-name">Name</Label><Input id="skill-name" value={editor.draft.name} maxLength={120} onChange={event => { const name = event.target.value; setEditor(current => current && ({ ...current, dirty: true, draft: { ...current.draft, name, slug: !current.record && (!current.draft.slug || current.draft.slug === skillSlug(current.draft.name)) ? skillSlug(name) : current.draft.slug } })) }} required /></div><div className="space-y-2"><Label htmlFor="skill-slug">Slug</Label><Input id="skill-slug" value={editor.draft.slug} maxLength={64} onChange={event => edit('slug', event.target.value)} placeholder="prepare-account-brief" required /></div></div><div className="space-y-2"><Label htmlFor="skill-description">Short description</Label><Textarea id="skill-description" value={editor.draft.description} maxLength={500} onChange={event => edit('description', event.target.value)} placeholder="When should your agent choose this skill?" /></div><div className="space-y-2"><Label htmlFor="skill-tags">Tags</Label><Input id="skill-tags" value={editor.tagsText} maxLength={420} onChange={event => { const tagsText = event.target.value; setEditor(current => current && ({ ...current, dirty: true, tagsText, draft: { ...current.draft, tags: tagsText.split(',').map(tag => tag.trim()).filter(Boolean) } })) }} placeholder="sales, account-research" /></div><div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><Label htmlFor="skill-markdown">Task instructions</Label><Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}><FileUp className="mr-2 size-4" />Import SKILL.md</Button></div><input ref={fileInput} type="file" accept=".md,.markdown,text/markdown,text/plain" className="sr-only" aria-label="Import a SKILL.md file" onChange={event => void importFile(event.target.files?.[0])} /><Textarea id="skill-markdown" value={editor.draft.markdown} onChange={event => edit('markdown', event.target.value)} rows={16} className="min-h-64 resize-y text-sm leading-7" placeholder={'# Prepare an account brief\n\nDescribe the task, the context to use and the result to return.'} required /><p className="text-xs leading-6 text-muted-foreground">Plain-text Markdown, up to 64 KiB. App permissions and approval rules still apply.</p></div><label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={editor.draft.enabled} onChange={event => edit('enabled', event.target.checked)} /><span><span className="block font-medium">Available to agents</span><span className="text-muted-foreground">Agents can discover this skill and explicitly read its instructions.</span></span></label></fieldset>}
        {!editor.canWrite && <div><h3 className="text-sm font-semibold">Instructions</h3><pre className="mt-2 max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-4 font-sans text-sm leading-7">{editor.draft.markdown}</pre></div>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"><div className="flex flex-wrap gap-2">{canEditEditor && <Button type="submit" disabled={saving || !editor.dirty}>{saving && <Loader2 className="mr-2 size-4 animate-spin motion-reduce:animate-none" />}{editor.record ? 'Save changes' : editor.scope === 'workspace' ? 'Create workspace skill' : 'Create personal skill'}</Button>}<Button type="button" variant="outline" onClick={download} disabled={!editor.draft.markdown}><Download className="mr-2 size-4" />Export SKILL.md</Button>{editor.record && <Button type="button" variant="outline" onClick={() => void copy(editor.scope === 'workspace' ? 'end_user' : 'workspace')} disabled={saving || (editor.scope === 'end_user' && !canManageOrganization)} title={editor.scope === 'end_user' && !canManageOrganization ? 'An owner or admin can create shared workspace skills.' : undefined}><Copy className="mr-2 size-4" />{editor.scope === 'workspace' ? 'Copy to my skills' : 'Copy to workspace'}</Button>}</div>{editor.record && canEditEditor && <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)} disabled={saving}><Trash2 className="mr-2 size-4" />Delete</Button>}</div>
      </form> : <div className="flex min-h-80 flex-col items-center justify-center px-6 py-14 text-center"><BookOpen className="size-9 text-muted-foreground" aria-hidden="true" /><h2 className="mt-4 text-lg font-semibold">Read the instructions before using a skill</h2><p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Choose a skill to open its contents. Browsing the library shows names and descriptions without loading instructions into an agent.</p>{editorError && <p className="mt-4 max-w-md text-sm text-destructive" role="alert">{editorError}</p>}</div>}</div>
    </div>
    <Dialog open={deleteOpen && canEditEditor} onOpenChange={value => !saving && setDeleteOpen(value)}><DialogContent><DialogHeader><DialogTitle>Delete this skill?</DialogTitle><DialogDescription>This removes the stored instructions. Connected apps and their permissions stay as they are.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={saving}>Cancel</Button><Button variant="destructive" onClick={() => void remove()} disabled={saving}>{saving ? 'Deleting…' : 'Delete skill'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={Boolean(pendingChange)} onOpenChange={value => !value && setPendingChange(null)}><DialogContent><DialogHeader><DialogTitle>Discard the unsaved draft?</DialogTitle><DialogDescription>Your current changes have not been saved. Keep editing, or discard them before switching.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setPendingChange(null)}>Keep editing</Button><Button variant="destructive" onClick={() => { const action = pendingChange; setPendingChange(null); action?.() }}>Discard changes</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
