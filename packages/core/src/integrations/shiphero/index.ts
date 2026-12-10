import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ShipHeroAuth = {
  bearerToken: string
}

const GRAPHQL_URL = 'https://public-api.shiphero.com/graphql'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function token(authInput: unknown): string {
  const props = customAuthProps<ShipHeroAuth>(authInput, 'ShipHero authentication')
  if (!props.bearerToken) throw new Error('ShipHero bearer token is required.')
  return props.bearerToken
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function shipheroGraphql(authInput: unknown, query: string, variables?: JsonObject) {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token(authInput)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`ShipHero API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  const record = data as JsonObject
  if (Array.isArray(record.errors) && record.errors.length > 0) throw new Error(`ShipHero GraphQL error: ${JSON.stringify(record.errors)}`)
  return data
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List ShipHero orders with basic fulfillment and shipping fields.',
  requireAuth: true,
  props: {
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    shopName: Property.ShortText({ displayName: 'Shop Name', required: false }),
    fulfillmentStatus: Property.ShortText({ displayName: 'Fulfillment Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shipheroGraphql(context.auth, `
      query ListOrders($first: Int, $after: String, $shopName: String, $fulfillmentStatus: String) {
        orders(first: $first, after: $after, shop_name: $shopName, fulfillment_status: $fulfillmentStatus) {
          request_id
          complexity
          data {
            edges {
              cursor
              node { id order_number shop_name fulfillment_status order_date total_tax total_discounts shipping_lines { title price } }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }
    `, {
      first: props.first,
      after: props.after,
      shopName: props.shopName,
      fulfillmentStatus: props.fulfillmentStatus,
    })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a ShipHero order by ID with line item and shipment fields.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string }
    return shipheroGraphql(context.auth, `
      query GetOrder($id: String!) {
        order(id: $id) {
          request_id
          complexity
          data {
            id order_number shop_name fulfillment_status order_date
            line_items { edges { node { id sku product_name quantity fulfillment_status } } }
            shipments { id shipment_id warehouse tracking_number carrier cost created_date }
          }
        }
      }
    `, { id: props.orderId })
  },
})

const listInventoryAction = createAction({
  name: 'list_inventory',
  displayName: 'List Inventory',
  description: 'List ShipHero products and inventory fields by SKU or pagination.',
  requireAuth: true,
  props: {
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    sku: Property.ShortText({ displayName: 'SKU', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shipheroGraphql(context.auth, `
      query ListInventory($first: Int, $after: String, $sku: String) {
        products(first: $first, after: $after, sku: $sku) {
          request_id
          complexity
          data {
            edges { cursor node { id sku name warehouse_products { warehouse_id warehouse_name on_hand available allocated backorder } } }
            pageInfo { hasNextPage endCursor }
          }
        }
      }
    `, { first: props.first, after: props.after, sku: props.sku })
  },
})

const executeMutationAction = createAction({
  name: 'execute_named_mutation',
  displayName: 'Execute Named Mutation',
  description: 'Run a reviewed ShipHero GraphQL mutation body, such as order_create, webhook_update_url, webhook_enable, or webhook_delete.',
  requireAuth: true,
  props: {
    mutation: Property.LongText({ displayName: 'Mutation', description: 'A concrete ShipHero GraphQL mutation document.', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { mutation: string; variables?: unknown }
    const normalized = props.mutation.trim()
    if (!normalized.startsWith('mutation ')) throw new Error('ShipHero mutation must start with "mutation ".')
    return shipheroGraphql(context.auth, normalized, jsonObject(props.variables, 'Variables'))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Register and receive a ShipHero webhook such as Inventory Update, Shipment Update, Order Packed Out, or Return Update.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    webhookName: Property.ShortText({ displayName: 'Webhook Name', description: 'Exact ShipHero webhook name, respecting spaces and capitals.', required: true }),
    shopName: Property.ShortText({ displayName: 'Shop Name', description: 'Identifier used by ShipHero to distinguish webhook endpoints.', required: false, defaultValue: 'weavz' }),
    enabled: Property.Checkbox({ displayName: 'Enable Immediately', required: false, defaultValue: true }),
  },
  sampleData: { webhook: 'Shipment Update', shipment_id: 'shp_123', order_id: 'ord_123' },
  async onEnable(context) {
    const props = context.propsValue as { webhookName: string; shopName?: string; enabled?: boolean }
    const result = await shipheroGraphql(context.auth, `
      mutation CreateWebhook($data: WebhookCreateInput!) {
        webhook_create(data: $data) {
          request_id
          complexity
          webhook { id name url shop_name enabled shared_signature_secret }
        }
      }
    `, {
      data: {
        name: props.webhookName,
        url: context.webhookUrl,
        shop_name: props.shopName || 'weavz',
        enabled: props.enabled !== false,
      },
    }) as JsonObject
    const data = jsonObject((jsonObject(result.data, 'GraphQL data') ?? {}).webhook_create, 'webhook_create')
    const webhook = jsonObject(data?.webhook, 'webhook')
    await context.store.put('webhookId', webhook?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await shipheroGraphql(context.auth, `
        mutation DeleteWebhook($id: String!) {
          webhook_delete(id: $id) { request_id complexity }
        }
      `, { id: String(webhookId) })
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const shiphero = createPiece({
  displayName: 'ShipHero',
  description: 'Warehouse management, order fulfillment, inventory, ShipHero GraphQL mutations, and operational webhooks.',
  logoUrl: 'https://weavz.io/integrations/shiphero.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'ShipHero Bearer Token',
    description: 'Use a ShipHero third-party developer bearer token from the dashboard.',
    required: true,
    props: {
      bearerToken: PieceAuth.SecretText({ displayName: 'Bearer Token', required: true }),
    },
  }),
  actions: [listOrdersAction, getOrderAction, listInventoryAction, executeMutationAction],
  triggers: [webhookEventTrigger],
})
