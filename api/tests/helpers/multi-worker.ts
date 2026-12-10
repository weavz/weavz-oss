/**
 * Multi-Worker Test Helpers
 *
 * Utilities for testing cross-worker communication via Service Bindings.
 * Supports two modes:
 * 1. Local: Uses unstable_dev from wrangler to spawn workers in test environment
 * 2. Remote: Uses WEAVZ_TEST_BASE_URL env var to hit a deployed environment (CF dev/prod)
 */

import path from 'path'

export interface MultiWorkerTestContext {
  apiGateway: any | null
  executionWorker: any | null
  integrationWorker: any | null
  baseUrl: string
  isRemote: boolean
  orgId?: string
  workspaceId?: string
}

const DEFAULT_TEST_ORG_ID = '550e8400-e29b-41d4-a716-446655440000'
const DEFAULT_TEST_WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440001'
const TEST_ONLY_SERVICE_KEYS = new Set([
  'test-service-key-12345',
  'local-test-service-key-12345',
])

export function getTestWorkspaceId(): string {
  return process.env.WEAVZ_TEST_WORKSPACE_ID || DEFAULT_TEST_WORKSPACE_ID
}

function serviceKey(): string {
  return process.env.SK || process.env.SERVICE_KEY || 'local-test-service-key-12345'
}

function hasRealServiceKey(): boolean {
  const key = serviceKey()
  return Boolean(key && !TEST_ONLY_SERVICE_KEYS.has(key))
}

async function serviceKeyJson(
  baseUrl: string,
  path: string,
  options: RequestInit & { orgId?: string } = {}
) {
  const { orgId, headers, ...requestOptions } = options
  const response = await fetch(`${baseUrl}${path}`, {
    ...requestOptions,
    headers: {
      'X-Service-Key': serviceKey(),
      ...(orgId ? { 'X-Org-ID': orgId } : {}),
      'Content-Type': 'application/json',
      ...headers,
    },
  })
  const text = await response.text()
  let data: any = {}
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { raw: text }
    }
  }
  if (!response.ok) {
    throw new Error(`Request ${path} failed with ${response.status}: ${text}`)
  }
  return data
}

/**
 * Check if running against a remote deployment.
 * Prefer WEAVZ_TEST_BASE_URL because Vite/Vitest may inject "/" as BASE_URL.
 */
function configuredBaseUrl(): string | undefined {
  return process.env.WEAVZ_TEST_BASE_URL || process.env.BASE_URL
}

export function isRemoteMode(): boolean {
  const url = configuredBaseUrl()
  return !!url && (url.startsWith('http://') || url.startsWith('https://'))
}

/**
 * Start all 3 workers with Service Bindings configured (local mode)
 * or connect to a remote deployment (remote mode via WEAVZ_TEST_BASE_URL env var).
 *
 * Local workers are started in reverse dependency order:
 * 1. Integration Worker (no dependencies)
 * 2. Execution Worker (depends on Integration)
 * 3. API Gateway (depends on Execution)
 *
 * @returns MultiWorkerTestContext with worker instances and base URL
 */
