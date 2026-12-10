import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.attio.com/v2'

type AttioMethod = 'GET' | 'POST' | 'PATCH' | 'PUT'

async function attioRequest(token: string, path: string, method: AttioMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Attio API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function cleanObject(input: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    body[key] = value
  }
  return body
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records for a standard or custom object, with optional Attio filter and sort bodies.',
  requireAuth: true,
  props: {
    object: Property.ShortText({ displayName: 'Object', description: 'Object slug or UUID, e.g. people, companies, deals.', required: true }),
    filter: Property.Json({ displayName: 'Filter', description: 'Optional Attio filter object.', required: false }),
    sorts: Property.Json({ displayName: 'Sorts', description: 'Optional Attio sorts array.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Defaults to 50; Attio record queries default to 500.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { object, filter, sorts, limit, offset } = context.propsValue as unknown as {
      object: string
      filter?: Record<string, unknown>
      sorts?: unknown[]
      limit?: number
      offset?: number
    }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), `/objects/${encodeURIComponent(object)}/records/query`, 'POST', cleanObject({
      filter,
      sorts,
      limit: limit ?? 50,
      offset: offset ?? 0,
    }))
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one Attio record by object slug and record ID.',
  requireAuth: true,
  props: {
    object: Property.ShortText({ displayName: 'Object', description: 'Object slug or UUID, e.g. people, companies, deals.', required: true }),
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { object, record_id } = context.propsValue as unknown as { object: string; record_id: string }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), `/objects/${encodeURIComponent(object)}/records/${encodeURIComponent(record_id)}`)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a record using Attio values keyed by attribute slug or ID.',
  requireAuth: true,
  props: {
    object: Property.ShortText({ displayName: 'Object', description: 'Object slug or UUID, e.g. people, companies, deals.', required: true }),
    values: Property.Json({ displayName: 'Values', description: 'Attio values object keyed by attribute slug or ID.', required: true }),
  },
  async run(context) {
    const { object, values } = context.propsValue as unknown as { object: string; values: Record<string, unknown> }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), `/objects/${encodeURIComponent(object)}/records`, 'POST', { data: { values } })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update a record using Attio values keyed by attribute slug or ID.',
  requireAuth: true,
  props: {
    object: Property.ShortText({ displayName: 'Object', description: 'Object slug or UUID, e.g. people, companies, deals.', required: true }),
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
    values: Property.Json({ displayName: 'Values', description: 'Attio values object keyed by attribute slug or ID.', required: true }),
  },
  async run(context) {
    const { object, record_id, values } = context.propsValue as unknown as {
      object: string
      record_id: string
      values: Record<string, unknown>
    }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), `/objects/${encodeURIComponent(object)}/records/${encodeURIComponent(record_id)}`, 'PATCH', { data: { values } })
  },
})

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create an Attio person record from a values object. Use attribute slugs such as name and email_addresses.',
  requireAuth: true,
  props: {
    values: Property.Json({
      displayName: 'Values',
      description: 'Example: {"name":[{"first_name":"Ada","last_name":"Lovelace"}],"email_addresses":[{"email_address":"ada@example.com"}]}',
      required: true,
    }),
  },
  async run(context) {
    const { values } = context.propsValue as unknown as { values: Record<string, unknown> }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), '/objects/people/records', 'POST', { data: { values } })
  },
})

const createCompanyAction = createAction({
  name: 'create_company',
  displayName: 'Create Company',
  description: 'Create an Attio company record from a values object. Use attribute slugs such as name and domains.',
  requireAuth: true,
  props: {
    values: Property.Json({
      displayName: 'Values',
      description: 'Example: {"name":[{"value":"Acme"}],"domains":[{"domain":"acme.com"}]}',
      required: true,
    }),
  },
  async run(context) {
    const { values } = context.propsValue as unknown as { values: Record<string, unknown> }
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), '/objects/companies/records', 'POST', { data: { values } })
  },
})

const listListsAction = createAction({
  name: 'list_lists',
  displayName: 'List Lists',
  description: 'List Attio lists available to the workspace.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams({ limit: String(limit ?? 50), offset: String(offset ?? 0) })
    return attioRequest(secretTextValue(context.auth, 'Attio access token'), `/lists?${params}`)
  },
})

export const attio = createPiece({
  displayName: 'Attio',
  description: 'Flexible CRM records, companies, people, deals, and list workflows',
  logoUrl: 'https://weavz.io/integrations/attio.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Attio API key or OAuth access token with the required record/list scopes.',
    required: true,
  }),
  actions: [
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    createPersonAction,
    createCompanyAction,
    listListsAction,
  ],
  triggers: [],
})
