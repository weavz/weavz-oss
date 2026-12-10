import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Bell, BellOff, BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type ApprovalRequest } from '@/lib/api'

const POLL_INTERVAL_MS = 15000
const POLL_JITTER_MS = 5000
const POLL_LEASE_MS = 25000
const MAX_STORED_APPROVAL_IDS = 200

function notificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window
}

function storageKey(orgId: string) {
  return `weavz:approval-notifications:${orgId}`
}

function pollLeaseKey(orgId: string) {
  return `weavz:approval-notifications:poll-lease:${orgId}`
}

function nextPollDelay() {
  return POLL_INTERVAL_MS + Math.floor(Math.random() * POLL_JITTER_MS)
}

function createTabId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function acquirePollLease(orgId: string, tabId: string) {
  try {
    const now = Date.now()
    const raw = window.localStorage.getItem(pollLeaseKey(orgId))
    const current = raw ? JSON.parse(raw) : null
    if (
      current
      && typeof current === 'object'
      && typeof current.owner === 'string'
      && typeof current.expiresAt === 'number'
      && current.expiresAt > now
      && current.owner !== tabId
    ) {
      return false
    }
    window.localStorage.setItem(pollLeaseKey(orgId), JSON.stringify({
      owner: tabId,
      expiresAt: now + POLL_LEASE_MS,
    }))
    return true
  } catch {
    return true
  }
}

function readStoredIds(orgId: string) {
  try {
    const raw = window.localStorage.getItem(storageKey(orgId))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : new Set<string>()
  } catch {
    return new Set<string>()
  }
}

function writeStoredIds(orgId: string, ids: Set<string>) {
  try {
    const next = Array.from(ids).slice(-MAX_STORED_APPROVAL_IDS)
    window.localStorage.setItem(storageKey(orgId), JSON.stringify(next))
  } catch {
    // Ignore localStorage failures; notifications are best-effort UI state.
  }
}

function approvalNotificationBody(approval: ApprovalRequest) {
  const action = approval.actionName
    ? `${approval.integrationAlias || approval.integrationName}.${approval.actionName}`
    : ''
  return action
    ? `${action} is waiting for review.`
    : 'An approval request is waiting for review.'
}

export function ApprovalNotificationControl({ activeOrgId }: { activeOrgId?: string | null }) {
  const navigate = useNavigate()
  const supported = notificationSupported()
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supported ? Notification.permission : 'denied'
  )
  const tabIdRef = useRef(createTabId())
  const notifiedIdsRef = useRef<Set<string>>(new Set())
  const initializedOrgRef = useRef<string | null>(null)

  useEffect(() => {
    if (!activeOrgId || !supported) return
    notifiedIdsRef.current = readStoredIds(activeOrgId)
    initializedOrgRef.current = null
  }, [activeOrgId, supported])

  useEffect(() => {
    if (!supported) return
    const syncPermission = () => setPermission(Notification.permission)
    window.addEventListener('focus', syncPermission)
    document.addEventListener('visibilitychange', syncPermission)
    return () => {
      window.removeEventListener('focus', syncPermission)
      document.removeEventListener('visibilitychange', syncPermission)
    }
  }, [supported])

  const markSeen = useCallback((ids: string[]) => {
    if (!activeOrgId) return
    for (const id of ids) notifiedIdsRef.current.add(id)
    writeStoredIds(activeOrgId, notifiedIdsRef.current)
  }, [activeOrgId])

  const openApproval = useCallback((approvalId: string) => {
    window.focus()
    navigate({ to: '/approvals/$approvalId', params: { approvalId } })
  }, [navigate])

  const notifyApproval = useCallback((approval: ApprovalRequest) => {
    if (permission !== 'granted') return false
    try {
      const options: NotificationOptions & { renotify?: boolean } = {
        body: approvalNotificationBody(approval),
        icon: '/weavz-mark.svg',
        badge: '/weavz-mark.svg',
        tag: approval.id,
        renotify: true,
        requireInteraction: true,
      }
      const notification = new Notification('Weavz approval needed', options)
      notification.onclick = () => {
        notification.close()
        openApproval(approval.id)
      }
      return true
    } catch {
      toast('Weavz approval needed', {
        description: approvalNotificationBody(approval),
        action: {
          label: 'Review',
          onClick: () => openApproval(approval.id),
        },
      })
      return document.visibilityState === 'visible'
    }
  }, [openApproval, permission])

  const requestPermission = useCallback(async () => {
    if (!supported) return
    const currentPermission = Notification.permission
    if (currentPermission === 'granted') {
      setPermission('granted')
      navigate({ to: '/approvals' })
      return
    }

    const nextPermission = await Notification.requestPermission()
    setPermission(nextPermission)
    if (nextPermission === 'granted') {
      toast.success('Approval notifications enabled')
      initializedOrgRef.current = null
      try {
        new Notification('Weavz approval notifications enabled', {
          body: 'Pending approval requests will appear here.',
          icon: '/weavz-mark.svg',
          badge: '/weavz-mark.svg',
          tag: 'weavz-approval-notifications-enabled',
        })
      } catch {
        // Chrome can grant site permission while the OS-level notification switch is off.
      }
    } else if (nextPermission === 'denied') {
      toast.error('Browser notifications are blocked')
    }
  }, [navigate, supported])

  useEffect(() => {
    if (!activeOrgId || !supported || permission !== 'granted') return
    let cancelled = false
    let timeoutId: number | undefined

    const poll = async () => {
      try {
        if (!acquirePollLease(activeOrgId, tabIdRef.current)) return

        const data = await api.approvals.list({
          status: 'pending',
          limit: 10,
        })
        if (cancelled) return

        const approvals = data.approvals
        if (initializedOrgRef.current !== activeOrgId) {
          initializedOrgRef.current = activeOrgId
        }

        const unseen = approvals.filter(approval => !notifiedIdsRef.current.has(approval.id))
        if (unseen.length === 0) return
        const notifiedIds = unseen.filter(approval => notifyApproval(approval)).map(approval => approval.id)
        if (notifiedIds.length > 0) markSeen(notifiedIds)
        window.dispatchEvent(new CustomEvent('weavz:approval-notifications-polled', {
          detail: { orgId: activeOrgId, approvalIds: unseen.map(approval => approval.id) },
        }))
      } catch {
        // Polling should not interrupt dashboard usage.
      } finally {
        if (!cancelled) timeoutId = window.setTimeout(poll, nextPollDelay())
      }
    }

    void poll()
    return () => {
      cancelled = true
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
    }
  }, [activeOrgId, markSeen, notifyApproval, permission, supported])

  if (!supported || permission === 'denied') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title={!supported ? 'Open approvals; browser notifications are not supported' : 'Open approvals; browser notifications are blocked'}
        onClick={() => navigate({ to: '/approvals' })}
      >
        <BellOff className="size-4" />
      </Button>
    )
  }

  if (permission === 'granted') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title="Open approvals"
        onClick={() => navigate({ to: '/approvals' })}
      >
        <BellRing className="size-4" />
      </Button>
    )
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="gap-2"
      onClick={() => {
        void requestPermission()
      }}
      title="Enable approval notifications"
    >
      <Bell className="size-4" />
      <span className="hidden sm:inline">Enable alerts</span>
    </Button>
  )
}