export async function setupMultiWorkerTest(): Promise<MultiWorkerTestContext> {
  // Remote mode: connect to deployed environment (must be valid http URL)
  if (isRemoteMode()) {
    const baseUrl = configuredBaseUrl()!.replace(/\/$/, '')
    console.log(`Using remote deployment at ${baseUrl}`)

    // Verify the remote deployment is reachable
    try {
      const health = await fetch(`${baseUrl}/health`)
      if (!health.ok) {
        throw new Error(`Health check failed: ${health.status}`)
      }
      console.log(`Remote deployment healthy`)
    } catch (err) {
      throw new Error(`Cannot reach remote deployment at ${baseUrl}: ${err}`)
    }

    let orgId: string | undefined
    let workspaceId: string | undefined

    if (hasRealServiceKey()) {
      const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const orgData = await serviceKeyJson(baseUrl, '/api/v1/orgs', {
        method: 'POST',
        body: JSON.stringify({
          name: `Multi Worker Smoke ${runId}`,
          slug: `mw-smoke-${runId}`.toLowerCase().slice(0, 50),
        }),
      })
      orgId = orgData.org.id

      const workspaceData = await serviceKeyJson(baseUrl, '/api/v1/workspaces', {
        method: 'POST',
        orgId,
        body: JSON.stringify({
          name: 'Multi Worker Smoke Workspace',
          slug: `mw-${runId}`.toLowerCase().slice(0, 50),
        }),
      })
      workspaceId = workspaceData.workspace.id

      process.env.WEAVZ_TEST_ORG_ID = orgId
      process.env.WEAVZ_TEST_WORKSPACE_ID = workspaceId
    }

    return {
      apiGateway: null,
      executionWorker: null,
      integrationWorker: null,
      baseUrl,
      isRemote: true,
      orgId,
      workspaceId,
    }
  }

  // Local mode: start wrangler workers
  const { unstable_dev } = await import('wrangler')
  const workersDir = path.resolve(__dirname, '../../../workers')

  // Start Integration Worker first (no dependencies)
  console.log('Starting Integration Worker...')
  const integrationWorker = await unstable_dev(
    path.join(workersDir, 'integration/src/index.ts'),
    {
      config: path.join(workersDir, 'integration/wrangler.toml'),
      experimental: { disableExperimentalWarning: true },
      local: true,
      ip: '127.0.0.1',
      vars: {
        SERVICE_KEY: process.env.SERVICE_KEY || 'local-test-service-key-12345',
      },
    }
  )

  // Start Execution Worker (depends on Integration)
  // Use test config (no shard bindings — unstable_dev can't start shard workers)
  console.log('Starting Execution Worker...')
  const executionWorker = await unstable_dev(
    path.join(workersDir, 'execution/src/index.ts'),
    {
      config: path.join(workersDir, 'execution/wrangler.test.toml'),
      experimental: { disableExperimentalWarning: true },
      local: true,
      ip: '127.0.0.1',
      vars: {
        SERVICE_KEY: process.env.SERVICE_KEY || 'local-test-service-key-12345',
        ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || '12345678901234567890123456789012',
      },
    }
  )

  // Start API Gateway (depends on Execution)
  console.log('Starting API Gateway...')
  const apiGateway = await unstable_dev(
    path.join(workersDir, 'api-gateway/src/index.ts'),
    {
      config: path.join(workersDir, 'api-gateway/wrangler.toml'),
      experimental: { disableExperimentalWarning: true },
      local: true,
      ip: '127.0.0.1',
      vars: {
        SERVICE_KEY: process.env.SERVICE_KEY || 'local-test-service-key-12345',
        ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || '12345678901234567890123456789012',
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'local-dev-secret-change-in-prod',
      },
    }
  )

  const port = await apiGateway.port
  const baseUrl = `http://127.0.0.1:${port}`

  console.log(`Multi-worker test environment ready at ${baseUrl}`)

  return {
    apiGateway,
    executionWorker,
    integrationWorker,
    baseUrl,
    isRemote: false,
  }
}

/**
 * Stop all workers and clean up resources (no-op in remote mode)
 */
export async function teardownMultiWorkerTest(
  ctx: MultiWorkerTestContext
): Promise<void> {
  if (ctx.isRemote) {
    if (ctx.workspaceId && ctx.orgId && hasRealServiceKey()) {
      try {
        await serviceKeyJson(ctx.baseUrl, `/api/v1/workspaces/${ctx.workspaceId}`, {
          method: 'DELETE',
          orgId: ctx.orgId,
        })
      } catch (error) {
        console.warn(`Failed to clean up remote workspace ${ctx.workspaceId}:`, error)
      }
    }
    console.log('Remote mode — nothing to tear down')
    return
  }
  console.log('Stopping workers...')
  await Promise.all([
    ctx.apiGateway?.stop(),
    ctx.executionWorker?.stop(),
    ctx.integrationWorker?.stop(),
  ])
  console.log('Workers stopped')
}

/**
 * Make authenticated request to API Gateway
 * Uses service key auth (no DB lookup required)
 */
export async function makeAuthRequest(
  baseUrl: string,
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const testOrgId = process.env.WEAVZ_TEST_ORG_ID || DEFAULT_TEST_ORG_ID

  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'X-Service-Key': serviceKey(),
      'X-Org-ID': testOrgId,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })
}

/**
 * Helper to check if response is successful and parse JSON
 */
export async function expectSuccessResponse(response: Response) {
  if (!response.ok) {
    const text = await response.text()
    throw new Error(
      `Expected successful response, got ${response.status}: ${text}`
    )
  }
  return response.json()
}

/**
 * Helper to check if response is error and parse JSON
 */
export async function expectErrorResponse(
  response: Response,
  expectedStatus: number
) {
  if (response.status !== expectedStatus) {
    const text = await response.text()
    throw new Error(
      `Expected status ${expectedStatus}, got ${response.status}: ${text}`
    )
  }
  return response.json()
}
