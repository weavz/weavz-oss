/**
 * Sandbox Client — client for Cloudflare Sandbox Worker.
 *
 * The sandbox worker is a separate CF Worker that hosts Cloudflare Containers
 * for code execution. Hosted Cloudflare uses a service binding when available;
 * Node/self-hosted and cross-account deployments can use the URL fallback.
 */

import { hashString } from '../../crypto'
import { normalizeExternalIdSegment } from '../../storage/persistence'
export {
  ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS,
  ADVANCED_CODE_MAX_TIMEOUT_SECONDS,
  ADVANCED_CODE_MIN_TIMEOUT_SECONDS,
  advancedCodeSettingsFromWorkspaceSettings,
  isPersistenceSettingsIntegration,
  normalizeAdvancedCodeSettings,
  normalizePersistenceSettings,
  normalizeWorkspaceIntegrationSettings,
  persistenceScopeLabel,
  persistenceSettingsFromWorkspaceSettings,
  persistentStorageMountLabel,
  type AdvancedCodeSandboxPersistence,
  type AdvancedCodeSettings,
  type PersistenceSettings,
  type PersistenceScope,
  type PersistentStorageMountScope,
  type WorkspaceIntegrationSettings,
} from '../../workspace-integration-settings'
import {
  normalizeAdvancedCodeSettings,
  persistentStorageMountLabel,
  type AdvancedCodeSettings,
  type PersistentStorageMountScope,
} from '../../workspace-integration-settings'

export async function buildAdvancedCodeSandboxId(
  workspaceId: string,
  endUserId: string | undefined,
  persistSandbox: boolean,
  storageMountPrefix?: string,
): Promise<string> {
  const workspaceHash = (await hashString(workspaceId)).slice(0, 16)
  if (persistSandbox) {
    const storageSuffix = storageMountPrefix ? `-s-${(await hashString(storageMountPrefix)).slice(0, 8)}` : ''
    if (endUserId) {
      const endUserHash = (await hashString(endUserId)).slice(0, 16)
      return `weavz-adv-${workspaceHash}-u-${endUserHash}${storageSuffix}`
    }
    return `weavz-adv-${workspaceHash}${storageSuffix}`
  }

  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return `weavz-adv-${workspaceHash}-${runId}`
}

export interface AdvancedCodeExecutionPlanInput {
  settings?: unknown
  orgId?: string
  workspaceId?: string
  endUserId?: string
}

export interface AdvancedCodeExecutionPlan {
  sandboxId: string
  persistSandbox: boolean
  storagePath?: string
  mountStorageScope: string
}

export async function buildAdvancedCodeExecutionPlan(
  input: AdvancedCodeExecutionPlanInput,
): Promise<AdvancedCodeExecutionPlan> {
  const settings = normalizeAdvancedCodeSettings(input.settings)
  const persistSandbox = settings.sandboxPersistence === 'persistent'
  const mountStorageScope = settings.storageMountScope
  const mountStorageScopeLabel = persistentStorageMountLabel(mountStorageScope)
  const storageExternalId = settings.storageExternalId

  let storagePath: string | undefined
  if (mountStorageScope !== 'none') {
    if (!input.orgId) throw new Error('orgId is required when mounting persistent storage')
    if (!input.workspaceId) throw new Error(`workspaceId is required when Persistent Storage Mount is "${mountStorageScopeLabel}"`)
  }
  if (mountStorageScope === 'end_user') {
    if (!input.endUserId) throw new Error(`endUserId is required when Persistent Storage Mount is "${mountStorageScopeLabel}"`)
    storagePath = `storage/${input.orgId}/user/${input.workspaceId}/${input.endUserId}/`
  } else if (mountStorageScope === 'workspace') {
    storagePath = `storage/${input.orgId}/workspace/${input.workspaceId}/`
  } else if (mountStorageScope === 'external') {
    if (!storageExternalId) throw new Error(`Storage Namespace Key is required when Persistent Storage Mount is "${mountStorageScopeLabel}"`)
    const safeId = normalizeExternalIdSegment(storageExternalId)
    storagePath = `storage/${input.orgId}/ext/${input.workspaceId}/${safeId}/`
  } else if (mountStorageScope !== 'none') {
    throw new Error(`Unsupported Persistent Storage Mount: ${mountStorageScope}`)
  }

  const sandboxWorkspaceId = input.workspaceId || 'default'
  return {
    sandboxId: await buildAdvancedCodeSandboxId(sandboxWorkspaceId, input.endUserId, persistSandbox, storagePath),
    persistSandbox,
    storagePath,
    mountStorageScope,
  }
}

// ── Execute JS (writeFile + exec with bridge runtime + marker protocol) ──

