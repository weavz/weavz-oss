/**
 * Client for the browser-sandbox Worker (per-session Durable Objects). Workers- and Node-compatible
 * (fetch + Request only). Used by the API control plane, the implicit-session manager, and the
 * `agent-browser` integration handlers (which call `op()` for every browser operation).
 *
 * Mirrors the shape of `@weavz/core`'s sandbox client. In Cloudflare, `workerUrl` is only the
 * internal request base used with the service binding; human viewer/CDP links are served through
 * the platform API proxy. In Docker/self-host, `workerUrl` can be the local browser host.
 */
export interface BrowserSandboxClientConfig {
  workerUrl?: string
  secret?: string
  workerBinding?: { fetch: (request: Request) => Promise<Response> }
  headers?: HeadersInit
}

export interface ConfigureParams {
  orgId: string
  workspaceId: string
  sessionId: string
  viewerTokenHash: string
  liveViewTokenHash?: string
  cdpTokenHash: string
  localRunnerTokenHash?: string
  backend?: 'container' | 'local_chrome' | 'chrome_extension'
  allowedHosts: string[]
  handoffState: 'agent' | 'user' | 'paused' | 'revoked'
  headless?: boolean
  restoreFromKey?: string
  persistKey?: string
  localProfileId?: string
}

export interface BrowserSandboxResult {
  status: number
  body: any
}

export interface BrowserSandboxClient {
  configure(sessionId: string, params: ConfigureParams): Promise<BrowserSandboxResult>
  handoff(sessionId: string, event: string, detail?: Record<string, unknown>): Promise<BrowserSandboxResult>
  revoke(sessionId: string): Promise<BrowserSandboxResult>
  /** Run a single browser operation (snapshot, click, type, …) — the agent-browser action surface. */
  op(sessionId: string, op: string, params?: Record<string, unknown>): Promise<BrowserSandboxResult>
  /** Rotate the per-session token hashes the DO validates against (used to mint fresh viewer/CDP links). */
  setTokens(sessionId: string, hashes: { viewerTokenHash?: string; liveViewTokenHash?: string; cdpTokenHash?: string; localRunnerTokenHash?: string }): Promise<BrowserSandboxResult>
  /** Read the DO's live session state ({ configured, handoffState, … }) without starting the container. */
  getState(sessionId: string): Promise<BrowserSandboxResult>
  /** Token-gated remote CDP WebSocket (wss://…/cdp?token=…) for the agent / BYO frameworks. */
  connectUrl(sessionId: string, cdpToken: string): string
  /** Human viewer page (https://…/viewer?token=…). */
  viewerUrl(sessionId: string, viewerToken: string): string
}

export function createBrowserSandboxClient(cfg: BrowserSandboxClientConfig): BrowserSandboxClient | null {
  const base = cfg.workerUrl?.replace(/\/$/, '')
  if (!base || !cfg.secret) return null

  const call = async (path: string, body?: unknown): Promise<BrowserSandboxResult> => {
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
    op: (sessionId, op, params) => call(`/sessions/${enc(sessionId)}/control/op`, { op, params: params || {} }),
    setTokens: (sessionId, hashes) => call(`/sessions/${enc(sessionId)}/control/set-tokens`, hashes),
    getState: (sessionId) => call(`/sessions/${enc(sessionId)}/control/state`),
    connectUrl: (sessionId, cdpToken) => `${base.replace(/^http/, 'ws')}/sessions/${enc(sessionId)}/cdp?token=${enc(cdpToken)}`,
    viewerUrl: (sessionId, viewerToken) => `${base}/sessions/${enc(sessionId)}/viewer?token=${enc(viewerToken)}`,
  }
}
