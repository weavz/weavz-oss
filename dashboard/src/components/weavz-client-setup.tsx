import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, Network, Terminal } from 'lucide-react'
import { getWeavzClientSetupInstructions } from '@weavz/core/mcp/client-setup'
import type { Workspace } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ClaudeIcon, CursorIcon, OpenAIIcon, OpenCodeIcon } from './ai-client-icons'
import { ClientGuidedWalkthrough } from './client-guided-walkthrough'
import { DashboardIdentityContext } from '@/lib/dashboard-authority'
import { clientSetupScopeKey, writeClientGuideProgress } from '@/lib/client-guide-progress'

export function WorkspaceClientSetup({ workspace }: { workspace: Workspace }) {
  if (!workspace.mcpServer) return <p className="rounded-lg border p-4 text-sm text-muted-foreground" role="status">The MCP endpoint is unavailable. Refresh this MCP Workspace to try again.</p>
  if (workspace.mcpServer.authMode === 'bearer') return <div className="rounded-lg border p-5"><h3 className="font-medium">This MCP Workspace uses access tokens</h3><p className="mt-2 text-sm text-muted-foreground">An owner can manage tokens or enable OAuth in its advanced access settings. Existing client connections continue to use their configured authentication.</p><a className="mt-3 inline-flex min-h-10 items-center text-sm text-primary underline underline-offset-4" href={`/mcp-servers/${workspace.mcpServer.id}`}>Access settings</a></div>
  return <WeavzClientSetup endpoint={workspace.mcpServer.mcpEndpoint} workspaceName={workspace.name} workspaceId={workspace.id} />
}

export function WeavzClientSetup(props: { endpoint: string; workspaceName?: string; workspaceId?: string }) {
  const identity = useContext(DashboardIdentityContext)
  // Reused connector URLs still need a fresh interaction when the identity or workspace changes.
  return <ClientSetup key={clientSetupScopeKey(props.endpoint, identity, props.workspaceId)} {...props} />
}

function ClientIcon({ id }: { id: string }) {
  if (id === 'hermes' || id === 'openclaw') return <img src={`/brands/${id}.svg`} alt="" className="size-5 shrink-0" />
  const Icon = id === 'claude' || id === 'claude-code' ? ClaudeIcon
    : id === 'chatgpt' || id === 'codex' ? OpenAIIcon
      : id === 'cursor' ? CursorIcon
        : id.startsWith('opencode') ? OpenCodeIcon
          : id === 'other' ? Network : Terminal
  return <Icon className="size-5 shrink-0" />
}

