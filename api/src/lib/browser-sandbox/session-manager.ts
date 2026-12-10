import { and, eq, desc, isNull, inArray } from 'drizzle-orm'
import { browserSessions, browserSessionAudit, type BrowserSession } from '@weavz/core/db'
import { generateSecureToken, hashString } from '@weavz/core/crypto'
import { VIEWER_TOKEN_PREFIX, LIVE_VIEW_TOKEN_PREFIX, CDP_TOKEN_PREFIX, LOCAL_RUNNER_TOKEN_PREFIX, type BackendKind } from '@weavz/browser-core'
import type { Runtime } from '@weavz/core/providers'
import { getBrowserSandboxClient, type BrowserSandboxFlavor } from './client'
import { normalizeExternalIdSegment } from '@weavz/core/storage'
import {
  persistenceScopeLabel,
  persistenceSettingsFromWorkspaceSettings,
  type PersistenceScope,
} from '@weavz/core/workspace-integration-settings'

/**
 * Manages browser sessions for the `agent-browser` integration's implicit-session model: the first
 * browser action auto-starts a session scoped to (orgId, workspaceId, endUserId) and later actions
 * reuse it. Used by the action execute pipeline; tokenized viewer/control links are proxied through
 * /api/v1/browser-sessions/:id/*.
 */
export interface CreateSessionParams {
  orgId: string
  workspaceId: string
  endUserId?: string | null
  workspaceIntegrationId?: string | null
  persistenceScope?: PersistenceScope
  persistenceKey?: string
  legacyRestoreKey?: string
  allowedHosts?: string[]
  headless?: boolean
  backend?: BackendKind
  sandboxFlavor?: BrowserSandboxFlavor
  restoreFromKey?: string
  createdBy?: string
  expiresAt?: Date | null
}

export interface SessionHandles {
  sessionId: string
  status: string
  handoffState: string
  allowedHosts: string[]
  viewerToken?: string
  cdpToken?: string
  localRunnerToken?: string
  viewerUrl?: string
  connectUrl?: string
  localRunnerUrl?: string
  localRunnerCommand?: string
  localProfileId?: string
  backend?: BackendKind
  connectionState?: BrowserConnectionState
  localRunnerConnected?: boolean
  localRunnerConnectedAt?: string | null
  localRunnerLastSeenAt?: string | null
  localRunnerDisconnectReason?: string | null
  localRunnerInfo?: Record<string, unknown> | null
  created: boolean
}

export type BrowserConnectionState =
  | 'connected'
  | 'waiting_for_connection'
  | 'disconnected'
  | 'revoked'
  | 'not_applicable'
  | 'unavailable'

export interface BrowserSessionRuntimeState {
  configured: boolean
  handoffState?: string
  authority?: string
  backend?: BackendKind
  connectionState: BrowserConnectionState
  localRunnerConnected: boolean
  localRunnerConnectedAt: string | null
  localRunnerLastSeenAt: string | null
  localRunnerDisconnectReason: string | null
  localProfileId: string | null
  localRunnerInfo: Record<string, unknown> | null
  error?: string
}

export class BrowserSandboxUnavailableError extends Error {}
export class BrowserSessionNotFoundError extends Error {}
export class BrowserSessionAccessError extends Error {}

export interface BrowserSessionPersistencePlan {
  persistenceScope: PersistenceScope
  persistenceKey: string
  legacyRestoreKey?: string
}

const LEGACY_HOSTED_PROFILE_INTEGRATIONS = new Set(['agent-browser', 'agent-browser-ai'])

function metadataForSession(p: CreateSessionParams, localProfileId?: string): Record<string, unknown> | undefined {
  const metadata: Record<string, unknown> = {}
  if (p.sandboxFlavor === 'stealth') metadata.browserSandboxFlavor = 'stealth'
  if (localProfileId) metadata.localProfileId = localProfileId
  if (p.backend === 'chrome_extension') metadata.localBrowserRuntime = 'chrome_extension'
  return Object.keys(metadata).length > 0 ? metadata : undefined
}

