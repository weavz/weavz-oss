import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DbtCloudAuth = {
  apiToken?: string
  accountId?: string
  baseUrl?: string
  authScheme?: 'Token' | 'Bearer'
}

type DbtCloudRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const DBT_CLOUD_BASE_URL = 'https://cloud.getdbt.com'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const
const PRIVATE_IPV4_RANGES = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeDbtBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DBT_CLOUD_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('dbt Cloud base URL must start with https://.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('dbt Cloud base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname) {
      throw new Error('dbt Cloud base URL must include only the host, with no path.')
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error('dbt Cloud base URL must use a public host, not a local host.')
    }
    if (hostname === '::1' || hostname.startsWith('[')) {
      throw new Error('dbt Cloud base URL must use a public host, not a local IPv6 address.')
    }
    if (PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('dbt Cloud base URL must use a public host, not a private or local IPv4 address.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('dbt Cloud base URL')) throw error
    throw new Error('dbt Cloud base URL must be a valid URL, for example https://cloud.getdbt.com.')
  }
}

function dbtCloudAuth(authInput: unknown): { apiToken: string; accountId: string; baseUrl: string; authScheme: 'Token' | 'Bearer' } {
  const auth = customAuthProps<DbtCloudAuth>(authInput, 'dbt Cloud authentication')
  if (typeof auth.apiToken !== 'string' || !auth.apiToken.trim()) {
    throw new Error('dbt Cloud API token is required.')
  }
  if (typeof auth.accountId !== 'string' || !auth.accountId.trim()) {
    throw new Error('dbt Cloud account ID is required.')
  }
  return {
    apiToken: auth.apiToken.trim(),
    accountId: auth.accountId.trim(),
    baseUrl: normalizeDbtBaseUrl(auth.baseUrl),
    authScheme: auth.authScheme === 'Bearer' ? 'Bearer' : 'Token',
  }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function dbtAccountUrl(auth: { baseUrl: string; accountId: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('dbt Cloud API path must not contain encoded dot, slash, or backslash characters.')
  }
  const accountPrefix = `/api/v2/accounts/${encodeURIComponent(auth.accountId)}`
  const url = new URL(`${auth.baseUrl}${accountPrefix}${normalizedPath}`)
  if (!url.pathname.startsWith(`${accountPrefix}/`)) {
    throw new Error('dbt Cloud API path escaped the account boundary.')
  }
  appendQuery(url, query)
  return url
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed
}

function parseJsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON array.`)
  }
  return parsed
}

function compact(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!hasValue(entry)) continue
    if (Array.isArray(entry) && entry.length === 0) continue
    if (isRecord(entry) && Object.keys(entry).length === 0) continue
    result[key] = entry
  }
  return result
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function encodeRelativeArtifactPath(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Artifact path is required.')
  }
  const trimmed = value.trim().replace(/^\/+/, '')
  const parts = trimmed.split('/').filter(Boolean)
  if (parts.length === 0) {
    throw new Error('Artifact path must contain at least one path segment.')
  }
  for (const part of parts) {
    if (part === '.' || part === '..' || /[\\?#\0]/.test(part)) {
      throw new Error('Artifact path must not contain dot segments, backslashes, query strings, or fragments.')
    }
  }
  return parts.map(encodeURIComponent).join('/')
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function dbtCloudRequest(authInput: unknown, path: string, options: DbtCloudRequestOptions = {}): Promise<unknown> {
  const auth = dbtCloudAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(dbtAccountUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `${auth.authScheme} ${auth.apiToken}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`dbt Cloud API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function responseData(value: unknown): unknown {
  if (isRecord(value) && 'data' in value) return value.data
  return value
}

function rowsFromResponse(value: unknown): unknown[] {
  const data = responseData(value)
  if (Array.isArray(data)) return data
  if (isRecord(data) && Array.isArray(data.results)) return data.results
  return []
}

function runId(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  const id = value.id ?? value.run_id
  return hasValue(id) ? String(id) : undefined
}

function isFinishedRun(value: unknown): boolean {
  if (!isRecord(value)) return false
  const numeric = Number(value.status)
  if ([10, 20, 30].includes(numeric)) return true
  const text = String(value.status_humanized ?? value.status ?? '').toLowerCase()
  return ['success', 'error', 'errored', 'failed', 'cancelled', 'canceled'].some(status => text.includes(status))
}

function runStatusSignature(value: unknown): string {
  const data = responseData(value)
  if (!isRecord(data)) return JSON.stringify(data)
  return JSON.stringify({
    id: data.id,
    status: data.status,
    status_humanized: data.status_humanized,
    finished_at: data.finished_at,
    completed_at: data.completed_at,
    in_progress: data.in_progress,
  })
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List dbt Cloud projects for the account.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    return dbtCloudRequest(context.auth, '/projects/', {
      query: {
        limit: clampInteger(limit, 100, 1, 1000),
        offset: clampInteger(offset, 0, 0, 100000),
      },
    })
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a dbt Cloud project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return dbtCloudRequest(context.auth, `/projects/${encodePathPart(projectId, 'Project ID')}/`)
  },
})

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List dbt Cloud environments, optionally filtered by project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false, defaultValue: '-id' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { projectId, orderBy, limit, offset } = context.propsValue as {
      projectId?: string
      orderBy?: string
      limit?: number
      offset?: number
    }
    return dbtCloudRequest(context.auth, '/environments/', {
      query: {
        project_id: projectId,
        order_by: orderBy || '-id',
        limit: clampInteger(limit, 100, 1, 1000),
        offset: clampInteger(offset, 0, 0, 100000),
      },
    })
  },
})

const getEnvironmentAction = createAction({
  name: 'get_environment',
  displayName: 'Get Environment',
  description: 'Get a dbt Cloud environment.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
  },
  async run(context) {
    const { environmentId } = context.propsValue as { environmentId: string }
    return dbtCloudRequest(context.auth, `/environments/${encodePathPart(environmentId, 'Environment ID')}/`)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List dbt Cloud jobs.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false, defaultValue: '-id' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { projectId, environmentId, orderBy, limit, offset } = context.propsValue as {
      projectId?: string
      environmentId?: string
      orderBy?: string
      limit?: number
      offset?: number
    }
    return dbtCloudRequest(context.auth, '/jobs/', {
      query: {
        project_id: projectId,
        environment_id: environmentId,
        order_by: orderBy || '-id',
        limit: clampInteger(limit, 100, 1, 1000),
        offset: clampInteger(offset, 0, 0, 100000),
      },
    })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a dbt Cloud job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { jobId } = context.propsValue as { jobId: string }
    return dbtCloudRequest(context.auth, `/jobs/${encodePathPart(jobId, 'Job ID')}/`)
  },
})

const triggerJobRunAction = createAction({
  name: 'trigger_job_run',
  displayName: 'Trigger Job Run',
  description: 'Enqueue a dbt Cloud job run.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    cause: Property.ShortText({ displayName: 'Cause', required: false, defaultValue: 'Triggered by Weavz' }),
    gitSha: Property.ShortText({ displayName: 'Git SHA', required: false }),
    gitBranch: Property.ShortText({ displayName: 'Git Branch', required: false }),
    schemaOverride: Property.ShortText({ displayName: 'Schema Override', required: false }),
    dbtVersionOverride: Property.ShortText({ displayName: 'dbt Version Override', required: false }),
    threadsOverride: Property.Number({ displayName: 'Threads Override', required: false }),
    targetNameOverride: Property.ShortText({ displayName: 'Target Name Override', required: false }),
    generateDocsOverride: Property.Checkbox({ displayName: 'Generate Docs Override', required: false }),
    timeoutSecondsOverride: Property.Number({ displayName: 'Timeout Seconds Override', required: false }),
    stepsOverride: Property.Json({
      displayName: 'Steps Override',
      description: 'Optional JSON array of dbt command strings.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      jobId: string
      cause?: string
      gitSha?: string
      gitBranch?: string
      schemaOverride?: string
      dbtVersionOverride?: string
      threadsOverride?: number
      targetNameOverride?: string
      generateDocsOverride?: boolean
      timeoutSecondsOverride?: number
      stepsOverride?: unknown
    }
    return dbtCloudRequest(context.auth, `/jobs/${encodePathPart(props.jobId, 'Job ID')}/run/`, {
      method: 'POST',
      body: compact({
        cause: props.cause || 'Triggered by Weavz',
        git_sha: props.gitSha,
        git_branch: props.gitBranch,
        schema_override: props.schemaOverride,
        dbt_version_override: props.dbtVersionOverride,
        threads_override: hasValue(props.threadsOverride) ? clampInteger(props.threadsOverride, 1, 1, 128) : undefined,
        target_name_override: props.targetNameOverride,
        generate_docs_override: props.generateDocsOverride,
        timeout_seconds_override: hasValue(props.timeoutSecondsOverride) ? clampInteger(props.timeoutSecondsOverride, 0, 0, 86400) : undefined,
        steps_override: parseJsonArray(props.stepsOverride, 'Steps Override'),
      }),
    })
  },
})

const listRunsAction = createAction({
  name: 'list_runs',
  displayName: 'List Runs',
  description: 'List dbt Cloud runs.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional numeric dbt run status code.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false, defaultValue: '-id' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { jobId, projectId, environmentId, status, orderBy, limit, offset } = context.propsValue as {
      jobId?: string
      projectId?: string
      environmentId?: string
      status?: string
      orderBy?: string
      limit?: number
      offset?: number
    }
    return dbtCloudRequest(context.auth, '/runs/', {
      query: {
        job_definition_id: jobId,
        project_id: projectId,
        environment_id: environmentId,
        status,
        order_by: orderBy || '-id',
        limit: clampInteger(limit, 100, 1, 1000),
        offset: clampInteger(offset, 0, 0, 100000),
      },
    })
  },
})

const getRunAction = createAction({
  name: 'get_run',
  displayName: 'Get Run',
  description: 'Get a dbt Cloud run.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    includeRelated: Property.Json({
      displayName: 'Include Related',
      description: 'Optional include_related array or object accepted by the dbt Cloud API.',
      required: false,
    }),
  },
  async run(context) {
    const { runId, includeRelated } = context.propsValue as { runId: string; includeRelated?: unknown }
    return dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/`, {
      query: parseJsonObject(includeRelated, 'Include Related'),
    })
  },
})

