import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type FlagsmithAuth = {
  apiToken: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://api.flagsmith.com/api/v1'
const MAX_PAGE_SIZE = 100

// Official Flagsmith docs checked 2026-06-21:
// https://docs.flagsmith.com/integrating-with-flagsmith/flagsmith-api-overview
// https://docs.flagsmith.com/integrating-with-flagsmith/flagsmith-api-overview/admin-api
// https://docs.flagsmith.com/integrating-with-flagsmith/flagsmith-api-overview/admin-api/authentication
// https://docs.flagsmith.com/integrating-with-flagsmith/flagsmith-api-overview/admin-api/code-examples

export const flagsmithAuth = PieceAuth.CustomAuth({
  required: true,
  description: `
## Flagsmith Admin API

Create an Organisation API Token in Flagsmith and keep it server-side. This integration sends it as \`Authorization: Api-Key <token>\`.

For self-hosted Flagsmith, set Base URL to your Admin API root including \`/api/v1\`.
`,
  props: {
    apiToken: PieceAuth.SecretText({
      displayName: 'Organisation API Token',
      description: 'Secret Flagsmith Organisation API token.',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Defaults to https://api.flagsmith.com/api/v1. Use your self-hosted /api/v1 root if needed.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await flagsmithRequest(auth, '/organisations/')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Flagsmith token: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): Required<FlagsmithAuth> {
  const props = customAuthPropsWithLegacySecret<FlagsmithAuth>(
    auth,
    secret => ({ apiToken: secret }),
    'Flagsmith authentication',
  )
  if (!props.apiToken?.trim()) throw new Error('Flagsmith Organisation API token is required.')
  return {
    apiToken: props.apiToken.trim(),
    baseUrl: normalizeBaseUrl(props.baseUrl),
  }
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_BASE_URL
  const url = new URL(raw)
  if (!/^https?:$/.test(url.protocol)) throw new Error('Flagsmith Base URL must use http or https.')
  return url.toString().replace(/\/$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Flagsmith ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function projectPath(projectId: unknown, resource: string): string {
  return `/projects/${encodeSegment(projectId, 'project ID')}/${resource}/`
}

function projectItemPath(projectId: unknown, resource: string, itemId: unknown, label: string): string {
  return `/projects/${encodeSegment(projectId, 'project ID')}/${resource}/${encodeSegment(itemId, label)}/`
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
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function limitValue(value: unknown): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(number)))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
    } else {
      params.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

function normalizePath(path: string): string {
  if (/^https?:\/\//i.test(path)) throw new Error('Flagsmith API path must be relative.')
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized.includes('\\') || normalized.includes('#') || normalized.split('/').includes('..') || /%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('Flagsmith API path must not contain fragments, backslashes, encoded traversal, or dot segments.')
  }
  if (!normalized.startsWith('/')) throw new Error('Flagsmith API path must start with /.')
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
  const value = (payload as JsonObject).detail ?? (payload as JsonObject).message ?? (payload as JsonObject).error
  return typeof value === 'string' && value ? value : fallback
}

async function flagsmithRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${auth.baseUrl}${normalizePath(path)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Api-Key ${auth.apiToken}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Flagsmith API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 results.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return cleanObject({ limit: limitValue(props.limit), offset: props.offset, search: props.search })
}

const listOrganisationsAction = createAction({
  name: 'list_organisations',
  displayName: 'List Organisations',
  description: 'List Flagsmith organisations visible to the API token.',
  requireAuth: true,
  props: pageProps(),
  async run(context) {
    return flagsmithRequest(context.auth, appendQuery('/organisations/', pageQuery(context.propsValue as JsonObject)))
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Flagsmith projects, optionally filtered by organisation.',
  requireAuth: true,
  props: pageProps({
    organisationId: Property.ShortText({ displayName: 'Organisation ID', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, appendQuery('/projects/', cleanObject({ ...pageQuery(props), organisation: props.organisationId })))
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a Flagsmith project in an organisation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    organisationId: Property.ShortText({ displayName: 'Organisation ID', required: true }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', description: 'Optional additional Admin API fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, '/projects/', 'POST', cleanObject({
      ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
      name: props.name,
      organisation: props.organisationId,
    }))
  },
})

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List environments in a Flagsmith project.',
  requireAuth: true,
  props: pageProps({
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, appendQuery('/environments/', cleanObject({ ...pageQuery(props), project: props.projectId })))
  },
})

const createEnvironmentAction = createAction({
  name: 'create_environment',
  displayName: 'Create Environment',
  description: 'Create a Flagsmith environment in a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, '/environments/', 'POST', cleanObject({
      ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
      project: props.projectId,
      name: props.name,
    }))
  },
})

const listFeaturesAction = createAction({
  name: 'list_features',
  displayName: 'List Features',
  description: 'List Flagsmith features in a project.',
  requireAuth: true,
  props: pageProps({
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, appendQuery(projectPath(props.projectId, 'features'), pageQuery(props)))
  },
})

const getFeatureAction = createAction({
  name: 'get_feature',
  displayName: 'Get Feature',
  description: 'Get a Flagsmith feature by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, projectItemPath(props.projectId, 'features', props.featureId, 'feature ID'))
  },
})

const createFeatureAction = createAction({
  name: 'create_feature',
  displayName: 'Create Feature',
  description: 'Create a Flagsmith feature flag in a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    initialValue: Property.ShortText({ displayName: 'Initial Value', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: [
        { label: 'Standard', value: 'STANDARD' },
        { label: 'Multivariate', value: 'MULTIVARIATE' },
      ] },
    }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, projectPath(props.projectId, 'features'), 'POST', cleanObject({
      ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
      name: props.name,
      initial_value: props.initialValue,
      type: props.type,
    }))
  },
})

