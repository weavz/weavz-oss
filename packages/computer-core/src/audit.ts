import type { ComputerAuthority } from './types'
import type { ComputerAuditActor } from './handoff'

export interface ComputerAuditEvent {
  actor: ComputerAuditActor
  event: string
  authority?: ComputerAuthority
  detail?: Record<string, unknown>
}

export function auditEvent(
  actor: ComputerAuditActor,
  event: string,
  options: { authority?: ComputerAuthority; detail?: Record<string, unknown> } = {},
): ComputerAuditEvent {
  return {
    actor,
    event,
    ...(options.authority ? { authority: options.authority } : {}),
    ...(options.detail ? { detail: options.detail } : {}),
  }
}
