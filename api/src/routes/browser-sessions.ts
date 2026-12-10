import { Hono } from 'hono'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { browserSessions, members } from '@weavz/core/db'
import type { Auth } from '@weavz/core/auth'
import { hashString } from '@weavz/core/crypto'
import { VIEWER_TOKEN_PREFIX } from '@weavz/browser-core'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requiredUuidParam } from './_helpers'
import {
  applyHandoff,
  endBrowserSession,
  mintSessionUrls,
  readBrowserSessionRuntimeState,
} from '../lib/browser-sandbox/session-manager'

const route = new Hono<AppBindings>()

async function dashboardSessionOrgIds(c: AppContext): Promise<{ userId: string; orgIds: string[] } | Response> {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return errorResponse(c, 503, 'Auth not configured', 'AUTH_DISABLED')

  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Authentication required', 'HTTP_ERROR')

  const runtime = c.get('runtime')
  const rows = await runtime.db
    .select({ orgId: members.organizationId })
    .from(members)
    .where(eq(members.userId, session.user.id))

  return {
    userId: session.user.id,
    orgIds: rows.map(row => row.orgId).filter(Boolean),
  }
}

async function proxyBrowserSessionDataPlane(c: AppContext, suffix: 'viewer' | 'stream' | 'cdp' | 'local-runtime') {
  const id = requiredUuidParam(c, 'id')
  const runtime = c.get('runtime')
  const { config } = runtime
  const [session] = await runtime.db
    .select({ metadata: browserSessions.metadata })
    .from(browserSessions)
    .where(eq(browserSessions.id, id))
    .limit(1)
  const metadata = session?.metadata as Record<string, unknown> | null | undefined
  const isStealth = metadata?.browserSandboxFlavor === 'stealth'
  const workerUrl = isStealth ? config.browserStealthSandboxWorkerUrl : config.browserSandboxWorkerUrl
  const workerBinding = isStealth ? config.browserStealthSandboxWorkerBinding : config.browserSandboxWorkerBinding
  const base = workerUrl?.replace(/\/$/, '') || (isStealth ? 'https://browser-stealth-sandbox.internal' : 'https://browser-sandbox.internal')
  const target = new URL(c.req.url)
  target.pathname = `/sessions/${encodeURIComponent(id)}/${suffix}`
  const request = new Request(`${base}${target.pathname}${target.search}`, c.req.raw)
  if (workerBinding) return workerBinding.fetch(request)
  if (!workerUrl) {
    return errorResponse(c, 503, 'Browser sandbox is not configured', 'BROWSER_SANDBOX_UNAVAILABLE')
  }
  return fetch(request)
}

async function releaseViewerControl(c: AppContext) {
  const id = requiredUuidParam(c, 'id')
  const token = c.req.query('token') || ''
  if (!token.startsWith(VIEWER_TOKEN_PREFIX)) {
    return errorResponse(c, 403, 'Interactive browser control token required', 'FORBIDDEN')
  }

  const runtime = c.get('runtime')
  const [session] = await runtime.db
    .select({
      viewerTokenHash: browserSessions.viewerTokenHash,
      metadata: browserSessions.metadata,
    })
    .from(browserSessions)
    .where(eq(browserSessions.id, id))
    .limit(1)
  if (!session) return errorResponse(c, 404, 'Browser session not found', 'NOT_FOUND')

  const expectedHash = session.viewerTokenHash
  if (!expectedHash || await hashString(token) !== expectedHash) {
    return errorResponse(c, 403, 'Invalid browser control token', 'FORBIDDEN')
  }

  const metadata = session.metadata as Record<string, unknown> | null | undefined
  const flavor = metadata?.browserSandboxFlavor === 'stealth' ? 'stealth' : 'default'
  try {
    const result = await applyHandoff(runtime, id, 'to_agent', { source: 'viewer_button' }, flavor)
    return c.json({ ok: true, handoffState: result.handoffState })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Control could not be returned'
    return errorResponse(c, 409, message, 'BROWSER_HANDOFF_FAILED')
  }
}

