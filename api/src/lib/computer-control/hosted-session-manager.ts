import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { computerSessions, endUsers, workspaceIntegrations, workspaces, type ComputerSession, type Database } from '@weavz/core/db'
import { checkStorageQuota, isBillingEnforced, refundSandboxSecondsInTransaction, reserveSandboxSecondsInTransaction, SandboxQuotaExceededError, withSandboxUsageLock } from '@weavz/core/billing'
import { generateSecureToken, hashString } from '@weavz/core/crypto'
import type { Runtime } from '@weavz/core/providers'

export interface HostedScope { orgId: string; workspaceId: string; workspaceIntegrationId: string; endUserId: string }
export type HostedManifest = { version: 1; files: Array<{ path: string; base64: string }> }
type Reservation = { usageRecordId: string; periodStart: string; seconds: number; reservedAt: number; settledAt?: number; consumedSeconds?: number }
type Metadata = { backend: 'cloud'; reservation: Reservation; checkpointKey?: string; checkpointRevision?: number; lastSavedAt?: string; persistenceError?: string; restoredFrom?: { sessionId: string; key: string }; frameGrants?: Array<{ origin: string; expiresAt: number }> }
const liveStatuses = ['pending', 'active', 'paused'] as const
const MAX_BYTES = 8 * 1024 * 1024
const MAX_FILE_BYTES = 1024 * 1024
const MAX_FILES = 256
function completeScope(scope: HostedScope) { return ['orgId', 'workspaceId', 'workspaceIntegrationId', 'endUserId'].every(key => typeof scope[key as keyof HostedScope] === 'string' && scope[key as keyof HostedScope].length > 0) }

export class HostedComputerError extends Error {
  constructor(message: string, public code = 'HOSTED_COMPUTER_UNAVAILABLE', public status: 400 | 403 | 404 | 409 | 429 | 503 = 503) { super(message) }
}

function metadata(row: ComputerSession): Metadata {
  const value = row.metadata as Metadata | null
  if (value?.backend !== 'cloud' || !value.reservation) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
  return value
}
function scopeWhere(scope: HostedScope) {
  return and(eq(computerSessions.orgId, scope.orgId), eq(computerSessions.workspaceId, scope.workspaceId), eq(computerSessions.workspaceIntegrationId, scope.workspaceIntegrationId), eq(computerSessions.endUserId, scope.endUserId))
}
async function withOrgLock<T>(runtime: Runtime, orgId: string, action: (db: Database) => Promise<T>): Promise<T> {
  return withSandboxUsageLock(runtime.db, orgId, action)
}

/** All four identities are mandatory. No workspace-wide or alias-wide fallback. */
export async function assertHostedComputerAccess(runtime: Runtime, id: string, scope: HostedScope): Promise<ComputerSession> {
  if (!completeScope(scope)) throw new HostedComputerError('A workspace, integration alias, and end user are required', 'COMPUTER_SCOPE_REQUIRED', 403)
  const [row] = await runtime.db.select().from(computerSessions).where(and(eq(computerSessions.id, id), scopeWhere(scope))).limit(1)
  if (!row) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
  metadata(row)
  return row
}

async function validateScope(runtime: Runtime, scope: HostedScope) {
  if (!completeScope(scope)) throw new HostedComputerError('A workspace, integration alias, and end user are required', 'COMPUTER_SCOPE_REQUIRED', 403)
  const [workspace] = await runtime.db.select({ id: workspaces.id }).from(workspaces).where(and(eq(workspaces.id, scope.workspaceId), eq(workspaces.orgId, scope.orgId))).limit(1)
  const [integration] = await runtime.db.select({ id: workspaceIntegrations.id }).from(workspaceIntegrations).where(and(eq(workspaceIntegrations.id, scope.workspaceIntegrationId), eq(workspaceIntegrations.workspaceId, scope.workspaceId), eq(workspaceIntegrations.integrationName, 'computer-control'))).limit(1)
  const [user] = await runtime.db.select({ id: endUsers.id }).from(endUsers).where(and(eq(endUsers.id, scope.endUserId), eq(endUsers.workspaceId, scope.workspaceId), eq(endUsers.orgId, scope.orgId))).limit(1)
  if (!workspace || !integration || !user) throw new HostedComputerError('Hosted computer scope not found', 'COMPUTER_SCOPE_NOT_FOUND', 404)
}