export interface SandboxExecuteRequest {
  lease?: SandboxExecutionLease
  sandboxId: string
  code: string
  bridgeRuntime: string
  callbackUrl: string
  /** Passed to the sandbox worker out-of-band so generated code does not contain the bearer value. */
  callbackToken: string
  timeout: number
  headers?: HeadersInit
}

export interface SandboxExecuteResponse {
  lease?: SandboxLeaseProof
  output: unknown
  logs: string[]
  actionsExecuted: Array<{
    integration: string
    action: string
    duration: number
    success: boolean
    error?: string
  }>
  durationMs: number
  timings?: {
    materializeMs?: number
    writeFileMs?: number
    execMs?: number
    parseMs?: number
    totalMs?: number
  }
  errorKind?: 'user' | 'no_marker' | 'worker'
  error: string | null
}

// ── Code interpreter (JS/Python/TS via runCode()) ────────────────────

export interface SandboxRunCodeRequest {
  lease?: SandboxExecutionLease
  sandboxId: string
  code: string
  language: 'python' | 'javascript' | 'typescript'
  context: Record<string, unknown>
  timeout: number
  storageMount?: SandboxStorageMount
  headers?: HeadersInit
}

export interface SandboxRunCodeResponse {
  lease?: SandboxLeaseProof
  output: unknown
  results: Array<{ text?: string; json?: unknown; data?: unknown }>
  logs: string[]
  durationMs: number
  error: string | null
}

/** Trusted executor hook; integrations have no database or billing authority. */
export interface SandboxExecutionLease { id: string; sandboxId: string; reservedAt: number; expiresAt: number; persistent: boolean }
export interface SandboxLeaseProof { id: string; expiresAt: number; stoppedAt?: number }
export interface SandboxLeaseOptions { sandboxId: string; persistent: boolean; stop?: (lease: SandboxExecutionLease) => Promise<void | SandboxLeaseProof> }
export class SandboxStorageUnavailableError extends Error {
  constructor() {
    super('Persistent storage is temporarily unavailable. Retry later or set the storage mount to None. Existing files are preserved.')
  }
}
export type SandboxUsageMeter = <T>(timeoutMs: number, execute: (boundedTimeoutMs: number, lease?: SandboxExecutionLease) => Promise<{ value: T; completed: boolean; durationMs?: number; lease?: SandboxLeaseProof }>, options?: SandboxLeaseOptions) => Promise<T>

// ── Shell command execution (via exec()) ─────────────────────────────

export interface SandboxExecRequest {
  lease?: SandboxExecutionLease
  sandboxId: string
  command: string
  timeout: number
  storageMount?: SandboxStorageMount
  headers?: HeadersInit
}

export interface SandboxExecResponse {
  lease?: SandboxLeaseProof
  success: boolean
  stdout: string
  stderr: string
  exitCode: number
  durationMs: number
}

// ── Client interface ─────────────────────────────────────────────────

export interface SandboxClient {
  assertStorageAvailable?(headers?: HeadersInit): Promise<void>
  executeCode(request: SandboxExecuteRequest): Promise<SandboxExecuteResponse>
  runCode(request: SandboxRunCodeRequest): Promise<SandboxRunCodeResponse>
  execCommand(request: SandboxExecRequest): Promise<SandboxExecResponse>
  warmSandbox(sandboxId: string, headers?: HeadersInit): Promise<void>
  destroySandbox(sandboxId: string, headers?: HeadersInit): Promise<void | SandboxLeaseProof>
}

export interface SandboxStorageMount {
  prefix: string
  expiresAt?: number
  signature?: string
}

const SANDBOX_STORAGE_HTTP_GRACE_MS = 120_000

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function normalizeStorageMountPrefix(prefix: string): string {
  const normalized = prefix.replace(/^\/+/, '').replace(/\/+$/, '')
  const segments = normalized.split('/')
  if (
    normalized.length === 0 ||
    normalized.length > 512 ||
    !normalized.startsWith('storage/') ||
    segments.some(segment => segment === '' || segment === '.' || segment === '..' || segment.includes('\\'))
  ) {
    throw new Error('Invalid sandbox storage mount prefix')
  }

  const scope = segments[2]
  const validShape =
    (scope === 'workspace' && segments.length === 4) ||
    (scope === 'user' && segments.length === 5) ||
    (scope === 'ext' && segments.length === 5)

  if (!validShape) throw new Error('Invalid sandbox storage mount prefix')
  return `${normalized}/`
}

async function signStorageMount(
  secret: string,
  sandboxId: string,
  prefix: string,
  expiresAt: number
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const payload = `${sandboxId}\n${prefix}\n${expiresAt}`
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToBase64Url(new Uint8Array(mac))
}

/**
 * Create a sandbox client from an explicit URL or Cloudflare service binding.
 * Returns null when the sandbox worker is not configured.
 */
