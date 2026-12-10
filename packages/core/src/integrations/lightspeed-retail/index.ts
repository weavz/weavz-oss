import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

function token(auth: unknown) {
  return (auth as { access_token: string }).access_token
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') search.set(key, String(value))
  })
  const text = search.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

function baseUrl(domainPrefix: string) {
  if (!/^[a-z0-9-]+$/i.test(domainPrefix)) throw new Error('Domain Prefix may only contain letters, numbers, and hyphens.')
  return `https://${domainPrefix}.retail.lightspeed.app`
}

async function lightspeedRetailRequest(accessToken: string, domainPrefix: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl(domainPrefix)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lightspeed Retail API error (${response.status}): ${text}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

function recordsFrom(data: unknown) {
  if (Array.isArray(data)) return data as JsonObject[]
  if (data && typeof data === 'object') {
    const object = data as JsonObject
    for (const key of ['data', 'products', 'customers', 'sales']) {
      if (Array.isArray(object[key])) return object[key] as JsonObject[]
    }
  }
  return []
}

async function pollResource(context: any, storeKey: string, path: string) {
  const props = context.propsValue as { domainPrefix: string; after?: number; pageSize?: number }
  const data = await lightspeedRetailRequest(token(context.auth), props.domainPrefix, `${path}${query({ after: props.after, page_size: props.pageSize ?? 50 })}`)
  const records = recordsFrom(data)
  const previous = await context.store.get(storeKey) as Record<string, string> | null
  const next: Record<string, string> = {}
  const events: JsonObject[] = []
  records.forEach((record, index) => {
    const id = String(record.id ?? record.product_id ?? record.sale_id ?? index)
    const version = String(record.version ?? record.updated_at ?? JSON.stringify(record))
    next[id] = version
    if (previous && previous[id] !== version) events.push({ ...record, _dedupe_key: `lightspeed-retail:${storeKey}:${id}:${version}` })
  })
  await context.store.put(storeKey, { ...(previous ?? {}), ...next })
  return previous ? events : []
}

const domainPrefixProp = Property.ShortText({
  displayName: 'Domain Prefix',
  description: 'Store domain prefix from the OAuth callback, e.g. "example" for example.retail.lightspeed.app.',
  required: true,
})

const pageProps = {
  after: Property.Number({ displayName: 'After Version', description: 'Optional X-Series version cursor for pagination/sync.', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
}

const getCurrentUserAction = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the authenticated Lightspeed Retail user.',
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp },
  async run(context) {
    const { domainPrefix } = context.propsValue as { domainPrefix: string }
    return lightspeedRetailRequest(token(context.auth), domainPrefix, '/api/2.0/me')
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products from Lightspeed Retail X-Series.',
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp, ...pageProps },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; after?: number; pageSize?: number }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/products${query({ after: props.after, page_size: props.pageSize ?? 50 })}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get one product by exact product ID.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; productId: string }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/products/${encodeURIComponent(props.productId)}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a product in Lightspeed Retail. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    product: Property.Json({ displayName: 'Product', description: 'Lightspeed Retail product payload.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; product: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Lightspeed Retail product')
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, '/api/2.0/products', 'POST', props.product)
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update one product by exact product ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; productId: string; fields: JsonObject; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Lightspeed Retail product')
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/products/${encodeURIComponent(props.productId)}`, 'PUT', props.fields)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List customers from Lightspeed Retail. PII returned depends on granted scopes.',
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp, ...pageProps },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; after?: number; pageSize?: number }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/customers${query({ after: props.after, page_size: props.pageSize ?? 50 })}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one customer by exact customer ID.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; customerId: string }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/customers/${encodeURIComponent(props.customerId)}`)
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a customer in Lightspeed Retail. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    customer: Property.Json({ displayName: 'Customer', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; customer: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Lightspeed Retail customer')
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, '/api/2.0/customers', 'POST', props.customer)
  },
})

