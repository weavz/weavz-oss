import type { AuditActor, Authority } from './types'

/**
 * An append-only audit record. `ts` is stamped by the host when persisting (kept out of the
 * pure core functions so they stay deterministic and testable). Persisted to the
 * `browser_session_audit` table by the DO / Node host.
 */
export interface AuditEvent {
  /** ISO-8601 timestamp; the host fills this in at persist time. */
  ts?: string
  actor: AuditActor
  /** Dotted event name, e.g. `handoff.to_user`, `session.created`, `egress.blocked`. */
  event: string
  authority?: Authority
  detail?: Record<string, unknown>
}

/** Build an audit event without a timestamp; the host stamps `ts` when it persists. */
export function auditEvent(
  actor: AuditActor,
  event: string,
  extra?: { authority?: Authority; detail?: Record<string, unknown> },
): AuditEvent {
  return { actor, event, authority: extra?.authority, detail: extra?.detail }
}
