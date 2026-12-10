import {
  sanitizeComputerIntent,
  stripComputerIntentFields,
  type ComputerHandoffState,
  type ComputerPlatform,
  type ComputerTargetScope,
} from '@weavz/computer-core'

export interface ComputerControlClientConfig {
  workerUrl?: string
  secret?: string
  workerBinding?: { fetch: (request: Request) => Promise<Response> }
  headers?: HeadersInit
}

export interface ConfigureComputerSessionParams {
  orgId: string
  workspaceId: string
  sessionId: string
  localRunnerTokenHash: string
  localRunnerTokenExpiresAt?: string
  handoffState: ComputerHandoffState
  platform: ComputerPlatform
  targetScope: ComputerTargetScope
  allowedApplications?: string[]
  autoPauseOnFocusLoss?: boolean
}

export interface ComputerControlResult {
  status: number
  body: any
}

export interface ComputerOpOptions {
  intent?: unknown
}

export interface ComputerControlClient {
  configure(sessionId: string, params: ConfigureComputerSessionParams): Promise<ComputerControlResult>
  handoff(sessionId: string, event: string, detail?: Record<string, unknown>): Promise<ComputerControlResult>
  revoke(sessionId: string): Promise<ComputerControlResult>
  op(sessionId: string, op: string, params?: Record<string, unknown>, options?: ComputerOpOptions): Promise<ComputerControlResult>
  setTokens(sessionId: string, hashes: { localRunnerTokenHash?: string; localRunnerTokenExpiresAt?: string }): Promise<ComputerControlResult>
  getState(sessionId: string): Promise<ComputerControlResult>
}

export function createComputerControlClient(cfg: ComputerControlClientConfig): ComputerControlClient | null {
  const base = cfg.workerUrl?.replace(/\/$/, '')
  if (!base || !cfg.secret) return null

  const call = async (path: string, body?: unknown): Promise<ComputerControlResult> => {
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${cfg.secret}`, ...(cfg.headers || {}) },
      body: JSON.stringify(body ?? {}),
    }
    const request = new Request(`${base}${path}`, init)
    const res = cfg.workerBinding ? await cfg.workerBinding.fetch(request) : await fetch(`${base}${path}`, init)
    let parsed: any = null
    try {
      parsed = await res.json()
    } catch {
      /* non-JSON */
    }
    return { status: res.status, body: parsed }
  }

  const enc = encodeURIComponent
  return {
    configure: (sessionId, params) => call(`/sessions/${enc(sessionId)}/control/configure`, params),
    handoff: (sessionId, event, detail) => call(`/sessions/${enc(sessionId)}/control/handoff`, { event, detail }),
    revoke: (sessionId) => call(`/sessions/${enc(sessionId)}/control/revoke`),
    op: (sessionId, op, params, options) => {
      const intent = sanitizeComputerIntent(options?.intent)
      return call(`/sessions/${enc(sessionId)}/control/op`, {
        op,
        params: stripComputerIntentFields(params || {}),
        ...(intent ? { intent } : {}),
      })
    },
    setTokens: (sessionId, hashes) => call(`/sessions/${enc(sessionId)}/control/set-tokens`, hashes),
    getState: (sessionId) => call(`/sessions/${enc(sessionId)}/control/state`),
  }
}
