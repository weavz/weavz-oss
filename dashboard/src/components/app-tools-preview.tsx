import { useContext, useEffect, useRef, useState } from 'react'
import { api, type IntegrationAction } from '@/lib/api'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Link } from '@tanstack/react-router'
import { approvalPreviewScope, enabledPoliciesInScope } from '@/lib/approval-policy-summary'
import { DashboardIdentityContext } from '@/lib/dashboard-authority'

import { GROUPS, toolEffectNote, toolGroup } from '@/lib/tool-risk'
export function AppToolsPreview({ name, noAuth = false, workspaceId }: { name: string; noAuth?: boolean; workspaceId?: string }) {
  const identity = useContext(DashboardIdentityContext)
  const policyScope = approvalPreviewScope(identity, workspaceId)
  const [tools, setTools] = useState<{ name: string; state: 'loading' | 'error' | 'loaded'; actions: IntegrationAction[] }>({ name, state: 'loading', actions: [] })
  const [retry, setRetry] = useState(0)
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const toolsResultRef = useRef<HTMLDivElement>(null)
  const focusToolsResult = useRef(false)
  const [policyStatus, setPolicyStatus] = useState<{ scope: string; state: 'loading' | 'error' | 'loaded'; count?: number }>({ scope: '', state: 'loading' })
  const [policyRetry, setPolicyRetry] = useState(0)
  const policyResultRef = useRef<HTMLParagraphElement>(null)
  const focusPolicyResult = useRef(false)
  useEffect(() => { setSearch(''); focusToolsResult.current = false }, [name])
  useEffect(() => {
    let active = true
    setTools({ name, state: 'loading', actions: [] })
    api.integrations.get(name, { cache: 'no-store' }).then(result => { if (active) setTools({ name, state: 'loaded', actions: Object.values(result.integration.actions) }) }).catch(() => { if (active) setTools({ name, state: 'error', actions: [] }) })
    return () => { active = false }
  }, [name, retry])
  const currentTools = tools.name === name ? tools : { name, state: 'loading' as const, actions: [] }
  useEffect(() => {
    if (focusToolsResult.current && currentTools.state !== 'loading') {
      focusToolsResult.current = false
      toolsResultRef.current?.focus()
    }
  }, [currentTools])
  useEffect(() => {
    if (!workspaceId || !policyScope) return
    let active = true
    setPolicyStatus({ scope: policyScope, state: 'loading' })
    // The workspace-filtered endpoint excludes Project-wide policies, so load
    // the session-authorized list and count both relevant scopes locally.
    api.approvalPolicies.list(undefined, { cache: 'no-store' }).then(result => {
      if (active) setPolicyStatus({ scope: policyScope, state: 'loaded', count: enabledPoliciesInScope(result.policies, workspaceId) })
    }).catch(() => { if (active) setPolicyStatus({ scope: policyScope, state: 'error' }) })
    return () => { active = false }
  }, [workspaceId, policyScope, policyRetry])
  const currentPolicyStatus = policyScope && policyStatus.scope === policyScope ? policyStatus : null
  useEffect(() => {
    if (focusPolicyResult.current && currentPolicyStatus && currentPolicyStatus.state !== 'loading') {
      focusPolicyResult.current = false
      policyResultRef.current?.focus()
    }
  }, [currentPolicyStatus])
  const filtered = currentTools.actions.filter(action => `${action.displayName} ${action.name} ${action.description}`.toLowerCase().includes(search.trim().toLowerCase()))
  return <section className="space-y-4 border-t pt-6"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Available tools</h2><span className="text-sm text-muted-foreground">{currentTools.state === 'loading' ? 'Loading…' : currentTools.state === 'error' ? 'Unavailable' : `${currentTools.actions.length} tools`}</span></div>
    <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{noAuth ? 'This app does not require an account to add. Tool availability depends on your workspace settings. Approval rules apply only when configured.' : 'These are available tools, not a list of provider permissions. Access depends on the account’s grant and the tools enabled in your workspace. Approval rules apply only when configured.'}</p>
    <div className="rounded-lg border bg-muted/20 p-3 text-sm"><p className="font-medium">Approval rules</p><p ref={policyResultRef} tabIndex={-1} role="status" className="mt-1 rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{!workspaceId ? 'Choose a workspace to check its rules.' : !policyScope ? 'Rules are unavailable until your account is ready.' : !currentPolicyStatus || currentPolicyStatus.state === 'loading' ? 'Checking rules…' : currentPolicyStatus.state === 'error' ? 'Rules could not be checked.' : currentPolicyStatus.count === 0 ? 'No enabled rules found for this workspace or the whole Project.' : `${currentPolicyStatus.count} enabled ${currentPolicyStatus.count === 1 ? 'rule is' : 'rules are'} configured for this workspace or the whole Project. Whether a rule matches depends on the action and its conditions.`}</p><div className="mt-2 flex flex-wrap items-center gap-3"><Link to="/approvals" search={{ view: 'policies' }} className="inline-flex min-h-10 items-center text-primary underline underline-offset-4">Review approval rules</Link>{currentPolicyStatus?.state === 'error' && <Button variant="outline" size="sm" onClick={() => { focusPolicyResult.current = true; setPolicyRetry(value => value + 1) }}>Retry rules check</Button>}</div></div>
    <Input ref={searchRef} aria-label="Search this app’s tools" placeholder="Find a tool…" value={search} onChange={event => setSearch(event.target.value)} />
    <div ref={toolsResultRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{currentTools.state === 'error' ? <div role="alert"><p className="text-sm text-muted-foreground">Tools could not load.</p><Button variant="outline" className="mt-3" onClick={() => { focusToolsResult.current = true; setRetry(value => value + 1) }}>Try again</Button></div> : currentTools.state === 'loading' ? <p role="status" className="py-4 text-sm text-muted-foreground">Loading tools…</p> : !currentTools.actions.length ? <p className="py-4 text-sm text-muted-foreground">No tools are available for this app.</p> : !filtered.length ? <div className="py-4"><p className="text-sm text-muted-foreground">No tools match this search.</p><Button variant="link" className="px-0" onClick={() => { setSearch(''); searchRef.current?.focus() }}>Clear search</Button></div> : <div className="divide-y border-y">{GROUPS.map(group => {
      const items = filtered.filter(action => toolGroup(name, action.name) === group)
      if (!items.length) return null
      return <details key={group} open={Boolean(search) || group !== 'Unclassified'} className="py-3"><summary className="cursor-pointer rounded py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{group === 'Destructive' ? 'Destructive or irreversible' : group} <span className="font-normal text-muted-foreground">({items.length})</span></summary>{group === 'Destructive' && <p className="mt-2 text-xs leading-5 text-muted-foreground">These tools can delete or overwrite data. Review each description before use.</p>}{group === 'Unclassified' && <p className="mt-2 text-xs leading-5 text-muted-foreground">These tools have not been reviewed for their effects. Read each description before use.</p>}<div className="divide-y">{items.map(action => <div key={action.name} className="py-3"><div className="flex flex-wrap items-baseline gap-x-2"><h3 className="text-sm font-medium">{action.displayName}</h3><span className="break-all font-mono text-xs text-muted-foreground">{action.name}</span></div><p className="mt-1 text-sm leading-6 text-muted-foreground">{action.description}</p>{toolEffectNote(name, action.name) && <p className="mt-1 text-xs text-muted-foreground">{toolEffectNote(name, action.name)}</p>}<p className="mt-1 text-xs text-muted-foreground">{noAuth ? 'No account authorization required by this app' : action.requireAuth ? 'Account authorization required' : 'No account authorization required by this tool'}</p></div>)}</div></details>
    })}</div>}</div>
  </section>
}
