import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type LaunchDarklyAuth = {
  accessToken: string
}

const BASE_URL = 'https://app.launchdarkly.com/api/v2'
const API_VERSION = '20240415'
const MAX_LIMIT = 100

// Official LaunchDarkly docs checked 2026-06-20:
// https://launchdarkly.com/docs/api
// https://launchdarkly.com/docs/api/feature-flags/get-feature-flags
// https://launchdarkly.com/docs/api/feature-flags/post-feature-flag
// https://launchdarkly.com/docs/api/feature-flags/patch-feature-flag
// https://launchdarkly.com/docs/api/audit-log/get-audit-log-entries
// OpenAPI: https://app.launchdarkly.com/api/v2/openapi.json

function getAuth(auth: unknown): LaunchDarklyAuth {
  const props = customAuthPropsWithLegacySecret<LaunchDarklyAuth>(
    auth,
    secret => ({ accessToken: secret }),
    'LaunchDarkly authentication',
  )
  if (!props.accessToken?.trim()) throw new Error('LaunchDarkly access token is required.')
  return { accessToken: props.accessToken.trim() }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function compact(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (isObject(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function limitValue(value: unknown, defaultValue = 25): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(number)))
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

function safeCustomPath(path: string): string {
  const rawPath = path.startsWith('/') ? path : `/${path}`
  if (!rawPath.startsWith('/api/v2/')) {
    throw new Error('Custom API path must start with /api/v2/.')
  }
  if (/%(?:2e|2f|5c)/i.test(rawPath)) {
    throw new Error('Custom API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`https://app.launchdarkly.com${rawPath}`)
  if (url.origin !== 'https://app.launchdarkly.com' || !url.pathname.startsWith('/api/v2/')) {
    throw new Error('Custom API path escaped the LaunchDarkly /api/v2 boundary.')
  }
  return `${url.pathname}${url.search}`
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!isObject(payload)) return String(payload || fallback)
  const message = payload.message ?? payload.error ?? payload.detail
  return typeof message === 'string' && message ? message : fallback
}

async function launchDarklyRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: auth.accessToken,
      Accept: 'application/json',
      'LD-API-Version': API_VERSION,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const parsed = await readResponse(response)
  if (!response.ok) {
    throw new Error(`LaunchDarkly API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  }
  return parsed
}

function patchOperation(op: string, path: string, value?: unknown): JsonObject {
  return hasValue(value) ? { op, path, value } : { op, path }
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List LaunchDarkly projects with pagination and optional filtering.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 projects.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'LaunchDarkly project filter expression.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return launchDarklyRequest(context.auth, appendQuery('/projects', {
      limit: limitValue(props.limit),
      offset: props.offset,
      filter: props.filter,
      sort: props.sort,
    }))
  },
})

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List environments in a LaunchDarkly project.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 environments.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return launchDarklyRequest(context.auth, appendQuery(`/projects/${encodeURIComponent(String(props.projectKey))}/environments`, {
      limit: limitValue(props.limit),
      offset: props.offset,
      filter: props.filter,
      sort: props.sort,
    }))
  },
})

const listFeatureFlagsAction = createAction({
  name: 'list_feature_flags',
  displayName: 'List Feature Flags',
  description: 'List feature flags in a project, optionally scoped to environments, tags, archived state, or search filters.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    environmentKey: Property.ShortText({ displayName: 'Environment Key', description: 'Optional env query value.', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived Only', required: false }),
    summary: Property.Checkbox({ displayName: 'Summary Only', required: false, defaultValue: true }),
    filter: Property.ShortText({ displayName: 'Filter', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 flags.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return launchDarklyRequest(context.auth, appendQuery(`/flags/${encodeURIComponent(String(props.projectKey))}`, {
      env: props.environmentKey,
      tag: props.tag,
      archived: props.archived === true ? true : undefined,
      summary: props.summary !== false,
      filter: props.filter,
      sort: props.sort,
      limit: limitValue(props.limit),
      offset: props.offset,
    }))
  },
})

const getFeatureFlagAction = createAction({
  name: 'get_feature_flag',
  displayName: 'Get Feature Flag',
  description: 'Get one LaunchDarkly feature flag by project key and flag key.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    flagKey: Property.ShortText({ displayName: 'Flag Key', required: true }),
    environmentKey: Property.ShortText({ displayName: 'Environment Key', description: 'Optional env query value.', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return launchDarklyRequest(context.auth, appendQuery(
      `/flags/${encodeURIComponent(String(props.projectKey))}/${encodeURIComponent(String(props.flagKey))}`,
      { env: props.environmentKey, expand: props.expand },
    ))
  },
})

const createFeatureFlagAction = createAction({
  name: 'create_feature_flag',
  displayName: 'Create Feature Flag',
  description: 'Create a LaunchDarkly feature flag with a typed core payload and optional advanced fields.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    key: Property.ShortText({ displayName: 'Flag Key', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    kind: Property.StaticDropdown({
      displayName: 'Kind',
      required: false,
      defaultValue: 'boolean',
      options: { options: [
        { label: 'Boolean', value: 'boolean' },
        { label: 'String', value: 'string' },
        { label: 'Number', value: 'number' },
        { label: 'JSON', value: 'json' },
      ] },
    }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    variations: Property.Json({ displayName: 'Variations', description: 'Optional LaunchDarkly variations array for non-boolean flags.', required: false }),
    clientSideAvailability: Property.Json({ displayName: 'Client-Side Availability', description: 'Optional clientSideAvailability object.', required: false }),
    defaults: Property.Json({ displayName: 'Defaults', description: 'Optional defaults object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = compact({
      key: props.key,
      name: props.name,
      description: props.description,
      kind: props.kind,
      tags: props.tags,
      variations: parseJsonArray(props.variations, 'Variations'),
      clientSideAvailability: parseJsonObject(props.clientSideAvailability, 'Client-Side Availability'),
      defaults: parseJsonObject(props.defaults, 'Defaults'),
    })
    return launchDarklyRequest(context.auth, `/flags/${encodeURIComponent(String(props.projectKey))}`, 'POST', body)
  },
})

const updateFeatureFlagPatchAction = createAction({
  name: 'update_feature_flag_patch',
  displayName: 'Update Feature Flag Patch',
  description: 'Apply LaunchDarkly JSON Patch operations to a feature flag.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    flagKey: Property.ShortText({ displayName: 'Flag Key', required: true }),
    patch: Property.Json({ displayName: 'Patch Operations', description: 'JSON Patch array, for example [{"op":"replace","path":"/description","value":"New text"}].', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
    ignoreConflicts: Property.Checkbox({ displayName: 'Ignore Conflicts', required: false, defaultValue: false }),
    dryRun: Property.Checkbox({ displayName: 'Dry Run', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const patch = parseJsonArray(props.patch, 'Patch Operations')
    const query = appendQuery('', { ignoreConflicts: props.ignoreConflicts === true ? true : undefined, dryRun: props.dryRun === true ? true : undefined })
    return launchDarklyRequest(
      context.auth,
      `/flags/${encodeURIComponent(String(props.projectKey))}/${encodeURIComponent(String(props.flagKey))}${query}`,
      'PATCH',
      compact({ patch, comment: props.comment }),
    )
  },
})

const setFlagEnabledAction = createAction({
  name: 'set_flag_enabled',
  displayName: 'Set Flag Enabled',
  description: 'Turn a LaunchDarkly flag on or off for one environment.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    flagKey: Property.ShortText({ displayName: 'Flag Key', required: true }),
    environmentKey: Property.ShortText({ displayName: 'Environment Key', required: true }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Change', description: 'Required because this changes feature exposure.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirm !== true) throw new Error('Confirm Change must be checked before changing flag exposure.')
    return launchDarklyRequest(
      context.auth,
      `/flags/${encodeURIComponent(String(props.projectKey))}/${encodeURIComponent(String(props.flagKey))}`,
      'PATCH',
      compact({
        patch: [patchOperation('replace', `/environments/${String(props.environmentKey)}/on`, props.enabled === true)],
        comment: props.comment,
      }),
    )
  },
})

const deleteFeatureFlagAction = createAction({
  name: 'delete_feature_flag',
  displayName: 'Delete Feature Flag',
  description: 'Delete a LaunchDarkly feature flag by key. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    projectKey: Property.ShortText({ displayName: 'Project Key', required: true }),
    flagKey: Property.ShortText({ displayName: 'Flag Key', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a feature flag.')
    return launchDarklyRequest(
      context.auth,
      `/flags/${encodeURIComponent(String(props.projectKey))}/${encodeURIComponent(String(props.flagKey))}`,
      'DELETE',
    )
  },
})

const listAuditLogEntriesAction = createAction({
  name: 'list_audit_log_entries',
  displayName: 'List Audit Log Entries',
  description: 'List LaunchDarkly audit log entries for flag and project changes.',
  requireAuth: true,
  props: {
    after: Property.Number({ displayName: 'After Timestamp', description: 'Unix epoch milliseconds lower bound.', required: false }),
    before: Property.Number({ displayName: 'Before Timestamp', description: 'Unix epoch milliseconds upper bound.', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'LaunchDarkly q parameter.', required: false }),
    spec: Property.ShortText({ displayName: 'Spec Filter', description: 'LaunchDarkly spec filter.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 entries.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return launchDarklyRequest(context.auth, appendQuery('/auditlog', {
      after: props.after,
      before: props.before,
      q: props.query,
      spec: props.spec,
      limit: limitValue(props.limit),
    }))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a LaunchDarkly REST endpoint under /api/v2 using the stored access token.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path must start with /api/v2/.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = safeCustomPath(String(props.path)).replace(/^\/api\/v2/, '')
    return launchDarklyRequest(context.auth, path, String(props.method || 'GET').toUpperCase(), props.body)
  },
})

function auditEntryTime(entry: unknown): number {
  if (!isObject(entry)) return 0
  const value = entry.date ?? entry.creationDate ?? entry._creationDate
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function auditItems(result: unknown): unknown[] {
  if (isObject(result) && Array.isArray(result.items)) return result.items
  if (isObject(result) && Array.isArray(result._items)) return result._items
  if (Array.isArray(result)) return result
  return []
}

const auditLogEntryCreatedTrigger = createTrigger({
  name: 'audit_log_entry_created',
  displayName: 'Audit Log Entry Created',
  description: 'Poll for new LaunchDarkly audit log entries.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional LaunchDarkly q filter.', required: false }),
    spec: Property.ShortText({ displayName: 'Spec Filter', required: false }),
  },
  sampleData: {
    _id: '65f000000000000000000000',
    title: 'Updated the feature flag',
    date: 1710000000000,
  },
  async onEnable(context) {
    await context.store.put('lastAuditLogEpochMs', String(Date.now()))
  },
  async onDisable(context) {
    await context.store.delete('lastAuditLogEpochMs')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastValue = Number(await context.store.get('lastAuditLogEpochMs') || 0)
    const nextValue = Date.now()
    const result = await launchDarklyRequest(context.auth, appendQuery('/auditlog', {
      after: lastValue || nextValue,
      q: props.query,
      spec: props.spec,
      limit: 100,
    }))
    await context.store.put('lastAuditLogEpochMs', String(nextValue))
    return auditItems(result)
      .filter(entry => auditEntryTime(entry) > lastValue)
      .sort((a, b) => auditEntryTime(a) - auditEntryTime(b))
  },
})

export const launchdarkly = createPiece({
  displayName: 'LaunchDarkly',
  description: 'Manage LaunchDarkly projects, environments, feature flags, rollouts, and audit logs.',
  logoUrl: 'https://weavz.io/integrations/launchdarkly.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a LaunchDarkly personal or service access token. SDK keys and client-side IDs cannot call the REST API.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', description: 'LaunchDarkly personal or service access token.', required: true }),
    },
  }),
  actions: [
    listProjectsAction,
    listEnvironmentsAction,
    listFeatureFlagsAction,
    getFeatureFlagAction,
    createFeatureFlagAction,
    updateFeatureFlagPatchAction,
    setFlagEnabledAction,
    deleteFeatureFlagAction,
    listAuditLogEntriesAction,
    customApiCallAction,
  ],
  triggers: [auditLogEntryCreatedTrigger],
})