// Public token-gated data-plane proxy. The sandbox worker is private to Cloudflare service bindings;
// viewer, CDP, and local-runner links are exposed through the platform API host and validated by
// per-session tokens inside the browser-session worker.
route.get('/api/v1/browser-sessions/:id/viewer', async (c: AppContext) => proxyBrowserSessionDataPlane(c, 'viewer'))
route.post('/api/v1/browser-sessions/:id/viewer/release-control', releaseViewerControl)
route.get('/api/v1/browser-sessions/:id/stream', async (c: AppContext) => proxyBrowserSessionDataPlane(c, 'stream'))
route.get('/api/v1/browser-sessions/:id/cdp', async (c: AppContext) => proxyBrowserSessionDataPlane(c, 'cdp'))
route.get('/api/v1/browser-sessions/:id/local-runtime', async (c: AppContext) => proxyBrowserSessionDataPlane(c, 'local-runtime'))

route.get('/api/internal/browser-extension/sessions/next', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const sessionAccess = await dashboardSessionOrgIds(c)
  if (sessionAccess instanceof Response) return sessionAccess
  if (sessionAccess.orgIds.length === 0) {
    return c.json({
      session: null,
      reason: 'no_workspace_access',
      extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
    })
  }

  const workspaceId = c.req.query('workspaceId') || undefined
  const rows = await runtime.db
    .select()
    .from(browserSessions)
    .where(and(
      inArray(browserSessions.orgId, sessionAccess.orgIds),
      eq(browserSessions.backend, 'chrome_extension'),
      ...(workspaceId ? [eq(browserSessions.workspaceId, workspaceId)] : []),
      inArray(browserSessions.status, ['active', 'pending']),
    ))
    .orderBy(desc(browserSessions.lastActiveAt))
    .limit(10)

  for (const row of rows) {
    const state = await readBrowserSessionRuntimeState(runtime, row.id)
    if (state.connectionState === 'connected' || state.connectionState === 'revoked' || state.handoffState === 'revoked') {
      continue
    }
    const urls = await mintSessionUrls(runtime, row.id, {
      viewer: false,
      cdp: false,
      localRunner: true,
    })
    if (!urls?.localRunnerUrl) continue
    return c.json({
      session: {
        id: row.id,
        workspaceId: row.workspaceId,
        workspaceIntegrationId: row.workspaceIntegrationId ?? null,
        allowedHosts: (row.allowedHosts as string[]) ?? [],
        connectionState: state.connectionState,
        handoffState: state.handoffState ?? row.handoffState,
        localRunnerUrl: urls.localRunnerUrl,
        extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
        lastSeenAt: state.localRunnerLastSeenAt,
        disconnectReason: state.localRunnerDisconnectReason,
      },
    })
  }

  return c.json({
    session: null,
    reason: 'no_pending_session',
    extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
  })
})

route.post('/api/internal/browser-extension/sessions/:id/revoke', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const sessionAccess = await dashboardSessionOrgIds(c)
  if (sessionAccess instanceof Response) return sessionAccess
  if (sessionAccess.orgIds.length === 0) return errorResponse(c, 403, 'Dashboard workspace access required', 'SESSION_REQUIRED')
  const id = requiredUuidParam(c, 'id')
  const [row] = await runtime.db
    .select({ id: browserSessions.id, orgId: browserSessions.orgId, backend: browserSessions.backend })
    .from(browserSessions)
    .where(and(eq(browserSessions.id, id), inArray(browserSessions.orgId, sessionAccess.orgIds)))
    .limit(1)
  if (!row) return errorResponse(c, 404, 'Browser session not found', 'NOT_FOUND')
  if (row.backend !== 'chrome_extension') {
    return errorResponse(c, 400, 'Browser session is not using the Chrome extension runtime', 'INVALID_BROWSER_RUNTIME')
  }
  const result = await endBrowserSession(runtime, id)
  return c.json({ released: result.released, profileKey: result.profileKey })
})

export default route