export function createSandboxClient(
  workerUrl: string | undefined,
  secret: string | undefined,
  workerBinding?: { fetch: (request: Request) => Promise<Response> },
  internalBaseUrl = 'https://weavz-sandbox.internal',
): SandboxClient | null {
  if (!secret || (!workerBinding && !workerUrl)) return null

  const authSecret = secret
  const baseUrl = workerUrl?.replace(/\/$/, '')
  const serviceBindingBaseUrl = internalBaseUrl.replace(/\/$/, '')

  async function withSignedStorageMount<T extends { sandboxId: string; storageMount?: SandboxStorageMount }>(
    request: T
  ): Promise<T> {
    if (!request.storageMount?.prefix) return request
    const prefix = normalizeStorageMountPrefix(request.storageMount.prefix)
    const expiresAt = Math.floor(Date.now() / 1000) + 300
    return {
      ...request,
      storageMount: {
        prefix,
        expiresAt,
        signature: await signStorageMount(authSecret, request.sandboxId, prefix, expiresAt),
      },
    }
  }

  async function authedFetch(path: string, init: RequestInit): Promise<Response> {
    const requestInit = {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authSecret}`,
        ...(init.headers || {}),
      },
    }
    if (workerBinding) {
      const request = new Request(`${baseUrl || serviceBindingBaseUrl}${path}`, requestInit)
      return workerBinding.fetch(request)
    }
    return fetch(`${baseUrl}${path}`, requestInit)
  }

  return {
    async assertStorageAvailable(headers?: HeadersInit): Promise<void> {
      try {
        const response = await authedFetch('/api/storage/capabilities', {
          method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) throw new SandboxStorageUnavailableError()
        const body: unknown = await response.json()
        if (!body || typeof body !== 'object' || (body as { enabled?: unknown }).enabled !== true) throw new SandboxStorageUnavailableError()
      } catch { throw new SandboxStorageUnavailableError() }
    },
    async executeCode(request: SandboxExecuteRequest): Promise<SandboxExecuteResponse> {
      const { headers, ...body } = request
      const response = await authedFetch('/api/execute', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(request.timeout + 5000),
      })

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as SandboxExecuteResponse | null
        if (body?.error) return { ...body, actionsExecuted: body.actionsExecuted || [] }
        const text = await response.text().catch(() => 'Unknown error')
        throw new Error(`Sandbox execution failed (${response.status}): ${text}`)
      }

      return (await response.json()) as SandboxExecuteResponse
    },

    async runCode(request: SandboxRunCodeRequest): Promise<SandboxRunCodeResponse> {
      const signedRequest = await withSignedStorageMount(request)
      const { headers, ...body } = signedRequest
      const response = await authedFetch('/api/run-code', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(request.timeout + SANDBOX_STORAGE_HTTP_GRACE_MS),
      })

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as SandboxRunCodeResponse | null
        if (body?.error) return body
        const text = await response.text().catch(() => 'Unknown error')
        throw new Error(`Sandbox run-code failed (${response.status}): ${text}`)
      }

      return (await response.json()) as SandboxRunCodeResponse
    },

    async execCommand(request: SandboxExecRequest): Promise<SandboxExecResponse> {
      const signedRequest = await withSignedStorageMount(request)
      const { headers, ...body } = signedRequest
      const response = await authedFetch('/api/exec', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(request.timeout + SANDBOX_STORAGE_HTTP_GRACE_MS),
      })

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as SandboxExecResponse | null
        if (body) return body
        const text = await response.text().catch(() => 'Unknown error')
        throw new Error(`Sandbox exec failed (${response.status}): ${text}`)
      }

      return (await response.json()) as SandboxExecResponse
    },

    async warmSandbox(sandboxId: string, headers?: HeadersInit): Promise<void> {
      const response = await authedFetch(`/api/sandbox/${encodeURIComponent(sandboxId)}/warm`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15_000),
      })

      if (!response.ok) {
        const text = await response.text().catch(() => 'Unknown error')
        throw new Error(`Failed to warm sandbox (${response.status}): ${text}`)
      }
    },

    async destroySandbox(sandboxId: string, headers?: HeadersInit): Promise<void | SandboxLeaseProof> {
      const response = await authedFetch(`/api/sandbox/${encodeURIComponent(sandboxId)}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(10_000),
      })

      if (!response.ok) {
        const text = await response.text().catch(() => 'Unknown error')
        throw new Error(`Failed to destroy sandbox (${response.status}): ${text}`)
      }
      const body = await response.json() as { destroyed?: boolean; lease?: SandboxLeaseProof }
      // Local/self-hosted adapters have no persistent provider container. CF's
      // new worker issues destroyed:true only after its native stop succeeds.
      // Accounting refunds separately require the exact lease-ID stop proof.
      if (body.destroyed !== true || (body.lease && !Number.isSafeInteger(body.lease.stoppedAt))) throw new Error('Sandbox stop was not confirmed')
      return body.lease
    },
  }
}
