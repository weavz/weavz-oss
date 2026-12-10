import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Shopify — Manage your online store, products, orders, and customers
// ============================================================================

// --- Auth ---

const shopifyAuth = PieceAuth.CustomAuth({
  displayName: 'Shopify Admin API',
  required: true,
  props: {
    shopName: Property.ShortText({
      displayName: 'Shop Name',
      description: 'Your Shopify store name (the part before .myshopify.com), e.g. my-store',
      required: true,
    }),
    adminToken: PieceAuth.SecretText({
      displayName: 'Admin API Access Token',
      description: 'Shopify Admin API access token',
      required: true,
    }),
  },
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { shopName: string; adminToken: string; baseUrl: string } {
  const auth = context.auth as { shopName: string; adminToken: string }
  const shopName = auth.shopName.replace('.myshopify.com', '').trim()
  return { ...auth, shopName, baseUrl: `https://${shopName}.myshopify.com/admin/api/2024-01` }
}

async function shopifyRequest(baseUrl: string, token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json()
  if (!res.ok) throw new Error(`Shopify API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

// Shopify uses Link header with page_info for cursor pagination
async function shopifyPaginatedFetch(baseUrl: string, token: string, path: string, dataKey: string, maxItems = 500): Promise<any[]> {
  const results: any[] = []
  let url = `${baseUrl}${path}${path.includes('?') ? '&' : '?'}limit=250`

  while (results.length < maxItems && url) {
    const res = await fetch(url, {
      headers: { 'X-Shopify-Access-Token': token, 'User-Agent': 'Weavz/1.0' },
    })
    const data = await res.json() as any
    if (!res.ok) throw new Error(`Shopify API error (${res.status}): ${JSON.stringify(data)}`)
    results.push(...(data[dataKey] || []))

    // Parse Link header for next page
    const linkHeader = res.headers.get('Link') || ''
    const nextMatch = linkHeader.match(/<([^>]+)>;\s*rel="next"/)
    url = nextMatch ? nextMatch[1] : ''
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const productDropdown = Property.Dropdown({
  displayName: 'Product',
  required: true,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { shopName: string; adminToken: string }
    if (!a?.adminToken) return { disabled: true, placeholder: 'Connect Shopify first', options: [] }
    const shopName = a.shopName.replace('.myshopify.com', '').trim()
    const baseUrl = `https://${shopName}.myshopify.com/admin/api/2024-01`

    const searchValue = ctx?.searchValue
    if (searchValue && searchValue.length >= 1) {
      const data = await shopifyRequest(baseUrl, a.adminToken, `/products.json?title=${encodeURIComponent(searchValue)}&limit=30`)
      return {
        disabled: false,
        options: (data.products || []).map((p: any) => ({ label: p.title, value: String(p.id) })),
      }
    }

    const data = await shopifyRequest(baseUrl, a.adminToken, '/products.json?limit=30&order=updated_at+desc')
    return {
      disabled: false,
      options: (data.products || []).map((p: any) => ({ label: p.title, value: String(p.id) })),
    }
  },
} as any)

const customerDropdown = Property.Dropdown({
  displayName: 'Customer',
  required: true,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { shopName: string; adminToken: string }
    if (!a?.adminToken) return { disabled: true, placeholder: 'Connect Shopify first', options: [] }
    const shopName = a.shopName.replace('.myshopify.com', '').trim()
    const baseUrl = `https://${shopName}.myshopify.com/admin/api/2024-01`

    const searchValue = ctx?.searchValue
    if (searchValue && searchValue.length >= 1) {
      const data = await shopifyRequest(baseUrl, a.adminToken, `/customers/search.json?query=${encodeURIComponent(searchValue)}&limit=30`)
      return {
        disabled: false,
        options: (data.customers || []).map((c: any) => ({ label: `${c.first_name} ${c.last_name} (${c.email})`, value: String(c.id) })),
      }
    }

    const data = await shopifyRequest(baseUrl, a.adminToken, '/customers.json?limit=30&order=updated_at+desc')
    return {
      disabled: false,
      options: (data.customers || []).map((c: any) => ({ label: `${c.first_name} ${c.last_name} (${c.email})`, value: String(c.id) })),
    }
  },
} as any)