function sandboxFlavorFromRow(row: Pick<BrowserSession, 'metadata'>): BrowserSandboxFlavor {
  const metadata = row.metadata as Record<string, unknown> | null | undefined
  return metadata?.browserSandboxFlavor === 'stealth' ? 'stealth' : 'default'
}

function rowMatchesSandboxFlavor(row: Pick<BrowserSession, 'metadata'>, flavor?: BrowserSandboxFlavor): boolean {
  return sandboxFlavorFromRow(row) === (flavor ?? 'default')
}

function publicBrowserSessionBase(publicUrl: string, sessionId: string): string {
  return `${publicUrl.replace(/\/$/, '')}/api/v1/browser-sessions/${encodeURIComponent(sessionId)}`
}

function publicViewerUrl(publicUrl: string, sessionId: string, token: string): string {
  return `${publicBrowserSessionBase(publicUrl, sessionId)}/viewer?token=${encodeURIComponent(token)}`
}

function publicConnectUrl(publicUrl: string, sessionId: string, token: string): string {
  return `${publicBrowserSessionBase(publicUrl, sessionId).replace(/^http/, 'ws')}/cdp?token=${encodeURIComponent(token)}`
}

function publicLocalRunnerUrl(publicUrl: string, sessionId: string, token: string): string {
  return `${publicBrowserSessionBase(publicUrl, sessionId).replace(/^http/, 'ws')}/local-runtime?token=${encodeURIComponent(token)}`
}

export function localProfileIdFor(p: CreateSessionParams, sessionId: string): Promise<string> {
  return hashString(p.persistenceKey || `${p.orgId}:${p.workspaceId}:${p.workspaceIntegrationId || 'browser'}:${p.endUserId || sessionId}`)
    .then((hash) => `wvz-${hash.slice(0, 20)}`)
}

function isDefaultLocalRunnerHost(localRunnerUrl: string): boolean {
  try {
    const url = new URL(localRunnerUrl)
    const host = url.hostname.toLowerCase()
    return (url.protocol === 'wss:' && (host === 'platform.weavz.io' || host === 'dev-platform.weavz.io'))
      || (url.protocol === 'ws:' && (host === 'localhost' || host === '127.0.0.1' || host === '::1'))
  } catch {
    return false
  }
}

function localRunnerCommand(localRunnerUrl: string, localProfileId: string): string {
  const parts = [
    'npx -y @weavz-io/local-browser-use connect',
    `--url ${JSON.stringify(localRunnerUrl)}`,
    `--profile ${JSON.stringify(localProfileId)}`,
  ]
  if (!isDefaultLocalRunnerHost(localRunnerUrl)) parts.push('--allow-custom-url')
  return parts.join(' ')
}

function localProfileIdFromRow(row: BrowserSession): string | undefined {
  const metadata = row.metadata as Record<string, unknown> | null | undefined
  return typeof metadata?.localProfileId === 'string' ? metadata.localProfileId : undefined
}

function isLocalRunnerBackend(backend?: BackendKind): boolean {
  return backend === 'local_chrome' || backend === 'chrome_extension'
}

