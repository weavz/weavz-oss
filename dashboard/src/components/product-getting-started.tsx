import { useContext, useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Check, Copy, KeyRound, Cable, Play } from 'lucide-react'
import { api } from '@/lib/api'
import { useProjectSetup } from '@/lib/project-context'
import { DashboardIdentityContext, useCanManageOrganization } from '@/lib/dashboard-authority'
import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/lib/utils'

export function ProductGettingStarted() {
  const identity = useContext(DashboardIdentityContext)
  const project = useProjectSetup()
  const scope = JSON.stringify([identity?.userId ?? null, identity?.orgId ?? null, project.data?.workspace?.id ?? null])
  return <ProductGettingStartedContent key={scope} />
}

function ProductGettingStartedContent() {
  const project = useProjectSetup()
  const canManage = useCanManageOrganization()
  const [keyStatus, setKeyStatus] = useState<{ state: 'loading' } | { state: 'error' } | { state: 'loaded'; count: number }>({ state: 'loading' })
  const [keyRetry, setKeyRetry] = useState(0)
  const keyStatusRef = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  useEffect(() => {
    let current = true
    if (canManage) {
      setKeyStatus({ state: 'loading' })
      api.apiKeys.list().then(result => { if (current) setKeyStatus({ state: 'loaded', count: result.total }) }).catch(() => { if (current) setKeyStatus({ state: 'error' }) })
    }
    return () => { current = false }
  }, [canManage, keyRetry])
  const prompt = `Help me connect my product to Weavz. Read https://weavz.io/docs and https://weavz.io/docs/guides/managing-end-users for the current SDK and MCP setup. Use the TypeScript or Python SDK that matches this project. Keep my Weavz API key on the backend; ask me to supply it securely if it is missing. Configure the apps, create or reuse the customer's external user ID when needed, and start a hosted connection flow only for apps that require an account. ${project.data?.workspace ? `Use this existing workspace ID: ${project.data.workspace.id}. Do not create another workspace or MCP server.` : 'Help me select or prepare my existing Project setup before creating resources.'} Preserve existing integrations and credentials. Explain the first safe test, run it only with the account I authorize, and report the actual tool result before claiming success.`
  return <div className="mx-auto max-w-5xl space-y-8"><header><h1 className="text-3xl font-semibold tracking-tight">Build with your customers’ apps</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Give your product tools, connect customer accounts when needed, and make a first call. Start with your coding agent or follow the steps below.</p></header>
    <section className="flex flex-col justify-between gap-5 rounded-xl border bg-muted/20 p-6 sm:flex-row sm:items-center"><div><h2 className="text-lg font-semibold">Let your coding agent help with setup</h2><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Copy the instructions into Codex, Cursor or another coding agent. You stay in control of keys, account sign-in and the first test.</p></div><Button className="shrink-0" onClick={() => void copyToClipboard(prompt).then(ok => { setCopied(ok); setCopyError(!ok) })}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copied' : 'Copy setup prompt'}</Button></section>
    {copyError && <div className="space-y-2"><p role="alert" className="text-sm text-destructive">Clipboard access is unavailable. Copy these instructions manually.</p><textarea aria-label="Product setup prompt for manual copy" value={prompt} readOnly onFocus={event => event.currentTarget.select()} rows={6} className="w-full rounded-lg border bg-background p-4 text-sm leading-6" /></div>}
    <ol className="divide-y rounded-xl border">
      <li className="flex flex-col gap-4 p-6 sm:flex-row sm:items-start"><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><KeyRound className="size-5" /></span><div className="min-w-0 flex-1"><h2 className="font-semibold">1. Get your API key</h2><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Use a key from your backend to configure apps and connect customers. Keep it out of client-side code.</p>{canManage && <div ref={keyStatusRef} tabIndex={-1} className="mt-2 rounded text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" role="status">{keyStatus.state === 'loading' ? 'Checking existing keys…' : keyStatus.state === 'error' ? <>Could not check existing keys. <button type="button" className="min-h-9 rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { keyStatusRef.current?.focus(); setKeyRetry(value => value + 1) }}>Try again</button></> : keyStatus.count > 0 ? <span className="flex items-center gap-1"><Check className="size-3.5" />{keyStatus.count} existing {keyStatus.count === 1 ? 'key' : 'keys'}</span> : 'No API keys yet.'}</div>}</div><Button asChild variant="outline" className="shrink-0"><Link to="/api-keys">{canManage ? keyStatus.state === 'loaded' && keyStatus.count === 0 ? 'Create API key' : 'Manage keys' : 'API & SDK setup'}<ArrowRight className="size-4" /></Link></Button></li>
      <li className="flex flex-col gap-4 p-6 sm:flex-row sm:items-start"><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted"><Cable className="size-5" /></span><div className="min-w-0 flex-1"><h2 className="font-semibold">2. Choose the apps your product needs</h2><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Create an app configuration. If it needs an account, connect each customer using their user ID from your application.</p></div><Button asChild variant="outline" className="shrink-0"><Link to="/apps">Browse apps<ArrowRight className="size-4" /></Link></Button></li>
      <li className="flex flex-col gap-4 p-6 sm:flex-row sm:items-start"><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted"><Play className="size-5" /></span><div className="min-w-0 flex-1"><h2 className="font-semibold">3. Make your first tool call</h2><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Test a configured app, inspect the result, then use the same setup in your agent through MCP, the SDK or API.</p></div><Button asChild variant="outline" className="shrink-0"><Link to="/playground">Open Testing<ArrowRight className="size-4" /></Link></Button></li>
    </ol>
    <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-6"><p className="text-sm text-muted-foreground">Need a hand with the first integration?</p><Button variant="link" asChild><a href="https://weavz.io/contact?subject=Product+integration+help" target="_blank" rel="noopener noreferrer">Talk to our engineers<ArrowRight className="size-4" /></a></Button></div>
  </div>
}
