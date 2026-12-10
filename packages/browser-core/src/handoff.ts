import type { AuditActor, Authority, HandoffState } from './types'
import { auditEvent, type AuditEvent } from './audit'

/**
 * Handoff state machine — the heart of the policy layer.
 *
 *   agent   : the AI agent drives via CDP; the human viewer is view-only.
 *   user    : the human drives (viewer input is forwarded); the agent is gated off.
 *   paused  : neither party drives.
 *   revoked : terminal — the session is torn down and the profile snapshot/locked.
 *
 * Owned by exactly one host per session (the per-session Durable Object on Cloudflare, the
 * Node host on self-host). Because that host is single-threaded for a given session, these
 * transitions cannot race. Every transition is guarded and produces an audit event.
 */

export type HandoffEvent = 'to_agent' | 'to_user' | 'pause' | 'revoke'

const EVENT_TARGET: Record<HandoffEvent, HandoffState> = {
  to_agent: 'agent',
  to_user: 'user',
  pause: 'paused',
  revoke: 'revoked',
}

const EVENT_NAME: Record<HandoffEvent, string> = {
  to_agent: 'handoff.to_agent',
  to_user: 'handoff.to_user',
  pause: 'handoff.pause',
  revoke: 'handoff.revoke',
}

export interface TransitionInput {
  /** Who requested the transition (for the audit trail). */
  actor?: AuditActor
  detail?: Record<string, unknown>
}

export type TransitionResult =
  | { ok: true; from: HandoffState; to: HandoffState; event: HandoffEvent; noop: boolean; audit: AuditEvent }
  | { ok: false; from: HandoffState; event: HandoffEvent; reason: string }

/** `revoked` is terminal; no further transitions are valid. */
export function isTerminal(state: HandoffState): boolean {
  return state === 'revoked'
}

/** Map a handoff state to who is allowed to inject input/CDP right now. */
export function authorityFor(state: HandoffState): Authority {
  switch (state) {
    case 'agent':
      return 'agent'
    case 'user':
      return 'user'
    case 'paused':
    case 'revoked':
      return 'none'
  }
}

/**
 * Attempt a transition. The only illegal transitions are out of the terminal `revoked` state;
 * from any live state you may always grant control to either party, pause, or revoke. Requesting
 * the state you're already in is allowed as an idempotent no-op (still audited as a no-op).
 */
export function transition(from: HandoffState, event: HandoffEvent, input: TransitionInput = {}): TransitionResult {
  if (isTerminal(from)) {
    // Revoking an already-revoked session is an idempotent no-op rather than an error.
    if (event === 'revoke') {
      return {
        ok: true,
        from,
        to: 'revoked',
        event,
        noop: true,
        audit: auditEvent(input.actor ?? 'system', EVENT_NAME[event], {
          authority: authorityFor('revoked'),
          detail: { ...input.detail, noop: true },
        }),
      }
    }
    return { ok: false, from, event, reason: `session is ${from} (terminal); ${event} is not allowed` }
  }

  const to = EVENT_TARGET[event]
  const noop = to === from
  return {
    ok: true,
    from,
    to,
    event,
    noop,
    audit: auditEvent(input.actor ?? 'system', EVENT_NAME[event], {
      authority: authorityFor(to),
      detail: noop ? { ...input.detail, noop: true } : input.detail,
    }),
  }
}

/** Convenience guards used by the host before forwarding input/CDP. */
export const gating = {
  /** Agent CDP commands may flow only when the agent holds authority. */
  agentMayDrive: (state: HandoffState): boolean => authorityFor(state) === 'agent',
  /** Human viewer input may flow only when the user holds authority. */
  userMayDrive: (state: HandoffState): boolean => authorityFor(state) === 'user',
  /** The viewer stream (frames out) is available in every non-revoked state. */
  viewerMayWatch: (state: HandoffState): boolean => !isTerminal(state),
}
