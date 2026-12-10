import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm'
import {
  computerDevices,
  computerSessionAudit,
  computerSessions,
  type ComputerSession,
} from '@weavz/core/db'
import { generateSecureToken, hashString } from '@weavz/core/crypto'
import {
  LOCAL_COMPUTER_RUNNER_TOKEN_PREFIX,
  type ComputerConnectionState,
  type ComputerHandoffState,
  type ComputerPlatform,
  type ComputerTargetScope,
} from '@weavz/computer-core'
import type { Runtime } from '@weavz/core/providers'
import { getComputerControlClient } from './client'

export class ComputerControlUnavailableError extends Error {}
export class ComputerSessionNotFoundError extends Error {}
export class ComputerSessionAccessError extends Error {}
export class ComputerSessionRevokedError extends Error {}

const LOCAL_RUNNER_TOKEN_TTL_MS = 10 * 60 * 1000

export interface CreateComputerSessionParams {
  orgId: string
  workspaceId: string
  workspaceIntegrationId?: string | null
  endUserId?: string | null
  platform?: ComputerPlatform
  targetScope?: ComputerTargetScope
  allowedApplications?: string[]
  autoPauseOnFocusLoss?: boolean
  createdBy?: string
  expiresAt?: Date | null
}

export interface ComputerSessionHandles {
  sessionId: string
  status: string
  handoffState: ComputerHandoffState
  platform: ComputerPlatform
  targetScope: ComputerTargetScope
  localRunnerUrl?: string
  localRunnerCommand?: string
  connectionState?: ComputerConnectionState
  localRunnerConnected?: boolean
  localRunnerConnectedAt?: string | null
  localRunnerLastSeenAt?: string | null
  localRunnerDisconnectReason?: string | null
  localRunnerInfo?: Record<string, unknown> | null
  permissions?: Record<string, unknown> | null
  capabilities?: Record<string, unknown> | null
  deviceInfo?: Record<string, unknown> | null
  signedInCompanion?: SignedInComputerCompanion
  userReclaimLock?: boolean
  recoveryInstruction?: string
  created: boolean
}

export interface SignedInComputerCompanion {
  available: boolean
  deviceId?: string
  name?: string
  platform?: ComputerPlatform
  lastSeenAt?: string | null
}

export interface ComputerSessionRuntimeState {
  configured: boolean
  handoffState?: ComputerHandoffState
  authority?: string
  connectionState: ComputerConnectionState
  localRunnerConnected: boolean
  localRunnerConnectedAt: string | null
  localRunnerLastSeenAt: string | null
  localRunnerDisconnectReason: string | null
  localRunnerInfo: Record<string, unknown> | null
  permissions: Record<string, unknown> | null
  capabilities: Record<string, unknown> | null
  deviceInfo: Record<string, unknown> | null
  localTargetPolicy: Record<string, unknown> | null
  userReclaimLock: boolean
  error?: string
}

function publicComputerSessionBase(publicUrl: string, sessionId: string): string {
  return `${publicUrl.replace(/\/$/, '')}/api/v1/computer-sessions/${encodeURIComponent(sessionId)}`
}

function publicLocalRunnerUrl(publicUrl: string, sessionId: string, token: string): string {
  return `${publicComputerSessionBase(publicUrl, sessionId).replace(/^http/, 'ws')}/local-runtime?token=${encodeURIComponent(token)}`
}

function isDefaultLocalRunnerHost(localRunnerUrl: string): boolean {
  try {
    const url = new URL(localRunnerUrl)
    const host = normalizeHostname(url.hostname)
    return (url.protocol === 'wss:' && (host === 'platform.weavz.io' || host === 'dev-platform.weavz.io'))
      || (url.protocol === 'ws:' && (host === 'localhost' || host === '127.0.0.1' || host === '::1'))
  } catch {
    return false
  }
}

function normalizeHostname(hostname: string): string {
  const normalized = hostname.toLowerCase()
  return normalized.startsWith('[') && normalized.endsWith(']')
    ? normalized.slice(1, -1)
    : normalized
}

function localRunnerCommand(localRunnerUrl: string): string {
  const parts = [
    'npx -y @weavz-io/local-computer-control connect',
    `--url ${JSON.stringify(localRunnerUrl)}`,
  ]
  if (!isDefaultLocalRunnerHost(localRunnerUrl)) parts.push('--allow-custom-url')
  return parts.join(' ')
}