const locationDropdown = Property.Dropdown({
  displayName: 'Location',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { shopName: string; adminToken: string }
    if (!a?.adminToken) return { disabled: true, placeholder: 'Connect Shopify first', options: [] }
    const shopName = a.shopName.replace('.myshopify.com', '').trim()
    const baseUrl = `https://${shopName}.myshopify.com/admin/api/2024-01`

    const data = await shopifyRequest(baseUrl, a.adminToken, '/locations.json')
    return {
      disabled: false,
      options: (data.locations || []).map((l: any) => ({ label: l.name, value: String(l.id) })),
    }
  },
} as any)

// ============================================================================
// Actions — Products (6)
// ============================================================================

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a single product by ID',
  requireAuth: true,
  props: {
    product_id: Property.ShortText({ displayName: 'Product ID', description: 'Shopify product ID', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { product_id } = context.propsValue as any
    const data = await shopifyRequest(baseUrl, adminToken, `/products/${product_id}.json`)
    return data.product
  },
})

const getProductsAction = createAction({
  name: 'get_products',
  displayName: 'Get Products',
  description: 'List products with optional filters',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', description: 'Filter by title', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Draft', value: 'draft' },
        { label: 'Archived', value: 'archived' },
      ] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { title, status, limit } = context.propsValue as any
    const params = new URLSearchParams()
    if (title) params.set('title', title)
    if (status) params.set('status', status)
    params.set('limit', String(limit ?? 50))
    const data = await shopifyRequest(baseUrl, adminToken, `/products.json?${params}`)
    return data.products
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a new product',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body_html: Property.LongText({ displayName: 'Description (HTML)', description: 'Product description in HTML', required: false }),
    vendor: Property.ShortText({ displayName: 'Vendor', required: false }),
    product_type: Property.ShortText({ displayName: 'Product Type', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'draft',
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Draft', value: 'draft' },
        { label: 'Archived', value: 'archived' },
      ] },
    }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { title, body_html, vendor, product_type, tags, status } = context.propsValue as any
    const product: Record<string, unknown> = { title }
    if (body_html) product.body_html = body_html
    if (vendor) product.vendor = vendor
    if (product_type) product.product_type = product_type
    if (tags) product.tags = tags
    if (status) product.status = status
    return shopifyRequest(baseUrl, adminToken, '/products.json', 'POST', { product })
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update an existing product',
  requireAuth: true,
  props: {
    product_id: Property.ShortText({ displayName: 'Product ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    body_html: Property.LongText({ displayName: 'Description (HTML)', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Draft', value: 'draft' },
        { label: 'Archived', value: 'archived' },
      ] },
    }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { product_id, title, body_html, status, tags } = context.propsValue as any
    const product: Record<string, unknown> = {}
    if (title !== undefined && title !== '') product.title = title
    if (body_html !== undefined && body_html !== '') product.body_html = body_html
    if (status) product.status = status
    if (tags !== undefined && tags !== '') product.tags = tags
    return shopifyRequest(baseUrl, adminToken, `/products/${product_id}.json`, 'PUT', { product })
  },
})

