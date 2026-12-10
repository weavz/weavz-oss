import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type RazorSyncAuth = { serverName: string; token: string }
type JsonRecord = Record<string, unknown>

const resources = [
  { label: 'Customers', value: 'Customer' },
  { label: 'Contacts', value: 'Contact' },
  { label: 'Addresses', value: 'Address' },
  { label: 'Service Requests', value: 'ServiceRequest' },
  { label: 'Work Orders', value: 'WorkOrder' },
  { label: 'Invoices', value: 'Invoice' },
  { label: 'Quotes', value: 'Quote' },
  { label: 'Settings', value: 'Settings' },
]

function parseJson(value: unknown): JsonRecord | undefined {
  if (!value) return undefined
  return typeof value === 'string' ? JSON.parse(value) as JsonRecord : value as JsonRecord
}

function addParams(url: URL, params?: JsonRecord) {
  if (!params) return
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

function normalizeServerName(value: string): string {
  const stripped = value.trim().replace(/^https?:\/\//i, '').replace(/\.0\.razorsync\.com.*$/i, '')
  if (!/^[a-z0-9-]+$/i.test(stripped)) {
    throw new Error('RazorSync Server Name must contain only letters, numbers, and hyphens.')
  }
  return stripped
}

async function razorSyncRequest(auth: RazorSyncAuth, path: string, method = 'GET', body?: JsonRecord, query?: JsonRecord) {
  const server = normalizeServerName(auth.serverName)
  const url = new URL(`https://${server}.0.razorsync.com/ApiService.svc${path}`)
  addParams(url, query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Token: auth.token,
      ServerName: server,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`RazorSync API error (${response.status}): ${text}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'Retrieve RazorSync records for customer, work order, scheduling, invoice, quote, and settings resources.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Optional query string filters supported by RazorSync for the selected resource.', required: false }),
  },
  async run(context) {
    const { resource, queryParams } = context.propsValue as { resource: string; queryParams?: JsonRecord }
    return razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}`, 'GET', undefined, queryParams)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Retrieve one RazorSync record by numeric ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    id: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, id } = context.propsValue as { resource: string; id: string }
    return razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}/${encodeURIComponent(id)}`)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a RazorSync customer, contact, address, service request, work order, invoice, quote, or settings record.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    payload: Property.Json({ displayName: 'Payload', description: 'JSON payload for the selected RazorSync Create endpoint.', required: true }),
  },
  async run(context) {
    const { resource, payload } = context.propsValue as { resource: string; payload: unknown }
    return razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}/Create`, 'POST', parseJson(payload) ?? {})
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update a RazorSync record with the selected resource Update endpoint.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    id: Property.ShortText({ displayName: 'Record ID', required: true }),
    payload: Property.Json({ displayName: 'Payload', required: true }),
  },
  async run(context) {
    const { resource, id, payload } = context.propsValue as { resource: string; id: string; payload: unknown }
    return razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}/Update/${encodeURIComponent(id)}`, 'POST', parseJson(payload) ?? {})
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a RazorSync record when the selected resource exposes a Delete endpoint.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    id: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, id } = context.propsValue as { resource: string; id: string }
    return razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}/Delete/${encodeURIComponent(id)}`, 'POST')
  },
})

function pollingTrigger(name: string, displayName: string, resource: string) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when new RazorSync ${resource} records appear in polling results.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Optional filters for the selected RazorSync API.', required: false }),
    },
    sampleData: { ID: 123, _triggerEvent: name },
    async onEnable(context) {
      const result = await razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}`, 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
      const records = Array.isArray(result) ? result : Array.isArray(result?.Data) ? result.Data : []
      await context.store.put('seenIds', records.map((record: any) => String(record.ID ?? record.Id ?? record.id)).slice(0, 500))
    },
    async onDisable(context) {
      await context.store.delete('seenIds')
    },
    async run(context) {
      const result = await razorSyncRequest(context.auth as unknown as RazorSyncAuth, `/${resource}`, 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
      const records = Array.isArray(result) ? result : Array.isArray(result?.Data) ? result.Data : []
      const previous = new Set((await context.store.get('seenIds') as string[] | null) ?? [])
      const next = records.map((record: any) => String(record.ID ?? record.Id ?? record.id)).filter(Boolean)
      await context.store.put('seenIds', next.slice(0, 500))
      return records.filter((record: any) => !previous.has(String(record.ID ?? record.Id ?? record.id))).map((record: JsonRecord) => ({ ...record, _triggerEvent: name }))
    },
  })
}

export const razorSync = createPiece({
  displayName: 'RazorSync',
  description: 'Field service API for customers, work orders, scheduling, invoices, quotes, and settings.',
  logoUrl: 'https://weavz.io/integrations/razorsync.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'RazorSync Token',
    description: 'RazorSync portal server name and API token.',
    required: true,
    props: {
      serverName: Property.ShortText({ displayName: 'Server Name', description: 'Your portal/server name, without .0.razorsync.com.', required: true }),
      token: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [listRecordsAction, getRecordAction, createRecordAction, updateRecordAction, deleteRecordAction],
  triggers: [
    pollingTrigger('new_customer', 'New Customer', 'Customer'),
    pollingTrigger('new_work_order', 'New Work Order', 'WorkOrder'),
    pollingTrigger('new_invoice', 'New Invoice', 'Invoice'),
  ],
})