function normalizeRuntimeState(body: any, status = 200): ComputerSessionRuntimeState {
  if (status !== 200 || !body) {
    return {
      configured: false,
      connectionState: 'unavailable',
      localRunnerConnected: false,
      localRunnerConnectedAt: null,
      localRunnerLastSeenAt: null,
      localRunnerDisconnectReason: body?.error ? String(body.error) : `state read failed (${status})`,
      localRunnerInfo: null,
      permissions: null,
      capabilities: null,
      deviceInfo: null,
      localTargetPolicy: null,
      userReclaimLock: false,
      error: body?.error ? String(body.error) : undefined,
    }
  }
  const handoffState = typeof body.handoffState === 'string' ? body.handoffState as ComputerHandoffState : undefined
  const localRunnerConnected = body.localRunnerConnected === true
  const rawState = typeof body.localRunnerConnectionState === 'string' ? body.localRunnerConnectionState : undefined
  let connectionState: ComputerConnectionState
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
  const connectedAt = typeof body.localRunnerConnectedAt === 'string' ? body.localRunnerConnectedAt : null
  return {
    configured: body.configured === true,
    handoffState,
    authority: typeof body.authority === 'string' ? body.authority : undefined,
    connectionState,
    localRunnerConnected,
    localRunnerConnectedAt: connectedAt,
    localRunnerLastSeenAt: typeof body.localRunnerLastSeenAt === 'string' ? body.localRunnerLastSeenAt : null,
    localRunnerDisconnectReason: typeof body.localRunnerDisconnectReason === 'string' ? body.localRunnerDisconnectReason : null,
    localRunnerInfo: body.localRunnerInfo && typeof body.localRunnerInfo === 'object' ? body.localRunnerInfo as Record<string, unknown> : null,
    permissions: body.permissions && typeof body.permissions === 'object' ? body.permissions as Record<string, unknown> : null,
    capabilities: body.capabilities && typeof body.capabilities === 'object' ? body.capabilities as Record<string, unknown> : null,
    deviceInfo: body.deviceInfo && typeof body.deviceInfo === 'object' ? body.deviceInfo as Record<string, unknown> : null,
    localTargetPolicy: body.localTargetPolicy && typeof body.localTargetPolicy === 'object' ? body.localTargetPolicy as Record<string, unknown> : null,
    userReclaimLock: body.userReclaimLock === true,
  }
}

function recoveryMessage(params: {
  state?: ComputerSessionRuntimeState
  signedInCompanion?: SignedInComputerCompanion
}): string {
  const state = params.state?.connectionState || 'waiting_for_connection'
  if (state === 'revoked' || state === 'unavailable') {
    return `Local computer session is ${state}. Start a new Local Computer Control session before desktop actions.`
  }
  if (params.signedInCompanion?.available) {
    return `Weavz Local Computer Control is signed in on ${params.signedInCompanion.name || 'this Mac'}; keep the app open, turn on "Allow Weavz to control this computer", and call ensure_connected again before desktop actions.`
  }
  const lastSeen = params.state?.localRunnerLastSeenAt ? ` Last seen at ${params.state.localRunnerLastSeenAt}.` : ''
  const reason = params.state?.localRunnerDisconnectReason ? ` Disconnect reason: ${params.state.localRunnerDisconnectReason}.` : ''
  return `Local computer companion is ${state}; do not call desktop actions until ensure_connected reports connected.${lastSeen}${reason} Ask the local user to sign in to Weavz Local Computer Control, grant permissions, and turn on local access. Use the fresh one-time command from start_session or ensure_connected only as a setup or recovery fallback.`
}

function normalizeCreateParams(p: CreateComputerSessionParams) {
  return {
    platform: p.platform ?? 'macos' as const,
    targetScope: 'app_window' as const,
    allowedApplications: [],
    autoPauseOnFocusLoss: true,
  }
}

export function computerSessionParamsFromInput(
  base: Omit<CreateComputerSessionParams, 'platform' | 'targetScope' | 'allowedApplications' | 'autoPauseOnFocusLoss'>,
  input: Record<string, unknown>,
): CreateComputerSessionParams {
  const rawPlatform = input.platform === 'macos' ? 'macos' : undefined
  return {
    ...base,
    platform: rawPlatform,
    targetScope: 'app_window',
    allowedApplications: [],
    autoPauseOnFocusLoss: true,
  }
}

