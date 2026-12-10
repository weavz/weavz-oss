import type { BackendKind, HandoffState, SessionStatus } from './types'

/**
 * Canonical session descriptor returned by the control API. The `connectUrl` is a token-gated
 * remote CDP WebSocket (`wss://…/cdp?token=…`) so off-the-shelf CDP clients — Playwright,
 * Puppeteer, browser-use, vercel-labs/agent-browser — connect to a Weavz session unchanged.
 */
export interface BrowserSessionDescriptor {
  id: string
  status: SessionStatus
  handoffState: HandoffState
  backend: BackendKind
  workspaceId: string
  endUserId?: string | null
  /** Token-gated remote CDP WebSocket for the agent. */
  connectUrl: string
  /** Human viewer page (screencast + takeover). */
  viewerUrl: string
  allowedHosts?: string[]
  createdAt: string
  expiresAt?: string
}

/**
 * Steel-compatible projection. We deliberately mirror Steel's field names (`websocketUrl`,
 * `sessionViewerUrl`, `status`) so tools written against Steel/Browserbase work against Weavz
 * with only a base-URL change. We do NOT depend on Steel's runtime — only its surface shape.
 */
export interface SteelCompatSession {
  id: string
  status: 'live' | 'released' | 'failed' | 'pending'
  /** Steel's name for the CDP WebSocket endpoint. */
  websocketUrl: string
  /** Steel's name for the live viewer URL. */
  sessionViewerUrl: string
  createdAt: string
}

function toSteelStatus(status: SessionStatus): SteelCompatSession['status'] {
  switch (status) {
    case 'pending':
      return 'pending'
    case 'active':
    case 'paused':
      return 'live'
    case 'released':
    case 'revoked':
      return 'released'
    case 'error':
      return 'failed'
  }
}

/** Project a canonical descriptor onto the Steel-compatible shape. */
export function toSteelSession(s: BrowserSessionDescriptor): SteelCompatSession {
  return {
    id: s.id,
    status: toSteelStatus(s.status),
    websocketUrl: s.connectUrl,
    sessionViewerUrl: s.viewerUrl,
    createdAt: s.createdAt,
  }
}