const uploadProductImageAction = createAction({
  name: 'upload_product_image',
  displayName: 'Upload Product Image',
  description: 'Upload an image to a product by URL',
  requireAuth: true,
  props: {
    product_id: Property.ShortText({ displayName: 'Product ID', required: true }),
    image_url: Property.ShortText({ displayName: 'Image URL', description: 'URL of image to upload', required: true }),
    alt: Property.ShortText({ displayName: 'Alt Text', description: 'Alt text for the image', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { product_id, image_url, alt } = context.propsValue as any
    const image: Record<string, unknown> = { src: image_url }
    if (alt) image.alt = alt
    return shopifyRequest(baseUrl, adminToken, `/products/${product_id}/images.json`, 'POST', { image })
  },
})

const getProductVariantAction = createAction({
  name: 'get_product_variant',
  displayName: 'Get Product Variant',
  description: 'Get a specific product variant',
  requireAuth: true,
  props: {
    product_id: Property.ShortText({ displayName: 'Product ID', required: true }),
    variant_id: Property.ShortText({ displayName: 'Variant ID', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { product_id, variant_id } = context.propsValue as any
    return shopifyRequest(baseUrl, adminToken, `/products/${product_id}/variants/${variant_id}.json`)
  },
})

// ============================================================================
// Actions — Customers (4)
// ============================================================================

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a single customer by ID',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { customer_id } = context.propsValue as any
    return shopifyRequest(baseUrl, adminToken, `/customers/${customer_id}.json`)
  },
})

const getCustomersAction = createAction({
  name: 'get_customers',
  displayName: 'Get Customers',
  description: 'List or search customers',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { query, limit } = context.propsValue as any
    const l = limit ?? 50
    if (query) {
      const data = await shopifyRequest(baseUrl, adminToken, `/customers/search.json?query=${encodeURIComponent(query)}&limit=${l}`)
      return data.customers
    }
    const data = await shopifyRequest(baseUrl, adminToken, `/customers.json?limit=${l}`)
    return data.customers
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a new customer',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { email, first_name, last_name, phone, tags, note } = context.propsValue as any
    const customer: Record<string, unknown> = { email }
    if (first_name) customer.first_name = first_name
    if (last_name) customer.last_name = last_name
    if (phone) customer.phone = phone
    if (tags) customer.tags = tags
    if (note) customer.note = note
    return shopifyRequest(baseUrl, adminToken, '/customers.json', 'POST', { customer })
  },
})

const updateCustomerAction = createAction({
  name: 'update_customer',
  displayName: 'Update Customer',
  description: 'Update an existing customer',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { customer_id, first_name, last_name, email, tags, note } = context.propsValue as any
    const customer: Record<string, unknown> = {}
    if (first_name !== undefined && first_name !== '') customer.first_name = first_name
    if (last_name !== undefined && last_name !== '') customer.last_name = last_name
    if (email !== undefined && email !== '') customer.email = email
    if (tags !== undefined && tags !== '') customer.tags = tags
    if (note !== undefined && note !== '') customer.note = note
    return shopifyRequest(baseUrl, adminToken, `/customers/${customer_id}.json`, 'PUT', { customer })
  },
})

// ============================================================================
// Actions — Orders (6)
// ============================================================================

const getCustomerOrdersAction = createAction({
  name: 'get_customer_orders',
  displayName: 'Get Customer Orders',
  description: 'List orders for a specific customer',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'any',
      options: { options: [
        { label: 'Any', value: 'any' },
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
        { label: 'Cancelled', value: 'cancelled' },
      ] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { customer_id, status, limit } = context.propsValue as any
    const s = status || 'any'
    const l = limit ?? 50
    const data = await shopifyRequest(baseUrl, adminToken, `/customers/${customer_id}/orders.json?status=${s}&limit=${l}`)
    return data.orders
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a new order',
  requireAuth: true,
  props: {
    line_items: Property.Json({ displayName: 'Line Items', description: 'Array of line items, e.g. [{"variant_id": 123, "quantity": 1}]', required: true }),
    customer_id: Property.ShortText({ displayName: 'Customer ID', description: 'Existing customer ID', required: false }),
    email: Property.ShortText({ displayName: 'Email', description: 'Customer email if no customer_id', required: false }),
    financial_status: Property.StaticDropdown({
      displayName: 'Financial Status',
      required: false,
      options: { options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Authorized', value: 'authorized' },
        { label: 'Partially Paid', value: 'partially_paid' },
        { label: 'Paid', value: 'paid' },
        { label: 'Partially Refunded', value: 'partially_refunded' },
        { label: 'Refunded', value: 'refunded' },
        { label: 'Voided', value: 'voided' },
      ] },
    }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { line_items, customer_id, email, financial_status, tags } = context.propsValue as any
    const order: Record<string, unknown> = {
      line_items: typeof line_items === 'string' ? JSON.parse(line_items) : line_items,
    }
    if (customer_id) order.customer = { id: Number(customer_id) }
    if (email) order.email = email
    if (financial_status) order.financial_status = financial_status
    if (tags) order.tags = tags
    return shopifyRequest(baseUrl, adminToken, '/orders.json', 'POST', { order })
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update an existing order',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { order_id, note, tags, email } = context.propsValue as any
    const order: Record<string, unknown> = {}
    if (note !== undefined && note !== '') order.note = note
    if (tags !== undefined && tags !== '') order.tags = tags
    if (email !== undefined && email !== '') order.email = email
    return shopifyRequest(baseUrl, adminToken, `/orders/${order_id}.json`, 'PUT', { order })
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel an existing order',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    reason: Property.StaticDropdown({
      displayName: 'Reason',
      required: false,
      options: { options: [
        { label: 'Customer Changed Mind', value: 'customer' },
        { label: 'Fraudulent', value: 'fraud' },
        { label: 'Inventory', value: 'inventory' },
        { label: 'Declined', value: 'declined' },
        { label: 'Other', value: 'other' },
      ] },
    }),
    restock: Property.Checkbox({ displayName: 'Restock Items', required: false, defaultValue: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { order_id, reason, restock } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (reason) body.reason = reason
    if (restock !== undefined) body.restock = restock
    return shopifyRequest(baseUrl, adminToken, `/orders/${order_id}/cancel.json`, 'POST', body)
  },
})

const closeOrderAction = createAction({
  name: 'close_order',
  displayName: 'Close Order',
  description: 'Close an existing order',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { order_id } = context.propsValue as any
    return shopifyRequest(baseUrl, adminToken, `/orders/${order_id}/close.json`, 'POST')
  },
})