const updateCustomerAction = createAction({
  name: 'update_customer',
  displayName: 'Update Customer',
  description: 'Update one customer by exact customer ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; customerId: string; fields: JsonObject; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Lightspeed Retail customer')
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/customers/${encodeURIComponent(props.customerId)}`, 'PUT', props.fields)
  },
})

const listSalesAction = createAction({
  name: 'list_sales',
  displayName: 'List Sales',
  description: 'List Lightspeed Retail sales with optional version pagination.',
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp, ...pageProps },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; after?: number; pageSize?: number }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/sales${query({ after: props.after, page_size: props.pageSize ?? 50 })}`)
  },
})

const getSaleAction = createAction({
  name: 'get_sale',
  displayName: 'Get Sale',
  description: 'Get one sale by exact sale ID.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    saleId: Property.ShortText({ displayName: 'Sale ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; saleId: string }
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, `/api/2.0/sales/${encodeURIComponent(props.saleId)}`)
  },
})

const createSaleAction = createAction({
  name: 'create_sale',
  displayName: 'Create Sale',
  description: 'Create a sale. Requires explicit confirmation because it changes commerce records.',
  requireAuth: true,
  props: {
    domainPrefix: domainPrefixProp,
    sale: Property.Json({ displayName: 'Sale', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Sale', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { domainPrefix: string; sale: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Lightspeed Retail sale')
    return lightspeedRetailRequest(token(context.auth), props.domainPrefix, '/api/2.0/sales', 'POST', props.sale)
  },
})

const listOutletsAction = createAction({
  name: 'list_outlets',
  displayName: 'List Outlets',
  description: 'List store outlets/locations.',
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp },
  async run(context) {
    const { domainPrefix } = context.propsValue as { domainPrefix: string }
    return lightspeedRetailRequest(token(context.auth), domainPrefix, '/api/2.0/outlets')
  },
})

const newOrUpdatedProductsTrigger = createTrigger({
  name: 'new_or_updated_products',
  displayName: 'New or Updated Products',
  description: 'Poll Lightspeed Retail products and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp, ...pageProps },
  sampleData: { id: 'product-1', version: 123, _dedupe_key: 'lightspeed-retail:products:product-1:123' },
  async test(context) {
    return pollResource(context, 'products', '/api/2.0/products')
  },
  async onEnable(context) {
    await pollResource(context, 'products', '/api/2.0/products')
  },
  async onDisable() {},
  async run(context) {
    return pollResource(context, 'products', '/api/2.0/products')
  },
})

const newOrUpdatedSalesTrigger = createTrigger({
  name: 'new_or_updated_sales',
  displayName: 'New or Updated Sales',
  description: 'Poll Lightspeed Retail sales and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { domainPrefix: domainPrefixProp, ...pageProps },
  sampleData: { id: 'sale-1', version: 456, _dedupe_key: 'lightspeed-retail:sales:sale-1:456' },
  async test(context) {
    return pollResource(context, 'sales', '/api/2.0/sales')
  },
  async onEnable(context) {
    await pollResource(context, 'sales', '/api/2.0/sales')
  },
  async onDisable() {},
  async run(context) {
    return pollResource(context, 'sales', '/api/2.0/sales')
  },
})

export const lightspeedRetail = createPiece({
  displayName: 'Lightspeed Retail',
  description: 'Manage Lightspeed Retail X-Series products, customers, sales, and locations.',
  auth: PieceAuth.OAuth2({
    displayName: 'Lightspeed Retail OAuth2',
    required: true,
    authUrl: 'https://secure.retail.lightspeed.app/connect',
    tokenUrl: 'https://secure.retail.lightspeed.app/api/1.0/token',
    scope: [],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/lightspeed-retail.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    getCurrentUserAction,
    listProductsAction,
    getProductAction,
    createProductAction,
    updateProductAction,
    listCustomersAction,
    getCustomerAction,
    createCustomerAction,
    updateCustomerAction,
    listSalesAction,
    getSaleAction,
    createSaleAction,
    listOutletsAction,
  ],
  triggers: [newOrUpdatedProductsTrigger, newOrUpdatedSalesTrigger],
})
