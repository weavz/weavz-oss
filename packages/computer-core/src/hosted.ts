import type { ComputerHandoffState } from './types'

export const HOSTED_COMPUTER_DEFAULT_SECONDS = 600
export const HOSTED_COMPUTER_MAX_SECONDS = 1800
export const HOSTED_COMPUTER_IDLE_SECONDS = 180
export const HOSTED_COMPUTER_LEASE_MS = 30_000
export const HOSTED_COMPUTER_MAX_CONCURRENT = 2
export const HOSTED_COMPUTER_TICKET_SECONDS = 300
export const HOSTED_COMPUTER_WIDTH = 1280
export const HOSTED_COMPUTER_HEIGHT = 800
export const HOSTED_COMPUTER_WATCH_PREFIX = 'hcw_'
export const HOSTED_COMPUTER_CONTROL_PREFIX = 'hcc_'

export interface HostedComputerAuthority {
  handoffState: ComputerHandoffState
  epoch: number
  controller?: { id: string; expiresAt: number }
}

export interface HostedComputerActor {
  kind: 'agent' | 'human'
  epoch: number
  controllerId?: string
}

export interface HostedComputerTicket {
  id: string
  hash: string
  role: 'watch' | 'control'
  expiresAt: number
  origin: string
  actorId: string
}

export class HostedComputerError extends Error {
  constructor(message: string, readonly code: string, readonly status = 409) {
    super(message)
    this.name = 'HostedComputerError'
  }
}

export function initialHostedAuthority(): HostedComputerAuthority {
  return { handoffState: 'agent', epoch: 1 }
}

export function assertHostedAuthority(state: HostedComputerAuthority, actor: HostedComputerActor, now = Date.now()): void {
  if (state.handoffState === 'revoked') throw new HostedComputerError('Computer session has stopped', 'SESSION_STOPPED', 410)
  if (!Number.isSafeInteger(actor.epoch) || actor.epoch !== state.epoch) {
    throw new HostedComputerError('Control changed; refresh the session before acting', 'STALE_AUTHORITY')
  }
  if (actor.kind === 'agent') {
    if (state.handoffState !== 'agent' || state.controller) throw new HostedComputerError('A person holds control; wait for explicit return', 'HUMAN_CONTROL_ACTIVE')
    return
  }
  if (state.handoffState !== 'user' || !state.controller || state.controller.id !== actor.controllerId) {
    throw new HostedComputerError('This client does not hold the control lease', 'CONTROL_LEASE_REQUIRED')
  }
  if (state.controller.expiresAt <= now) throw new HostedComputerError('Control lease expired; take over again', 'CONTROL_LEASE_EXPIRED')
}

function nextEpoch(state: HostedComputerAuthority): number {
  if (!Number.isSafeInteger(state.epoch) || state.epoch >= Number.MAX_SAFE_INTEGER) throw new HostedComputerError('Invalid control generation', 'INVALID_AUTHORITY', 500)
  return state.epoch + 1
}

export function takeHostedControl(state: HostedComputerAuthority, controllerId: string, ticketExpiresAt: number, now = Date.now()): HostedComputerAuthority {
  if (state.handoffState === 'revoked') throw new HostedComputerError('Computer session has stopped', 'SESSION_STOPPED', 410)
  if (!controllerId || ticketExpiresAt <= now) throw new HostedComputerError('Human access expired', 'ACCESS_EXPIRED', 403)
  if (state.controller && state.controller.expiresAt > now && state.controller.id !== controllerId) {
    throw new HostedComputerError('Another client holds control', 'CONTROL_LEASE_HELD')
  }
  return {
    handoffState: 'user',
    epoch: nextEpoch(state),
    controller: { id: controllerId, expiresAt: Math.min(ticketExpiresAt, now + HOSTED_COMPUTER_LEASE_MS) },
  }
}