export async function readSignedInComputerCompanion(
  runtime: Runtime,
  p: { orgId: string; workspaceId: string; endUserId?: string | null },
): Promise<SignedInComputerCompanion> {
  if (!p.endUserId) return { available: false }
  const onlineAfter = new Date(Date.now() - 2 * 60 * 1000)
  const [device] = await runtime.db.select({
    id: computerDevices.id,
    name: computerDevices.name,
    platform: computerDevices.platform,
    lastSeenAt: computerDevices.lastSeenAt,
  }).from(computerDevices)
    .where(and(
      eq(computerDevices.orgId, p.orgId),
      eq(computerDevices.workspaceId, p.workspaceId),
      eq(computerDevices.endUserId, p.endUserId),
      eq(computerDevices.status, 'active'),
      isNull(computerDevices.revokedAt),
      gt(computerDevices.lastSeenAt, onlineAfter),
    ))
    .orderBy(desc(computerDevices.lastSeenAt))
    .limit(1)

  if (!device) return { available: false }
  return {
    available: true,
    deviceId: device.id,
    name: device.name,
    platform: device.platform === 'macos' ? 'macos' : 'macos',
    lastSeenAt: device.lastSeenAt ? new Date(device.lastSeenAt).toISOString() : null,
  }
}

async function markExistingScopeRevoked(runtime: Runtime, p: CreateComputerSessionParams): Promise<void> {
  const client = getComputerControlClient(runtime.config)
  const scopeFilter = and(
    eq(computerSessions.orgId, p.orgId),
    eq(computerSessions.workspaceId, p.workspaceId),
    p.workspaceIntegrationId
      ? eq(computerSessions.workspaceIntegrationId, p.workspaceIntegrationId)
      : isNull(computerSessions.workspaceIntegrationId),
    p.endUserId ? eq(computerSessions.endUserId, p.endUserId) : isNull(computerSessions.endUserId),
    inArray(computerSessions.status, ['active', 'pending', 'paused']),
  )
  const existing = await runtime.db
    .select({ id: computerSessions.id, orgId: computerSessions.orgId })
    .from(computerSessions)
    .where(scopeFilter)

  if (client) {
    for (const row of existing) {
      const result = await client.revoke(row.id).catch((error) => ({
        status: 503,
        body: { error: error instanceof Error ? error.message : String(error) },
      }))
      if (result.status !== 200 && result.status !== 410 && result.status !== 404) {
        throw new Error(result.body?.error || `Failed to revoke replaced computer session ${row.id}`)
      }
    }
  }

  await runtime.db
    .update(computerSessions)
    .set({ status: 'revoked', handoffState: 'revoked', releasedAt: new Date() })
    .where(scopeFilter)

  if (existing.length > 0) {
    await runtime.db.insert(computerSessionAudit).values(existing.map((row) => ({
      sessionId: row.id,
      orgId: row.orgId,
      actor: 'system' as const,
      event: 'session.replaced',
      authority: 'none',
    })))
  }
}

