import { dashboardExperienceIntent, withDashboardExperienceIntent } from './dashboard-experience'

const PENDING_INVITATION_KEY = 'weavz-pending-invitation'
const PENDING_BILLING_INTENT_KEY = 'weavz-pending-billing-intent'
const BILLING_INTENT_TTL_MS = 24 * 60 * 60 * 1000

export type BillingIntent = {
  plan: 'pro' | 'team' | 'scale'
  interval: 'monthly' | 'annual'
  trial?: boolean
  checkout?: boolean
  voucher?: string
  createdAt: number
}

export function getPendingInvitation(): string | null {
  try {
    return sessionStorage.getItem(PENDING_INVITATION_KEY)
  } catch {
    return null
  }
}

export function consumePendingInvitation(): string | null {
  const invitationId = getPendingInvitation()
  if (!invitationId) return null
  clearPendingInvitation(invitationId)
  return invitationId
}

export function clearPendingInvitation(invitationId?: string): void {
  const currentInvitationId = getPendingInvitation()
  if (invitationId && currentInvitationId && currentInvitationId !== invitationId) return
  try {
    sessionStorage.removeItem(PENDING_INVITATION_KEY)
  } catch {
    // Ignore unavailable storage.
  }
}

function normalizeBillingPlan(value: string | null | undefined): BillingIntent['plan'] | null {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'pro' || normalized === 'team' || normalized === 'scale') return normalized
  return null
}

function normalizeBillingInterval(value: string | null | undefined): BillingIntent['interval'] {
  const normalized = value?.trim().toLowerCase()
  return normalized === 'annual' || normalized === 'yearly' || normalized === 'year' ? 'annual' : 'monthly'
}

function truthyParam(value: string | null | undefined): boolean {
  const normalized = value?.trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes'
}

function readStoredBillingIntent(): BillingIntent | null {
  try {
    const raw = localStorage.getItem(PENDING_BILLING_INTENT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as BillingIntent
    if (!normalizeBillingPlan(parsed.plan)) return null
    if (!parsed.createdAt || Date.now() - parsed.createdAt > BILLING_INTENT_TTL_MS) {
      localStorage.removeItem(PENDING_BILLING_INTENT_KEY)
      return null
    }
    return {
      plan: parsed.plan,
      interval: normalizeBillingInterval(parsed.interval),
      ...(parsed.trial ? { trial: true } : {}),
      ...(parsed.checkout ? { checkout: true } : {}),
      ...(parsed.voucher ? { voucher: parsed.voucher } : {}),
      createdAt: parsed.createdAt,
    }
  } catch {
    return null
  }
}

export function persistBillingIntent(intent: Omit<BillingIntent, 'createdAt'>): BillingIntent {
  const stored: BillingIntent = { ...intent, createdAt: Date.now() }
  try {
    localStorage.setItem(PENDING_BILLING_INTENT_KEY, JSON.stringify(stored))
    sessionStorage.setItem(PENDING_BILLING_INTENT_KEY, JSON.stringify(stored))
  } catch {
    // Storage can be unavailable; callers still receive the in-memory value for immediate navigation.
  }
  return stored
}

export function captureBillingIntentFromLocation(): BillingIntent | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const plan = normalizeBillingPlan(params.get('plan') || params.get('intendedPlan'))
    if (!plan) return readStoredBillingIntent()
    const voucher = params.get('voucher')?.trim()
    return persistBillingIntent({
      plan,
      interval: normalizeBillingInterval(params.get('interval') || params.get('billingInterval')),
      ...(truthyParam(params.get('trial')) ? { trial: true } : {}),
      ...(truthyParam(params.get('checkout')) ? { checkout: true } : {}),
      ...(voucher ? { voucher } : {}),
    })
  } catch {
    return readStoredBillingIntent()
  }
}

export function getPendingBillingIntent(): BillingIntent | null {
  try {
    const raw = sessionStorage.getItem(PENDING_BILLING_INTENT_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as BillingIntent
      if (Date.now() - parsed.createdAt <= BILLING_INTENT_TTL_MS && normalizeBillingPlan(parsed.plan)) {
        return {
          plan: parsed.plan,
          interval: normalizeBillingInterval(parsed.interval),
          ...(parsed.trial ? { trial: true } : {}),
          ...(parsed.checkout ? { checkout: true } : {}),
          ...(parsed.voucher ? { voucher: parsed.voucher } : {}),
          createdAt: parsed.createdAt,
        }
      }
    }
  } catch {
    // Fall back to localStorage.
  }
  return readStoredBillingIntent()
}

export function consumePendingBillingIntent(): BillingIntent | null {
  const intent = getPendingBillingIntent()
  try {
    sessionStorage.removeItem(PENDING_BILLING_INTENT_KEY)
    localStorage.removeItem(PENDING_BILLING_INTENT_KEY)
  } catch {
    // Ignore unavailable storage.
  }
  return intent
}

export function billingPathForIntent(intent: BillingIntent | null): string {
  if (!intent) return '/billing'
  const params = new URLSearchParams({ plan: intent.plan, interval: intent.interval })
  if (intent.trial) params.set('trial', '1')
  if (intent.checkout) params.set('checkout', '1')
  if (intent.voucher) params.set('voucher', intent.voucher)
  return `/billing?${params.toString()}`
}

function getExplicitPostAuthPath(): string | null {
  try {
    const callbackURL = new URLSearchParams(window.location.search).get('callbackURL')
    if (callbackURL) {
      const url = new URL(callbackURL, window.location.origin)
      const apiOrigin = import.meta.env.VITE_API_URL ? new URL(import.meta.env.VITE_API_URL).origin : window.location.origin
      const localhost = url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
      if (url.origin === window.location.origin || url.origin === apiOrigin || localhost) {
        return withDashboardExperienceIntent(url.toString())
      }
    }
  } catch {
    // Ignore an invalid return target.
  }
  return null
}

export function getPostAuthPath(defaultPath = '/overview'): string {
  const invitationId = getPendingInvitation()
  if (invitationId) return withDashboardExperienceIntent(`/invite/${encodeURIComponent(invitationId)}`)
  const callback = getExplicitPostAuthPath()
  if (callback) return callback
  const billingIntent = getPendingBillingIntent()
  return withDashboardExperienceIntent(billingIntent ? billingPathForIntent(billingIntent) : defaultPath)
}

export function getNewUserPostAuthPath(): string {
  return getPostAuthPath('/onboarding')
}

export function getDashboardCallbackURL(path = getPostAuthPath(), experience = dashboardExperienceIntent()): string {
  const target = withDashboardExperienceIntent(path, experience)
  if (/^https?:\/\//i.test(target)) return target
  return new URL(target, window.location.origin).toString()
}

export function getLoginErrorCallbackURL(experience = dashboardExperienceIntent(), mode?: 'login' | 'signup'): string {
  const target = new URL(getDashboardCallbackURL('/login', experience))
  const callback = getExplicitPostAuthPath()
  if (callback) target.searchParams.set('callbackURL', getDashboardCallbackURL(callback, experience))
  if (mode) target.searchParams.set('mode', mode)
  return target.toString()
}

export function getSafeDashboardCallbackURL(value: string | null | undefined): string {
  if (!value) return getDashboardCallbackURL()
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return getDashboardCallbackURL()
    return withDashboardExperienceIntent(url.toString())
  } catch {
    return getDashboardCallbackURL()
  }
}
