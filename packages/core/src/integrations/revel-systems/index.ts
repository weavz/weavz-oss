import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type RevelAuth = { baseUrl: string; apiKey: string; apiSecret: string }

function authProps(auth: unknown) {
  return customAuthProps<RevelAuth>(auth, 'Revel Systems authentication')
}

function query(values: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function revelRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const { baseUrl, apiKey, apiSecret } = authProps(auth)
  if (!path.startsWith('/')) throw new Error('Path must start with /.')
  const serviceUrl = normalizePublicHttpsServiceUrl(baseUrl, 'Revel Systems tenant URL')
  const response = await fetch(`${serviceUrl}${path}`, {
    method,
    headers: {
      'API-AUTHENTICATION': `${apiKey}:${apiSecret}`,
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Revel API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const limitOffsetProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Optional endpoint-supported timestamp filter.', required: false }),
}

function listAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: limitOffsetProps,
    async run(context) {
      const props = context.propsValue as { limit?: number; offset?: number; updatedSince?: string }
      return revelRequest(context.auth, `/resources/${resource}/${query({
        limit: props.limit ?? 100,
        offset: props.offset ?? 0,
        updated_since: props.updatedSince,
      })}`)
    },
  })
}

function getAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: 'ID', required: true }) },
    async run(context) {
      const props = context.propsValue as { id: string }
      return revelRequest(context.auth, `/resources/${resource}/${encodeURIComponent(props.id)}/`)
    },
  })
}

function mutateAction(name: string, displayName: string, resource: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', description: 'Required for update/delete actions.', required: method !== 'POST' }),
      fields: Property.Json({ displayName: 'Fields', required: method !== 'DELETE' }),
      confirmAction: Property.Checkbox({ displayName: 'Confirm Action', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as { id?: string; fields?: JsonObject; confirmAction?: boolean }
      requireConfirm(props.confirmAction, displayName)
      const suffix = method === 'POST' ? '' : `${encodeURIComponent(props.id || '')}/`
      return revelRequest(context.auth, `/resources/${resource}/${suffix}`, method, props.fields ?? {})
    },
  })
}

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Revel Systems API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: string; path: string; body?: JsonObject; confirmMutation?: boolean }
    if (props.method !== 'GET') requireConfirm(props.confirmMutation, `Custom ${props.method} Revel API call`)
    return revelRequest(context.auth, props.path, props.method, props.body)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Revel webhook or callback payloads for POS resource changes.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { resource: 'order', id: 123, action: 'updated' },
  async onEnable() {},
  async onDisable() {},
  async run(context) { return [context.payload.body] },
})

export const revelSystems = createPiece({
  displayName: 'Revel Systems',
  description: 'Manage Revel POS orders, weborders, customers, products, inventory, payments, tables, employees, and callbacks.',
  logoUrl: 'https://weavz.io/integrations/revel-systems.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Revel API Key and Secret',
    description: 'Use your Revel establishment API base URL plus API key and secret.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Example: https://yourdomain.revelup.com', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
    },
  }),
  actions: [
    listAction('list_orders', 'List Orders', 'Order', 'List Revel POS orders.'),
    getAction('get_order', 'Get Order', 'Order', 'Get a Revel order by ID.'),
    listAction('list_weborders', 'List Weborders', 'WebOrder', 'List Revel online ordering weborders.'),
    getAction('get_weborder', 'Get Weborder', 'WebOrder', 'Get a weborder by ID.'),
    mutateAction('create_weborder', 'Create Weborder', 'WebOrder', 'POST', 'Create a Revel weborder. Requires confirmation.'),
    mutateAction('update_weborder', 'Update Weborder', 'WebOrder', 'PATCH', 'Update a Revel weborder. Requires confirmation.'),
    listAction('list_customers', 'List Customers', 'Customer', 'List Revel customers.'),
    getAction('get_customer', 'Get Customer', 'Customer', 'Get a Revel customer by ID.'),
    mutateAction('create_customer', 'Create Customer', 'Customer', 'POST', 'Create a Revel customer. Requires confirmation.'),
    mutateAction('update_customer', 'Update Customer', 'Customer', 'PATCH', 'Update a Revel customer. Requires confirmation.'),
    listAction('list_products', 'List Products', 'Product', 'List Revel products/menu items.'),
    getAction('get_product', 'Get Product', 'Product', 'Get a Revel product by ID.'),
    mutateAction('update_product', 'Update Product', 'Product', 'PATCH', 'Update a Revel product. Requires confirmation.'),
    listAction('list_current_stock', 'List Current Stock', 'CurrentStock', 'List current inventory stock records.'),
    listAction('list_tables', 'List Tables', 'Table', 'List Revel tables.'),
    listAction('list_payments', 'List Payments', 'Payment', 'List Revel payments.'),
    customApiCallAction,
  ],
  triggers: [webhookTrigger],
})
