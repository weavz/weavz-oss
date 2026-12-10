import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST' | 'PATCH'
type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.anvyl.com/api/v1'

const TEAM_RESOURCES = [
  { label: 'Purchase Orders', value: 'purchase_orders' },
  { label: 'Order Collections', value: 'order_collections' },
  { label: 'Payment Terms', value: 'payment_terms' },
  { label: 'Parts', value: 'parts' },
  { label: 'Suppliers', value: 'suppliers' },
]

const ORDER_SUBRESOURCES = [
  { label: 'Order Items', value: 'order_items' },
  { label: 'Shipments', value: 'shipments' },
  { label: 'Milestones', value: 'milestones' },
  { label: 'Documents', value: 'documents' },
  { label: 'Comments', value: 'comments' },
]

const ORDER_ACTIONS = [
  { label: 'Issue Purchase Order', value: 'issue' },
  { label: 'Cancel Purchase Order', value: 'cancel' },
  { label: 'Start Order Workflow', value: 'start_workflow' },
  { label: 'Update Timeline', value: 'timeline', method: 'PATCH' },
  { label: 'Update Workflow', value: 'workflow', method: 'PATCH' },
]

function clean(values: JsonObject = {}) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function parseObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query))) params.set(key, String(value))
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

async function ssciRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'Sage Supply Chain Intelligence API token')
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Sage Supply Chain Intelligence API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function confirm(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as JsonObject
    for (const key of ['data', 'results', 'items', 'purchase_orders', 'shipments', 'parts', 'suppliers']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const listTeamRecordsAction = createAction({
  name: 'list_team_records',
  displayName: 'List Team Records',
  description: 'List Sage Supply Chain Intelligence team records such as purchase orders, order collections, payment terms, parts, or suppliers.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: TEAM_RESOURCES } }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 500 on documented purchase order endpoints.', required: false, defaultValue: 100 }),
    query: Property.Json({ displayName: 'Filters', description: 'Optional filter[...] query parameters from the Sage Supply Chain Intelligence docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/${props.resource}`, 'GET', undefined, {
      page: props.page ?? 1,
      per_page: props.perPage ?? 100,
      ...parseObject(props.query, 'Filters'),
    })
  },
})

const getTeamRecordAction = createAction({
  name: 'get_team_record',
  displayName: 'Get Team Record',
  description: 'Get one Sage Supply Chain Intelligence purchase order, part, supplier, payment term, or order collection record.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: TEAM_RESOURCES } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/${props.resource}/${encodeURIComponent(String(props.recordId))}`)
  },
})

const createPurchaseOrderAction = createAction({
  name: 'create_purchase_order',
  displayName: 'Create Purchase Order',
  description: 'Create a new Sage Supply Chain Intelligence purchase order record.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    body: Property.Json({ displayName: 'Purchase Order Body', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Purchase Order', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmCreate, 'Create Purchase Order')
    return ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/purchase_orders`, 'POST', parseObject(props.body, 'Purchase Order Body'))
  },
})

const patchTeamRecordAction = createAction({
  name: 'patch_team_record',
  displayName: 'Patch Team Record',
  description: 'Patch a Sage Supply Chain Intelligence team record such as a purchase order, part, supplier, or payment term.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: TEAM_RESOURCES } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    body: Property.Json({ displayName: 'Patch Body', required: true }),
    confirmPatch: Property.Checkbox({ displayName: 'Confirm Patch', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmPatch, 'Patch Team Record')
    return ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/${props.resource}/${encodeURIComponent(String(props.recordId))}`, 'PATCH', parseObject(props.body, 'Patch Body'))
  },
})

const listOrderSubresourceAction = createAction({
  name: 'list_order_subresource',
  displayName: 'List Order Subresource',
  description: 'List order items, shipments, milestones, documents, or comments associated with a purchase order.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    orderId: Property.ShortText({ displayName: 'Purchase Order ID', required: true }),
    subresource: Property.StaticDropdown({ displayName: 'Subresource', required: true, options: { options: ORDER_SUBRESOURCES } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/purchase_orders/${encodeURIComponent(String(props.orderId))}/${props.subresource}`, 'GET', undefined, parseObject(props.query, 'Query Parameters'))
  },
})

const submitOrderActionAction = createAction({
  name: 'submit_order_action',
  displayName: 'Submit Order Action',
  description: 'Issue, cancel, start workflow, or update timeline/workflow for a Sage Supply Chain Intelligence purchase order.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    orderId: Property.ShortText({ displayName: 'Purchase Order ID', required: true }),
    action: Property.StaticDropdown({ displayName: 'Action', required: true, options: { options: ORDER_ACTIONS.map(({ label, value }) => ({ label, value })) } }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
    confirmAction: Property.Checkbox({ displayName: 'Confirm Order Action', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmAction, 'Order action')
    const action = ORDER_ACTIONS.find((candidate) => candidate.value === props.action)
    if (!action) throw new Error('Unsupported order action.')
    return ssciRequest(
      context.auth,
      `/teams/${encodeURIComponent(String(props.teamId))}/purchase_orders/${encodeURIComponent(String(props.orderId))}/${action.value}`,
      (action.method as HttpMethod | undefined) ?? 'POST',
      parseObject(props.body, 'Request Body'),
    )
  },
})

const newOrUpdatedPurchaseOrderTrigger = createTrigger({
  name: 'new_or_updated_purchase_order',
  displayName: 'New or Updated Purchase Order',
  description: 'Poll Sage Supply Chain Intelligence purchase orders using updated_from filtering and emit newly changed orders.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    query: Property.Json({ displayName: 'Additional Filters', required: false }),
  },
  sampleData: { id: 123, updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await ssciRequest(context.auth, `/teams/${encodeURIComponent(String(props.teamId))}/purchase_orders`, 'GET', undefined, {
      page: 1,
      per_page: 100,
      'filter[updated_from]': lastPoll,
      ...parseObject(props.query, 'Additional Filters'),
    })
    await context.store.put('lastPoll', now)
    return itemsFrom(data)
  },
})

export const sageSupplyChainIntelligence = createPiece({
  displayName: 'Sage Supply Chain Intelligence',
  description: 'Supply-chain execution API formerly Anvyl for purchase orders, order items, shipments, milestones, parts, suppliers, and order lifecycle actions.',
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Sage Supply Chain Intelligence API bearer token.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/sage-supply-chain-intelligence.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [
    listTeamRecordsAction,
    getTeamRecordAction,
    createPurchaseOrderAction,
    patchTeamRecordAction,
    listOrderSubresourceAction,
    submitOrderActionAction,
  ],
  triggers: [newOrUpdatedPurchaseOrderTrigger],
})
