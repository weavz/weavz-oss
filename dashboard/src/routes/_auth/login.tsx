import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState, useEffect, useRef } from 'react'
import { Loader2, ArrowRight, Eye, EyeOff, Mail, AlertCircle, CheckCircle2 } from 'lucide-react'
import { signIn, signUp, authClient } from '@/lib/auth-client'
import { api, type AuthProviders } from '@/lib/api'
import { toast } from 'sonner'
import {
  captureBillingIntentFromLocation,
  consumePendingInvitation,
  getDashboardCallbackURL,
  getLoginErrorCallbackURL,
  getNewUserPostAuthPath,
  getPostAuthPath,
} from '@/lib/auth-redirects'
import { dashboardExperienceIntent, withDashboardExperienceIntent, type DashboardExperience } from '@/lib/dashboard-experience'
import { clearDashboardClientState } from '@/lib/query-client'
import { getAuthProviderSnapshot, loadAuthProviders } from '@/lib/auth-providers'
import { authRecovery } from '@/lib/auth-recovery'
import { createAuthDiagnostics, sendAuthDiagnostic } from '@/lib/auth-diagnostics'

export const Route = createFileRoute('/_auth/login')({
  component: LoginPage,
})

const LAST_METHOD_KEY = 'weavz-last-login-method'

type LoginMethod = 'github' | 'google' | 'microsoft' | 'apple' | 'email'
type AuthMode = 'login' | 'signup'
type AuthNotice = {
  title: string
  description: string
  tone?: 'success'
}

function getLastMethod(): LoginMethod | null {
  try {
    return localStorage.getItem(LAST_METHOD_KEY) as LoginMethod | null
  } catch {
    return null
  }
}

function setLastMethod(method: LoginMethod) {
  try {
    localStorage.setItem(LAST_METHOD_KEY, method)
  } catch {
    // localStorage unavailable
  }
}

const INPUT_CLASS =
  'h-[42px] w-full rounded-lg border border-input bg-background px-3.5 text-[14px] text-foreground placeholder:text-muted-foreground/45 outline-none transition-all focus:border-primary/50 focus:ring-2 focus:ring-primary/15'

function getInitialMode(): AuthMode {
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get('mode') === 'signup') return 'signup'
    return 'login'
  } catch {
    return 'login'
  }
}

function getAuthNotice(): AuthNotice | null {
  try {
    const error = new URLSearchParams(window.location.search).get('error')
    if (!error) return null
    const normalized = error.toLowerCase().replace(/[\s-]+/g, '_')
    if (normalized.includes('signup_disabled') || normalized.includes('new_user_signup_disabled')) {
      return {
        title: 'Account creation is unavailable',
        description: 'Try another available sign-in method or contact support.',
      }
    }
    if (normalized.includes('account_not_linked')) {
      return {
        title: 'Use your original sign-in method',
        description: 'Try the sign-in method you used originally, or use email and password if available.',
      }
    }
    if (normalized.includes('email_not_found') || normalized.includes('user_email_not_found')) {
      return {
        title: 'Email address required',
        description: 'This provider did not share an email address. Use another provider or sign in with email and password.',
      }
    }
    if (['state_mismatch', 'state_expired', 'state_not_found', 'state_invalid', 'please_restart_the_process'].some(code => normalized.includes(code))) {
      return {
        title: 'Start sign-in again',
        description: 'The sign-in session expired or changed. Start again from this page.',
      }
    }
    return {
      title: 'We could not complete sign-in',
      description: 'Try again, or use email and password if you already have an account.',
    }
  } catch {
    return null
  }
}