export function renewHostedControl(state: HostedComputerAuthority, actor: HostedComputerActor, ticketExpiresAt: number, now = Date.now()): HostedComputerAuthority {
  assertHostedAuthority(state, actor, now)
  if (actor.kind !== 'human') throw new HostedComputerError('Human lease required', 'CONTROL_LEASE_REQUIRED')
  return { ...state, controller: { id: state.controller!.id, expiresAt: Math.min(ticketExpiresAt, now + HOSTED_COMPUTER_LEASE_MS) } }
}

export function returnHostedControl(state: HostedComputerAuthority, actor: HostedComputerActor, now = Date.now()): HostedComputerAuthority {
  assertHostedAuthority(state, actor, now)
  if (actor.kind !== 'human') throw new HostedComputerError('A person must return control explicitly', 'HUMAN_RETURN_REQUIRED')
  return { handoffState: 'agent', epoch: nextEpoch(state) }
}

export function pauseHostedControl(state: HostedComputerAuthority): HostedComputerAuthority {
  if (state.handoffState === 'revoked') return state
  return { handoffState: 'paused', epoch: nextEpoch(state) }
}

export function revokeHostedControl(state: HostedComputerAuthority): HostedComputerAuthority {
  return state.handoffState === 'revoked' ? state : { handoffState: 'revoked', epoch: nextEpoch(state) }
}

export const HOSTED_COMPUTER_OPS = new Set([
  'screenshot', 'click', 'move_mouse', 'drag', 'type', 'press_key', 'scroll',
  'wait', 'file_list', 'file_read', 'file_write', 'shell_exec',
])

export function validateHostedComputerOp(op: string, params: Record<string, unknown>): void {
  const bad = (message: string): never => { throw new HostedComputerError(message, 'INVALID_INPUT', 400) }
  const point = (x: unknown, y: unknown) => {
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
      || x < 0 || y < 0 || x >= HOSTED_COMPUTER_WIDTH || y >= HOSTED_COMPUTER_HEIGHT) bad('Coordinates must be inside the desktop')
  }
  if (!HOSTED_COMPUTER_OPS.has(op)) bad('Unsupported computer operation')
  if (op === 'click' || op === 'move_mouse') point(params.x, params.y)
  if (op === 'drag') { point(params.x, params.y); point(params.toX, params.toY) }
  if (op === 'click' && params.button !== undefined && !['left', 'middle', 'right'].includes(String(params.button))) bad('Unsupported mouse button')
  if (op === 'type' && (typeof params.text !== 'string' || params.text.length > 16_000)) bad('Text must contain at most 16000 characters')
  if (op === 'press_key' && (typeof params.key !== 'string' || !/^[a-zA-Z0-9_+ -]{1,120}$/.test(params.key))) bad('Invalid key sequence')
  if (op === 'scroll' && (typeof params.deltaY !== 'number' || !Number.isFinite(params.deltaY) || Math.abs(params.deltaY) > 10_000)) bad('Scroll distance must be between -10000 and 10000')
  if (op === 'wait' && (typeof params.milliseconds !== 'number' || !Number.isFinite(params.milliseconds) || params.milliseconds < 0 || params.milliseconds > 10_000)) bad('Wait must be between 0 and 10000 milliseconds')
  if (op.startsWith('file_') && (typeof params.path !== 'string' || params.path.length > 1024 || params.path.includes('\0')
    || params.path.startsWith('/') || params.path.split(/[\\/]/).some(part => part === '..'))) bad('File paths must be relative to the workspace')
  if (op === 'file_write' && (typeof params.content !== 'string' || new TextEncoder().encode(params.content).byteLength > 1_048_576)) bad('File content exceeds 1 MiB')
  if (op === 'shell_exec' && (typeof params.command !== 'string' || params.command.length < 1 || params.command.length > 16_000)) bad('Shell command must contain 1–16000 characters')
  if (params.timeoutSeconds !== undefined && (typeof params.timeoutSeconds !== 'number' || !Number.isInteger(params.timeoutSeconds) || params.timeoutSeconds < 1 || params.timeoutSeconds > 30)) bad('Timeout must be between 1 and 30 seconds')
}