const cancelRunAction = createAction({
  name: 'cancel_run',
  displayName: 'Cancel Run',
  description: 'Cancel an in-flight dbt Cloud run.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { runId, confirmCancel } = context.propsValue as { runId: string; confirmCancel?: boolean }
    if (!confirmCancel) throw new Error('Enable "Confirm Cancel" to cancel the run.')
    return dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/cancel/`, { method: 'POST', body: {} })
  },
})

const listRunArtifactsAction = createAction({
  name: 'list_run_artifacts',
  displayName: 'List Run Artifacts',
  description: 'List artifact paths generated by a dbt Cloud run.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    step: Property.Number({ displayName: 'Step', required: false }),
  },
  async run(context) {
    const { runId, step } = context.propsValue as { runId: string; step?: number }
    return dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/artifacts/`, {
      query: { step: hasValue(step) ? clampInteger(step, 0, 0, 10000) : undefined },
    })
  },
})

const getRunArtifactAction = createAction({
  name: 'get_run_artifact',
  displayName: 'Get Run Artifact',
  description: 'Download a dbt Cloud run artifact such as manifest.json, run_results.json, or catalog.json.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    path: Property.ShortText({ displayName: 'Artifact Path', required: true, defaultValue: 'manifest.json' }),
    step: Property.Number({ displayName: 'Step', required: false }),
  },
  async run(context) {
    const { runId, path, step } = context.propsValue as { runId: string; path: string; step?: number }
    return dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/artifacts/${encodeRelativeArtifactPath(path)}`, {
      query: { step: hasValue(step) ? clampInteger(step, 0, 0, 10000) : undefined },
    })
  },
})

const getStepAction = createAction({
  name: 'get_step',
  displayName: 'Get Step',
  description: 'Get details for a dbt Cloud run step.',
  requireAuth: true,
  props: {
    stepId: Property.ShortText({ displayName: 'Step ID', required: true }),
  },
  async run(context) {
    const { stepId } = context.propsValue as { stepId: string }
    return dbtCloudRequest(context.auth, `/steps/${encodePathPart(stepId, 'Step ID')}/`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a dbt Cloud Administrative API v2 endpoint under the configured account.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({
      displayName: 'Account Path',
      description: 'Path relative to /api/v2/accounts/{accountId}, for example /jobs/ or /runs/{runId}/.',
      required: true,
      defaultValue: '/jobs/',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm DELETE',
      description: 'Required when Method is DELETE.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, query, body, confirmDelete } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmDelete?: boolean
    }
    if (method === 'DELETE' && !confirmDelete) {
      throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    }
    return dbtCloudRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const runStatusChangedTrigger = createTrigger({
  name: 'run_status_changed',
  displayName: 'Run Status Changed',
  description: 'Triggers when a dbt Cloud run status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
  },
  sampleData: {
    id: 123456,
    status: 10,
    status_humanized: 'Success',
    finished_at: '2026-06-20T12:00:00.000Z',
  },
  async onEnable(context) {
    const { runId } = context.propsValue as { runId: string }
    const run = await dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/`)
    await context.store.put(`run:${runId}`, runStatusSignature(run))
  },
  async onDisable() {},
  async run(context) {
    const { runId } = context.propsValue as { runId: string }
    const run = await dbtCloudRequest(context.auth, `/runs/${encodePathPart(runId, 'Run ID')}/`)
    const key = `run:${runId}`
    const signature = runStatusSignature(run)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [run]
    }
    return []
  },
})