function LoginPage() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<AuthMode>(getInitialMode)
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('reset') === '1' ? new URLSearchParams(window.location.search).get('token') || '' : '')
  const [recovery, setRecovery] = useState<'request' | 'reset' | null>(() => new URLSearchParams(window.location.search).get('reset') === '1' ? (new URLSearchParams(window.location.search).has('token') ? 'reset' : 'request') : null)
  const [recoveryMessage, setRecoveryMessage] = useState(() => new URLSearchParams(window.location.search).get('error') === 'INVALID_TOKEN' && new URLSearchParams(window.location.search).get('reset') === '1' ? 'This reset link has expired or was already used. Request a new one.' : '')
  const [recoverySent, setRecoverySent] = useState(false)
  const [signupExperience, setSignupExperience] = useState<DashboardExperience>(() => dashboardExperienceIntent() ?? 'my-ai')
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(getAuthNotice)
  const noticeRef = useRef<HTMLDivElement>(null)
  const recoveryHeadingRef = useRef<HTMLHeadingElement>(null)
  const signInHeadingRef = useRef<HTMLHeadingElement>(null)
  const previousRecovery = useRef(recovery)
  const [retryProvider, setRetryProvider] = useState<'github' | 'google' | 'microsoft' | 'apple' | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [socialLoading, setSocialLoading] = useState<string | null>(null)
  const [providers, setProviders] = useState<AuthProviders | null>(getAuthProviderSnapshot)
  const [providersError, setProvidersError] = useState(false)
  const [providerAttempt, setProviderAttempt] = useState(0)
  const [showPassword, setShowPassword] = useState(false)
  const [verificationSent, setVerificationSent] = useState(false)
  const [resending, setResending] = useState(false)
  const [lastMethod] = useState<LoginMethod | null>(getLastMethod)
  const diagnostics = useRef<ReturnType<typeof createAuthDiagnostics> | null>(null)
  if (!diagnostics.current) diagnostics.current = createAuthDiagnostics(sendAuthDiagnostic)

  useEffect(() => {
    const flush = () => { void diagnostics.current?.flush() }
    window.addEventListener('online', flush)
    window.addEventListener('focus', flush)
    return () => { window.removeEventListener('online', flush); window.removeEventListener('focus', flush) }
  }, [])

  useEffect(() => {
    captureBillingIntentFromLocation()
    if (authNotice || recovery) {
      const url = new URL(window.location.href)
      url.searchParams.delete('error')
      url.searchParams.delete('error_description')
      url.searchParams.delete('token')
      url.searchParams.delete('reset')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])

  useEffect(() => {
    let active = true
    function refresh(force = false) {
      setProvidersError(false)
      void loadAuthProviders(force).then((data) => {
        if (active) setProviders(data)
      }).catch(() => {
        if (active) { setProvidersError(true); diagnostics.current?.record('providers_unavailable') }
      })
    }
    const onFocus = () => refresh(true)
    refresh(providerAttempt > 0)
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.removeEventListener('focus', onFocus)
    }
  }, [providerAttempt])

  useEffect(() => { if (authNotice) noticeRef.current?.focus() }, [authNotice])
  useEffect(() => {
    if (recovery) recoveryHeadingRef.current?.focus()
    else if (previousRecovery.current && !authNotice) signInHeadingRef.current?.focus()
    previousRecovery.current = recovery
  }, [recovery, authNotice])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setAuthNotice(null)
    setRetryProvider(null)

    try {
      if (mode === 'signup') {
        await signUp.email(
          { email, password, name, callbackURL: getDashboardCallbackURL(getNewUserPostAuthPath(), signupExperience) },
          {
            onSuccess: () => {
              setLastMethod('email')
              setVerificationSent(true)
            },
            onError: (ctx) => {
              if (ctx.error.status === 0) diagnostics.current?.record('email_client_error')
              setAuthNotice({ title: 'We could not create your account', description: 'Check your details and try again, or use your original sign-in method if you already have an account.' })
            },
          },
        )
      } else {
        await signIn.email(
          { email, password },
          {
            onSuccess: () => {
              setLastMethod('email')
              clearDashboardClientState()
              const pendingInvitation = consumePendingInvitation()
              if (pendingInvitation) {
                navigate({ to: '/invite/$invitationId', params: { invitationId: pendingInvitation } })
              } else {
                const postAuthPath = getPostAuthPath()
                api.auth.me()
                  .then(me => {
                    if (!me.activeOrg && me.orgs.length === 0) {
                      const onboarding = new URL('/onboarding', window.location.origin)
                      onboarding.searchParams.set('callbackURL', getDashboardCallbackURL(postAuthPath))
                      window.location.assign(withDashboardExperienceIntent(onboarding.toString()))
                      return
                    }
                    window.location.assign(postAuthPath)
                  })
                  .catch(() => {
                    window.location.assign(postAuthPath)
                  })
              }
            },
            onError: (ctx) => {
              if (ctx.error.status === 0) diagnostics.current?.record('email_client_error')
              const recovery = authRecovery(ctx.error)
              if (recovery.kind === 'verify-email') setVerificationSent(true)
              else setAuthNotice(recovery)
            },
          },
        )
      }
    } catch {
      diagnostics.current?.record('email_client_error')
      setAuthNotice({ title: 'We could not reach sign-in', description: 'Check your connection and try again. Your entries are still here.' })
    } finally {
      setLoading(false)
    }
  }

  const handleResendVerification = async () => {
    if (!email) return
    setResending(true)
    try {
      const result = await authClient.sendVerificationEmail({
        email,
        callbackURL: getDashboardCallbackURL(
          getNewUserPostAuthPath(),
          mode === 'signup' ? signupExperience : undefined,
        ),
      })
      // Avoid distinguishing account-specific failures; service and rate-limit
      // errors still need a retry path rather than a false success message.
      if (result?.error && (result.error.status === 0 || result.error.status === 429 || result.error.status >= 500)) throw new Error('Verification unavailable')
      toast.success('If verification is needed, a link will be sent. Check your inbox and spam folder.')
    } catch {
      toast.error('Failed to resend verification email')
    } finally {
      setResending(false)
    }
  }

  const handleSocial = async (provider: 'github' | 'google' | 'microsoft' | 'apple') => {
    setSocialLoading(provider)
    setAuthNotice(null)
    setRetryProvider(null)
    setLastMethod(provider)
    clearDashboardClientState()
    const callbackURL = getDashboardCallbackURL()
    const newUserCallbackURL = getDashboardCallbackURL(
      getNewUserPostAuthPath(),
      mode === 'signup' ? signupExperience : dashboardExperienceIntent() ?? undefined,
    )
    let receivedResponse = false
    try {
      const result = await signIn.social({
        provider,
        callbackURL,
        errorCallbackURL: getLoginErrorCallbackURL(
          mode === 'signup' ? signupExperience : dashboardExperienceIntent() ?? undefined,
          mode,
        ),
        newUserCallbackURL,
        requestSignUp: true,
      })
      receivedResponse = true
      if (result.error?.status === 0) diagnostics.current?.record('social_client_error')
      if (result.error) throw new Error(result.error.message || 'Sign-in could not be started')
    } catch {
      if (!receivedResponse) diagnostics.current?.record('social_client_error')
      setRetryProvider(provider)
      setAuthNotice({
        title: 'We could not start sign-in',
        description: 'Try again, check your connection, or use another available sign-in method.',
      })
      setSocialLoading(null)
    }
  }

  const handleRecovery = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    setRecoveryMessage('')
    try {
      if (recovery === 'request') {
        const redirectTo = new URL(window.location.href)
        redirectTo.searchParams.delete('error')
        redirectTo.searchParams.delete('error_description')
        redirectTo.searchParams.delete('token')
        redirectTo.searchParams.set('reset', '1')
        const result = await authClient.requestPasswordReset({ email, redirectTo: redirectTo.toString() })
        if (result.error) throw new Error('Request failed')
        setRecoverySent(true)
      } else {
        const result = await authClient.resetPassword({ newPassword: password, token: resetToken })
        if (result.error) {
          setRecoveryMessage('Your password could not be changed. The link may have expired; request a new one or try again.')
          return
        }
        setResetToken('')
        setPassword('')
        setRecovery(null)
        setMode('login')
        setAuthNotice({ title: 'Password updated', description: 'Sign in with your new password.', tone: 'success' })
      }
    } catch {
      setRecoveryMessage('We could not complete your request. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  if (recovery) {
    return <div className="space-y-5">
      <div><h2 ref={recoveryHeadingRef} tabIndex={-1} className="rounded text-xl font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{recovery === 'request' ? 'Reset your password' : 'Choose a new password'}</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">{recovery === 'request' ? 'Enter your email and we’ll send a reset link if an account is eligible.' : 'Enter a new password of at least 8 characters.'}</p></div>
      {recoveryMessage && <p role="alert" className="text-sm text-destructive">{recoveryMessage}</p>}
      {recoverySent ? <p role="status" className="text-sm leading-6">If an account is eligible, a reset link is on its way. Check your inbox and spam folder.</p> : <form onSubmit={handleRecovery} className="space-y-4">
        {recovery === 'request' ? <div><label htmlFor="recovery-email" className="mb-1.5 block text-sm">Email address</label><input id="recovery-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className={INPUT_CLASS} /></div> : <div><label htmlFor="new-password" className="mb-1.5 block text-sm">New password</label><input id="new-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} className={INPUT_CLASS} /></div>}
        <button type="submit" disabled={loading} className="min-h-10 w-full rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{loading ? 'Please wait…' : recovery === 'request' ? 'Send reset link' : 'Update password'}</button>
      </form>}
      {recovery === 'reset' && <button type="button" className="text-sm text-primary underline underline-offset-4" onClick={() => { setResetToken(''); setRecovery('request'); setRecoveryMessage(''); setPassword('') }}>Request a new link</button>}
      <button type="button" className="block text-sm text-primary underline underline-offset-4" onClick={() => { setRecovery(null); setRecoverySent(false); setRecoveryMessage(''); setResetToken(''); setPassword('') }}>Back to sign in</button>
    </div>
  }

  // ── Verification sent ─────────────────────────────────────────────
  if (verificationSent) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-primary/10 ring-1 ring-primary/15">
          <Mail className="size-5 text-primary" />
        </div>
        <h2 className="text-[20px] font-semibold tracking-normal text-foreground">
          Check your email
        </h2>
        <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
          Check for a verification link at
          <br />
          <span className="font-medium text-foreground/75">{email}</span>
          <br />If you need a new link, request one below.
        </p>
        <button
          type="button"
          onClick={handleResendVerification}
          disabled={resending}
          className="mt-6 inline-flex h-10 items-center justify-center rounded-lg border border-border bg-background px-5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          {resending ? <Loader2 className="size-4 animate-spin" /> : 'Resend verification email'}
        </button>
        <div className="mt-3">
          <button
            type="button"
            onClick={() => {
              setVerificationSent(false)
              setMode('login')
            }}
            className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Back to sign in
          </button>
        </div>
      </div>
    )
  }

  // ── Main form ─────────────────────────────────────────────────────
  const hasSocial = providers && (providers.github || providers.google || providers.microsoft || providers.apple)

  return (
    <div>
      {/* Header */}
      <div className="mb-7">
        <h2 ref={signInHeadingRef} tabIndex={-1} className="rounded text-[22px] font-semibold tracking-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {mode === 'login' ? 'Welcome back' : 'Create your account'}
        </h2>
        {mode !== 'signup' && (
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            Sign in to manage your integrations
          </p>
        )}
      </div>

      {mode === 'signup' && (
        <fieldset className="mb-5 space-y-2">
          <legend className="mb-2 text-[12.5px] font-medium text-muted-foreground">How will you use Weavz?</legend>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Choose your Weavz setup">
            {([
              ['my-ai', 'For your AI', 'Use your apps in Claude, ChatGPT and other clients.'],
              ['platform', 'For your product', 'Connect your customers’ apps with MCP, SDKs and APIs.'],
            ] as const).map(([value, label, description]) => (
              <button
                key={value}
                type="button"
                aria-pressed={signupExperience === value}
                onClick={() => setSignupExperience(value)}
                className={`min-h-20 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${signupExperience === value ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50'}`}
              >
                <span className="block text-sm font-semibold text-foreground">{label}</span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">{description}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">You can change your dashboard view later.</p>
        </fieldset>
      )}

      {/* SSO providers */}
      {(!providers || providersError) && (
        <div className="mb-5 flex min-h-10 items-center gap-2 text-[13px] text-muted-foreground" role={providersError ? 'alert' : 'status'}>
          {providersError ? (
            <>
              <span>{providers ? 'Sign-in options could not refresh.' : 'Sign-in options could not be loaded.'}</span>
              <button
                type="button"
                onClick={() => setProviderAttempt((attempt) => attempt + 1)}
                className="shrink-0 rounded text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                Retry
              </button>
            </>
          ) : (
            <><Loader2 className="size-4 animate-spin" /><span>Loading sign-in options…</span></>
          )}
        </div>
      )}
      {hasSocial && (
        <>
          <div className="space-y-2.5">
            {providers?.github && (
              <SocialButton
                provider="github"
                label="Continue with GitHub"
                icon={<ProviderBadge letters="GH" />}
                loading={socialLoading === 'github'}
                disabled={!!socialLoading}
                isLastUsed={lastMethod === 'github'}
                onClick={() => handleSocial('github')}
              />
            )}
            {providers?.google && (
              <SocialButton
                provider="google"
                label="Continue with Google"
                icon={<ProviderBadge letters="G" />}
                loading={socialLoading === 'google'}
                disabled={!!socialLoading}
                isLastUsed={lastMethod === 'google'}
                onClick={() => handleSocial('google')}
              />
            )}
            {providers?.microsoft && (
              <SocialButton
                provider="microsoft"
                label="Continue with Microsoft"
                icon={<ProviderBadge letters="MS" />}
                loading={socialLoading === 'microsoft'}
                disabled={!!socialLoading}
                isLastUsed={lastMethod === 'microsoft'}
                onClick={() => handleSocial('microsoft')}
              />
            )}
            {providers?.apple && (
              <SocialButton
                provider="apple"
                label="Continue with Apple"
                icon={<ProviderBadge letters="A" />}
                loading={socialLoading === 'apple'}
                disabled={!!socialLoading}
                isLastUsed={lastMethod === 'apple'}
                onClick={() => handleSocial('apple')}
              />
            )}
          </div>

          {/* Divider */}
          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-[11px] font-medium uppercase tracking-normal text-muted-foreground/70">
              or
            </span>
            <div className="h-px flex-1 bg-border" />
          </div>
        </>
      )}

      {/* Email form */}
      {authNotice && (
        <div ref={noticeRef} tabIndex={-1} role={authNotice.tone === 'success' ? 'status' : 'alert'} className="mb-4 flex gap-3 rounded-lg border border-primary/20 bg-primary/10 px-3.5 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            {authNotice.tone === 'success' ? <CheckCircle2 className="size-3.5" /> : <AlertCircle className="size-3.5" />}
          </div>
          <div>
            <p className="text-[13px] font-medium text-foreground">{authNotice.title}</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{authNotice.description}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-xs">{retryProvider && <button type="button" className="text-primary underline underline-offset-4" onClick={() => void handleSocial(retryProvider)}>Retry sign-in</button>}<a className="text-primary underline underline-offset-4" href="https://weavz.io/contact?subject=Sign-in+help" target="_blank" rel="noopener noreferrer">Get sign-in help</a></div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode !== 'login' && (
          <div>
            <label htmlFor="name" className="mb-1.5 block text-[12.5px] font-medium text-muted-foreground">
              Full name
            </label>
            <input
              id="name"
              type="text"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </div>
        )}

        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <label htmlFor="email" className="text-[12.5px] font-medium text-muted-foreground">
              Email address
            </label>
            {lastMethod === 'email' && <LastUsedBadge />}
          </div>
          <input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            className={INPUT_CLASS}
          />
        </div>

        <div>
          <label htmlFor="password" className="mb-1.5 block text-[12.5px] font-medium text-muted-foreground">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              placeholder={mode === 'signup' ? 'Min. 8 characters' : 'Enter your password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              className={`${INPUT_CLASS} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        {mode === 'login' && <button type="button" className="text-sm text-primary underline underline-offset-4" onClick={() => { setRecovery('request'); setRecoverySent(false); setRecoveryMessage(''); setAuthNotice(null); setPassword('') }}>Forgot password?</button>}

        <button
          type="submit"
          disabled={loading}
          className="group mt-1 flex h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-primary text-[13.5px] font-semibold text-primary-foreground transition-all hover:bg-primary/90 hover:shadow-[0_0_24px_rgba(208,128,79,0.22)] active:scale-[0.99] disabled:opacity-40 disabled:hover:shadow-none"
        >
          {loading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <>
              {mode === 'login' ? 'Sign in' : 'Create account'}
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </>
          )}
        </button>
      </form>

      {/* Mode toggle */}
      <p className="mt-6 text-center text-[13px] text-muted-foreground">
        {mode === 'login' ? (
          <>
            New to Weavz?{' '}
            <button
              type="button"
              className="font-medium text-primary transition-colors hover:text-primary/80"
              onClick={() => setMode('signup')}
            >
              Create your account
            </button>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <button
              type="button"
              className="font-medium text-primary transition-colors hover:text-primary/80"
              onClick={() => setMode('login')}
            >
              Sign in
            </button>
          </>
        )}
      </p>
    </div>
  )
}

// ── Components ────────────────────────────────────────────────────────

function LastUsedBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold tracking-normal text-primary">
      Last used
    </span>
  )
}

function SocialButton({
  label,
  icon,
  loading,
  disabled,
  isLastUsed,
  onClick,
}: {
  provider: string
  label: string
  icon: React.ReactNode
  loading: boolean
  disabled: boolean
  isLastUsed: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`relative flex h-[42px] w-full items-center justify-center gap-2.5 rounded-lg border text-[13.5px] font-medium transition-all disabled:opacity-40 ${
        isLastUsed
          ? 'border-primary/25 bg-primary/10 text-foreground hover:border-primary/35 hover:bg-primary/15'
          : 'border-border bg-background text-foreground hover:border-primary/25 hover:bg-muted'
      }`}
    >
      {loading ? <Loader2 className="size-[17px] animate-spin" /> : icon}
      {label}
      {isLastUsed && (
        <span className="absolute right-3 inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
          Last used
        </span>
      )}
    </button>
  )
}

function ProviderBadge({ letters }: { letters: string }) {
  return <span aria-hidden="true" className="inline-grid size-[17px] place-items-center rounded border font-mono text-[8px] font-semibold">{letters}</span>
}