export async function createComputerSession(runtime: Runtime, p: CreateComputerSessionParams): Promise<ComputerSessionHandles> {
  const { db, config } = runtime
  const client = getComputerControlClient(config)
  if (!client) throw new ComputerControlUnavailableError('Computer control worker is not configured')
  await markExistingScopeRevoked(runtime, p)

  const normalized = normalizeCreateParams(p)
  const sessionId = crypto.randomUUID()
  const localRunnerToken = `${LOCAL_COMPUTER_RUNNER_TOKEN_PREFIX}${generateSecureToken(32)}`
  const localRunnerTokenHash = await hashString(localRunnerToken)
  const localRunnerTokenExpiresAt = new Date(Date.now() + LOCAL_RUNNER_TOKEN_TTL_MS)

  await db.insert(computerSessions).values({
    id: sessionId,
    orgId: p.orgId,
    workspaceId: p.workspaceId,
    workspaceIntegrationId: p.workspaceIntegrationId ?? undefined,
    endUserId: p.endUserId ?? undefined,
    status: 'pending',
    handoffState: 'agent',
    platform: normalized.platform,
    targetScope: normalized.targetScope,
    allowedApplications: normalized.allowedApplications,
    autoPauseOnFocusLoss: normalized.autoPauseOnFocusLoss,
    localRunnerTokenHash,
    localRunnerTokenExpiresAt,
    createdBy: p.createdBy,
    expiresAt: p.expiresAt ?? undefined,
  })
  await db.insert(computerSessionAudit).values({
    sessionId,
    orgId: p.orgId,
    actor: 'system',
    event: 'session.created',
    authority: 'agent',
  })

  const configured = await client.configure(sessionId, {
    orgId: p.orgId,
    workspaceId: p.workspaceId,
    sessionId,
    localRunnerTokenHash,
    localRunnerTokenExpiresAt: localRunnerTokenExpiresAt.toISOString(),
    handoffState: 'agent',
    platform: normalized.platform,
    targetScope: normalized.targetScope,
    allowedApplications: normalized.allowedApplications,
    autoPauseOnFocusLoss: normalized.autoPauseOnFocusLoss,
  })
  if (configured.status !== 200) {
    await db.update(computerSessions).set({ status: 'error' }).where(eq(computerSessions.id, sessionId))
    await db.insert(computerSessionAudit).values({
      sessionId,
      orgId: p.orgId,
      actor: 'system',
      event: 'session.start_failed',
      detail: { status: configured.status },
    })
    throw new Error(`Failed to start computer session (${configured.status})`)
  }
  await db.update(computerSessions).set({ status: 'active' }).where(eq(computerSessions.id, sessionId))

  const localRunnerUrl = publicLocalRunnerUrl(config.publicUrl, sessionId, localRunnerToken)
  return {
    sessionId,
    status: 'active',
    handoffState: 'agent',
    platform: normalized.platform,
    targetScope: normalized.targetScope,
    localRunnerUrl,
    localRunnerCommand: localRunnerCommand(localRunnerUrl),
    created: true,
  }
}

function handlesFromRow(row: ComputerSession): ComputerSessionHandles {
  return {
    sessionId: row.id,
    status: row.status,
    handoffState: row.handoffState as ComputerHandoffState,
    platform: row.platform as ComputerPlatform,
    targetScope: row.targetScope as ComputerTargetScope,
    created: false,
  }
}

async function validateLiveSession(runtime: Runtime, row: ComputerSession): Promise<boolean> {
  const client = getComputerControlClient(runtime.config)
  const state = client ? await client.getState(row.id).catch(() => null) : null
  const alive = state?.status === 200 && state.body?.configured === true && state.body?.handoffState !== 'revoked'
  if (alive) {
    await runtime.db.update(computerSessions).set({ lastActiveAt: new Date() }).where(eq(computerSessions.id, row.id))
    return true
  }
  await runtime.db.update(computerSessions).set({ status: 'revoked', releasedAt: new Date() }).where(eq(computerSessions.id, row.id))
  return false
}

export async function resolveExistingComputerSession(runtime: Runtime, p: CreateComputerSessionParams): Promise<ComputerSessionHandles | null> {
  const [existing] = await runtime.db
    .select()
    .from(computerSessions)
    .where(and(
      eq(computerSessions.orgId, p.orgId),
      eq(computerSessions.workspaceId, p.workspaceId),
      p.workspaceIntegrationId
        ? eq(computerSessions.workspaceIntegrationId, p.workspaceIntegrationId)
        : isNull(computerSessions.workspaceIntegrationId),
      p.endUserId ? eq(computerSessions.endUserId, p.endUserId) : isNull(computerSessions.endUserId),
      inArray(computerSessions.status, ['active', 'pending', 'paused']),
    ))
    .orderBy(desc(computerSessions.lastActiveAt))
    .limit(1)

  if (existing && await validateLiveSession(runtime, existing)) return handlesFromRow(existing)
  return null
}

export async function resolveOrCreateComputerSession(runtime: Runtime, p: CreateComputerSessionParams): Promise<ComputerSessionHandles> {
  const existing = await resolveExistingComputerSession(runtime, p)
  if (existing) return existing
  return createComputerSession(runtime, p)
}

