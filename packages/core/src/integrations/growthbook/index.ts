import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type GrowthBookAuth = {
  apiKey: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://api.growthbook.io/api/v1'
const MAX_LIMIT = 100

// Official GrowthBook docs checked 2026-06-21:
// https://docs.growthbook.io/api/
// https://docs.growthbook.io/app/api
// API version: GrowthBook REST API 1.0.0.

export const growthbookAuth = PieceAuth.CustomAuth({
  required: true,
  description: `
## GrowthBook REST API

Create a GrowthBook Personal Access Token or Secret Key with the permissions needed for the actions you enable. This integration sends it as \`Authorization: Bearer <key>\`.

For self-hosted GrowthBook, set Base URL to your API root including \`/api/v1\`.
`,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'GrowthBook Personal Access Token or Secret Key.',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Defaults to https://api.growthbook.io/api/v1.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await growthbookRequest(auth, '/features', { query: { limit: 1 } })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate GrowthBook API key: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): Required<GrowthBookAuth> {
  const props = customAuthPropsWithLegacySecret<GrowthBookAuth>(
    auth,
    secret => ({ apiKey: secret }),
    'GrowthBook authentication',
  )
  if (!props.apiKey?.trim()) throw new Error('GrowthBook API key is required.')
  return {
    apiKey: props.apiKey.trim(),
    baseUrl: normalizeBaseUrl(props.baseUrl),
  }
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_BASE_URL
  const url = new URL(raw)
  if (!/^https?:$/.test(url.protocol)) throw new Error('GrowthBook Base URL must use http or https.')
  return url.toString().replace(/\/$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function optionalArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map(item => String(item)).filter(Boolean)
  return values.length ? values : undefined
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`GrowthBook ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function limitValue(value: unknown): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(number)))
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
}

function normalizePath(path: string): string {
  if (/^https?:\/\//i.test(path)) throw new Error('GrowthBook API path must be relative.')
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized.includes('\\') || normalized.includes('?') || normalized.includes('#') || normalized.split('/').includes('..') || /%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('GrowthBook API path must not contain query strings, fragments, traversal, or backslashes.')
  }
  const allowedPrefixes = ['/features', '/experiments', '/projects', '/metrics', '/dimensions', '/datasources', '/segments']
  if (!allowedPrefixes.some(prefix => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
    throw new Error('GrowthBook API path is outside the exposed feature, experiment, project, metric, datasource, and segment resources.')
  }
  return normalized
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error
  return typeof value === 'string' && value ? value : fallback
}

async function growthbookRequest(
  authInput: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = options.method ?? 'GET'
  const url = new URL(`${auth.baseUrl}${normalizePath(path)}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`GrowthBook API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function listProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 results.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  }
}

function listQuery(props: JsonObject): JsonObject {
  return cleanObject({ limit: limitValue(props.limit), offset: props.offset, projectId: props.projectId })
}

const listFeaturesAction = createAction({
  name: 'list_features',
  displayName: 'List Features',
  description: 'List GrowthBook feature flags with optional project filtering.',
  requireAuth: true,
  props: listProps({
    tags: Property.Array({ displayName: 'Tags', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, '/features', {
      query: cleanObject({ ...listQuery(props), tags: optionalArray(props.tags), archived: props.archived }),
    })
  },
})

const getFeatureAction = createAction({
  name: 'get_feature',
  displayName: 'Get Feature',
  description: 'Get one GrowthBook feature by ID.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    withRevisions: Property.StaticDropdown({
      displayName: 'With Revisions',
      required: false,
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'Drafts', value: 'drafts' },
        { label: 'Published', value: 'published' },
        { label: 'None', value: 'none' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, `/features/${encodeSegment(props.featureId, 'feature ID')}`, {
      query: cleanObject({ withRevisions: props.withRevisions }),
    })
  },
})

const createFeatureAction = createAction({
  name: 'create_feature',
  displayName: 'Create Feature',
  description: 'Create a GrowthBook feature flag.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Feature ID', required: true }),
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    project: Property.ShortText({ displayName: 'Project ID', required: false }),
    valueType: Property.StaticDropdown({
      displayName: 'Value Type',
      required: true,
      defaultValue: 'boolean',
      options: { options: [
        { label: 'Boolean', value: 'boolean' },
        { label: 'String', value: 'string' },
        { label: 'Number', value: 'number' },
        { label: 'JSON', value: 'json' },
      ] },
    }),
    defaultValue: Property.ShortText({ displayName: 'Default Value', required: true }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', description: 'Optional additional GrowthBook feature fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, '/features', {
      method: 'POST',
      body: cleanObject({
        ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
        id: props.id,
        owner: props.owner,
        description: props.description,
        project: props.project,
        valueType: props.valueType,
        defaultValue: props.defaultValue,
        tags: optionalArray(props.tags),
      }),
    })
  },
})

const updateFeatureAction = createAction({
  name: 'update_feature',
  displayName: 'Update Feature',
  description: 'Update a GrowthBook feature flag.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    owner: Property.ShortText({ displayName: 'Owner', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    patchBody: Property.Json({ displayName: 'Patch Body', description: 'Optional GrowthBook update body merged with typed fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, `/features/${encodeSegment(props.featureId, 'feature ID')}`, {
      method: 'POST',
      body: cleanObject({
        ...parseJsonObject(props.patchBody, 'Patch Body'),
        description: props.description,
        owner: props.owner,
        tags: optionalArray(props.tags),
      }),
    })
  },
})

const toggleFeatureAction = createAction({
  name: 'toggle_feature',
  displayName: 'Toggle Feature',
  description: 'Enable or disable a GrowthBook feature in one or more environments and publish immediately.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: true }),
    environments: Property.Json({
      displayName: 'Environments',
      description: 'JSON object mapping environment names to booleans, for example {"production": true}.',
      required: true,
    }),
    confirmToggle: Property.Checkbox({ displayName: 'Confirm Toggle', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmToggle !== true) throw new Error('Toggling a GrowthBook feature requires confirmation.')
    return growthbookRequest(context.auth, `/features/${encodeSegment(props.featureId, 'feature ID')}/toggle`, {
      method: 'POST',
      body: {
        reason: props.reason,
        environments: parseJsonObject(props.environments, 'Environments'),
      },
    })
  },
})

const deleteFeatureAction = createAction({
  name: 'delete_feature',
  displayName: 'Delete Feature',
  description: 'Delete a GrowthBook feature by ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Deleting a GrowthBook feature requires confirmation.')
    return growthbookRequest(context.auth, `/features/${encodeSegment(props.featureId, 'feature ID')}`, { method: 'DELETE' })
  },
})

const listFeatureRevisionsAction = createAction({
  name: 'list_feature_revisions',
  displayName: 'List Feature Revisions',
  description: 'List revisions for a GrowthBook feature.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, `/features/${encodeSegment(props.featureId, 'feature ID')}/revisions`)
  },
})

const listExperimentsAction = createAction({
  name: 'list_experiments',
  displayName: 'List Experiments',
  description: 'List GrowthBook experiments.',
  requireAuth: true,
  props: listProps({
    status: Property.ShortText({ displayName: 'Status', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, '/experiments', { query: cleanObject({ ...listQuery(props), status: props.status }) })
  },
})

const getExperimentAction = createAction({
  name: 'get_experiment',
  displayName: 'Get Experiment',
  description: 'Get one GrowthBook experiment by ID.',
  requireAuth: true,
  props: {
    experimentId: Property.ShortText({ displayName: 'Experiment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return growthbookRequest(context.auth, `/experiments/${encodeSegment(props.experimentId, 'experiment ID')}`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List GrowthBook projects.',
  requireAuth: true,
  props: listProps(),
  async run(context) {
    return growthbookRequest(context.auth, '/projects', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a constrained GrowthBook REST API path for feature, experiment, project, metric, datasource, or segment resources.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /features.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET').toUpperCase()
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && props.confirmMutation !== true) {
      throw new Error('Custom GrowthBook mutations require confirmation.')
    }
    return growthbookRequest(context.auth, normalizePath(String(props.path)), {
      method,
      query: parseJsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

export const growthbook = createPiece({
  displayName: 'GrowthBook',
  description: 'Manage GrowthBook feature flags, experiments, projects, and feature rollout state.',
  auth: growthbookAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/growthbook.png',
  categories: [PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    listFeaturesAction,
    getFeatureAction,
    createFeatureAction,
    updateFeatureAction,
    toggleFeatureAction,
    deleteFeatureAction,
    listFeatureRevisionsAction,
    listExperimentsAction,
    getExperimentAction,
    listProjectsAction,
    customApiCallAction,
  ],
  triggers: [],
})
