import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Code2,
  FolderKanban,
  Play,
  Server,
  Sparkles,
  Terminal,
  Users,
  BookOpen,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  markOnboardingGuideDone,
  readOnboardingGuideDone,
} from '@/lib/onboarding-state'
import { cn } from '@/lib/utils'
import { useDashboardExperience } from '@/lib/dashboard-experience'

type GuideRoute =
  | '/apps'
  | '/users'
  | '/auth-configs'
  | '/ai-clients'
  | '/overview'
  | '/activity'
  | '/templates'
  | '/workspaces'
  | '/connections'
  | '/mcp-servers'
  | '/api-keys'
  | '/triggers'
  | '/partials'
  | '/approvals'
  | '/playground'

type GuideStep = {
  title: string
  navLabel: string
  eyebrow: string
  body: string
  action: string
  to: GuideRoute
  icon: LucideIcon
  checklist: string[]
}

const GUIDE_STEPS: GuideStep[] = [
  { title: 'Connect your backend', navLabel: 'API key', eyebrow: '', body: 'Create a Weavz API key and choose the SDK for your application. Keep the key on your backend. Your coding agent can help with setup from Getting started.', action: 'Open API & SDKs', to: '/api-keys', icon: Code2, checklist: ['Create a key for your backend', 'Store it securely outside client-side code', 'Choose TypeScript, Python, REST or MCP'] },
  { title: 'Choose your product’s apps', navLabel: 'Apps', eyebrow: '', body: 'Browse the app catalog and create an auth configuration. Each customer connects their own account by default; shared service accounts are an explicit advanced option.', action: 'Browse apps', to: '/apps', icon: Sparkles, checklist: ['Find the app and review its tools', 'Create an auth configuration', 'Copy its configuration ID for your backend'] },
  { title: 'Connect a customer', navLabel: 'Users', eyebrow: '', body: 'Use the same customer ID your application uses. Start a secure connection flow for that user and app. Project Members are your teammates; Users are the customer identities your product connects for.', action: 'Open Users', to: '/users', icon: Users, checklist: ['Create or reuse the external user ID', 'Choose the app’s auth configuration', 'Let the customer complete their own secure sign-in'] },
  { title: 'Test your first tool call', navLabel: 'Test', eyebrow: '', body: 'Use Testing with an authorized customer account. Inspect the actual result, then use the same setup from your application or agent. Logs & activity helps you diagnose a failed call.', action: 'Open Testing', to: '/playground', icon: Terminal, checklist: ['Choose a connected app and the intended user', 'Run one small, authorized task', 'Inspect the result before adding it to your product'] },
]

const PERSONAL_GUIDE: GuideStep[] = [
  { title: 'Connect an app you use', navLabel: 'Your app', eyebrow: 'Connect', body: 'Add Gmail, Slack, a calendar, or another app. Choose For you to keep your account private, or explicitly connect For your team when authorized teammates should use the same account.', action: 'Connect an app', to: '/apps', icon: FolderKanban, checklist: ['Choose the app you need', 'Sign in securely with that provider', 'Keep your account private unless sharing is intended'] },
  { title: 'Add Weavz to your AI', navLabel: 'Your AI', eyebrow: 'Choose', body: 'Choose Claude, ChatGPT, OpenClaw, or another MCP client. Sign in and authorize the workspace containing your apps.', action: 'See AI connection steps', to: '/ai-clients', icon: Server, checklist: ['Open your AI client’s connector settings', 'Add the Weavz connection URL', 'Sign in and choose this workspace'] },
  { title: 'Ask for one useful thing', navLabel: 'First task', eyebrow: 'Try', body: 'Try “Summarize my unread emails” or “Find my next meeting.” Check Activity after the task. Approval rules and saved inputs are optional.', action: 'Check activity', to: '/activity', icon: Terminal, checklist: ['Ask your AI to use a connected app', 'Review the result in your AI', 'Check Activity if something needs attention'] },
]

