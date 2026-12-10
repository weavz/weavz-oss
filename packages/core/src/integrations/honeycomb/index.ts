import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type HoneycombAuth = {
  apiKey: string
  region?: 'us' | 'eu'
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON object.`)
}

function honeycombAuth(auth: unknown): HoneycombAuth {
  const props = customAuthProps<HoneycombAuth>(auth, 'Honeycomb authentication')
  if (!props.apiKey) throw new Error('Honeycomb API key is required.')
  return props
}

function baseUrl(auth: HoneycombAuth): string {
  return auth.region === 'eu' ? 'https://api.eu1.honeycomb.io' : 'https://api.honeycomb.io'
}

async function honeycombRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject) {
  const auth = honeycombAuth(authInput)
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      'X-Honeycomb-Team': auth.apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Honeycomb API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function triggerIdentity(trigger: JsonObject): string {
  return String(trigger.id ?? trigger.name ?? JSON.stringify(trigger))
}

function triggeredKey(trigger: JsonObject): string {
  return `${triggerIdentity(trigger)}:${String(trigger.updated_at ?? trigger.created_at ?? trigger.triggered)}`
}

async function listTriggeredTriggers(context: { auth: unknown; propsValue: unknown }): Promise<JsonObject[]> {
  const { datasetSlug } = context.propsValue as { datasetSlug: string }
  const response = await honeycombRequest(context.auth, `/1/triggers/${encodeSegment(datasetSlug)}`)
  if (!Array.isArray(response)) return []
  return (response as JsonObject[]).filter((trigger) => trigger.triggered === true)
}

const listDatasetsAction = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List Honeycomb datasets for the environment associated with the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return honeycombRequest(context.auth, '/1/datasets')
  },
})

const createDatasetAction = createAction({
  name: 'create_dataset',
  displayName: 'Create Dataset',
  description: 'Create a Honeycomb dataset in the environment associated with the API key.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    expandJsonDepth: Property.Number({ displayName: 'Expand JSON Depth', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { name: string; description?: string; expandJsonDepth?: number }
    return honeycombRequest(context.auth, '/1/datasets', 'POST', compact({
      name: props.name,
      description: props.description,
      expand_json_depth: props.expandJsonDepth,
    }))
  },
})

const createQueryAction = createAction({
  name: 'create_query',
  displayName: 'Create Query',
  description: 'Create a Honeycomb query specification. This does not run the query.',
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', description: 'Use __all__ for environment-wide query endpoints that support it.', required: true }),
    query: Property.Json({ displayName: 'Query', description: 'Honeycomb query JSON, for example calculations and time_range.', required: true }),
  },
  async run(context) {
    const { datasetSlug, query } = context.propsValue as { datasetSlug: string; query: unknown }
    return honeycombRequest(context.auth, `/1/queries/${encodeSegment(datasetSlug)}`, 'POST', parseJsonObject(query, 'Query'))
  },
})

const createQueryResultAction = createAction({
  name: 'create_query_result',
  displayName: 'Create Query Result',
  description: 'Run a previously created Honeycomb query and return the query result handle.',
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', required: true }),
    queryId: Property.ShortText({ displayName: 'Query ID', required: true }),
    disableSeries: Property.Checkbox({ displayName: 'Disable Series', required: false, defaultValue: false }),
    disableTotalByAggregate: Property.Checkbox({ displayName: 'Disable Total By Aggregate', required: false, defaultValue: true }),
    disableOtherByAggregate: Property.Checkbox({ displayName: 'Disable Other By Aggregate', required: false, defaultValue: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Used when Disable Series is true. Maximum 10000.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      datasetSlug: string
      queryId: string
      disableSeries?: boolean
      disableTotalByAggregate?: boolean
      disableOtherByAggregate?: boolean
      limit?: number
    }
    return honeycombRequest(context.auth, `/1/query_results/${encodeSegment(props.datasetSlug)}`, 'POST', compact({
      query_id: props.queryId,
      disable_series: props.disableSeries === true,
      disable_total_by_aggregate: props.disableTotalByAggregate !== false,
      disable_other_by_aggregate: props.disableOtherByAggregate !== false,
      limit: props.limit ? Math.min(Math.max(Math.trunc(props.limit), 1), 10000) : undefined,
    }))
  },
})

const getQueryResultAction = createAction({
  name: 'get_query_result',
  displayName: 'Get Query Result',
  description: 'Fetch the current status and data for a Honeycomb query result.',
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', required: true }),
    queryResultId: Property.ShortText({ displayName: 'Query Result ID', required: true }),
  },
  async run(context) {
    const { datasetSlug, queryResultId } = context.propsValue as { datasetSlug: string; queryResultId: string }
    return honeycombRequest(context.auth, `/1/query_results/${encodeSegment(datasetSlug)}/${encodeSegment(queryResultId)}`)
  },
})

const createMarkerAction = createAction({
  name: 'create_marker',
  displayName: 'Create Marker',
  description: 'Create a dataset or environment marker for deploys, incidents, or changes.',
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', description: 'Use __all__ for an environment marker.', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    type: Property.ShortText({ displayName: 'Type', description: 'Groups similar markers, for example deploy.', required: false }),
    startTime: Property.Number({ displayName: 'Start Time', description: 'Unix time. Defaults to Honeycomb request time when omitted.', required: false }),
    endTime: Property.Number({ displayName: 'End Time', description: 'Unix time for range markers.', required: false }),
    url: Property.ShortText({ displayName: 'URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { datasetSlug: string; message: string; type?: string; startTime?: number; endTime?: number; url?: string }
    return honeycombRequest(context.auth, `/1/markers/${encodeSegment(props.datasetSlug)}`, 'POST', compact({
      message: props.message,
      type: props.type,
      start_time: props.startTime,
      end_time: props.endTime,
      url: props.url,
    }))
  },
})

const listTriggersAction = createAction({
  name: 'list_triggers',
  displayName: 'List Triggers',
  description: 'List Honeycomb triggers on a dataset or environment.',
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', description: 'Use __all__ for environment-level triggers.', required: true }),
  },
  async run(context) {
    const { datasetSlug } = context.propsValue as { datasetSlug: string }
    return honeycombRequest(context.auth, `/1/triggers/${encodeSegment(datasetSlug)}`)
  },
})

const triggerFiredTrigger = createTrigger({
  name: 'trigger_fired',
  displayName: 'Trigger Fired',
  description: 'Triggers when a Honeycomb trigger is currently firing after this trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    datasetSlug: Property.ShortText({ displayName: 'Dataset Slug', description: 'Use __all__ for environment-level triggers.', required: true }),
  },
  sampleData: {
    id: 'abc123',
    name: 'High error rate',
    triggered: true,
    updated_at: '2026-06-21T09:00:00Z',
  },
  async onEnable(context) {
    const current = await listTriggeredTriggers(context)
    await context.store.put('seenTriggered', JSON.stringify(current.map(triggeredKey)))
  },
  async onDisable(context) {
    await context.store.delete('seenTriggered')
  },
  async run(context) {
    const previous = new Set(JSON.parse(((await context.store.get('seenTriggered')) as string | null) ?? '[]') as string[])
    const current = await listTriggeredTriggers(context)
    const nextKeys = current.map(triggeredKey)
    await context.store.put('seenTriggered', JSON.stringify(nextKeys))
    return current.filter((trigger) => !previous.has(triggeredKey(trigger)))
  },
})

export const honeycomb = createPiece({
  displayName: 'Honeycomb',
  description: 'Observability platform for datasets, queries, markers, and alert triggers',
  logoUrl: 'https://www.honeycomb.io',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Honeycomb API Key',
    description: 'Use an environment Configuration Key for dataset, query, marker, and trigger management.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: {
          options: [
            { label: 'US', value: 'us' },
            { label: 'EU', value: 'eu' },
          ],
        },
      }),
    },
  }),
  actions: [
    listDatasetsAction,
    createDatasetAction,
    createQueryAction,
    createQueryResultAction,
    getQueryResultAction,
    createMarkerAction,
    listTriggersAction,
  ],
  triggers: [triggerFiredTrigger],
})
