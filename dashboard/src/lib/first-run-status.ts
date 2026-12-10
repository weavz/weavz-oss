export type LoadState<T> = { state: 'loading' } | { state: 'error' } | { state: 'loaded'; value: T }
export type FirstSuccess = { verified: boolean; eventId?: string }
export function visibleGuideDismissal(preference: { key: string; dismissed: boolean } | null, key: string): boolean | null {
  return preference?.key === key ? preference.dismissed : null
}

export type FirstRunSnapshot = {
  scope: string
  apps: LoadState<number>
  firstSuccess: LoadState<FirstSuccess>
  pending: number | null
  statusError: boolean
}

export function visibleFirstRunSnapshot(snapshot: FirstRunSnapshot, scope: string): FirstRunSnapshot {
  return snapshot.scope === scope ? snapshot : {
    scope, apps: { state: 'loading' }, firstSuccess: { state: 'loading' }, pending: null, statusError: false,
  }
}

export const FIRST_TASK_EXAMPLE = 'Use a read-only tool from an app I added to list a few test items. Do not create, change, delete, or send anything. Ask me before accessing my data. If no suitable read-only tool is available, tell me.'

export function appStatusText(apps: LoadState<number>): string {
  if (apps.state === 'loading') return 'Checking your apps…'
  if (apps.state === 'error') return 'Your app status is unavailable. Refresh status to try again.'
  if (apps.value === 0) return 'Connect an account or choose an app that needs no account.'
  return `${apps.value} ${apps.value === 1 ? 'app is' : 'apps are'} ready to use.`
}

export function firstSuccessText(result: LoadState<FirstSuccess>): string {
  if (result.state === 'loading') return 'Checking for a successful AI tool call…'
  if (result.state === 'error') return 'Your first-use status is unavailable. Refresh status to try again.'
  return result.value.verified
    ? 'An AI tool call succeeded for your account. Review the result in your client and project activity.'
    : 'Ask your AI to find a test document or list test items, then check the result in your client and Activity.'
}

export function clientSetupText(clientName: string | undefined, result: LoadState<FirstSuccess>): string {
  if (result.state === 'loaded' && result.value.verified) {
    const copied = clientName ? `${clientName} setup information copied. ` : ''
    return `${copied}A client made a successful tool call; its identity is not verified here.`
  }
  return clientName
    ? `${clientName} setup information copied. Client connection is not verified here.`
    : 'Choose your client and follow its instructions. Client connection is not verified here.'
}
