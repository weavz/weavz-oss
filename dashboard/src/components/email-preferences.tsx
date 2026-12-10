import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { toast } from 'sonner'

type Preferences = Awaited<ReturnType<typeof api.personal.emailPreferences>>
export function EmailPreferences() {
  const [preference, setPreference] = useState<Preferences | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const load = () => {
    setFailed(false)
    api.personal.emailPreferences().then(setPreference).catch(() => setFailed(true))
  }
  useEffect(load, [])
  async function save(key: 'workspaceNotifications' | 'setupReminders', value: boolean) {
    const previous = preference
    if (!previous) return
    setPreference({ ...previous, [key]: value })
    setSaving(true)
    try {
      setPreference(await api.personal.updateEmailPreferences({ [key]: value }))
      toast.success('Email preference saved')
    } catch { setPreference(previous); toast.error('Could not save your email preference. Try again.') }
    finally { setSaving(false) }
  }
  return <Card className="max-w-2xl">
    <CardHeader><CardTitle><h2>Your emails</h2></CardTitle><CardDescription>These preferences apply to your account across all projects.</CardDescription></CardHeader>
    <CardContent className="space-y-6">
      {failed ? <Alert><AlertDescription>Could not load your email preferences. <Button variant="link" onClick={load}>Try again</Button></AlertDescription></Alert> : <>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={preference?.workspaceNotifications ?? false} disabled={!preference || saving} onChange={event => { void save('workspaceNotifications', event.target.checked) }} />
          <span><span className="block font-medium">MCP Workspace notifications</span><span className="mt-1 block text-sm text-muted-foreground">A confirmation when you create an MCP Workspace, with setup instructions and a way to reach our team.</span></span>
        </label>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={preference?.setupReminders ?? false} disabled={!preference || saving || (!preference.remindersAvailable && !preference.setupReminders)} onChange={event => { void save('setupReminders', event.target.checked) }} />
          <span><span className="block font-medium">Setup reminders</span><span className="mt-1 block text-sm text-muted-foreground">Email me a helpful check-in after two weeks away. At most once a month. Optional, and you can unsubscribe at any time.</span>{preference && !preference.remindersAvailable && <span className="mt-1 block text-sm text-muted-foreground">New reminders are not available yet.</span>}</span>
        </label>
      </>}
      {!preference && !failed && <p role="status" className="text-sm text-muted-foreground">Loading your preferences…</p>}
      {saving && <p role="status" className="text-sm text-muted-foreground">Saving your preference…</p>}
      <p className="text-sm text-muted-foreground">Account verification, security and billing emails stay on so you can manage your account.</p>
      <div className="flex flex-wrap gap-4 text-sm"><a className="underline underline-offset-4" href="mailto:hello@weavz.io">Talk to our team</a><a className="underline underline-offset-4" href="https://weavz.io/book-demo" target="_blank" rel="noreferrer">Book a demo</a><a className="underline underline-offset-4" href="https://weavz.io/docs/getting-started/quick-start" target="_blank" rel="noreferrer">Getting started</a></div>
    </CardContent>
  </Card>
}