const createFulfillmentAction = createAction({
  name: 'create_fulfillment',
  displayName: 'Create Fulfillment',
  description: 'Create a fulfillment for an order',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    tracking_number: Property.ShortText({ displayName: 'Tracking Number', required: false }),
    tracking_company: Property.ShortText({ displayName: 'Tracking Company', required: false }),
    notify_customer: Property.Checkbox({ displayName: 'Notify Customer', required: false, defaultValue: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { order_id, tracking_number, tracking_company, notify_customer } = context.propsValue as any

    // Get fulfillment orders for this order
    const foData = await shopifyRequest(baseUrl, adminToken, `/orders/${order_id}/fulfillment_orders.json`)
    const fulfillmentOrders = foData.fulfillment_orders || []
    if (fulfillmentOrders.length === 0) throw new Error('No fulfillment orders found for this order')

    const fulfillmentOrderId = fulfillmentOrders[0].id

    const fulfillment: Record<string, unknown> = {
      line_items_by_fulfillment_order: [{ fulfillment_order_id: fulfillmentOrderId }],
      notify_customer: notify_customer ?? true,
    }

    const trackingInfo: Record<string, unknown> = {}
    if (tracking_number) trackingInfo.number = tracking_number
    if (tracking_company) trackingInfo.company = tracking_company
    if (Object.keys(trackingInfo).length > 0) fulfillment.tracking_info = trackingInfo

    return shopifyRequest(baseUrl, adminToken, '/fulfillments.json', 'POST', { fulfillment })
  },
})

// ============================================================================
// Actions — Inventory & Locations (3)
// ============================================================================

const getLocationsAction = createAction({
  name: 'get_locations',
  displayName: 'Get Locations',
  description: 'List all locations',
  requireAuth: true,
  props: {},
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const data = await shopifyRequest(baseUrl, adminToken, '/locations.json')
    return data.locations
  },
})

