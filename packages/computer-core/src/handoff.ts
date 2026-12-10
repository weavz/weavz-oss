import type { ComputerAuthority, ComputerHandoffEvent, ComputerHandoffState } from './types'
import { auditEvent, type ComputerAuditEvent } from './audit'

const EVENT_TARGET: Record<ComputerHandoffEvent, ComputerHandoffState> = {
  to_agent: 'agent',
  to_user: 'user',
  pause: 'paused',
  revoke: 'revoked',
}

const EVENT_NAME: Record<ComputerHandoffEvent, string> = {
  to_agent: 'handoff.to_agent',
  to_user: 'handoff.to_user',
  pause: 'handoff.pause',
  revoke: 'handoff.revoke',
}

export type ComputerAuditActor = 'agent' | 'user' | 'system' | 'operator'

export type ComputerTransitionResult =
  | { ok: true; from: ComputerHandoffState; to: ComputerHandoffState; event: ComputerHandoffEvent; noop: boolean; audit: ComputerAuditEvent }
  | { ok: false; from: ComputerHandoffState; event: ComputerHandoffEvent; reason: string }

export function isTerminal(state: ComputerHandoffState): boolean {
  return state === 'revoked'
}

export function authorityFor(state: ComputerHandoffState): ComputerAuthority {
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

export function transition(
  from: ComputerHandoffState,
  event: ComputerHandoffEvent,
  input: { actor?: ComputerAuditActor; detail?: Record<string, unknown> } = {},
): ComputerTransitionResult {
  if (isTerminal(from)) {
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
