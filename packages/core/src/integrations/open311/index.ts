import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type Open311Auth = { endpoint: string; apiKey?: string; jurisdictionId?: string }
type JsonObject = Record<string, unknown>

function normalizeEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^/]+/i.test(trimmed)) throw new Error('Endpoint must be an HTTPS Open311 GeoReport v2 base URL.')
  return trimmed
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return text }
}

async function open311Request(auth: Open311Auth, path: string, options: { method?: string; query?: JsonObject; form?: JsonObject } = {}) {
  const url = new URL(`${normalizeEndpoint(auth.endpoint)}${path}`)
  for (const [key, value] of Object.entries(compactObject({ jurisdiction_id: auth.jurisdictionId, ...options.query }))) url.searchParams.set(key, String(value))
  const init: RequestInit = { method: options.method || 'GET' }
  if (options.form) {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries(compactObject({ api_key: auth.apiKey, jurisdiction_id: auth.jurisdictionId, ...options.form }))) {
      if (Array.isArray(value)) for (const item of value) form.append(key, String(item))
      else form.set(key, String(value))
    }
    init.headers = { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }
    init.body = form.toString()
  }
  const response = await fetch(url.toString(), init)
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Open311 API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List available Open311 service request types for a jurisdiction.',
  requireAuth: true,
  props: {},
  async run(context) {
    return open311Request(customAuthProps<Open311Auth>(context.auth, 'Open311 authentication'), '/services.json')
  },
})

const getServiceDefinitionAction = createAction({
  name: 'get_service_definition',
  displayName: 'Get Service Definition',
  description: 'Get metadata fields for one Open311 service code.',
  requireAuth: true,
  props: { serviceCode: Property.ShortText({ displayName: 'Service Code', required: true }) },
  async run(context) {
    const { serviceCode } = context.propsValue as { serviceCode: string }
    return open311Request(customAuthProps<Open311Auth>(context.auth, 'Open311 authentication'), `/services/${encodeURIComponent(serviceCode)}.json`)
  },
})

const listRequestsAction = createAction({
  name: 'list_requests',
  displayName: 'List Requests',
  description: 'List Open311 service requests with bounded date/status filters.',
  requireAuth: true,
  props: {
    serviceCode: Property.ShortText({ displayName: 'Service Code', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { serviceCode, status, startDate, endDate, limit } = context.propsValue as { serviceCode?: string; status?: string; startDate?: string; endDate?: string; limit?: number }
    return open311Request(customAuthProps<Open311Auth>(context.auth, 'Open311 authentication'), '/requests.json', {
      query: compactObject({ service_code: serviceCode, status, start_date: startDate, end_date: endDate, extensions: true, page_size: boundedNumber(limit, 50, 1, 100) }),
    })
  },
})

const getRequestAction = createAction({
  name: 'get_request',
  displayName: 'Get Request',
  description: 'Get one Open311 service request by ID.',
  requireAuth: true,
  props: { serviceRequestId: Property.ShortText({ displayName: 'Service Request ID', required: true }) },
  async run(context) {
    const { serviceRequestId } = context.propsValue as { serviceRequestId: string }
    return open311Request(customAuthProps<Open311Auth>(context.auth, 'Open311 authentication'), `/requests/${encodeURIComponent(serviceRequestId)}.json`)
  },
})

const createRequestAction = createAction({
  name: 'create_request',
  displayName: 'Create Request',
  description: 'Create an Open311 service request. Requires an Open311 API key if the provider enforces one.',
  requireAuth: true,
  props: {
    serviceCode: Property.ShortText({ displayName: 'Service Code', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    lat: Property.ShortText({ displayName: 'Latitude', required: false }),
    long: Property.ShortText({ displayName: 'Longitude', required: false }),
    addressString: Property.ShortText({ displayName: 'Address String', required: false }),
    email: Property.ShortText({ displayName: 'Reporter Email', required: false }),
    firstName: Property.ShortText({ displayName: 'Reporter First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Reporter Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Reporter Phone', required: false }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', required: false }),
    attributes: Property.Json({ displayName: 'Attributes', description: 'Optional service-definition answers as key/value pairs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const attributes = props.attributes && typeof props.attributes === 'object' && !Array.isArray(props.attributes) ? props.attributes as JsonObject : {}
    const form: JsonObject = {
      service_code: props.serviceCode,
      description: props.description,
      lat: props.lat,
      long: props.long,
      address_string: props.addressString,
      email: props.email,
      first_name: props.firstName,
      last_name: props.lastName,
      phone: props.phone,
      media_url: props.mediaUrl,
    }
    for (const [key, value] of Object.entries(attributes)) form[`attribute[${key}]`] = value
    return open311Request(customAuthProps<Open311Auth>(context.auth, 'Open311 authentication'), '/requests.json', { method: 'POST', form })
  },
})

const newOrUpdatedRequestTrigger = createTrigger({
  name: 'new_or_updated_request',
  displayName: 'New Or Updated Request',
  description: 'Poll Open311 requests and emit requests updated after the last poll. First run stores a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    serviceCode: Property.ShortText({ displayName: 'Service Code', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  sampleData: { service_request_id: '123', status: 'open', updated_datetime: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('open311:lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('open311:lastPoll') },
  async run(context) {
    const auth = customAuthProps<Open311Auth>(context.auth, 'Open311 authentication')
    const lastPoll = await context.store.get<string>('open311:lastPoll')
    const nextPoll = new Date().toISOString()
    if (!lastPoll) {
      await context.store.put('open311:lastPoll', nextPoll)
      return []
    }
    const { serviceCode, status } = context.propsValue as { serviceCode?: string; status?: string }
    const data = await open311Request(auth, '/requests.json', { query: compactObject({ service_code: serviceCode, status, start_date: lastPoll, extensions: true, page_size: 100 }) })
    await context.store.put('open311:lastPoll', nextPoll)
    const rows = Array.isArray(data) ? data : Array.isArray((data as JsonObject)?.service_requests) ? (data as JsonObject).service_requests as unknown[] : []
    return rows.filter((row) => {
      if (!row || typeof row !== 'object') return true
      const value = (row as JsonObject).updated_datetime ?? (row as JsonObject).requested_datetime
      return typeof value !== 'string' || new Date(value).getTime() >= new Date(lastPoll).getTime()
    })
  },
})

export const open311 = createPiece({
  displayName: 'Open311',
  description: 'Work with Open311 GeoReport v2 civic service requests across compatible jurisdictions.',
  logoUrl: 'https://weavz.io/integrations/open311.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Open311 Endpoint',
    description: 'Provide an HTTPS Open311 GeoReport v2 base URL. API key is only needed for providers that require it for request creation.',
    required: true,
    props: {
      endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'For example https://seeclickfix.com/open311/v2 or a city Open311 endpoint.', required: true }),
      jurisdictionId: Property.ShortText({ displayName: 'Jurisdiction ID', required: false }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: false }),
    },
  }),
  actions: [listServicesAction, getServiceDefinitionAction, listRequestsAction, getRequestAction, createRequestAction],
  triggers: [newOrUpdatedRequestTrigger],
})