const adjustInventoryAction = createAction({
  name: 'adjust_inventory',
  displayName: 'Adjust Inventory',
  description: 'Adjust inventory level for an item at a location',
  requireAuth: true,
  props: {
    location_id: Property.ShortText({ displayName: 'Location ID', description: 'Location ID', required: true }),
    inventory_item_id: Property.ShortText({ displayName: 'Inventory Item ID', description: 'Inventory item ID', required: true }),
    adjustment: Property.Number({ displayName: 'Adjustment', description: 'Quantity adjustment (positive to add, negative to subtract)', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { location_id, inventory_item_id, adjustment } = context.propsValue as any
    return shopifyRequest(baseUrl, adminToken, '/inventory_levels/adjust.json', 'POST', {
      location_id: Number(location_id),
      inventory_item_id: Number(inventory_item_id),
      available_adjustment: adjustment,
    })
  },
})

const getTransactionsAction = createAction({
  name: 'get_transactions',
  displayName: 'Get Transactions',
  description: 'List transactions for an order',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { order_id } = context.propsValue as any
    const data = await shopifyRequest(baseUrl, adminToken, `/orders/${order_id}/transactions.json`)
    return data.transactions
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Shopify Admin API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /admin/api/2024-01, e.g. /products.json', required: true }),
    body: Property.Json({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params && typeof query_params === 'object' && Object.keys(query_params).length > 0) {
      const params = new URLSearchParams(query_params as Record<string, string>)
      fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      parsedBody = typeof body === 'string' ? JSON.parse(body) : body
    }
    return shopifyRequest(baseUrl, adminToken, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (5 — polling)
// ============================================================================

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is created',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await shopifyRequest(baseUrl, adminToken, `/orders.json?created_at_min=${lastPoll}&status=any&limit=20&order=created_at+desc`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.orders || []).filter((o: any) => new Date(o.created_at) > new Date(lastPoll))
  },
})

const newPaidOrderTrigger = createTrigger({
  name: 'new_paid_order',
  displayName: 'New Paid Order',
  description: 'Triggers when a new paid order is created',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await shopifyRequest(baseUrl, adminToken, `/orders.json?financial_status=paid&created_at_min=${lastPoll}&limit=20&order=created_at+desc`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.orders || []).filter((o: any) => new Date(o.created_at) > new Date(lastPoll))
  },
})

const newCustomerTrigger = createTrigger({
  name: 'new_customer',
  displayName: 'New Customer',
  description: 'Triggers when a new customer is created',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await shopifyRequest(baseUrl, adminToken, `/customers.json?created_at_min=${lastPoll}&limit=20&order=created_at+desc`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.customers || []).filter((c: any) => new Date(c.created_at) > new Date(lastPoll))
  },
})

const newCancelledOrderTrigger = createTrigger({
  name: 'new_cancelled_order',
  displayName: 'New Cancelled Order',
  description: 'Triggers when an order is cancelled',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await shopifyRequest(baseUrl, adminToken, `/orders.json?status=cancelled&updated_at_min=${lastPoll}&limit=20&order=updated_at+desc`)
    await context.store.put('lastPoll', new Date().toISOString())

    // Filter to only orders cancelled since lastPoll
    return (data.orders || []).filter((o: any) => o.cancelled_at && new Date(o.cancelled_at) > new Date(lastPoll))
  },
})

const updatedProductTrigger = createTrigger({
  name: 'updated_product',
  displayName: 'Updated Product',
  description: 'Triggers when a product is updated',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, adminToken } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await shopifyRequest(baseUrl, adminToken, `/products.json?updated_at_min=${lastPoll}&limit=20&order=updated_at+desc`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.products || []).filter((p: any) => new Date(p.updated_at) > new Date(lastPoll))
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const shopify = createPiece({
  displayName: 'Shopify',
  description: 'Manage your online store, products, orders, and customers with Shopify',
  logoUrl: 'https://weavz.io/integrations/shopify.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: shopifyAuth,
  actions: [
    getProductAction,
    getProductsAction,
    createProductAction,
    updateProductAction,
    uploadProductImageAction,
    getProductVariantAction,
    getCustomerAction,
    getCustomersAction,
    createCustomerAction,
    updateCustomerAction,
    getCustomerOrdersAction,
    createOrderAction,
    updateOrderAction,
    cancelOrderAction,
    closeOrderAction,
    getLocationsAction,
    adjustInventoryAction,
    getTransactionsAction,
    createFulfillmentAction,
    customApiCallAction,
  ],
  triggers: [
    newOrderTrigger,
    newPaidOrderTrigger,
    newCustomerTrigger,
    newCancelledOrderTrigger,
    updatedProductTrigger,
  ],
})
