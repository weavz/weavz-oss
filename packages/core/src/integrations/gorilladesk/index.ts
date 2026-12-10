import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.gorilladesk.com/v1'

type GorillaDeskAuth = { apiKey: string }
type JsonRecord = Record<string, unknown>

const resourceOptions = [
  { label: 'Customers', value: 'customers' },
  { label: 'Users / Technicians', value: 'users' },
  { label: 'Company', value: 'company' },
  { label: 'Phone Types', value: 'phone-types' },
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

async function gorillaDeskRequest(auth: GorillaDeskAuth, path: string, method = 'GET', body?: JsonRecord, query?: JsonRecord) {
  const url = new URL(`${BASE_URL}${path}`)
  addParams(url, query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`GorillaDesk API error (${response.status}): ${text}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List GorillaDesk customers, users, company profile, or reference data with optional query parameters.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resourceOptions } }),
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Optional query parameters such as page, per_page, search, include, or date filters supported by the endpoint.', required: false }),
  },
  async run(context) {
    const { resource, queryParams } = context.propsValue as { resource: string; queryParams?: JsonRecord }
    return gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, `/${resource}`, 'GET', undefined, queryParams)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Retrieve a single GorillaDesk record by ID. Company and phone-types should use List Records.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resourceOptions.filter(option => !['company', 'phone-types'].includes(option.value)) } }),
    id: Property.ShortText({ displayName: 'Record ID', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Optional include or expand parameters supported by the endpoint.', required: false }),
  },
  async run(context) {
    const { resource, id, queryParams } = context.propsValue as { resource: string; id: string; queryParams?: JsonRecord }
    return gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, `/${resource}/${encodeURIComponent(id)}`, 'GET', undefined, queryParams)
  },
})

const upsertCustomerAction = createAction({
  name: 'upsert_customer',
  displayName: 'Create or Update Customer',
  description: 'Create a new GorillaDesk customer or update an existing one using the public customer payload fields.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', description: 'Leave empty to create a customer.', required: false }),
    customer: Property.Json({ displayName: 'Customer Payload', description: 'Customer JSON payload from the GorillaDesk customer schema, including contacts or locations when supported.', required: true }),
  },
  async run(context) {
    const { customerId, customer } = context.propsValue as { customerId?: string; customer: unknown }
    const body = parseJson(customer) ?? {}
    const path = customerId ? `/customers/${encodeURIComponent(customerId)}` : '/customers'
    return gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, path, customerId ? 'PUT' : 'POST', body)
  },
})

const createCustomerNoteAction = createAction({
  name: 'create_customer_note',
  displayName: 'Create Customer Note',
  description: 'Create a note on a GorillaDesk customer record.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    note: Property.Json({ displayName: 'Note Payload', description: 'Note JSON payload, including message/body and notification fields supported by GorillaDesk.', required: true }),
  },
  async run(context) {
    const { customerId, note } = context.propsValue as { customerId: string; note: unknown }
    return gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, `/customers/${encodeURIComponent(customerId)}/notes`, 'POST', parseJson(note) ?? {})
  },
})

function pollingTrigger(name: string, displayName: string, resource: string) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when GorillaDesk ${resource} records appear or are updated in polling results.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Optional provider-supported filters. The trigger tracks seen IDs and suppresses first-run records.', required: false }),
    },
    sampleData: { id: '0nk8PGvAO', _triggerEvent: name },
    async onEnable(context) {
      const result = await gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, `/${resource}`, 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
      const records = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []
      await context.store.put('seenIds', records.map((record: any) => String(record.id)).slice(0, 500))
    },
    async onDisable(context) {
      await context.store.delete('seenIds')
    },
    async run(context) {
      const result = await gorillaDeskRequest(context.auth as unknown as GorillaDeskAuth, `/${resource}`, 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
      const records = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []
      const previous = new Set((await context.store.get('seenIds') as string[] | null) ?? [])
      const next = records.map((record: any) => String(record.id)).filter(Boolean)
      await context.store.put('seenIds', next.slice(0, 500))
      return records.filter((record: any) => record?.id && !previous.has(String(record.id))).map((record: JsonRecord) => ({ ...record, _triggerEvent: name }))
    },
  })
}

export const gorillaDesk = createPiece({
  displayName: 'GorillaDesk',
  description: 'Field service CRM for customers, technicians, company records, and customer notes.',
  logoUrl: 'https://weavz.io/integrations/gorilladesk.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'GorillaDesk API Key',
    description: 'Token authentication from the GorillaDesk API add-on page.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listRecordsAction, getRecordAction, upsertCustomerAction, createCustomerNoteAction],
  triggers: [
    pollingTrigger('new_or_updated_customer', 'New or Updated Customer', 'customers'),
  ],
})
