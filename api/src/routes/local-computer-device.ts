import { Hono } from 'hono'
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import type { Auth } from '@weavz/core/auth'
import {
  computerDeviceCodes,
  computerDevices,
  computerSessions,
  endUsers,
  type ComputerDevice,
} from '@weavz/core/db'
import { generateSecureToken, hashString } from '@weavz/core/crypto'
import type { Runtime } from '@weavz/core/providers'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, isUniqueViolation } from './_helpers'
import { listMcpConnectorWorkspaceChoices } from '../lib/mcp/connector-profile'
import {
  localComputerDeviceConsentHtml,
  localComputerDeviceEntryHtml,
  localComputerDeviceErrorHtml,
  localComputerDeviceResultHtml,
  localComputerWorkspaceSelectHtml,
  type ComputerWorkspaceChoice,
} from '../lib/computer-control/device-pages'
import {
  mintComputerSessionUrls,
  readComputerSessionRuntimeState,
} from '../lib/computer-control/session-manager'

const route = new Hono<AppBindings>()

const DEVICE_CODE_PREFIX = 'wvlcd_'
const DEVICE_ACCESS_TOKEN_PREFIX = 'lca_'
const DEVICE_REFRESH_TOKEN_PREFIX = 'lcr_'
const DEVICE_CODE_EXPIRES_IN_SECONDS = 10 * 60
const DEVICE_POLL_INTERVAL_SECONDS = 3
const DEVICE_ACCESS_EXPIRES_IN_SECONDS = 30 * 60
const DEVICE_REFRESH_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 180
const DEVICE_USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const DEVICE_USER_CODE_PART_LENGTH = 10

type LocalComputerDeviceBody = {
  deviceName?: unknown
  platform?: unknown
  deviceKey?: unknown
  deviceInfo?: unknown
  device_code?: unknown
  refresh_token?: unknown
  refreshToken?: unknown
  waitSeconds?: unknown
}

type ConsentTokenPayload = {
  kind: 'local_computer_device'
  sid: string
  uid: string
  rowId: string
  returnUrl: string
  exp: number
}

function jsonNoStore(c: AppContext): void {
  c.header('Cache-Control', 'no-store')
  c.header('Pragma', 'no-cache')
}

function publicRequestUrl(publicUrl: string, requestUrl: string): URL {
  const inbound = new URL(requestUrl)
  return new URL(`${inbound.pathname}${inbound.search}`, publicUrl)
}

function dashboardLoginUrl(runtime: Runtime, callbackUrl: string): string {
  const dashboardUrl = runtime.config.dashboardUrl || runtime.config.publicUrl
  const loginUrl = new URL('/login', dashboardUrl)
  loginUrl.searchParams.set('callbackURL', callbackUrl)
  return loginUrl.toString()
}

function localComputerAuthorizeUrl(publicUrl: string, userCode?: string): string {
  const url = new URL('/local-computer/device/authorize', publicUrl)
  if (userCode) url.searchParams.set('user_code', userCode)
  return url.toString()
}

function normalizeDeviceName(value: unknown): string {
  if (typeof value !== 'string') return 'Mac'
  const trimmed = value.replace(/\s+/g, ' ').trim()
  return trimmed.slice(0, 80) || 'Mac'
}

function normalizePlatform(value: unknown): 'macos' {
  return value === 'macos' ? 'macos' : 'macos'
}

function safeJsonObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const output: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
    if (!/^[a-zA-Z0-9_.:-]{1,48}$/.test(key)) continue
    if (typeof raw === 'string') output[key] = raw.slice(0, 256)
    else if (typeof raw === 'number' || typeof raw === 'boolean' || raw === null) output[key] = raw
  }
  return Object.keys(output).length ? output : undefined
}

