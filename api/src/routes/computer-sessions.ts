import { Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import { computerSessions, endUsers, members } from '@weavz/core/db'
import { hashString } from '@weavz/core/crypto'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requiredUuidParam, requireOrg, zodErrorDetails } from './_helpers'
import { computerSessionAccessSchema, computerSessionEventSchema } from '../schemas/computer-sessions'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { HostedComputerError, hostedComputerFramePolicy, mintHostedComputerAccess, saveHostedComputerCheckpoint, settleHostedComputerSession, type HostedScope } from '../lib/computer-control/hosted-session-manager'

const route = new Hono<AppBindings>()

async function proxyComputerSessionDataPlane(c: AppContext) {
  const id = requiredUuidParam(c, 'id')
  const { config } = c.get('runtime')
  const base = config.computerControlWorkerUrl?.replace(/\/$/, '') || 'https://computer-control.internal'
  const target = new URL(c.req.url)
  target.pathname = `/sessions/${encodeURIComponent(id)}/local-runtime`
  const request = new Request(`${base}${target.pathname}${target.search}`, c.req.raw)
  if (config.computerControlWorkerBinding) return config.computerControlWorkerBinding.fetch(request)
  if (!config.computerControlWorkerUrl) {
    return errorResponse(c, 503, 'Computer control worker is not configured', 'COMPUTER_CONTROL_UNAVAILABLE')
  }
  return fetch(request)
}

// Public token-gated data-plane proxy. Session creation, handoff, revoke, and state reads are only
// exposed through workspace integration actions, not raw public management routes.
route.get('/api/v1/computer-sessions/:id/local-runtime', async (c: AppContext) => proxyComputerSessionDataPlane(c))

function hostedError(c: AppContext, error: unknown) {
  if (error instanceof HostedComputerError) return errorResponse(c, error.status, error.message, error.code)
  return errorResponse(c, 503, 'Hosted computer request could not be completed', 'HOSTED_COMPUTER_UNAVAILABLE')
}

async function boundedJson(request: Request, limit: number): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new HostedComputerError('Request exceeds its size limit', 'INPUT_LIMIT', 400)
  const reader = request.body?.getReader()
  if (!reader) return {}
  let size = 0; const chunks: Uint8Array[] = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) { await reader.cancel(); throw new HostedComputerError('Request exceeds its size limit', 'INPUT_LIMIT', 400) }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new HostedComputerError('Invalid JSON', 'VALIDATION_ERROR', 400) }
}

// Human control capabilities are issued only to a trusted customer backend or
// a freshly authorized dashboard actor. MCP/model access never reaches this handler.
route.post('/api/v1/computer-sessions/:id/access', requireOrg, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store')
  try {
    const id = requiredUuidParam(c, 'id'); const runtime = c.get('runtime'); const orgId = c.get('orgId'); const actor = c.get('authContext')
    if (actor?.authMethod !== 'api_key' && actor?.authMethod !== 'session') return errorResponse(c, 403, 'A customer API key or dashboard session is required', 'COMPUTER_ACCESS_DENIED')
    if (actor.authMethod === 'session') {
      const origin = c.req.header('Origin')
      const allowedOrigins = [runtime.config.publicUrl, runtime.config.dashboardUrl].filter(Boolean).map(url => new URL(url!).origin)
      if (origin ? !allowedOrigins.includes(origin) : !c.req.header('x-requested-with')) return errorResponse(c, 403, 'A same-origin dashboard request is required', 'CSRF_FAILED')
    }
    const parsed = computerSessionAccessSchema.safeParse(await boundedJson(c.req.raw, 4096))
    if (!parsed.success) return errorResponse(c, 400, 'Invalid computer access request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
    const body = parsed.data
    if (actor.authMethod === 'session' && body.frameOrigin !== undefined) return errorResponse(c, 403, 'Only a trusted customer backend can register an embedding origin', 'COMPUTER_FRAME_DENIED')
    if (actor.authMethod === 'api_key' && (!body.workspaceId || !body.endUserId)) return errorResponse(c, 400, 'workspaceId and endUserId are required for customer API keys', 'COMPUTER_SCOPE_REQUIRED')
    // Check a workspace-scoped key before touching a session outside its scope.
    if (body.workspaceId) {
      const access = await verifyOrgWorkspaceAccess(runtime.db, actor, orgId, body.workspaceId)
      if (!access.allowed) return errorResponse(c, access.status, access.error, access.code)
    }
    const [session] = await runtime.db.select().from(computerSessions).where(and(eq(computerSessions.id, id), eq(computerSessions.orgId, orgId))).limit(1)
    if (!session || (session.metadata as { backend?: string } | null)?.backend !== 'cloud' || !session.workspaceIntegrationId || !session.endUserId) return errorResponse(c, 404, 'Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND')
    const workspaceId = body.workspaceId ?? session.workspaceId
    if (workspaceId !== session.workspaceId) return errorResponse(c, 404, 'Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND')
    const access = await verifyOrgWorkspaceAccess(runtime.db, actor, orgId, workspaceId)
    if (!access.allowed) return errorResponse(c, access.status, access.error, access.code)
    const [endUser] = await runtime.db.select().from(endUsers).where(and(eq(endUsers.id, session.endUserId), eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, workspaceId))).limit(1)
    if (!endUser || (body.endUserId !== undefined && body.endUserId !== endUser.externalId)) return errorResponse(c, 404, 'Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND')
    if (actor.authMethod === 'session') {
      const [member] = await runtime.db.select({ role: members.role }).from(members).where(and(eq(members.organizationId, orgId), eq(members.userId, actor.userId!))).limit(1)
      const privileged = member?.role.split(',').some(role => ['owner', 'admin'].includes(role.trim()))
      if (!member || (!privileged && endUser.authUserId !== actor.userId)) return errorResponse(c, 403, 'Only this computer user or an organization administrator can grant access', 'COMPUTER_ACCESS_DENIED')
    }
    const scope: HostedScope = { orgId, workspaceId, workspaceIntegrationId: session.workspaceIntegrationId, endUserId: endUser.id }
    return c.json(await mintHostedComputerAccess(runtime, id, { scope, role: body.role, actorId: actor.authMethod === 'session' ? `user:${actor.userId}` : `api-key:${actor.apiKeyId}`, origin: new URL(runtime.config.publicUrl).origin, ttlSeconds: body.ttlSeconds, ...(body.frameOrigin === undefined ? {} : { frameOrigin: body.frameOrigin }) }))
  } catch (error) { return hostedError(c, error) }
})