export async function assertComputerSessionAccess(
  runtime: Runtime,
  sessionId: string,
  p: { orgId: string; workspaceId: string; endUserId?: string | null; workspaceIntegrationId?: string | null },
): Promise<ComputerSession> {
  const [row] = await runtime.db
    .select()
    .from(computerSessions)
    .where(and(
      eq(computerSessions.id, sessionId),
      eq(computerSessions.orgId, p.orgId),
      eq(computerSessions.workspaceId, p.workspaceId),
    ))
    .limit(1)

  if (!row) throw new ComputerSessionNotFoundError('Computer session not found')
  if (row.status === 'revoked' || row.handoffState === 'revoked' || row.releasedAt) {
    throw new ComputerSessionRevokedError('Computer session has been revoked')
  }
  if ((row.workspaceIntegrationId ?? null) !== (p.workspaceIntegrationId ?? null)) {
    throw new ComputerSessionAccessError('Computer session belongs to a different workspace integration')
  }
  if ((row.endUserId ?? null) !== (p.endUserId ?? null)) {
    throw new ComputerSessionAccessError('Computer session belongs to a different end user')
  }
  return row
}

export async function readComputerSessionRuntimeState(
  runtime: Runtime,
  sessionId: string,
): Promise<ComputerSessionRuntimeState> {
  const client = getComputerControlClient(runtime.config)
  if (!client) return normalizeRuntimeState({ error: 'Computer control worker is not configured' }, 503)
  const result = await client.getState(sessionId).catch((error) => ({
    status: 503,
    body: { error: error instanceof Error ? error.message : String(error) },
  }))
  return normalizeRuntimeState(result.body, result.status)
}

export async function syncComputerSessionRuntimeState(
  runtime: Runtime,
  sessionId: string,
  state: ComputerSessionRuntimeState,
): Promise<void> {
  if (!state.configured) return
  const [row] = await runtime.db
    .select({
      orgId: computerSessions.orgId,
      handoffState: computerSessions.handoffState,
      userReclaimLock: computerSessions.userReclaimLock,
    })
    .from(computerSessions)
    .where(eq(computerSessions.id, sessionId))
    .limit(1)
  if (!row) return

  const handoffState = state.handoffState ?? row.handoffState as ComputerHandoffState
  const status = handoffState === 'revoked'
    ? 'revoked'
    : handoffState === 'paused'
      ? 'paused'
      : 'active'
  const consumedToken = state.localRunnerConnected === true
  await runtime.db.update(computerSessions).set({
    handoffState,
    status,
    userReclaimLock: state.userReclaimLock,
    localRunnerTokenHash: consumedToken ? null : undefined,
    localRunnerTokenExpiresAt: consumedToken ? null : undefined,
    permissions: state.permissions ?? undefined,
    capabilities: state.capabilities ?? undefined,
    deviceInfo: state.deviceInfo ?? undefined,
    lastActiveAt: new Date(),
  }).where(eq(computerSessions.id, sessionId))

  if (state.userReclaimLock && !row.userReclaimLock) {
    await runtime.db.insert(computerSessionAudit).values({
      sessionId,
      orgId: row.orgId,
      actor: 'user',
      event: 'session.local_paused',
      authority: 'none',
      detail: state.localRunnerDisconnectReason ? { reason: state.localRunnerDisconnectReason } : undefined,
    })
  }
}

export async function mintComputerSessionUrls(
  runtime: Runtime,
  sessionId: string,
): Promise<{ localRunnerUrl?: string; localRunnerCommand?: string; localRunnerToken?: string } | null> {
  const client = getComputerControlClient(runtime.config)
  if (!client) return null
  const localRunnerToken = `${LOCAL_COMPUTER_RUNNER_TOKEN_PREFIX}${generateSecureToken(32)}`
  const localRunnerTokenHash = await hashString(localRunnerToken)
  const localRunnerTokenExpiresAt = new Date(Date.now() + LOCAL_RUNNER_TOKEN_TTL_MS)
  await client.setTokens(sessionId, {
    localRunnerTokenHash,
    localRunnerTokenExpiresAt: localRunnerTokenExpiresAt.toISOString(),
  })
  await runtime.db.update(computerSessions).set({
    localRunnerTokenHash,
    localRunnerTokenExpiresAt,
    lastActiveAt: new Date(),
  }).where(eq(computerSessions.id, sessionId))
  const localRunnerUrl = publicLocalRunnerUrl(runtime.config.publicUrl, sessionId, localRunnerToken)
  return {
    localRunnerToken,
    localRunnerUrl,
    localRunnerCommand: localRunnerCommand(localRunnerUrl),
  }
}