function randomHexToken(prefix: string, bytes = 32): string {
  const raw = new Uint8Array(bytes)
  crypto.getRandomValues(raw)
  return `${prefix}${Array.from(raw).map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

function generateDeviceCode(): string {
  return `${DEVICE_CODE_PREFIX}${generateSecureToken(32)}`
}

function generateDeviceAccessToken(): string {
  return randomHexToken(DEVICE_ACCESS_TOKEN_PREFIX, 32)
}

function generateDeviceRefreshToken(): string {
  return randomHexToken(DEVICE_REFRESH_TOKEN_PREFIX, 32)
}

function generateUserCodePart(length: number): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map(byte => DEVICE_USER_CODE_ALPHABET[byte % DEVICE_USER_CODE_ALPHABET.length])
    .join('')
}

function generateUserCode(): string {
  const part = generateUserCodePart(DEVICE_USER_CODE_PART_LENGTH)
  return `WVZ-MAC-${part.slice(0, 5)}-${part.slice(5)}`
}

function normalizeUserCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (compact.length === 6 + DEVICE_USER_CODE_PART_LENGTH && compact.startsWith('WVZMAC')) {
    const part = compact.slice(6)
    return `WVZ-MAC-${part.slice(0, 5)}-${part.slice(5)}`
  }
  return null
}

function userAccountLabel(user: { email?: string | null; name?: string | null; id?: string | null }): string {
  return user.email || user.name || user.id || 'your Weavz account'
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = `${value.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (value.length % 4)) % 4)}`
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function hmacSha256(secret: string, value: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return base64UrlEncode(new Uint8Array(signature))
}

function constantTimeEqual(a: string, b: string): boolean {
  const maxLength = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < maxLength; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  }
  return diff === 0
}

function consentSecret(runtime: Runtime): string {
  return runtime.config.betterAuthSecret || runtime.config.encryptionKey || 'weavz-local-computer-device-consent'
}

async function signConsentToken(runtime: Runtime, payload: ConsentTokenPayload): Promise<string> {
  const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))
  const signature = await hmacSha256(consentSecret(runtime), encodedPayload)
  return `${encodedPayload}.${signature}`
}

async function verifyConsentToken(
  runtime: Runtime,
  token: unknown,
  expected: Omit<ConsentTokenPayload, 'exp'>,
): Promise<boolean> {
  if (typeof token !== 'string') return false
  const [payloadPart, signaturePart] = token.split('.')
  if (!payloadPart || !signaturePart) return false
  const expectedSignature = await hmacSha256(consentSecret(runtime), payloadPart)
  if (!constantTimeEqual(signaturePart, expectedSignature)) return false
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as Partial<ConsentTokenPayload>
    return payload.kind === expected.kind
      && payload.sid === expected.sid
      && payload.uid === expected.uid
      && payload.rowId === expected.rowId
      && payload.returnUrl === expected.returnUrl
      && typeof payload.exp === 'number'
      && payload.exp > Date.now()
  } catch {
    return false
  }
}

function safeAuthorizeReturnUrl(publicUrl: string, value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const candidate = new URL(value, publicUrl)
    if (candidate.origin !== new URL(publicUrl).origin) return null
    if (candidate.pathname !== '/local-computer/device/authorize') return null
    return candidate.toString()
  } catch {
    return null
  }
}

async function findWorkspaceChoice(
  runtime: Runtime,
  authUserId: string,
  workspaceId: string,
): Promise<ComputerWorkspaceChoice | null> {
  const choices = await listMcpConnectorWorkspaceChoices(runtime.db, authUserId)
  return choices.find((choice) => choice.workspaceId === workspaceId) || null
}

async function ensureDashboardEndUser(
  runtime: Runtime,
  input: {
    orgId: string
    workspaceId: string
    authUserId: string
    email?: string | null
    name?: string | null
  },
): Promise<string> {
  const [existing] = await runtime.db.select({ id: endUsers.id })
    .from(endUsers)
    .where(and(
      eq(endUsers.orgId, input.orgId),
      eq(endUsers.workspaceId, input.workspaceId),
      eq(endUsers.authUserId, input.authUserId),
    ))
    .limit(1)
  if (existing) return existing.id

  const [created] = await runtime.db.insert(endUsers).values({
    orgId: input.orgId,
    workspaceId: input.workspaceId,
    authUserId: input.authUserId,
    displayName: input.name || input.email || 'Weavz user',
    email: input.email || undefined,
    metadata: { source: 'local_computer_control' },
  }).onConflictDoUpdate({
    target: [endUsers.orgId, endUsers.workspaceId, endUsers.authUserId],
    set: {
      displayName: input.name || input.email || 'Weavz user',
      email: input.email || undefined,
      updatedAt: new Date(),
    },
  }).returning({ id: endUsers.id })
  if (!created) throw new Error('Failed to create local computer end user')
  return created.id
}

async function issueDeviceTokens(runtime: Runtime, device: Pick<ComputerDevice, 'id'>) {
  const accessToken = generateDeviceAccessToken()
  const refreshToken = generateDeviceRefreshToken()
  const now = new Date()
  const accessTokenExpiresAt = new Date(now.getTime() + DEVICE_ACCESS_EXPIRES_IN_SECONDS * 1000)
  const refreshTokenExpiresAt = new Date(now.getTime() + DEVICE_REFRESH_EXPIRES_IN_SECONDS * 1000)
  await runtime.db.update(computerDevices).set({
    accessTokenHash: await hashString(accessToken),
    accessTokenExpiresAt,
    refreshTokenHash: await hashString(refreshToken),
    refreshTokenExpiresAt,
    status: 'active',
    revokedAt: null,
    lastSeenAt: now,
    updatedAt: now,
  }).where(eq(computerDevices.id, device.id))
  return {
    accessToken,
    refreshToken,
    expiresIn: DEVICE_ACCESS_EXPIRES_IN_SECONDS,
    refreshExpiresIn: DEVICE_REFRESH_EXPIRES_IN_SECONDS,
  }
}

async function revokeDevice(runtime: Runtime, deviceId: string): Promise<void> {
  await runtime.db.update(computerDevices).set({
    status: 'revoked',
    accessTokenHash: null,
    accessTokenExpiresAt: null,
    refreshTokenHash: null,
    refreshTokenExpiresAt: null,
    revokedAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(computerDevices.id, deviceId))
}

async function validateDeviceWorkspaceAccess(runtime: Runtime, device: ComputerDevice): Promise<boolean> {
  const choice = await findWorkspaceChoice(runtime, device.authUserId, device.workspaceId)
  return !!choice && choice.orgId === device.orgId
}

async function revokeIfDeviceWorkspaceAccessLost(runtime: Runtime, device: ComputerDevice): Promise<boolean> {
  if (await validateDeviceWorkspaceAccess(runtime, device)) return false
  await revokeDevice(runtime, device.id)
  return true
}

async function loadDeviceByAccessToken(runtime: Runtime, token: string): Promise<ComputerDevice | null> {
  if (!token.startsWith(DEVICE_ACCESS_TOKEN_PREFIX)) return null
  const [device] = await runtime.db.select().from(computerDevices)
    .where(and(
      eq(computerDevices.accessTokenHash, await hashString(token)),
      eq(computerDevices.status, 'active'),
      isNull(computerDevices.revokedAt),
      gt(computerDevices.accessTokenExpiresAt, new Date()),
    ))
    .limit(1)
  return device || null
}

async function loadDeviceByRefreshToken(runtime: Runtime, token: string): Promise<ComputerDevice | null> {
  if (!token.startsWith(DEVICE_REFRESH_TOKEN_PREFIX)) return null
  const [device] = await runtime.db.select().from(computerDevices)
    .where(and(
      eq(computerDevices.refreshTokenHash, await hashString(token)),
      eq(computerDevices.status, 'active'),
      isNull(computerDevices.revokedAt),
      gt(computerDevices.refreshTokenExpiresAt, new Date()),
    ))
    .limit(1)
  return device || null
}

function bearerToken(c: AppContext): string | null {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) return null
  return header.slice('Bearer '.length).trim() || null
}

async function requireDeviceAccess(c: AppContext): Promise<ComputerDevice | Response> {
  const runtime = c.get('runtime')
  const token = bearerToken(c)
  if (!token) return errorResponse(c, 401, 'Device access token required', 'DEVICE_AUTH_REQUIRED')
  const device = await loadDeviceByAccessToken(runtime, token)
  if (!device) return errorResponse(c, 401, 'Device access token is invalid or expired', 'DEVICE_AUTH_INVALID')
  if (await revokeIfDeviceWorkspaceAccessLost(runtime, device)) {
    return errorResponse(c, 403, 'Device is no longer authorized for this workspace', 'DEVICE_WORKSPACE_ACCESS_REVOKED')
  }
  await runtime.db.update(computerDevices).set({
    lastSeenAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(computerDevices.id, device.id))
  return device
}

function deviceTokenResponse(params: {
  device: ComputerDevice
  accessToken: string
  refreshToken: string
  expiresIn: number
  refreshExpiresIn: number
}) {
  return {
    access_token: params.accessToken,
    refresh_token: params.refreshToken,
    token_type: 'Bearer',
    expires_in: params.expiresIn,
    refresh_expires_in: params.refreshExpiresIn,
    device: {
      id: params.device.id,
      name: params.device.name,
      platform: params.device.platform,
    },
    workspace: {
      id: params.device.workspaceId,
    },
    endUserId: params.device.endUserId,
  }
}

async function findPendingSessionForDevice(runtime: Runtime, device: ComputerDevice): Promise<{ sessionId: string; localRunnerUrl: string } | null> {
  const rows = await runtime.db.select({
    id: computerSessions.id,
  }).from(computerSessions)
    .where(and(
      eq(computerSessions.orgId, device.orgId),
      eq(computerSessions.workspaceId, device.workspaceId),
      eq(computerSessions.endUserId, device.endUserId),
      inArray(computerSessions.status, ['active', 'pending', 'paused']),
    ))
    .orderBy(desc(computerSessions.lastActiveAt))
    .limit(5)

  for (const row of rows) {
    const state = await readComputerSessionRuntimeState(runtime, row.id)
    if (state.connectionState === 'connected' || state.connectionState === 'revoked' || state.connectionState === 'unavailable') continue
    const urls = await mintComputerSessionUrls(runtime, row.id)
    if (urls?.localRunnerUrl) return { sessionId: row.id, localRunnerUrl: urls.localRunnerUrl }
  }
  return null
}

async function readBody(c: AppContext): Promise<LocalComputerDeviceBody> {
  return await c.req.json().catch(() => ({})) as LocalComputerDeviceBody
}

route.post('/local-computer/device/code', async (c: AppContext) => {
  jsonNoStore(c)
  const runtime = c.get('runtime')
  const body = await readBody(c)
  const platform = normalizePlatform(body.platform)
  const deviceName = normalizeDeviceName(body.deviceName)
  const deviceInfo = safeJsonObject(body.deviceInfo)
  const deviceKeyHash = typeof body.deviceKey === 'string' && body.deviceKey.trim()
    ? await hashString(body.deviceKey.trim())
    : undefined

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const deviceCode = generateDeviceCode()
    const userCode = generateUserCode()
    const expiresAt = new Date(Date.now() + DEVICE_CODE_EXPIRES_IN_SECONDS * 1000)
    try {
      await runtime.db.insert(computerDeviceCodes).values({
        deviceCodeHash: await hashString(deviceCode),
        userCodeHash: await hashString(userCode),
        platform,
        deviceName,
        deviceKeyHash,
        deviceInfo,
        intervalSeconds: DEVICE_POLL_INTERVAL_SECONDS,
        status: 'pending',
        expiresAt,
      })
      const verificationUri = localComputerAuthorizeUrl(runtime.config.publicUrl)
      const verificationUriComplete = localComputerAuthorizeUrl(runtime.config.publicUrl, userCode)
      return c.json({
        device_code: deviceCode,
        user_code: userCode,
        verification_uri: verificationUri,
        verification_uri_complete: verificationUriComplete,
        expires_in: DEVICE_CODE_EXPIRES_IN_SECONDS,
        interval: DEVICE_POLL_INTERVAL_SECONDS,
        dashboard_url: runtime.config.dashboardUrl || runtime.config.publicUrl,
        api_url: runtime.config.publicUrl,
      })
    } catch (error) {
      if (attempt < 4 && isUniqueViolation(error)) continue
      throw error
    }
  }
  return c.json({ error: 'server_error', error_description: 'device_code_issue_failed' }, 500)
})

route.get('/local-computer/device/authorize', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const url = publicRequestUrl(runtime.config.publicUrl, c.req.raw.url)
  const normalizedUserCode = normalizeUserCode(url.searchParams.get('user_code'))
  if (!normalizedUserCode) {
    return c.html(localComputerDeviceEntryHtml({ actionUrl: '/local-computer/device/authorize' }))
  }

  const [codeRow] = await db.select().from(computerDeviceCodes)
    .where(eq(computerDeviceCodes.userCodeHash, await hashString(normalizedUserCode)))
    .limit(1)

  if (!codeRow) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Device code not found',
      message: 'This Mac sign-in code is not valid.',
      detail: 'Check the code shown in Weavz Local Computer Control and try again.',
    }), 404)
  }
  if (codeRow.expiresAt <= new Date()) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Device code expired',
      message: 'This Mac sign-in request has expired.',
      detail: 'Start sign-in again from the Mac app.',
    }), 400)
  }
  if (codeRow.consumedAt || codeRow.status === 'approved') {
    return c.html(localComputerDeviceResultHtml({
      title: 'Mac already authorized',
      message: 'Return to Weavz Local Computer Control to continue.',
      userCode: normalizedUserCode,
    }))
  }
  if (codeRow.status === 'denied') {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Mac sign-in denied',
      message: 'This Mac sign-in request was denied.',
    }), 400)
  }

  const auth = c.get('auth') as Auth | undefined
  const session = auth ? await auth.api.getSession({ headers: c.req.raw.headers }) : null
  if (!session) {
    return c.redirect(dashboardLoginUrl(runtime, url.toString()))
  }

  let workspaceId = url.searchParams.get('workspace_id')
  const workspaceChoices = await listMcpConnectorWorkspaceChoices(db, session.user.id)
  if (workspaceId && !workspaceChoices.some(choice => choice.workspaceId === workspaceId)) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Workspace not available',
      message: 'The selected workspace is not available to your Weavz account.',
      detail: 'Choose a workspace you belong to, or ask the workspace owner to invite you.',
    }), 403)
  }
  if (!workspaceId) {
    if (workspaceChoices.length === 0) {
      return c.html(localComputerDeviceErrorHtml({
        title: 'No workspace available',
        message: 'Create or join a Weavz workspace before authorizing this Mac.',
      }), 403)
    }
    if (workspaceChoices.length === 1) {
      workspaceId = workspaceChoices[0].workspaceId
    } else {
      return c.html(localComputerWorkspaceSelectHtml({
        choices: workspaceChoices,
        continueUrl: url.toString(),
        userLabel: userAccountLabel(session.user),
      }))
    }
  }

  const selectedWorkspace = workspaceChoices.find(choice => choice.workspaceId === workspaceId)
  if (!selectedWorkspace) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Workspace not available',
      message: 'The selected workspace is not available to your Weavz account.',
    }), 403)
  }

  const returnUrl = new URL(url)
  returnUrl.searchParams.set('workspace_id', selectedWorkspace.workspaceId)
  const consentToken = await signConsentToken(runtime, {
    kind: 'local_computer_device',
    sid: session.session.id,
    uid: session.user.id,
    rowId: codeRow.id,
    returnUrl: returnUrl.toString(),
    exp: Date.now() + 10 * 60 * 1000,
  })

  return c.html(localComputerDeviceConsentHtml({
    userCode: normalizedUserCode,
    workspaceName: selectedWorkspace.workspaceName,
    deviceName: codeRow.deviceName,
    actionUrl: '/local-computer/device/authorize',
    returnUrl: returnUrl.toString(),
    consentToken,
    userLabel: userAccountLabel(session.user),
  }))
})

route.post('/local-computer/device/authorize', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const body = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
  const returnUrl = safeAuthorizeReturnUrl(runtime.config.publicUrl, body.return_url)
  if (!returnUrl) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Invalid authorization request',
      message: 'This Mac sign-in request is no longer valid.',
    }), 400)
  }

  const url = new URL(returnUrl)
  const normalizedUserCode = normalizeUserCode(url.searchParams.get('user_code'))
  const workspaceId = url.searchParams.get('workspace_id')
  if (!normalizedUserCode || !workspaceId) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Device code not found',
      message: 'This Mac sign-in request is missing its device code or workspace.',
    }), 404)
  }

  const auth = c.get('auth') as Auth | undefined
  const session = auth ? await auth.api.getSession({ headers: c.req.raw.headers }) : null
  if (!session) {
    return c.redirect(dashboardLoginUrl(runtime, returnUrl))
  }

  const [codeRow] = await runtime.db.select().from(computerDeviceCodes)
    .where(eq(computerDeviceCodes.userCodeHash, await hashString(normalizedUserCode)))
    .limit(1)
  if (!codeRow) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Device code not found',
      message: 'This Mac sign-in code is not valid.',
    }), 404)
  }
  const validConsent = await verifyConsentToken(runtime, body.consent_token, {
    kind: 'local_computer_device',
    sid: session.session.id,
    uid: session.user.id,
    rowId: codeRow.id,
    returnUrl,
  })
  if (!validConsent) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Authorization expired',
      message: 'This Mac authorization page expired or was changed.',
      detail: 'Start sign-in again from the Mac app.',
    }), 400)
  }
  if (codeRow.expiresAt <= new Date()) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Device code expired',
      message: 'This Mac sign-in request has expired.',
      detail: 'Start sign-in again from the Mac app.',
    }), 400)
  }
  if (codeRow.consumedAt || codeRow.status === 'approved') {
    return c.html(localComputerDeviceResultHtml({
      title: 'Mac already authorized',
      message: 'Return to Weavz Local Computer Control to continue.',
      userCode: normalizedUserCode,
    }))
  }
  if (codeRow.status === 'denied') {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Mac sign-in denied',
      message: 'This Mac sign-in request was denied.',
      detail: 'Start sign-in again from the Mac app if you want to authorize this device.',
    }), 400)
  }

  if (body.decision === 'deny') {
    const [denied] = await runtime.db.update(computerDeviceCodes)
      .set({ status: 'denied', authUserId: session.user.id, updatedAt: new Date() })
      .where(and(
        eq(computerDeviceCodes.id, codeRow.id),
        eq(computerDeviceCodes.status, 'pending'),
        isNull(computerDeviceCodes.consumedAt),
        gt(computerDeviceCodes.expiresAt, new Date()),
      ))
      .returning({ id: computerDeviceCodes.id })
    if (!denied) {
      return c.html(localComputerDeviceErrorHtml({
        title: 'Authorization already handled',
        message: 'This Mac sign-in request is no longer pending.',
        detail: 'Return to the Mac app and start sign-in again if needed.',
      }), 400)
    }
    return c.html(localComputerDeviceErrorHtml({
      title: 'Mac sign-in denied',
      message: 'The Mac sign-in request was denied.',
    }), 400)
  }
  if (body.decision !== 'approve') {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Authorization not completed',
      message: 'Choose approve or deny to finish this Mac sign-in request.',
    }), 400)
  }

  const selectedWorkspace = await findWorkspaceChoice(runtime, session.user.id, workspaceId)
  if (!selectedWorkspace) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Workspace not available',
      message: 'The selected workspace is not available to your Weavz account.',
    }), 403)
  }
  const endUserId = await ensureDashboardEndUser(runtime, {
    orgId: selectedWorkspace.orgId,
    workspaceId: selectedWorkspace.workspaceId,
    authUserId: session.user.id,
    email: session.user.email,
    name: session.user.name,
  })

  const [approved] = await runtime.db.update(computerDeviceCodes).set({
    status: 'approved',
    orgId: selectedWorkspace.orgId,
    workspaceId: selectedWorkspace.workspaceId,
    endUserId,
    authUserId: session.user.id,
    approvedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(computerDeviceCodes.id, codeRow.id),
    eq(computerDeviceCodes.status, 'pending'),
    isNull(computerDeviceCodes.consumedAt),
    gt(computerDeviceCodes.expiresAt, new Date()),
  )).returning({ id: computerDeviceCodes.id })
  if (!approved) {
    return c.html(localComputerDeviceErrorHtml({
      title: 'Authorization already handled',
      message: 'This Mac sign-in request is no longer pending.',
      detail: 'Return to the Mac app and start sign-in again if needed.',
    }), 400)
  }

  return c.html(localComputerDeviceResultHtml({
    title: 'Mac authorized',
    message: 'Return to Weavz Local Computer Control to continue.',
    userCode: normalizedUserCode,
  }))
})

route.post('/local-computer/device/token', async (c: AppContext) => {
  jsonNoStore(c)
  const runtime = c.get('runtime')
  const body = await readBody(c)
  const deviceCode = typeof body.device_code === 'string' ? body.device_code : ''
  if (!deviceCode.startsWith(DEVICE_CODE_PREFIX)) {
    return c.json({ error: 'invalid_grant', error_description: 'device_code_not_found' }, 400)
  }

  const [row] = await runtime.db.select().from(computerDeviceCodes)
    .where(eq(computerDeviceCodes.deviceCodeHash, await hashString(deviceCode)))
    .limit(1)
  if (!row) return c.json({ error: 'invalid_grant', error_description: 'device_code_not_found' }, 400)
  if (row.consumedAt) return c.json({ error: 'invalid_grant', error_description: 'device_code_already_consumed' }, 400)
  if (row.expiresAt <= new Date()) return c.json({ error: 'expired_token', error_description: 'device_code_expired' }, 400)
  if (row.status === 'denied') return c.json({ error: 'access_denied', error_description: 'device_code_denied' }, 400)

  const now = new Date()
  const intervalSeconds = Math.max(1, Number(row.intervalSeconds) || DEVICE_POLL_INTERVAL_SECONDS)
  if (row.lastPolledAt && now.getTime() - new Date(row.lastPolledAt).getTime() < intervalSeconds * 1000) {
    const nextInterval = intervalSeconds + 2
    await runtime.db.update(computerDeviceCodes).set({
      intervalSeconds: nextInterval,
      lastPolledAt: now,
      pollCount: sql`${computerDeviceCodes.pollCount} + 1`,
      updatedAt: now,
    }).where(eq(computerDeviceCodes.id, row.id))
    return c.json({ error: 'slow_down', error_description: 'device_code_polled_too_quickly', interval: nextInterval }, 400)
  }

  if (row.status !== 'approved') {
    await runtime.db.update(computerDeviceCodes).set({
      lastPolledAt: now,
      pollCount: sql`${computerDeviceCodes.pollCount} + 1`,
      updatedAt: now,
    }).where(eq(computerDeviceCodes.id, row.id))
    return c.json({ error: 'authorization_pending', error_description: 'device_code_pending' }, 400)
  }
  if (!row.orgId || !row.workspaceId || !row.endUserId || !row.authUserId) {
    return c.json({ error: 'invalid_grant', error_description: 'device_code_missing_approval_context' }, 400)
  }

  const [claimed] = await runtime.db.update(computerDeviceCodes).set({
    consumedAt: now,
    updatedAt: now,
  }).where(and(
    eq(computerDeviceCodes.id, row.id),
    eq(computerDeviceCodes.status, 'approved'),
    isNull(computerDeviceCodes.consumedAt),
    gt(computerDeviceCodes.expiresAt, now),
  )).returning({ id: computerDeviceCodes.id })
  if (!claimed) return c.json({ error: 'invalid_grant', error_description: 'device_code_already_consumed' }, 400)

  let device: ComputerDevice | undefined
  if (row.deviceKeyHash) {
    const [existing] = await runtime.db.select().from(computerDevices)
      .where(and(
        eq(computerDevices.orgId, row.orgId),
        eq(computerDevices.workspaceId, row.workspaceId),
        eq(computerDevices.endUserId, row.endUserId),
        eq(computerDevices.deviceKeyHash, row.deviceKeyHash),
      ))
      .limit(1)
    device = existing
  }

  if (device) {
    const [updated] = await runtime.db.update(computerDevices).set({
      name: row.deviceName,
      platform: row.platform,
      deviceInfo: row.deviceInfo ?? undefined,
      status: 'active',
      revokedAt: null,
      updatedAt: now,
    }).where(eq(computerDevices.id, device.id)).returning()
    device = updated
  } else {
    const [created] = await runtime.db.insert(computerDevices).values({
      orgId: row.orgId,
      workspaceId: row.workspaceId,
      endUserId: row.endUserId,
      authUserId: row.authUserId,
      platform: row.platform,
      name: row.deviceName,
      deviceKeyHash: row.deviceKeyHash ?? undefined,
      deviceInfo: row.deviceInfo ?? undefined,
      status: 'active',
      lastSeenAt: now,
    }).returning()
    device = created
  }
  if (!device) return c.json({ error: 'server_error', error_description: 'device_registration_failed' }, 500)
  const tokens = await issueDeviceTokens(runtime, device)
  return c.json(deviceTokenResponse({
    device,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    refreshExpiresIn: tokens.refreshExpiresIn,
  }))
})

route.post('/local-computer/device/refresh', async (c: AppContext) => {
  jsonNoStore(c)
  const runtime = c.get('runtime')
  const body = await readBody(c)
  const token = bearerToken(c) || (typeof body.refresh_token === 'string' ? body.refresh_token : '')
  const device = await loadDeviceByRefreshToken(runtime, token)
  if (!device) {
    return c.json({ error: 'invalid_grant', error_description: 'refresh_token_not_found_or_expired' }, 400)
  }
  if (await revokeIfDeviceWorkspaceAccessLost(runtime, device)) {
    return c.json({ error: 'invalid_grant', error_description: 'device_workspace_access_revoked' }, 400)
  }
  const tokens = await issueDeviceTokens(runtime, device)
  return c.json(deviceTokenResponse({
    device,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    refreshExpiresIn: tokens.refreshExpiresIn,
  }))
})

route.post('/local-computer/device/poll-session', async (c: AppContext) => {
  jsonNoStore(c)
  const runtime = c.get('runtime')
  const token = bearerToken(c)
  const loaded = await requireDeviceAccess(c)
  if (loaded instanceof Response) return loaded
  const body = await readBody(c)
  const waitSeconds = typeof body.waitSeconds === 'number' && Number.isFinite(body.waitSeconds)
    ? Math.max(0, Math.min(25, Math.floor(body.waitSeconds)))
    : 20
  const deadline = Date.now() + waitSeconds * 1000

  while (true) {
    const activeDevice = token ? await loadDeviceByAccessToken(runtime, token) : null
    if (!activeDevice) return errorResponse(c, 401, 'Device access token is invalid or expired', 'DEVICE_AUTH_INVALID')
    if (await revokeIfDeviceWorkspaceAccessLost(runtime, activeDevice)) {
      return errorResponse(c, 403, 'Device is no longer authorized for this workspace', 'DEVICE_WORKSPACE_ACCESS_REVOKED')
    }
    await runtime.db.update(computerDevices).set({
      lastSeenAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(computerDevices.id, activeDevice.id))

    const pending = await findPendingSessionForDevice(runtime, activeDevice)
    if (pending) {
      return c.json({
        status: 'connect',
        sessionId: pending.sessionId,
        localRunnerUrl: pending.localRunnerUrl,
      })
    }
    if (Date.now() >= deadline) {
      return c.json({ status: 'idle' })
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
})

route.post('/local-computer/device/revoke', async (c: AppContext) => {
  jsonNoStore(c)
  const runtime = c.get('runtime')
  const body = await readBody(c)
  const token = bearerToken(c)
    || (typeof body.refresh_token === 'string' ? body.refresh_token : '')
    || (typeof body.refreshToken === 'string' ? body.refreshToken : '')
  const device = token.startsWith(DEVICE_REFRESH_TOKEN_PREFIX)
    ? await loadDeviceByRefreshToken(runtime, token)
    : await loadDeviceByAccessToken(runtime, token)
  if (!device) return errorResponse(c, 401, 'Device token is invalid or expired', 'DEVICE_AUTH_INVALID')

  await revokeDevice(runtime, device.id)
  return c.json({ ok: true })
})

export default route