async function proxyHostedDataPlane(c: AppContext, suffix: 'viewer' | 'stream') {
  const id = requiredUuidParam(c, 'id'); const { config } = c.get('runtime')
  if (new URL(c.req.url).searchParams.has('token')) return errorResponse(c, 400, 'Computer capabilities belong in the viewer URL fragment', 'COMPUTER_TOKEN_IN_QUERY')
  if (!config.computerControlWorkerBinding && !config.computerControlWorkerUrl) return errorResponse(c, 503, 'Hosted computer is not configured', 'HOSTED_COMPUTER_UNAVAILABLE')
  const base = config.computerControlWorkerUrl?.replace(/\/$/, '') ?? 'https://computer-control.internal'
  try {
    const policy = suffix === 'viewer' ? await hostedComputerFramePolicy(c.get('runtime'), id) : null
    if (policy && c.req.header('Sec-Fetch-Dest') === 'iframe') {
      let parentOrigin = c.req.header('Origin')
      try { parentOrigin ??= c.req.header('Referer') ? new URL(c.req.header('Referer')!).origin : undefined } catch { parentOrigin = undefined }
      if (!parentOrigin || !policy.origins.includes(parentOrigin)) return errorResponse(c, 403, 'This embedding origin has not been granted access', 'COMPUTER_FRAME_DENIED')
    }
    const request = new Request(new Request(`${base}/hosted-sessions/${id}/${suffix}`, c.req.raw), { redirect: 'manual' })
    // Node fetch can decode HTML while retaining its original encoding headers.
    // Request one uncompressed representation so the forwarded headers stay accurate.
    if (suffix === 'viewer') request.headers.set('accept-encoding', 'identity')
    const response = await (config.computerControlWorkerBinding ? config.computerControlWorkerBinding.fetch(request) : fetch(request))
    if (!policy || !response.ok) return response
    const headers = new Headers(response.headers)
    const contentPolicy = (headers.get('Content-Security-Policy') ?? "default-src 'none'; base-uri 'none'; form-action 'none'").replace(/(?:^|;)\s*frame-ancestors\s+[^;]*/gi, '')
    headers.set('Content-Security-Policy', `${contentPolicy}; ${policy.directive}`)
    headers.set('X-Weavz-Hosted-Viewer', '1')
    headers.set('Cache-Control', 'no-store')
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  } catch (error) { return hostedError(c, error) }
}
route.get('/api/v1/computer-sessions/:id/viewer', c => proxyHostedDataPlane(c, 'viewer'))
route.get('/api/v1/computer-sessions/:id/stream', c => proxyHostedDataPlane(c, 'stream'))

// Private worker callback. It is intentionally absent from customer API schemas.
route.post('/api/internal/computer-sessions/:id/events', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store')
  try {
    const runtime = c.get('runtime'); const secret = runtime.config.computerControlWorkerSecret
    if (!secret || await hashString(c.req.header('Authorization') ?? '') !== await hashString(`Bearer ${secret}`)) return errorResponse(c, 403, 'Worker authentication required', 'FORBIDDEN')
    const id = requiredUuidParam(c, 'id')
    const parsed = computerSessionEventSchema.safeParse(await boundedJson(c.req.raw, 12 * 1024 * 1024))
    if (!parsed.success) return errorResponse(c, 400, 'Invalid computer event', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
    if (parsed.data.sessionId !== id) return errorResponse(c, 403, 'Computer event does not match its session', 'COMPUTER_SCOPE_MISMATCH')
    if (parsed.data.event === 'checkpoint') {
      const result = await saveHostedComputerCheckpoint(runtime, id, parsed.data.manifest, parsed.data.revision!)
      if (!result.saved) return errorResponse(c, 409, 'Hosted computer session has stopped', 'COMPUTER_SESSION_STOPPED')
      return c.json(result)
    }
    if (parsed.data.configured === false) return c.json(await settleHostedComputerSession(runtime, id, parsed.data.stoppedAt!, parsed.data.persistenceError, { neverStarted: true }))
    return c.json(await settleHostedComputerSession(runtime, id, parsed.data.stoppedAt!, parsed.data.persistenceError))
  } catch (error) { return hostedError(c, error) }
})

export default route