function ClientSetup({ endpoint, workspaceName, workspaceId }: { endpoint: string; workspaceName?: string; workspaceId?: string }) {
  const identity = useContext(DashboardIdentityContext)
  const titleId = useId()
  const clients = useMemo(() => getWeavzClientSetupInstructions(endpoint, workspaceName).filter(client => client.featured !== false), [endpoint, workspaceName])
  const [clientId, setClientId] = useState('claude')
  const [view, setView] = useState<'guided' | 'advanced'>('guided')
  const [copyTarget, setCopyTarget] = useState('')
  const [manualCopyValue, setManualCopyValue] = useState('')
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const activeClientRef = useRef(clientId)
  const copyRequest = useRef(0)
  const selected = clients.find(client => client.id === clientId) ?? clients[0]
  const genericEndpoint = new URL(endpoint).pathname === '/mcp/weavz'
  useEffect(() => () => { copyRequest.current += 1 }, [])

  function changeClient(nextClientId: string) {
    activeClientRef.current = nextClientId
    copyRequest.current += 1
    setClientId(nextClientId)
    setView('guided')
    setCopyTarget('')
    setManualCopyValue('')
    setCopyError(false)
    setCopied(false)
  }

  async function copy(value: string) {
    const request = ++copyRequest.current
    const requestedClient = activeClientRef.current
    setCopyError(false)
    setCopied(false)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(value)
      if (request !== copyRequest.current || requestedClient !== activeClientRef.current) return
      setCopied(true)
      if (workspaceId) writeClientGuideProgress(identity, workspaceId, { clientId: selected.id, clientName: selected.name })
    } catch {
      if (request !== copyRequest.current || requestedClient !== activeClientRef.current) return
      setCopyError(true)
    }
  }

  function copyButton(value: string, label: string, variant: 'default' | 'outline' = 'default') {
    return <Button type="button" variant={variant} className="h-auto min-h-10 whitespace-normal py-2 text-left" onClick={() => { setCopyTarget(label); setManualCopyValue(value); void copy(value) }}>
      {copied && copyTarget === label ? <Check className="size-4 shrink-0" /> : <Copy className="size-4 shrink-0" />}{copied && copyTarget === label ? `${label.replace(/^Copy /, '')} copied` : label}
    </Button>
  }

  const clientChoice = (client: typeof selected) => <button
    key={client.id} type="button" aria-pressed={clientId === client.id}
    onClick={() => changeClient(client.id)}
    className={`flex min-h-16 items-center gap-3 rounded-lg border px-3 py-3 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${clientId === client.id ? 'border-primary bg-primary/5 text-foreground' : 'border-border bg-background text-muted-foreground hover:border-primary/40 hover:bg-muted/50 hover:text-foreground'}`}
  ><ClientIcon id={client.id} /><span className="min-w-0">{client.name}</span>{clientId === client.id && <Check className="ml-auto size-4 shrink-0 text-primary" />}</button>

  return <section aria-labelledby={titleId} className="space-y-5 rounded-xl border bg-card p-4 sm:p-6">
    <div>
      <h3 id={titleId} className="text-lg font-semibold">Connect your AI</h3>
      <p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">Choose the AI you use. We’ll walk you through giving it access to {workspaceName ? <span className="font-medium text-foreground">{workspaceName}</span> : 'your Weavz apps'}. You’ll sign in before it can use any tools.</p>
    </div>
    <div role="group" aria-label="AI client" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {clients.slice(0, 4).map(clientChoice)}
    </div>
    <details className="group">
      <summary className="w-fit cursor-pointer rounded text-sm text-muted-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">More AI clients</summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{clients.slice(4).map(clientChoice)}</div>
    </details>
    <div className="space-y-4 border-t pt-5" aria-label={`${selected.name} setup`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-medium"><ClientIcon id={selected.id} />{selected.name}</div>
        <div role="group" aria-label="Setup detail" className="flex rounded-md bg-muted p-1">
          {(['guided', 'advanced'] as const).map(option => <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)} className={`min-h-9 rounded px-3 text-xs font-medium capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${view === option ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{option}</button>)}
        </div>
      </div>
      <p className="max-w-prose text-sm leading-6 text-muted-foreground">{selected.description}</p>
      {selected.requirement && <p className="max-w-prose text-xs leading-5 text-muted-foreground">{selected.requirement}</p>}
      {view === 'guided' && selected.walkthrough && <ClientGuidedWalkthrough key={selected.id} clientName={selected.name} steps={selected.walkthrough} endpoint={endpoint} />}
      {view === 'advanced' && <div className="space-y-4">
        {selected.steps && <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-muted-foreground">{selected.steps.map(step => <li key={step}>{step}</li>)}</ol>}
        {selected.value && selected.kind !== 'url' && <><p className="text-xs font-medium">{selected.kind === 'prompt' ? 'Setup prompt' : selected.id === 'cursor' || selected.id === 'opencode' ? 'Configuration to merge with your existing servers' : 'Run in your terminal'}</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5">{selected.value}</pre></>}
      </div>}
      <div className="flex flex-wrap items-center gap-3">
        {selected.setupPrompt && view === 'guided' ? copyButton(selected.setupPrompt, 'Copy setup prompt') : selected.href ? <Button asChild className="h-auto min-h-10 whitespace-normal py-2"><a href={selected.href} target="_blank" rel="noopener noreferrer">{selected.label}<ExternalLink className="size-4 shrink-0" /></a></Button> : selected.value ? copyButton(selected.value, selected.label) : null}
        {selected.launchUrl && <a className="inline-flex min-h-10 items-center gap-1 text-sm text-primary underline underline-offset-4" href={selected.launchUrl} target="_blank" rel="noopener noreferrer">Open {selected.name}<ExternalLink className="size-3.5" /></a>}
      </div>
      {selected.setupPrompt && view === 'guided' && <div className="space-y-2">
        <p className="max-w-prose text-xs leading-5 text-muted-foreground">Paste this into {selected.name}, review the proposed setup, then complete sign-in yourself.</p>
        <details><summary className="w-fit cursor-pointer rounded text-xs text-muted-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Read the setup prompt</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 font-mono text-xs leading-5">{selected.setupPrompt}</pre></details>
      </div>}
      {copyError && <div className="space-y-2"><p className="text-sm text-destructive" role="alert">Clipboard access is unavailable. Copy the setup text manually.</p><textarea aria-label={`${selected.name} setup for manual copy`} readOnly rows={5} value={manualCopyValue || selected.value || endpoint} onFocus={event => event.currentTarget.select()} className="w-full rounded-md border bg-background p-3 font-mono text-xs leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>}
    </div>
    <details className="space-y-3 border-t pt-4">
      <summary className="w-fit cursor-pointer rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">URL and connection help</summary>
      <div className="space-y-4 pt-3">
        <div><p className="text-xs font-medium">MCP URL</p><code className="mt-2 block break-all rounded-md bg-muted p-3 text-xs leading-5">{endpoint}</code><div className="mt-2">{copyButton(endpoint, 'Copy MCP URL', 'outline')}</div></div>
        {selected.id === 'claude' && <div><h4 className="text-sm font-medium">Add to Claude did not open?</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">In Claude, open Settings → Connectors → Add custom connector. Name it Weavz and paste the MCP URL above. Then sign in and review access.</p></div>}
        <div><h4 className="text-sm font-medium">Sign-in did not finish?</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">Return to your AI client and start its Weavz authentication again. Allow the sign-in window to open, finish approval in the browser, and return to the client. If your session expired, sign in again.</p></div>
        <div><h4 className="text-sm font-medium">Cannot find the MCP setting?</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">Update your client and check whether your plan or organization allows custom remote MCP servers. If an administrator manages your AI tools, ask them to allow Weavz.</p></div>
        <div><h4 className="text-sm font-medium">Weavz is saved, but no apps appear?</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">Enable Weavz in the chat and refresh its tools, or start a new chat. Ask your AI to list your Weavz apps using its tools. If the list is empty, add and connect an app in this MCP Workspace first.</p></div>
        <div><h4 className="text-sm font-medium">Wrong workspace?</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">{genericEndpoint ? 'Reconnect Weavz in your AI client and choose the intended workspace during sign-in.' : 'Use the MCP URL from the workspace you want, then complete sign-in for that connection.'}</p></div>
        {(selected.guideHref || selected.docsHref) && <a className="inline-flex min-h-10 items-center gap-1 text-sm text-primary underline underline-offset-4" href={selected.docsHref || `https://weavz.io${selected.guideHref}`} target="_blank" rel="noopener noreferrer">{selected.docsHref ? `${selected.name} setup documentation` : 'Detailed setup guide'}<ArrowRight className="size-3.5" /></a>}
      </div>
    </details>
    <p className="text-xs leading-5 text-muted-foreground">{genericEndpoint ? 'Your AI client uses the workspace you authorize. Reconnect it to use another workspace.' : 'This URL always connects to this MCP Workspace. Use another workspace’s URL to connect to it.'} Following setup here does not confirm the client is connected. Check its tools in your AI client.</p>
    <p role="status" aria-live="polite" className="sr-only">{copied ? `${selected.name} ${copyTarget.replace(/^Copy /, '')} copied` : ''}</p>
  </section>
}
