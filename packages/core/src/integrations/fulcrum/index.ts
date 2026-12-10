import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

type FulcrumAuth = {
  apiToken: string
  region?: string
}

type FulcrumResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const REGION_BASE_URLS: Record<string, string> = {
  us: 'https://api.fulcrumapp.com/api/v2',
  au: 'https://api.fulcrumapp-au.com/api/v2',
  ca: 'https://api.fulcrumapp-ca.com/api/v2',
  eu: 'https://api.fulcrumapp-eu.com/api/v2',
}

const resources = {
  records: { singular: 'record', plural: 'records', displayName: 'Record', path: '/records.json', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at', 'client_updated_at'] },
  forms: { singular: 'form', plural: 'forms', displayName: 'Form', path: '/forms.json', canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at'] },
  projects: { singular: 'project', plural: 'projects', displayName: 'Project', path: '/projects.json', canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at'] },
  choiceLists: { singular: 'choice_list', plural: 'choice_lists', displayName: 'Choice List', path: '/choice_lists.json', canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at'] },
  classificationSets: { singular: 'classification_set', plural: 'classification_sets', displayName: 'Classification Set', path: '/classification_sets.json', canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at'] },
  webhooks: { singular: 'webhook', plural: 'webhooks', displayName: 'Webhook', path: '/webhooks.json', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'created_at'] },
} satisfies Record<string, FulcrumResource>

function authProps(auth: unknown) {
  return customAuthPropsWithLegacySecret<FulcrumAuth>(auth, apiToken => ({ apiToken, region: 'us' }), 'Fulcrum API token')
}

function baseUrl(auth: unknown) {
  const region = authProps(auth).region || 'us'
  return REGION_BASE_URLS[region] ?? REGION_BASE_URLS.us
}

function hasValue(value: unknown) {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) search.append(key, String(item))
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

function itemPath(resource: FulcrumResource, id: string) {
  return resource.path.replace('.json', `/${encodeURIComponent(id)}.json`)
}

async function fulcrumRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject, headers?: Record<string, string>) {
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-ApiToken': authProps(auth).apiToken,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Fulcrum API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['records', 'forms', 'projects', 'choice_lists', 'classification_sets', 'webhooks', 'data', 'items']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = typeof value === 'number' && value < 100000000000 ? value * 1000 : new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  page: Property.Number({ displayName: 'Page', required: false }),
  per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  updated_since: Property.Number({ displayName: 'Updated Since', description: 'Unix timestamp in seconds where supported.', required: false }),
  updated_before: Property.Number({ displayName: 'Updated Before', description: 'Unix timestamp in seconds where supported.', required: false }),
  form_id: Property.ShortText({ displayName: 'Form ID', required: false }),
  filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
}

function listResourceAction(resource: FulcrumResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List Fulcrum ${resource.displayName.toLowerCase()} records with documented paging and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as JsonObject
      return fulcrumRequest(context.auth, resource.path, 'GET', undefined, {
        page: props.page,
        per_page: props.per_page ?? 100,
        updated_since: props.updated_since,
        updated_before: props.updated_before,
        form_id: props.form_id,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
    },
  })
}

function getResourceAction(resource: FulcrumResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Fulcrum ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return fulcrumRequest(context.auth, itemPath(resource, id))
    },
  })
}

function createResourceAction(resource: FulcrumResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Fulcrum ${resource.displayName.toLowerCase()} using the documented JSON request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
      skipWorkflows: Property.Checkbox({ displayName: 'Skip Workflows', required: false }),
      skipWebhooks: Property.Checkbox({ displayName: 'Skip Webhooks', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { body: unknown; skipWorkflows?: boolean; skipWebhooks?: boolean }
      return fulcrumRequest(context.auth, resource.path, 'POST', parseJsonObject(props.body, 'Body'), undefined, {
        ...(props.skipWorkflows ? { 'X-SkipWorkflows': 'true' } : {}),
        ...(props.skipWebhooks ? { 'X-SkipWebhooks': 'true' } : {}),
      })
    },
  })
}

function updateResourceAction(resource: FulcrumResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Fulcrum ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
      partial: Property.Checkbox({ displayName: 'Partial Update', description: 'Use PATCH when supported; otherwise PUT.', required: false }),
      skipWorkflows: Property.Checkbox({ displayName: 'Skip Workflows', required: false }),
      skipWebhooks: Property.Checkbox({ displayName: 'Skip Webhooks', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown; partial?: boolean; skipWorkflows?: boolean; skipWebhooks?: boolean }
      return fulcrumRequest(context.auth, itemPath(resource, props.id), props.partial ? 'PATCH' : 'PUT', parseJsonObject(props.body, 'Body'), undefined, {
        ...(props.skipWorkflows ? { 'X-SkipWorkflows': 'true' } : {}),
        ...(props.skipWebhooks ? { 'X-SkipWebhooks': 'true' } : {}),
      })
    },
  })
}

function deleteResourceAction(resource: FulcrumResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Fulcrum ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      skipWorkflows: Property.Checkbox({ displayName: 'Skip Workflows', required: false }),
      skipWebhooks: Property.Checkbox({ displayName: 'Skip Webhooks', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; skipWorkflows?: boolean; skipWebhooks?: boolean }
      return fulcrumRequest(context.auth, itemPath(resource, props.id), 'DELETE', undefined, undefined, {
        ...(props.skipWorkflows ? { 'X-SkipWorkflows': 'true' } : {}),
        ...(props.skipWebhooks ? { 'X-SkipWebhooks': 'true' } : {}),
      })
    },
  })
}

function actionsForResource(resource: FulcrumResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

const queryAction = createAction({
  name: 'query',
  displayName: 'Run Query',
  description: 'Run a Fulcrum Query API SQL-like query.',
  requireAuth: true,
  props: { q: Property.LongText({ displayName: 'Query', required: true }) },
  async run(context) {
    const { q } = context.propsValue as { q: string }
    return fulcrumRequest(context.auth, '/query', 'POST', { q })
  },
})

function pollingTrigger(resource: FulcrumResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Fulcrum ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { form_id: Property.ShortText({ displayName: 'Form ID', required: false }) },
    sampleData: { id: 'rec_123', updated_at: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const sinceSeconds = Math.floor(new Date(lastPoll).getTime() / 1000)
      const result = await fulcrumRequest(context.auth, resource.path, 'GET', undefined, {
        per_page: 100,
        updated_since: sinceSeconds,
        form_id: context.propsValue.form_id,
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter(record => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

export const fulcrum = createPiece({
  displayName: 'Fulcrum',
  description: 'Field audit and mobile data collection workflows for records, forms, projects, classifications, webhooks, and Query API reports.',
  logoUrl: 'https://weavz.io/integrations/fulcrum.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Fulcrum API Token',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: { options: [
          { label: 'United States', value: 'us' },
          { label: 'Australia', value: 'au' },
          { label: 'Canada', value: 'ca' },
          { label: 'European Union', value: 'eu' },
        ] },
      }),
    },
  }),
  actions: [
    ...actionsForResource(resources.records),
    ...actionsForResource(resources.forms),
    ...actionsForResource(resources.projects),
    ...actionsForResource(resources.choiceLists),
    ...actionsForResource(resources.classificationSets),
    ...actionsForResource(resources.webhooks),
    queryAction,
  ],
  triggers: [
    pollingTrigger(resources.records),
    pollingTrigger(resources.forms),
  ],
})