export async function applyComputerHandoff(
  runtime: Runtime,
  sessionId: string,
  event: 'to_user' | 'to_agent' | 'pause',
  detail?: Record<string, unknown>,
): Promise<{ handoffState: ComputerHandoffState; userReclaimLock?: boolean; requiresLocalConfirmation?: boolean }> {
  const client = getComputerControlClient(runtime.config)
  if (!client) throw new ComputerControlUnavailableError('Computer control worker is not configured')
  const result = await client.handoff(sessionId, event, detail)
  if (result.status === 409 && result.body?.requiresLocalConfirmation) {
    const handoffState = (result.body.handoffState as ComputerHandoffState) || 'paused'
    const [row] = await runtime.db.select({ orgId: computerSessions.orgId }).from(computerSessions).where(eq(computerSessions.id, sessionId)).limit(1)
    await runtime.db.update(computerSessions).set({
      handoffState,
      status: 'paused',
      userReclaimLock: true,
      lastActiveAt: new Date(),
    }).where(eq(computerSessions.id, sessionId))
    if (row) {
      await runtime.db.insert(computerSessionAudit).values({
        sessionId,
        orgId: row.orgId,
        actor: 'system',
        event: 'handoff.local_confirmation_required',
        authority: 'none',
      })
    }
    return {
      handoffState,
      userReclaimLock: true,
      requiresLocalConfirmation: true,
    }
  }
  if (result.status !== 200 || !result.body) throw new Error(result.body?.error || `Handoff failed (${result.status})`)
  const handoffState = result.body.handoffState as ComputerHandoffState
  const userReclaimLock = result.body.userReclaimLock === true
  const [row] = await runtime.db.select({ orgId: computerSessions.orgId }).from(computerSessions).where(eq(computerSessions.id, sessionId)).limit(1)
  await runtime.db.update(computerSessions).set({
    handoffState,
    status: handoffState === 'paused' ? 'paused' : handoffState === 'revoked' ? 'revoked' : 'active',
    userReclaimLock,
    lastActiveAt: new Date(),
  }).where(eq(computerSessions.id, sessionId))
  if (row) {
    const audit = result.body.audit as { event?: string; authority?: string; detail?: Record<string, unknown> } | undefined
    await runtime.db.insert(computerSessionAudit).values({
      sessionId,
      orgId: row.orgId,
      actor: 'system',
      event: audit?.event || `handoff.${event}`,
      authority: audit?.authority,
      detail: audit?.detail,
    })
  }
  return {
    handoffState,
    userReclaimLock,
    requiresLocalConfirmation: result.body.requiresLocalConfirmation === true,
  }
}

export async function endComputerSession(runtime: Runtime, sessionId: string): Promise<{ released: boolean }> {
  const client = getComputerControlClient(runtime.config)
  if (!client) throw new ComputerControlUnavailableError('Computer control worker is not configured')
  const result = await client.revoke(sessionId)
  if (result.status !== 200 && result.status !== 410 && result.status !== 404) {
    throw new Error(result.body?.error || `Revoke failed (${result.status})`)
  }
  const [row] = await runtime.db.select({ orgId: computerSessions.orgId }).from(computerSessions).where(eq(computerSessions.id, sessionId)).limit(1)
  await runtime.db.update(computerSessions).set({
    status: 'revoked',
    handoffState: 'revoked',
    releasedAt: new Date(),
  }).where(eq(computerSessions.id, sessionId))
  if (row) {
    await runtime.db.insert(computerSessionAudit).values({
      sessionId,
      orgId: row.orgId,
      actor: 'system',
      event: 'session.revoked',
      authority: 'none',
    })
  }
  return { released: true }
}

export function computerRecoveryMessage(state: ComputerSessionRuntimeState): string {
  return recoveryMessage({ state })
}

export function computerRecoveryMessageWithCompanion(
  state: ComputerSessionRuntimeState,
  signedInCompanion?: SignedInComputerCompanion,
): string {
  return recoveryMessage({ state, signedInCompanion })
}
