import { createFileRoute, useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Loader2, CheckCircle2, XCircle, Users } from 'lucide-react'
import { authClient, useSession } from '@/lib/auth-client'
import { api } from '@/lib/api'
import { clearPendingInvitation, consumePendingInvitation } from '@/lib/auth-redirects'
import { clearDashboardClientState } from '@/lib/query-client'

export const Route = createFileRoute('/_auth/invite/$invitationId')({
  component: AcceptInvitationPage,
})

function AcceptInvitationPage() {
  const { invitationId } = useParams({ from: '/_auth/invite/$invitationId' })
  const navigate = useNavigate()
  const session = useSession()
  const attemptedInvitationRef = useRef<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'accepting' | 'success' | 'error' | 'login-required'>('loading')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (session.isPending) return

    if (!session.data?.user) {
      sessionStorage.setItem('weavz-pending-invitation', invitationId)
      setStatus('login-required')
      return
    }

    if (attemptedInvitationRef.current === invitationId) return
    attemptedInvitationRef.current = invitationId

    setStatus('accepting')
    authClient.organization
      .acceptInvitation({ invitationId })
      .then(async (res) => {
        if (res.error) {
          clearPendingInvitation(invitationId)
          setErrorMessage(res.error.message || 'Failed to accept invitation')
          setStatus('error')
          return
        }

        if (res.data?.member?.organizationId) {
          clearDashboardClientState()
          await api.auth.setActiveOrg(res.data.member.organizationId).catch(() => {})
        }

        consumePendingInvitation()
        setStatus('success')
        setTimeout(() => navigate({ to: '/' }), 1500)
      })
      .catch((err) => {
        clearPendingInvitation(invitationId)
        setErrorMessage(err instanceof Error ? err.message : 'Failed to accept invitation')
        setStatus('error')
      })
  }, [session.isPending, session.data?.user, invitationId, navigate])

  return (
    <div className="text-center">
      {status === 'loading' && (
        <>
          <Loader2 className="mx-auto mb-5 size-8 animate-spin text-white/30" />
          <p className="text-[14px] text-white/35">Loading...</p>
        </>
      )}

      {status === 'accepting' && (
        <>
          <Loader2 className="mx-auto mb-5 size-8 animate-spin text-[oklch(0.6_0.14_50)]" />
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
            Accepting invitation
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
            You've joined the project!
          </h2>
          <p className="mt-2 text-[14px] text-white/35">Redirecting to dashboard...</p>
        </>
      )}

      {status === 'error' && (
        <>
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-[oklch(0.5_0.2_25/0.1)] ring-1 ring-[oklch(0.5_0.2_25/0.15)]">
            <XCircle className="size-5 text-[oklch(0.65_0.2_25)]" />
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white mb-2">
            Something went wrong
          </h2>
          <p className="text-[14px] text-white/35 mb-5">{errorMessage}</p>
          <button
            type="button"
            onClick={() => navigate({ to: '/' })}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-5 text-[13px] font-medium text-white/55 transition-all hover:bg-white/[0.06] hover:text-white/75"
          >
            Go to Dashboard
          </button>
        </>
      )}

      {status === 'login-required' && (
        <>
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-[oklch(0.5_0.14_50/0.1)] ring-1 ring-[oklch(0.5_0.14_50/0.15)]">
            <Users className="size-5 text-[oklch(0.7_0.14_50)]" />
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
            Sign in or create your account
          </h2>
          <p className="mt-2 text-[14px] text-white/35 mb-5">
            You'll be automatically added to the project after signing in.
          </p>
          <button
            type="button"
            onClick={() => navigate({ to: '/login' })}
            className="inline-flex h-[42px] items-center justify-center rounded-lg bg-[oklch(0.5_0.14_50)] px-6 text-[13.5px] font-semibold text-white transition-all hover:bg-[oklch(0.55_0.15_50)] hover:shadow-[0_0_24px_oklch(0.5_0.14_50/0.2)] active:scale-[0.99]"
          >
            Continue
          </button>
        </>
      )}
    </div>
  )
}