function normalizeRuntimeState(body: any, status = 200): BrowserSessionRuntimeState {
  if (status !== 200 || !body) {
    return {
      configured: false,
      connectionState: 'unavailable',
      localRunnerConnected: false,
      localRunnerConnectedAt: null,
      localRunnerLastSeenAt: null,
      localRunnerDisconnectReason: body?.error ? String(body.error) : `state read failed (${status})`,
      localProfileId: null,
      localRunnerInfo: null,
      error: body?.error ? String(body.error) : undefined,
    }
  }
  const backend = body.backend as BackendKind | undefined
  const handoffState = typeof body.handoffState === 'string' ? body.handoffState : undefined
  const localRunnerConnected = body.localRunnerConnected === true
  const rawState = typeof body.localRunnerConnectionState === 'string'
    ? body.localRunnerConnectionState
    : undefined
  let connectionState: BrowserConnectionState
  if (isLocalRunnerBackend(backend)) {
    if (rawState === 'connected' || rawState === 'waiting_for_connection' || rawState === 'disconnected' || rawState === 'revoked') {
      connectionState = rawState
    } else if (handoffState === 'revoked') {
      connectionState = 'revoked'
    } else if (localRunnerConnected) {
      connectionState = 'connected'
    } else if (body.localRunnerLastSeenAt) {
      connectionState = 'disconnected'
    } else {
      connectionState = 'waiting_for_connection'
    }
  } else {
    connectionState = handoffState === 'revoked' ? 'revoked' : 'connected'
  }
  return {
    configured: body.configured === true,
    handoffState,
    authority: typeof body.authority === 'string' ? body.authority : undefined,
    backend,
    connectionState,
    localRunnerConnected,
    localRunnerConnectedAt: typeof body.localRunnerConnectedAt === 'string' ? body.localRunnerConnectedAt : null,
    localRunnerLastSeenAt: typeof body.localRunnerLastSeenAt === 'string' ? body.localRunnerLastSeenAt : null,
    localRunnerDisconnectReason: typeof body.localRunnerDisconnectReason === 'string' ? body.localRunnerDisconnectReason : null,
    localProfileId: typeof body.localProfileId === 'string' ? body.localProfileId : null,
    localRunnerInfo: body.localRunnerInfo && typeof body.localRunnerInfo === 'object'
      ? body.localRunnerInfo as Record<string, unknown>
      : null,
  }
}

/** Legacy per-(workspace,endUser) R2 key used before workspace-integration-scoped browser profiles. */
export function persistKeyFor(orgId: string, workspaceId: string, endUserId?: string | null): string | undefined {
  return endUserId ? `browser-profiles/${orgId}/${workspaceId}/user/${endUserId}/storageState.json` : undefined
}

export function resolveBrowserSessionPersistence(params: {
  orgId: string
  workspaceId: string
  endUserId?: string | null
  workspaceIntegrationId?: string | null
  integrationName?: string
  workspaceIntegrationSettings?: unknown
}): BrowserSessionPersistencePlan {
  const settings = persistenceSettingsFromWorkspaceSettings(params.workspaceIntegrationSettings)
  const scopeLabel = persistenceScopeLabel(settings.scope)
  const integrationNamespace = normalizeExternalIdSegment(
    params.workspaceIntegrationId || params.integrationName || 'agent-browser',
  )
  const base = `browser-profiles/${params.orgId}/${params.workspaceId}/workspace-integrations/${integrationNamespace}`

  if (settings.scope === 'workspace') {
    return {
      persistenceScope: 'workspace',
      persistenceKey: `${base}/workspace/storageState.json`,
    }
  }
  if (settings.scope === 'external') {
    if (!settings.externalId) throw new Error(`Namespace Key is required when Persistence Scope is "${scopeLabel}"`)
    const safeExternalId = normalizeExternalIdSegment(settings.externalId)
    return {
      persistenceScope: 'external',
      persistenceKey: `${base}/ext/${safeExternalId}/storageState.json`,
    }
  }
  if (settings.scope === 'end_user') {
    if (!params.endUserId) throw new Error(`endUserId is required when Persistence Scope is "${scopeLabel}"`)
    const legacyRestoreKey = params.integrationName && LEGACY_HOSTED_PROFILE_INTEGRATIONS.has(params.integrationName)
      ? persistKeyFor(params.orgId, params.workspaceId, params.endUserId)
      : undefined
    return {
      persistenceScope: 'end_user',
      persistenceKey: `${base}/user/${params.endUserId}/storageState.json`,
      ...(legacyRestoreKey ? { legacyRestoreKey } : {}),
    }
  }
  throw new Error(`Unsupported Persistence Scope: ${settings.scope}`)
}

