import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const REGION_OPTIONS = [
  { label: 'United States', value: 'https://us.agworld.co' },
  { label: 'Australia', value: 'https://my.agworld.com.au' },
  { label: 'New Zealand', value: 'https://nz.agworld.co' },
]

const RESOURCE_OPTIONS = [
  { label: 'Companies', value: 'companies' },
  { label: 'Farms', value: 'farms' },
  { label: 'Fields', value: 'fields' },
  { label: 'Seasons', value: 'seasons' },
  { label: 'Crops', value: 'crops' },
  { label: 'Activities', value: 'activities' },
  { label: 'Jobs', value: 'jobs' },
  { label: 'Recommendations', value: 'recommendations' },
  { label: 'Inputs', value: 'inputs' },
]

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function agworldRequest(auth: unknown, baseUrl: string, path: string, query?: JsonObject) {
  const token = secretTextValue(auth, 'Agworld API token')
  const response = await fetch(`${baseUrl}/api/v2/${path}${queryString(query)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.api+json',
    },
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Agworld API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List read-only Agworld API records such as farms, fields, jobs, recommendations, activities, crops, and inputs.',
  requireAuth: true,
  props: {
    region: Property.StaticDropdown({ displayName: 'Region', required: true, options: { options: REGION_OPTIONS }, defaultValue: 'https://us.agworld.co' }),
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'JSON:API Query Parameters', required: false }),
  },
  async run(context) {
    const { region, resource, query } = context.propsValue as unknown as { region: string; resource: string; query?: JsonObject }
    return agworldRequest(context.auth, region, resource, query)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one read-only Agworld API record by ID.',
  requireAuth: true,
  props: {
    region: Property.StaticDropdown({ displayName: 'Region', required: true, options: { options: REGION_OPTIONS }, defaultValue: 'https://us.agworld.co' }),
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    query: Property.Json({ displayName: 'JSON:API Query Parameters', required: false }),
  },
  async run(context) {
    const { region, resource, recordId, query } = context.propsValue as unknown as { region: string; resource: string; recordId: string; query?: JsonObject }
    return agworldRequest(context.auth, region, `${resource}/${encodeURIComponent(recordId)}`, query)
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Agworld webhook subscription payloads configured in Agworld for supported API events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { data: { type: 'jobs', id: 'job-id' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const agworld = createPiece({
  displayName: 'Agworld',
  description: 'Read Agworld farm data ecosystem records and receive configured webhook events for farm operations workflows.',
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Agworld API token for the selected regional instance.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/agworld.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [listRecordsAction, getRecordAction],
  triggers: [webhookEventTrigger],
})