function requireHostedWorker(runtime: Runtime) {
  const { config } = runtime
  if (!config.computerControlWorkerSecret || (!config.computerControlWorkerBinding && !config.computerControlWorkerUrl)) throw new HostedComputerError('Hosted computer is not configured')
}

export async function hostedWorkerRequest(runtime: Runtime, id: string, operation: string, value?: unknown): Promise<Record<string, any>> {
  const { config } = runtime
  requireHostedWorker(runtime)
  const base = config.computerControlWorkerUrl?.replace(/\/$/, '') ?? 'https://computer-control.internal'
  const request = new Request(`${base}/hosted-sessions/${encodeURIComponent(id)}/control/${operation}`, {
    method: value === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${config.computerControlWorkerSecret}`, 'content-type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value),
    signal: AbortSignal.timeout(operation === 'configure' ? 90_000 : 35_000),
    redirect: 'manual',
  })
  const response = await (config.computerControlWorkerBinding ? config.computerControlWorkerBinding.fetch(request) : fetch(request))
  if (response.status >= 300 && response.status < 400) throw new HostedComputerError('Hosted computer redirects are not allowed', 'HOSTED_COMPUTER_REDIRECT', 503)
  const result = await response.json() as Record<string, any>
  if (!response.ok) throw new HostedComputerError(typeof result.error === 'string' ? result.error : 'Hosted computer request failed', typeof result.code === 'string' ? result.code : 'HOSTED_COMPUTER_UNAVAILABLE', [400, 403, 404, 409, 429].includes(response.status) ? response.status as 400 | 403 | 404 | 409 | 429 : 503)
  return result
}

/** A manifest represents ordinary files under /workspace, never host paths or symlinks. */
export function validateHostedManifest(value: unknown): HostedManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HostedComputerError('Invalid workspace checkpoint', 'INVALID_CHECKPOINT', 400)
  const manifest = value as Record<string, unknown>
  if (Object.keys(manifest).some(key => !['version', 'files'].includes(key)) || manifest.version !== 1 || !Array.isArray(manifest.files) || manifest.files.length > MAX_FILES) throw new HostedComputerError('Invalid workspace checkpoint', 'INVALID_CHECKPOINT', 400)
  const paths = new Set<string>(); let total = 0
  const files = manifest.files.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HostedComputerError('Invalid checkpoint file', 'INVALID_CHECKPOINT', 400)
    const file = value as Record<string, unknown>; const path = file.path; const base64 = file.base64
    if (Object.keys(file).some(key => !['path', 'base64'].includes(key)) || typeof path !== 'string' || path.length < 1 || path.length > 1024 || /[\\\x00-\x1f\x7f]/.test(path) || path.startsWith('/') || path.includes(':') || path.split('/').some(part => !part || part === '.' || part === '..' || ['.ssh', '.aws', '.gnupg'].includes(part)) || paths.has(path)) throw new HostedComputerError('Checkpoint paths must be unique relative workspace file paths', 'INVALID_CHECKPOINT_PATH', 400)
    if (typeof base64 !== 'string' || base64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new HostedComputerError('Invalid checkpoint file encoding', 'INVALID_CHECKPOINT', 400)
    const decoded = atob(base64)
    if (btoa(decoded) !== base64 || decoded.length > MAX_FILE_BYTES || (total += decoded.length) > MAX_BYTES) throw new HostedComputerError('Workspace checkpoint exceeds its file limits', 'CHECKPOINT_LIMIT', 400)
    paths.add(path)
    return { path, base64 }
  })
  // A file cannot also be the parent directory of another file.
  for (const path of paths) for (const parent of path.split('/').slice(0, -1).map((_, i) => path.split('/').slice(0, i + 1).join('/'))) if (paths.has(parent)) throw new HostedComputerError('Conflicting checkpoint paths', 'INVALID_CHECKPOINT_PATH', 400)
  return { version: 1, files }
}

function checkpointPrefix(scope: HostedScope, sessionId: string) {
  return `storage/${scope.orgId}/user/${scope.workspaceId}/${scope.endUserId}/computer/${scope.workspaceIntegrationId}/${sessionId}/checkpoints/`
}
async function restoreCheckpoint(runtime: Runtime, scope: HostedScope, row: ComputerSession): Promise<HostedManifest | undefined> {
  const prior = metadata(row).restoredFrom
  if (!prior) return undefined
  const key = prior.key
  const prefix = checkpointPrefix(scope, prior.sessionId)
  if (!key.startsWith(prefix) || !/^[a-f0-9]{64}\.json$/.test(key.slice(prefix.length))) throw new HostedComputerError('Workspace checkpoint scope is invalid', 'INVALID_CHECKPOINT', 409)
  const data = await runtime.storage.get(key)
  if (!data) throw new HostedComputerError('Saved workspace files are unavailable; try again before starting', 'CHECKPOINT_UNAVAILABLE', 503)
  if (data.byteLength > 12 * 1024 * 1024) throw new HostedComputerError('Saved workspace exceeds its limits', 'CHECKPOINT_LIMIT', 400)
  const content = new TextDecoder().decode(data)
  if (`${prefix}${await hashString(content)}.json` !== key) throw new HostedComputerError('Workspace checkpoint integrity check failed', 'INVALID_CHECKPOINT', 409)
  return validateHostedManifest(JSON.parse(content))
}

export async function settleHostedComputerSession(runtime: Runtime, id: string, stoppedAt: number, persistenceError?: string, proof?: { neverStarted: boolean }) {
  const [found] = await runtime.db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
  if (!found) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
  metadata(found)
  return withOrgLock(runtime, found.orgId, async db => {
    const [row] = await db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
    const meta = metadata(row); const reservation = meta.reservation
    if (reservation.settledAt) return { settled: true, consumedSeconds: reservation.consumedSeconds }
    if (!Number.isSafeInteger(stoppedAt) || stoppedAt < reservation.reservedAt || stoppedAt > Date.now() + 5_000) throw new HostedComputerError('Invalid confirmed stop time', 'INVALID_STOP_TIME', 400)
    const consumedSeconds = proof?.neverStarted ? 0 : Math.min(reservation.seconds, Math.max(0, Math.ceil((stoppedAt - reservation.reservedAt) / 1000)))
    await refundSandboxSecondsInTransaction(db, row.orgId, reservation, consumedSeconds)
    const settled = { ...meta, reservation: { ...reservation, settledAt: Date.now(), consumedSeconds }, ...(persistenceError ? { persistenceError: 'Latest workspace changes could not be saved. The last successful checkpoint is retained.' } : {}) }
    await db.update(computerSessions).set({ status: 'revoked', handoffState: 'revoked', releasedAt: new Date(stoppedAt), metadata: settled }).where(eq(computerSessions.id, id))
    return { settled: true, consumedSeconds }
  })
}

export async function saveHostedComputerCheckpoint(runtime: Runtime, id: string, value: unknown, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new HostedComputerError('A monotonic checkpoint revision is required', 'INVALID_CHECKPOINT_REVISION', 400)
  const manifest = validateHostedManifest(value)
  const [found] = await runtime.db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
  if (!found) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
  metadata(found)
  if (!found.workspaceIntegrationId || !found.endUserId) throw new HostedComputerError('Checkpoint scope is incomplete', 'COMPUTER_SCOPE_REQUIRED', 403)
  const scope: HostedScope = { orgId: found.orgId, workspaceId: found.workspaceId, workspaceIntegrationId: found.workspaceIntegrationId, endUserId: found.endUserId }
  let oldKey: string | undefined
  const result = await withOrgLock(runtime, found.orgId, async db => {
    const [row] = await db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
    const meta = metadata(row)
    if (meta.reservation.settledAt) return { saved: false, reason: 'session_stopped' }
    if (revision < (meta.checkpointRevision ?? 0)) return { saved: true, duplicate: true, lastSavedAt: meta.lastSavedAt }
    const content = JSON.stringify(manifest)
    const key = `${checkpointPrefix(scope, id)}${await hashString(content)}.json`
    if (revision === meta.checkpointRevision) {
      if (key !== meta.checkpointKey) throw new HostedComputerError('Checkpoint revision has conflicting contents', 'CHECKPOINT_REVISION_CONFLICT', 409)
      return { saved: true, duplicate: true, lastSavedAt: meta.lastSavedAt }
    }
    oldKey = meta.checkpointKey
    const current = await runtime.storage.listWithSizes(`storage/${scope.orgId}/`)
    const nextBytes = current.filter(file => file.key !== key && file.key !== oldKey).reduce((sum, file) => sum + file.size, 0) + new TextEncoder().encode(content).byteLength
    const quota = await checkStorageQuota(db, runtime.cache, scope.orgId, Math.max(0, nextBytes - 1), undefined, { billingEnabled: isBillingEnforced(runtime.config) })
    if (!quota.allowed) throw new HostedComputerError('Workspace files exceed the organization storage allowance', 'STORAGE_QUOTA_EXCEEDED', 429)
    await runtime.storage.put(key, content, 'application/json')
    const lastSavedAt = new Date().toISOString()
    const next = { ...meta, checkpointKey: key, checkpointRevision: revision, lastSavedAt }; delete next.persistenceError
    await db.update(computerSessions).set({ metadata: next }).where(eq(computerSessions.id, id))
    return { saved: true, lastSavedAt }
  })
  if (result.saved && oldKey) {
    // Cleanup after the pointer commits. Recheck under the lock so a later
    // checkpoint that returned to identical content cannot lose its object.
    await withOrgLock(runtime, found.orgId, async db => {
      const [row] = await db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
      if (metadata(row).checkpointKey !== oldKey && oldKey!.startsWith(checkpointPrefix(scope, id))) await runtime.storage.delete(oldKey!)
    }).catch(() => undefined)
  }
  return result
}

async function reserveSession(runtime: Runtime, scope: HostedScope, duration: number, allowPartialDuration = false) {
  return withOrgLock(runtime, scope.orgId, async db => {
    const rows = await db.select().from(computerSessions).where(and(eq(computerSessions.orgId, scope.orgId), inArray(computerSessions.status, [...liveStatuses])))
    const hosted = rows.filter(row => (row.metadata as Metadata | null)?.backend === 'cloud')
    const existing = hosted.find(row => row.workspaceId === scope.workspaceId && row.workspaceIntegrationId === scope.workspaceIntegrationId && row.endUserId === scope.endUserId)
    if (existing) return { row: existing, created: false }
    if (hosted.length >= 2) throw new HostedComputerError('Stop a hosted computer before starting another; the organization limit is two', 'COMPUTER_CONCURRENCY_LIMIT', 429)
    // Freeze the committed restore generation under the same lock as final
    // checkpoints/settlement and admission. A pre-admission read could miss the
    // prior computer's final save during a concurrent stop/start.
    const [prior] = await db.select().from(computerSessions).where(and(scopeWhere(scope), sql`${computerSessions.metadata}->>'backend' = 'cloud'`, sql`${computerSessions.metadata}->>'checkpointKey' is not null`)).orderBy(desc(computerSessions.createdAt)).limit(1)
    const priorMetadata = prior ? metadata(prior) : null
    let reservation
    try { reservation = (await reserveSandboxSecondsInTransaction(db, runtime.cache, scope.orgId, duration, { billingEnabled: isBillingEnforced(runtime.config), allowPartial: allowPartialDuration })).reservation } catch (error) {
      if (error instanceof SandboxQuotaExceededError) throw new HostedComputerError('Not enough prepaid sandbox time for this session; choose a shorter duration or add capacity', 'SANDBOX_QUOTA_EXCEEDED', 429)
      throw error
    }
    const [row] = await db.insert(computerSessions).values({ ...scope, status: 'pending', platform: 'linux', targetScope: 'desktop', expiresAt: new Date(reservation.reservedAt + reservation.seconds * 1000), metadata: { backend: 'cloud', reservation, ...(priorMetadata?.checkpointKey ? { restoredFrom: { sessionId: prior.id, key: priorMetadata.checkpointKey }, lastSavedAt: priorMetadata.lastSavedAt } : {}) } }).returning()
    return { row, created: true }
  })
}

async function stopConfirmed(runtime: Runtime, row: ComputerSession) {
  const state = await hostedWorkerRequest(runtime, row.id, 'stop', {})
  if (typeof state.stoppedAt === 'number') await settleHostedComputerSession(runtime, row.id, state.stoppedAt, state.persistenceError, { neverStarted: state.configured === false })
  else throw new HostedComputerError('Computer stop has not been confirmed; its reservation is retained', 'COMPUTER_STOP_UNCONFIRMED', 503)
  return state
}

function configurePayload(runtime: Runtime, row: ComputerSession, scope: HostedScope, restore?: HostedManifest) {
  return { sessionId: row.id, ...scope, expiresAt: row.expiresAt!.getTime(), idleSeconds: 180, callbackUrl: `${runtime.config.publicUrl.replace(/\/$/, '')}/api/internal/computer-sessions/${row.id}/events`, ...(restore ? { restore } : {}) }
}

async function reconcileHostedSessions(runtime: Runtime, orgId: string) {
  const rows = await runtime.db.select().from(computerSessions).where(and(eq(computerSessions.orgId, orgId), inArray(computerSessions.status, [...liveStatuses])))
  await Promise.all(rows.filter(row => (row.metadata as Metadata | null)?.backend === 'cloud').map(async row => {
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      await stopConfirmed(runtime, row)
      return
    }
    const state = await hostedWorkerRequest(runtime, row.id, 'state').catch(() => null)
    if (typeof state?.stoppedAt === 'number') await settleHostedComputerSession(runtime, row.id, state.stoppedAt, state.persistenceError, { neverStarted: state.configured === false })
  }))
}

function publicHostedState(state: Record<string, any>) {
  const fields = ['sessionId', 'workspaceId', 'status', 'handoffState', 'authorityEpoch', 'controllerExpiresAt', 'expiresAt', 'idleExpiresAt', 'stoppedAt']
  return { ...Object.fromEntries(fields.filter(key => ['string', 'number'].includes(typeof state[key])).map(key => [key, state[key]])), backend: 'cloud', platform: 'linux', workspaceLimits: { bytes: MAX_BYTES, files: MAX_FILES, fileBytes: MAX_FILE_BYTES } }
}

export function canonicalHostedFrameOrigin(runtime: Runtime, value: string): string {
  let url: URL
  try { url = new URL(value) } catch { throw new HostedComputerError('frameOrigin must be an exact HTTPS origin', 'INVALID_FRAME_ORIGIN', 400) }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const developmentHttp = new URL(runtime.config.publicUrl).protocol === 'http:' && url.protocol === 'http:' && local
  const safeHost = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(url.hostname) || /^\[[0-9a-f:]+\]$/i.test(url.hostname)
  if (value.trim() !== value || !safeHost || (url.protocol !== 'https:' && !developmentHttp) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.origin === 'null') throw new HostedComputerError('frameOrigin must be an exact HTTPS origin; local HTTP is available only in development', 'INVALID_FRAME_ORIGIN', 400)
  return url.origin
}

async function registerFrameGrant(runtime: Runtime, id: string, scope: HostedScope, origin: string, expiresAt: number) {
  await withOrgLock(runtime, scope.orgId, async db => {
    const [row] = await db.select().from(computerSessions).where(and(eq(computerSessions.id, id), scopeWhere(scope))).limit(1)
    if (!row) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
    const meta = metadata(row)
    if (meta.reservation.settledAt || !row.expiresAt || row.expiresAt.getTime() <= Date.now()) throw new HostedComputerError('Hosted computer session has expired', 'COMPUTER_SESSION_STOPPED', 409)
    const grants = (meta.frameGrants ?? []).filter(grant => grant.expiresAt > Date.now())
    const existing = grants.find(grant => grant.origin === origin)
    if (existing) existing.expiresAt = Math.max(existing.expiresAt, expiresAt)
    else {
      if (grants.length >= 8) throw new HostedComputerError('Too many embedding origins for this session', 'COMPUTER_FRAME_LIMIT', 429)
      grants.push({ origin, expiresAt })
    }
    await db.update(computerSessions).set({ metadata: { ...meta, frameGrants: grants } }).where(eq(computerSessions.id, id))
  })
}

export async function hostedComputerFramePolicy(runtime: Runtime, id: string): Promise<{ origins: string[]; directive: string }> {
  const [row] = await runtime.db.select().from(computerSessions).where(eq(computerSessions.id, id)).limit(1)
  if (!row || !row.workspaceIntegrationId || !row.endUserId || !row.expiresAt || row.expiresAt.getTime() <= Date.now() || !liveStatuses.includes(row.status as typeof liveStatuses[number])) throw new HostedComputerError('Hosted computer session not found', 'COMPUTER_SESSION_NOT_FOUND', 404)
  const meta = metadata(row)
  const configured = [runtime.config.publicUrl, runtime.config.dashboardUrl].filter(Boolean).map(value => new URL(value!).origin)
  const granted = (meta.frameGrants ?? []).filter(grant => Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > Date.now() && grant.expiresAt <= row.expiresAt!.getTime()).flatMap(grant => {
    try { return [canonicalHostedFrameOrigin(runtime, grant.origin)] } catch { return [] }
  })
  const origins = [...new Set([...configured, ...granted])]
  return { origins, directive: `frame-ancestors 'self' ${origins.join(' ')}` }
}

export async function mintHostedComputerAccess(runtime: Runtime, id: string, options: { scope: HostedScope; role: 'watch' | 'control'; origin: string; actorId: string; ttlSeconds?: number; frameOrigin?: string }): Promise<{ sessionId: string; role: 'watch' | 'control'; viewerUrl: string; expiresAt: string; frameOrigin?: string }> {
  const row = await assertHostedComputerAccess(runtime, id, options.scope)
  if (!liveStatuses.includes(row.status as typeof liveStatuses[number]) || !row.expiresAt || row.expiresAt.getTime() <= Date.now()) throw new HostedComputerError('Hosted computer session has expired', 'COMPUTER_SESSION_STOPPED', 409)
  const origin = new URL(options.origin)
  if (origin.origin !== options.origin || !['http:', 'https:'].includes(origin.protocol) || !options.actorId || !['watch', 'control'].includes(options.role)) throw new HostedComputerError('Invalid access capability', 'INVALID_COMPUTER_ACCESS', 400)
  const ttl = options.ttlSeconds ?? 300
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 300) throw new HostedComputerError('Access lifetime must be between 1 and 300 seconds', 'INVALID_COMPUTER_ACCESS', 400)
  const expiresAt = Math.min(row.expiresAt.getTime(), Date.now() + ttl * 1000)
  const frameOrigin = options.frameOrigin === undefined ? undefined : canonicalHostedFrameOrigin(runtime, options.frameOrigin)
  const token = `${options.role === 'watch' ? 'hcw_' : 'hcc_'}${generateSecureToken(32)}`
  await hostedWorkerRequest(runtime, id, 'ticket', { id: crypto.randomUUID(), hash: await hashString(token), role: options.role, origin: options.origin, actorId: options.actorId, expiresAt })
  if (frameOrigin) await registerFrameGrant(runtime, id, options.scope, frameOrigin, expiresAt)
  return { sessionId: id, role: options.role, viewerUrl: `${runtime.config.publicUrl.replace(/\/$/, '')}/api/v1/computer-sessions/${id}/viewer#token=${encodeURIComponent(token)}`, expiresAt: new Date(expiresAt).toISOString(), ...(frameOrigin ? { frameOrigin } : {}) }
}

export async function executeHostedComputerAction(runtime: Runtime, scope: HostedScope, actionName: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  requireHostedWorker(runtime)
  await validateScope(runtime, scope)
  let row: ComputerSession
  if (actionName === 'start_session') {
    const duration = input.durationSeconds ?? 600
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > 1800) throw new HostedComputerError('Session duration must be between 1 and 1800 seconds', 'INVALID_SESSION_DURATION', 400)
    // Reconcile stopped/expired sessions across the organization so a delayed
    // callback cannot permanently occupy either prepaid admission slot.
    await reconcileHostedSessions(runtime, scope.orgId)
    const reservation = await reserveSession(runtime, scope, duration, input.durationSeconds === undefined); row = reservation.row
    let restore: HostedManifest | undefined
    if (reservation.created || row.status === 'pending') {
      try { restore = await restoreCheckpoint(runtime, scope, row) } catch (error) {
        await stopConfirmed(runtime, row).catch(() => undefined)
        throw error
      }
    }
    if (reservation.created) {
      try {
        await hostedWorkerRequest(runtime, row.id, 'configure', configurePayload(runtime, row, scope, restore))
        await runtime.db.update(computerSessions).set({ status: 'active' }).where(and(eq(computerSessions.id, row.id), eq(computerSessions.status, 'pending')))
      } catch (error) {
        // A timeout does not prove that provisioning failed. Keep prepaid time
        // until the worker confirms termination; its callback retries settlement.
        await stopConfirmed(runtime, row).catch(() => undefined)
        throw error
      }
    } else if (row.status === 'pending') {
      // Recover a successful configure whose API request or response was lost.
      let state = await hostedWorkerRequest(runtime, row.id, 'state').catch(() => null)
      // Configure is idempotent for the exact session/scope/expiry. Retrying
      // recovers a process that died after reserving but before provisioning.
      if (!state) state = await hostedWorkerRequest(runtime, row.id, 'configure', configurePayload(runtime, row, scope, restore)).catch(() => null)
      if (state && typeof state.stoppedAt === 'number') {
        await settleHostedComputerSession(runtime, row.id, state.stoppedAt, state.persistenceError, { neverStarted: state.configured === false })
        throw new HostedComputerError('The previous computer stopped; start a new session', 'COMPUTER_SESSION_STOPPED', 409)
      }
      if (!state || !['active', 'paused'].includes(state.status)) throw new HostedComputerError('This computer is still starting; retry start_session to reconnect', 'COMPUTER_STARTING', 409)
      await runtime.db.update(computerSessions).set({ status: state.status }).where(and(eq(computerSessions.id, row.id), eq(computerSessions.status, 'pending')))
    }
  } else {
    if (input.sessionId !== undefined && typeof input.sessionId !== 'string') throw new HostedComputerError('sessionId must be a string', 'COMPUTER_SESSION_REQUIRED', 400)
    if (typeof input.sessionId === 'string') row = await assertHostedComputerAccess(runtime, input.sessionId, scope)
    else {
      const [current] = await runtime.db.select().from(computerSessions).where(and(scopeWhere(scope), inArray(computerSessions.status, [...liveStatuses]), sql`${computerSessions.metadata}->>'backend' = 'cloud'`)).limit(1)
      if (!current) throw new HostedComputerError('No hosted computer is running for this integration alias and end user; start a session first', 'COMPUTER_SESSION_NOT_FOUND', 404)
      row = current
    }
  }
  if (actionName === 'end_session') {
    const state = await stopConfirmed(runtime, row)
    const current = metadata(await assertHostedComputerAccess(runtime, row.id, scope))
    return { ...publicHostedState(state), sessionId: row.id, stopped: true, filesPersist: true, browserSessionPersists: false, lastSavedAt: current.lastSavedAt ?? null, persistenceError: current.persistenceError ?? state.persistenceError ?? null }
  }
  if (actionName === 'session_status') {
    const state = await hostedWorkerRequest(runtime, row.id, 'state')
    if (typeof state.stoppedAt === 'number') await settleHostedComputerSession(runtime, row.id, state.stoppedAt, state.persistenceError, { neverStarted: state.configured === false })
    const current = await assertHostedComputerAccess(runtime, row.id, scope); const meta = metadata(current)
    return { ...publicHostedState(state), filesPersist: true, browserSessionPersists: false, lastSavedAt: meta.lastSavedAt ?? null, persistenceError: meta.persistenceError ?? state.persistenceError ?? null }
  }
  if (['start_session', 'show_live_view', 'request_human'].includes(actionName)) {
    if (actionName === 'request_human') await hostedWorkerRequest(runtime, row.id, 'pause', {})
    const access = await mintHostedComputerAccess(runtime, row.id, { scope, role: 'watch', origin: new URL(runtime.config.publicUrl).origin, actorId: `agent:${scope.endUserId}` })
    const current = metadata(await assertHostedComputerAccess(runtime, row.id, scope))
    const state = await hostedWorkerRequest(runtime, row.id, 'state')
    return { ...publicHostedState(state), ...access, durationSeconds: current.reservation.seconds, sessionExpiresAt: row.expiresAt?.toISOString(), filesPersist: true, browserSessionPersists: false, lastSavedAt: current.lastSavedAt ?? null, persistenceError: current.persistenceError ?? state.persistenceError ?? null, ...(actionName === 'request_human' ? { handoffState: 'paused', instruction: 'The computer is paused. Open the viewer and use your signed-in control access, or ask your application to grant human control. Return control explicitly before the agent continues.' } : {}) }
  }
  if (actionName === 'resume') return publicHostedState(await hostedWorkerRequest(runtime, row.id, 'resume', {}))
  const allowed = ['screenshot', 'click', 'move_mouse', 'drag', 'type', 'press_key', 'scroll', 'wait', 'file_list', 'file_read', 'file_write', 'shell_exec']
  if (!allowed.includes(actionName)) throw new HostedComputerError('Unsupported hosted computer action', 'INVALID_COMPUTER_ACTION', 400)
  const { sessionId: _sessionId, ...params } = input
  return hostedWorkerRequest(runtime, row.id, 'op', { op: actionName, params })
}