async function resolveRestoreFromKey(runtime: Runtime, p: CreateSessionParams): Promise<string | undefined> {
  if (p.restoreFromKey) {
    if (
      p.persistenceKey
      && p.restoreFromKey !== p.persistenceKey
      && p.restoreFromKey !== p.legacyRestoreKey
    ) {
      throw new Error('restoreFromKey must match the resolved browser persistence scope')
    }
    return p.restoreFromKey
  }
  if (!p.persistenceKey || !p.legacyRestoreKey) return undefined
  const currentProfile = await runtime.storage.get(p.persistenceKey).catch(() => null)
  if (currentProfile) return undefined
  const legacyProfile = await runtime.storage.get(p.legacyRestoreKey).catch(() => null)
  return legacyProfile ? p.legacyRestoreKey : undefined
}

export async function createBrowserSession(runtime: Runtime, p: CreateSessionParams): Promise<SessionHandles> {
  const { db, config } = runtime
  const client = getBrowserSandboxClient(config, p.sandboxFlavor)
  if (!client) throw new BrowserSandboxUnavailableError('Browser sandbox is not configured')
  const backend = p.backend ?? 'container'

  const sessionId = crypto.randomUUID()
  const viewerToken = `${VIEWER_TOKEN_PREFIX}${generateSecureToken(32)}`
  const cdpToken = `${CDP_TOKEN_PREFIX}${generateSecureToken(32)}`
  const localRunnerToken = isLocalRunnerBackend(backend) ? `${LOCAL_RUNNER_TOKEN_PREFIX}${generateSecureToken(32)}` : undefined
  const viewerTokenHash = await hashString(viewerToken)
  const cdpTokenHash = await hashString(cdpToken)
  const localRunnerTokenHash = localRunnerToken ? await hashString(localRunnerToken) : undefined
  const persistKey = p.persistenceKey
  const restoreFromKey = await resolveRestoreFromKey(runtime, p)
  const rowEndUserId = p.persistenceScope === 'end_user' ? p.endUserId ?? undefined : undefined
  const localProfileId = backend === 'local_chrome' ? await localProfileIdFor(p, sessionId) : undefined

  await db.insert(browserSessions).values({
    id: sessionId,
    orgId: p.orgId,
    workspaceId: p.workspaceId,
    workspaceIntegrationId: p.workspaceIntegrationId ?? undefined,
    endUserId: rowEndUserId,
    persistenceScope: p.persistenceScope,
    persistenceKey: persistKey,
    status: 'pending',
    handoffState: 'agent',
    backend,
    allowedHosts: p.allowedHosts ?? [],
    viewerTokenHash,
    cdpTokenHash,
    createdBy: p.createdBy,
    metadata: metadataForSession(p, localProfileId),
    expiresAt: p.expiresAt ?? undefined,
  })
  await db.insert(browserSessionAudit).values({ sessionId, orgId: p.orgId, actor: 'system', event: 'session.created', authority: 'agent' })

  const configured = await client.configure(sessionId, {
    orgId: p.orgId,
    workspaceId: p.workspaceId,
    sessionId,
    viewerTokenHash,
    cdpTokenHash,
    localRunnerTokenHash,
    allowedHosts: p.allowedHosts ?? [],
    handoffState: 'agent',
    backend,
    headless: p.headless,
    restoreFromKey,
    persistKey,
    localProfileId,
  })
  if (configured.status !== 200) {
    await db.update(browserSessions).set({ status: 'error' }).where(eq(browserSessions.id, sessionId))
    await db.insert(browserSessionAudit).values({ sessionId, orgId: p.orgId, actor: 'system', event: 'session.start_failed', detail: { status: configured.status } })
    throw new Error(`Failed to start browser session (${configured.status})`)
  }
  await db.update(browserSessions).set({ status: 'active' }).where(eq(browserSessions.id, sessionId))

  return {
    sessionId,
    status: 'active',
    handoffState: 'agent',
    allowedHosts: p.allowedHosts ?? [],
    viewerToken,
    cdpToken,
    localRunnerToken,
    viewerUrl: backend === 'container' ? publicViewerUrl(config.publicUrl, sessionId, viewerToken) : undefined,
    connectUrl: backend === 'container' ? publicConnectUrl(config.publicUrl, sessionId, cdpToken) : undefined,
    localRunnerUrl: localRunnerToken ? publicLocalRunnerUrl(config.publicUrl, sessionId, localRunnerToken) : undefined,
    localRunnerCommand: localRunnerToken && localProfileId
      ? localRunnerCommand(publicLocalRunnerUrl(config.publicUrl, sessionId, localRunnerToken), localProfileId)
      : undefined,
    localProfileId,
    backend,
    created: true,
  }
}

