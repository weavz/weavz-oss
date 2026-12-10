import { ArrowRight, CheckCircle2, Code2, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'

type OnboardingAudience = 'my-ai' | 'platform'

interface OnboardingAudienceChoiceProps {
  onChoose: (mode: OnboardingAudience) => void
  onSkip: () => void
  selected?: OnboardingAudience
  disabled?: boolean
}

export function OnboardingAudienceChoice({ onChoose, onSkip, selected, disabled = false }: OnboardingAudienceChoiceProps) {
  return (
    <section className="min-w-0 space-y-6" aria-label="Choose your Weavz setup">
      <ol className="grid list-none grid-cols-2 gap-3 p-0" aria-label="Setup progress">
        <li className="space-y-2" aria-current="step">
          <span className="block h-1 rounded-full bg-primary" aria-hidden="true" />
          <span className="block text-xs font-medium text-foreground"><span className="sr-only">Step 1 of 2: </span>Choose your path</span>
        </li>
        <li className="space-y-2">
          <span className="block h-1 rounded-full bg-muted" aria-hidden="true" />
          <span className="block text-xs text-muted-foreground">Start setup</span>
        </li>
      </ol>

      <div className="space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">How will you use Weavz?</h2>
        <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">
          Start with the setup that matches what you want to do. You can switch between these experiences anytime.
        </p>
      </div>

      <div className="space-y-3" role="group" aria-label="Setup paths">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={selected === 'my-ai'}
          onClick={() => onChoose('my-ai')}
          className={cn(
            'group flex min-h-40 w-full items-start gap-4 rounded-xl border p-5 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:p-6',
            selected === 'my-ai' ? 'border-primary/70 bg-primary/5' : 'border-border bg-card',
          )}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
            <MessageSquare className="size-5" />
          </span>
          <span className="min-w-0 flex-1 space-y-2">
            <span className="block text-base font-semibold text-foreground sm:text-lg">For your AI</span>
            <span className="block text-sm leading-relaxed text-muted-foreground">Connect your apps to Claude, ChatGPT, OpenClaw, or another AI client.</span>
            <span className="block pt-1 text-xs text-muted-foreground">Your apps and AI clients. We’ll prepare your space for you.</span>
          </span>
          {selected === 'my-ai' ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" /> : <ArrowRight className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />}
        </button>

        <button
          type="button"
          disabled={disabled}
          aria-pressed={selected === 'platform'}
          onClick={() => onChoose('platform')}
          className={cn(
            'group flex min-h-40 w-full items-start gap-4 rounded-xl border p-5 text-left transition-colors hover:border-teal-600/60 hover:bg-teal-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:focus-visible:ring-teal-400 sm:p-6',
            selected === 'platform' ? 'border-teal-600/70 bg-teal-500/5 dark:border-teal-400/70' : 'border-border bg-card',
          )}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300" aria-hidden="true">
            <Code2 className="size-5" />
          </span>
          <span className="min-w-0 flex-1 space-y-2">
            <span className="block text-base font-semibold text-foreground sm:text-lg">For your product</span>
            <span className="block text-sm leading-relaxed text-muted-foreground">Build apps and agents that connect to your customers’ accounts.</span>
            <span className="block pt-1 text-xs text-muted-foreground">MCP Workspaces, customer connections, TypeScript and Python SDKs.</span>
          </span>
          {selected === 'platform' ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" /> : <ArrowRight className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />}
        </button>
      </div>

      <div className="space-y-1 text-center">
        <button type="button" disabled={disabled} onClick={onSkip} className="min-h-11 rounded-md px-3 py-2 text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:text-primary hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
          Help me connect my AI
        </button>
        <p className="text-xs text-muted-foreground">Switch experiences from the menu at the top of your sidebar.</p>
      </div>
    </section>
  )
}