export function OnboardingGuide({
  open,
  onOpenChange,
  autoStart = true,
  userId,
  activeOrgId,
  overviewSetupHidden = false,
  onRestoreOverviewSetup,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  autoStart?: boolean
  userId?: string | null
  activeOrgId?: string | null
  overviewSetupHidden?: boolean
  onRestoreOverviewSetup?: () => void
}) {
  const { mode } = useDashboardExperience()
  const steps = mode === 'my-ai' ? PERSONAL_GUIDE : GUIDE_STEPS
  const [stepIndex, setStepIndex] = useState(0)
  const step = steps[Math.min(stepIndex, steps.length - 1)]
  const StepIcon = step.icon
  const progress = useMemo(() => ((Math.min(stepIndex, steps.length - 1) + 1) / steps.length) * 100, [stepIndex, steps.length])
  useEffect(() => { setStepIndex(0) }, [mode])

  useEffect(() => {
    if (!autoStart) return
    if (!readOnboardingGuideDone(userId, activeOrgId)) {
      const timer = window.setTimeout(() => onOpenChange(true), 700)
      return () => window.clearTimeout(timer)
    }
  }, [activeOrgId, autoStart, onOpenChange, userId])

  const closeGuide = (done: boolean) => {
    if (done) {
      markOnboardingGuideDone(userId, activeOrgId)
    }
    onOpenChange(false)
  }

  const goNext = () => {
    if (stepIndex >= steps.length - 1) {
      closeGuide(true)
      return
    }
    setStepIndex(index => index + 1)
  }


  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) closeGuide(false)
      else onOpenChange(true)
    }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <div className="mb-2">
            <span className="text-xs text-muted-foreground">
              {stepIndex + 1} of {steps.length}
            </span>
          </div>
          <DialogTitle>{mode === 'my-ai' ? 'Connect your AI to your apps' : 'Build your first integration'}</DialogTitle>
          <DialogDescription>
            {mode === 'my-ai' ? 'Connect an app, choose your AI, and try one task.' : 'Connect your backend, configure an app, connect a customer and test a tool call.'}
          </DialogDescription>
        </DialogHeader>

        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            role="progressbar"
            aria-label="Guide progress"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={stepIndex + 1}
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="grid gap-5 md:grid-cols-[190px_1fr]">
          <div className="space-y-2">
            {steps.map((item, index) => {
              const Icon = item.icon
              const active = index === stepIndex
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => setStepIndex(index)}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
                    active ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50',
                  )}
                >
                  <span className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-md border',
                    active ? 'border-primary/30 bg-primary/10 text-primary' : 'bg-background text-muted-foreground',
                  )}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{item.navLabel}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.eyebrow}</span>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="rounded-lg border bg-muted/20 p-5">
            <div className="flex items-start gap-4">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border bg-background">
                <StepIcon className="size-5 text-primary" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="mt-1 text-lg font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
              </div>
            </div>

            <div className="mt-5 grid gap-2">
              {step.checklist.map(item => (
                <div key={item} className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm">
                  <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                  <span>{item}</span>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button asChild>
                <Link to={step.to} onClick={() => closeGuide(true)}>
                  <Play className="mr-2 size-4" />
                  {step.action}
                </Link>
              </Button>
              <Button variant="outline" asChild><a href={mode === 'my-ai' ? 'https://weavz.io/docs/guides/weavz-mcp-app' : 'https://weavz.io/docs/getting-started/dashboard-experiences#for-your-product'} target="_blank" rel="noopener noreferrer"><BookOpen className="mr-2 size-4" />Read the guide</a></Button>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" type="button" onClick={() => closeGuide(false)}>
              Not now
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={stepIndex === 0}
              onClick={() => setStepIndex(index => Math.max(0, index - 1))}
            >
              <ArrowLeft className="mr-2 size-4" />
              Back
            </Button>
            <Button type="button" onClick={goNext}>
              {stepIndex === steps.length - 1 ? 'Finish' : 'Next'}
              {stepIndex !== steps.length - 1 && <ArrowRight className="ml-2 size-4" />}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