function sessionHandlesFromRow(row: BrowserSession): SessionHandles {
  const localProfileId = row.backend === 'local_chrome' ? localProfileIdFromRow(row) : undefined
  return {
    sessionId: row.id,
    status: row.status,
    handoffState: row.handoffState,
    allowedHosts: (row.allowedHosts as string[]) ?? [],
    localProfileId,
    backend: row.backend,
    created: false,
  }
}

async function validateLiveSession(runtime: Runtime, row: BrowserSession, flavor?: BrowserSandboxFlavor): Promise<boolean> {
  const client = getBrowserSandboxClient(runtime.config, flavor ?? sandboxFlavorFromRow(row))
  const state = client ? await client.getState(row.id).catch(() => null) : null
  const alive = state?.status === 200 && state.body?.configured === true && state.body?.handoffState !== 'revoked'
  if (alive) {
    await runtime.db.update(browserSessions).set({ lastActiveAt: new Date() }).where(eq(browserSessions.id, row.id))
    return true
  }
  await runtime.db.update(browserSessions).set({ status: 'revoked', releasedAt: new Date() }).where(eq(browserSessions.id, row.id))
  return false
}

/** Reuse the most recent live session for the resolved browser persistence scope, or return null. */
export async function resolveExistingSession(runtime: Runtime, p: CreateSessionParams): Promise<SessionHandles | null> {
  const { db } = runtime
  const [existing] = await db
    .select()
    .from(browserSessions)
    .where(
      and(
        eq(browserSessions.orgId, p.orgId),
        eq(browserSessions.workspaceId, p.workspaceId),
        p.persistenceKey
          ? eq(browserSessions.persistenceKey, p.persistenceKey)
          : (p.endUserId ? eq(browserSessions.endUserId, p.endUserId) : isNull(browserSessions.endUserId)),
        p.workspaceIntegrationId
          ? eq(browserSessions.workspaceIntegrationId, p.workspaceIntegrationId)
          : isNull(browserSessions.workspaceIntegrationId),
        eq(browserSessions.backend, p.backend ?? 'container'),
        inArray(browserSessions.status, ['active', 'pending']),
      ),
    )
    .orderBy(desc(browserSessions.lastActiveAt))
    .limit(1)

  if (existing && rowMatchesSandboxFlavor(existing, p.sandboxFlavor)) {
    if (await validateLiveSession(runtime, existing, p.sandboxFlavor)) return sessionHandlesFromRow(existing)
  }

  if (p.persistenceKey && p.legacyRestoreKey && p.endUserId) {
    const [legacyExisting] = await db
      .select()
      .from(browserSessions)
      .where(
        and(
          eq(browserSessions.orgId, p.orgId),
          eq(browserSessions.workspaceId, p.workspaceId),
          eq(browserSessions.endUserId, p.endUserId),
          isNull(browserSessions.workspaceIntegrationId),
          isNull(browserSessions.persistenceKey),
          eq(browserSessions.backend, p.backend ?? 'container'),
          inArray(browserSessions.status, ['active', 'pending']),
        ),
      )
      .orderBy(desc(browserSessions.lastActiveAt))
      .limit(1)
    if (
      legacyExisting
      && rowMatchesSandboxFlavor(legacyExisting, p.sandboxFlavor)
      && await validateLiveSession(runtime, legacyExisting, p.sandboxFlavor)
    ) return sessionHandlesFromRow(legacyExisting)
  }
  return null
}

/** Reuse the most recent live session for (org,workspace,endUser), or create one. */
export async function resolveOrCreateSession(runtime: Runtime, p: CreateSessionParams): Promise<SessionHandles> {
  const existing = await resolveExistingSession(runtime, p)
  if (existing) return existing
  return createBrowserSession(runtime, p)
}

