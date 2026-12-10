import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { getSafeDashboardCallbackURL } from '@/lib/auth-redirects'

export const Route = createFileRoute('/_auth/verify-email')({
  component: VerifyEmailPage,
})

function VerifyEmailPage() {
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying')

  useEffect(() => {
    const url = new URL(window.location.href)
    const token = url.searchParams.get('token')
    const successUrl = getSafeDashboardCallbackURL(url.searchParams.get('callbackURL'))

    if (!token) {
      setStatus('error')
      return
    }

    const apiBase = import.meta.env.VITE_API_URL || ''
    fetch(`${apiBase}/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
      credentials: 'include',
    })
      .then((res) => {
        if (res.ok || res.redirected) {
          setStatus('success')
          toast.success('Email verified successfully')
          setTimeout(() => {
            const destination = new URL(successUrl)
            window.location.assign(`${destination.pathname}${destination.search}${destination.hash}`)
          }, 1500)
        } else {
          setStatus('error')
        }
      })
      .catch(() => setStatus('error'))
  }, [])

  return (
    <div className="text-center">
      {status === 'verifying' && (
        <>
          <Loader2 className="mx-auto mb-5 size-8 animate-spin text-[oklch(0.6_0.14_50)]" />
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
            Verifying your email
          </h2>
          <p className="mt-2 text-[14px] text-white/35">Please wait a moment</p>
        </>
      )}

      {status === 'success' && (
        <>
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-[oklch(0.5_0.18_155/0.1)] ring-1 ring-[oklch(0.5_0.18_155/0.15)]">
            <CheckCircle2 className="size-5 text-[oklch(0.65_0.18_155)]" />
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
            Email verified
          </h2>
          <p className="mt-2 text-[14px] text-white/35">Redirecting to dashboard...</p>
        </>
      )}

      {status === 'error' && (
        <>
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-[oklch(0.5_0.2_25/0.1)] ring-1 ring-[oklch(0.5_0.2_25/0.15)]">
            <XCircle className="size-5 text-[oklch(0.65_0.2_25)]" />
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
            Verification failed
          </h2>
          <p className="mt-2 text-[14px] text-white/35 mb-5">
            The verification link may have expired or is invalid.
          </p>
          <button
            type="button"
            onClick={() => window.location.assign('/login')}
            className="text-[13px] font-medium text-[oklch(0.65_0.14_50)] transition-colors hover:text-[oklch(0.75_0.14_50)]"
          >
            Back to sign in
          </button>
        </>
      )}
    </div>
  )
}