const updateFeatureAction = createAction({
  name: 'update_feature',
  displayName: 'Update Feature',
  description: 'Partially update a Flagsmith feature.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    patchBody: Property.Json({ displayName: 'Patch Body', description: 'Optional Admin API patch body merged with typed fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, projectItemPath(props.projectId, 'features', props.featureId, 'feature ID'), 'PATCH', cleanObject({
      ...parseJsonObject(props.patchBody, 'Patch Body'),
      name: props.name,
      description: props.description,
    }))
  },
})

const deleteFeatureAction = createAction({
  name: 'delete_feature',
  displayName: 'Delete Feature',
  description: 'Delete a Flagsmith feature by ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Deleting a Flagsmith feature requires confirmation.')
    return flagsmithRequest(context.auth, projectItemPath(props.projectId, 'features', props.featureId, 'feature ID'), 'DELETE')
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List Flagsmith segments in a project.',
  requireAuth: true,
  props: pageProps({
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  }),
  async run(context) {
    const props = context.propsValue as JsonObject
    return flagsmithRequest(context.auth, appendQuery(projectPath(props.projectId, 'segments'), pageQuery(props)))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Flagsmith Admin API path relative to /api/v1.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /features/.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET').toUpperCase()
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && props.confirmMutation !== true) {
      throw new Error('Custom Flagsmith mutations require confirmation.')
    }
    return flagsmithRequest(context.auth, normalizePath(String(props.path)), method, method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive a Flagsmith webhook event. Configure the webhook URL in Flagsmith.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {
    event: 'feature_updated',
    feature: { name: 'checkout_enabled' },
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const flagsmith = createPiece({
  displayName: 'Flagsmith',
  description: 'Manage Flagsmith projects, environments, feature flags, and segments.',
  auth: flagsmithAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/flagsmith.png',
  categories: [PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    listOrganisationsAction,
    listProjectsAction,
    createProjectAction,
    listEnvironmentsAction,
    createEnvironmentAction,
    listFeaturesAction,
    getFeatureAction,
    createFeatureAction,
    updateFeatureAction,
    deleteFeatureAction,
    listSegmentsAction,
    customApiCallAction,
  ],
  triggers: [webhookEventTrigger],
})