const jobRunFinishedTrigger = createTrigger({
  name: 'job_run_finished',
  displayName: 'Job Run Finished',
  description: 'Triggers when the latest finished run for a dbt Cloud job changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: {
    id: 123456,
    job_definition_id: 789,
    status: 10,
    status_humanized: 'Success',
  },
  async onEnable(context) {
    const { jobId } = context.propsValue as { jobId: string }
    const runs = await dbtCloudRequest(context.auth, '/runs/', {
      query: {
        job_definition_id: jobId,
        order_by: '-id',
        limit: 20,
      },
    })
    const latest = rowsFromResponse(runs).find(isFinishedRun)
    await context.store.put(`job:${jobId}:latest-finished`, runId(latest) ?? '')
  },
  async onDisable() {},
  async run(context) {
    const { jobId } = context.propsValue as { jobId: string }
    const runs = await dbtCloudRequest(context.auth, '/runs/', {
      query: {
        job_definition_id: jobId,
        order_by: '-id',
        limit: 20,
      },
    })
    const latest = rowsFromResponse(runs).find(isFinishedRun)
    const latestId = runId(latest)
    if (!latestId) return []
    const key = `job:${jobId}:latest-finished`
    const previous = (await context.store.get(key)) as string | null
    if (previous !== latestId) {
      await context.store.put(key, latestId)
      return [latest]
    }
    return []
  },
})

export const dbtCloud = createPiece({
  displayName: 'dbt Cloud',
  description: 'Trigger dbt Cloud jobs, monitor runs, and fetch run artifacts.',
  logoUrl: 'https://weavz.io/integrations/dbt-cloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'dbt Cloud API Token',
    description: 'dbt Cloud personal access token or service account token.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'dbt Cloud access URL for your region or tenancy.',
        required: false,
        defaultValue: DBT_CLOUD_BASE_URL,
      }),
      authScheme: Property.StaticDropdown({
        displayName: 'Authorization Scheme',
        description: 'dbt accepts Token for service tokens and Bearer for PAT-oriented flows.',
        required: false,
        defaultValue: 'Token',
        options: {
          options: [
            { label: 'Token', value: 'Token' },
            { label: 'Bearer', value: 'Bearer' },
          ],
        },
      }),
    },
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listEnvironmentsAction,
    getEnvironmentAction,
    listJobsAction,
    getJobAction,
    triggerJobRunAction,
    listRunsAction,
    getRunAction,
    cancelRunAction,
    listRunArtifactsAction,
    getRunArtifactAction,
    getStepAction,
    customApiCallAction,
  ],
  triggers: [runStatusChangedTrigger, jobRunFinishedTrigger],
})
