import { useId, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ListChecks, MessageSquare, Monitor, Settings, ShieldCheck, Terminal } from 'lucide-react'
import type { ClientWalkthroughStep } from '@weavz/core/mcp/client-setup'
import { Button } from '@/components/ui/button'

/** An instructional diagram, never a recording or client connection status. */
export function ClientGuidedWalkthrough({ clientName, steps, endpoint }: { clientName: string; steps: readonly ClientWalkthroughStep[]; endpoint: string }) {
  const [activeStep, setActiveStep] = useState(0)
  const panelId = useId()
  const current = steps[activeStep]
  if (!current) return null
  const Icon = current.surface === 'oauth' ? ShieldCheck : current.surface === 'tools' ? ListChecks : current.surface === 'terminal' || current.surface === 'config' ? Terminal : current.surface === 'prompt' ? MessageSquare : current.surface === 'guide' ? BookOpen : Settings

  return <div className="overflow-hidden rounded-lg border">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-3">
      <span className="flex items-center gap-2 text-sm font-medium"><BookOpen className="size-4" />Walkthrough</span>
      <span className="text-xs text-muted-foreground">Follow along in {clientName}.</span>
    </div>
    <div className="grid md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
      <ol aria-label={`${clientName} walkthrough steps`} className="space-y-1 border-b p-3 md:border-r md:border-b-0">
        {steps.map((step, index) => <li key={step.title}><button type="button" aria-current={index === activeStep ? 'step' : undefined} aria-controls={panelId} onClick={() => setActiveStep(index)} className={`flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${index === activeStep ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${index === activeStep ? 'border-primary text-foreground' : 'border-border'}`} aria-hidden="true">{index + 1}</span>
          <span>{step.title}</span>
        </button></li>)}
      </ol>
      <div id={panelId} className="flex min-w-0 flex-col p-5" aria-live="polite" aria-atomic="true">
        <div className="mb-5 flex items-center gap-3 text-muted-foreground" aria-hidden="true">
          <Monitor className="size-5 shrink-0" /><span className="h-px flex-1 bg-border" /><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-foreground"><Icon className="size-5" /></span><span className="h-px flex-1 bg-border" /><span className="text-xs font-medium">Weavz</span>
        </div>
        <p className="text-xs text-muted-foreground">Step {activeStep + 1} of {steps.length}</p>
        <h4 className="mt-2 text-base font-semibold">{current.title}</h4>
        <p className="mt-3 break-words rounded-md bg-muted/50 px-3 py-2 text-xs font-medium leading-5">{current.location}</p>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{current.detail}</p>
        {current.surface === 'url' && <div className="mt-4"><p className="mb-1 text-xs font-medium">Your MCP URL</p><code className="block break-all text-xs leading-5">{endpoint}</code></div>}
        {current.surface === 'oauth' && <p className="mt-3 text-xs leading-5 text-muted-foreground">Sign in in the browser. Keep passwords and tokens out of your AI chat.</p>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-5">
          <Button type="button" variant="ghost" size="sm" disabled={activeStep === 0} onClick={() => setActiveStep(value => Math.max(0, value - 1))}><ArrowLeft className="size-4" />Back</Button>
          {activeStep < steps.length - 1 ? <Button type="button" variant="outline" size="sm" onClick={() => setActiveStep(value => value + 1)}>Next step<ArrowRight className="size-4" /></Button> : <Button type="button" variant="outline" size="sm" onClick={() => setActiveStep(0)}>Review from start</Button>}
        </div>
      </div>
    </div>
  </div>
}