export async function assertBrowserSessionAccess(
  runtime: Runtime,
  sessionId: string,
  p: { orgId: string; workspaceId: string; endUserId?: string | null; workspaceIntegrationId?: string | null; persistenceKey?: string },
): Promise<BrowserSession> {
  const [row] = await runtime.db
    .select()
    .from(browserSessions)
    .where(and(
      eq(browserSessions.id, sessionId),
      eq(browserSessions.orgId, p.orgId),
      eq(browserSessions.workspaceId, p.workspaceId),
    ))
    .limit(1)

  if (!row) throw new BrowserSessionNotFoundError('Browser session not found')
  const rowHasScopedPersistence = !!row.workspaceIntegrationId || !!row.persistenceKey
  if (rowHasScopedPersistence && (row.workspaceIntegrationId ?? null) !== (p.workspaceIntegrationId ?? null)) {
    throw new BrowserSessionAccessError('Browser session belongs to a different workspace integration')
  }
  if (row.persistenceKey) {
    if (row.persistenceKey !== p.persistenceKey) {
      throw new BrowserSessionAccessError('Browser session belongs to a different persistence scope')
    }
    return row
  }
  if ((row.endUserId ?? null) !== (p.endUserId ?? null)) {
    throw new BrowserSessionAccessError('Browser session belongs to a different end user')
  }
  return row
}

/**
 * Transition handoff control (agent ↔ user) for an existing session. The DO is the authority for the
 * state machine; this records the resulting state + audit row in the DB so the trail is durable.
 * Called by session-control actions so handoff state and audit rows stay in sync.
 */
export async function applyHandoff(
  runtime: Runtime,
  sessionId: string,
  event: 'to_user' | 'to_agent' | 'pause',
  detail?: Record<string, unknown>,
  flavor?: BrowserSandboxFlavor,
): Promise<{ handoffState: string }> {
  const { db, config } = runtime
  const client = getBrowserSandboxClient(config, flavor)
  if (!client) throw new BrowserSandboxUnavailableError('Browser sandbox is not configured')
  const result = await client.handoff(sessionId, event, detail)
  if (result.status !== 200 || !result.body) throw new Error(result.body?.error || `Handoff failed (${result.status})`)
  const handoffState = result.body.handoffState as string
  const audit = result.body.audit as { event?: string; authority?: string; detail?: Record<string, unknown> } | undefined
  const [row] = await db.select({ orgId: browserSessions.orgId }).from(browserSessions).where(eq(browserSessions.id, sessionId)).limit(1)
  await db.update(browserSessions).set({ handoffState: handoffState as any, lastActiveAt: new Date() }).where(eq(browserSessions.id, sessionId))
  if (row) {
    await db.insert(browserSessionAudit).values({
      sessionId,
      orgId: row.orgId,
      actor: 'system',
      event: audit?.event || `handoff.${event}`,
      authority: audit?.authority,
      detail: audit?.detail,
    })
  }
  return { handoffState }
}

/**
 * Gracefully end a session: revoke the live browser runtime, then mark the DB row revoked + released
 * and write the audit row so the implicit-session end_session action keeps durable state consistent.
 */
export async function endBrowserSession(
  runtime: Runtime,
  sessionId: string,
  flavor?: BrowserSandboxFlavor,
): Promise<{ released: boolean; profileKey: string | null }> {
  const { db, config } = runtime
  const client = getBrowserSandboxClient(config, flavor)
  if (!client) return { released: false, profileKey: null }
  const result = await client.revoke(sessionId)
  const released = result.status === 200
  const profileKey = (result.body?.profileKey as string | undefined) ?? null
  if (released) {
    const [row] = await db.select({ orgId: browserSessions.orgId }).from(browserSessions).where(eq(browserSessions.id, sessionId)).limit(1)
    await db
      .update(browserSessions)
      .set({ status: 'revoked', handoffState: 'revoked', profileKey, releasedAt: new Date() })
      .where(eq(browserSessions.id, sessionId))
    if (row) {
      await db.insert(browserSessionAudit).values({
        sessionId,
        orgId: row.orgId,
        actor: 'system',
        event: 'session.revoked',
        authority: 'none',
        detail: profileKey ? { profileKey } : undefined,
      })
    }
  }
  return { released, profileKey }
}

export async function readBrowserSessionRuntimeState(
  runtime: Runtime,
  sessionId: string,
  flavor?: BrowserSandboxFlavor,
): Promise<BrowserSessionRuntimeState> {
  const client = getBrowserSandboxClient(runtime.config, flavor)
  if (!client) return normalizeRuntimeState({ error: 'Browser sandbox is not configured' }, 503)
  const result = await client.getState(sessionId).catch((error) => ({
    status: 503,
    body: { error: error instanceof Error ? error.message : String(error) },
  }))
  return normalizeRuntimeState(result.body, result.status)
}

/** Mint fresh viewer/CDP URLs for an existing session (rotates only the requested DO token hashes). */
export async function mintSessionUrls(
  runtime: Runtime,
  sessionId: string,
  options: { viewer?: boolean; liveView?: boolean; cdp?: boolean; localRunner?: boolean; localProfileId?: string } = { viewer: true, cdp: true },
  flavor?: BrowserSandboxFlavor,
): Promise<{ viewerUrl?: string; connectUrl?: string; localRunnerUrl?: string; viewerToken?: string; liveViewToken?: string; cdpToken?: string; localRunnerToken?: string; localRunnerCommand?: string } | null> {
  const { db, config } = runtime
  const client = getBrowserSandboxClient(config, flavor)
  if (!client) return null
  const shouldMintViewer = options.viewer ?? !options.localRunner
  const shouldMintLiveView = options.liveView === true
  const shouldMintCdp = options.cdp ?? !options.localRunner
  const shouldMintLocalRunner = options.localRunner === true
  const viewerToken = shouldMintViewer ? `${VIEWER_TOKEN_PREFIX}${generateSecureToken(32)}` : ''
  const liveViewToken = shouldMintLiveView ? `${LIVE_VIEW_TOKEN_PREFIX}${generateSecureToken(32)}` : ''
  const cdpToken = shouldMintCdp ? `${CDP_TOKEN_PREFIX}${generateSecureToken(32)}` : ''
  const localRunnerToken = shouldMintLocalRunner ? `${LOCAL_RUNNER_TOKEN_PREFIX}${generateSecureToken(32)}` : ''
  const viewerTokenHash = viewerToken ? await hashString(viewerToken) : undefined
  const liveViewTokenHash = liveViewToken ? await hashString(liveViewToken) : undefined
  const cdpTokenHash = cdpToken ? await hashString(cdpToken) : undefined
  const localRunnerTokenHash = localRunnerToken ? await hashString(localRunnerToken) : undefined
  await client.setTokens(sessionId, { viewerTokenHash, liveViewTokenHash, cdpTokenHash, localRunnerTokenHash })
  await db.update(browserSessions).set({
    ...(viewerTokenHash ? { viewerTokenHash } : {}),
    ...(cdpTokenHash ? { cdpTokenHash } : {}),
    lastActiveAt: new Date(),
  }).where(eq(browserSessions.id, sessionId))
  return {
    ...(viewerToken ? { viewerToken, viewerUrl: publicViewerUrl(config.publicUrl, sessionId, viewerToken) } : {}),
    ...(liveViewToken ? { liveViewToken, viewerUrl: publicViewerUrl(config.publicUrl, sessionId, liveViewToken) } : {}),
    ...(cdpToken ? { cdpToken, connectUrl: publicConnectUrl(config.publicUrl, sessionId, cdpToken) } : {}),
    ...(localRunnerToken ? {
      localRunnerToken,
      localRunnerUrl: publicLocalRunnerUrl(config.publicUrl, sessionId, localRunnerToken),
      ...(options.localProfileId
        ? { localRunnerCommand: localRunnerCommand(publicLocalRunnerUrl(config.publicUrl, sessionId, localRunnerToken), options.localProfileId) }
        : {}),
    } : {}),
  }
}
