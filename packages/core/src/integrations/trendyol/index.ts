import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type TrendyolAuth = {
  supplierId?: string
  apiKey?: string
  apiSecret?: string
  environment?: 'production' | 'stage'
  userAgent?: string
}

const BASE_URLS = {
  production: 'https://apigw.trendyol.com',
  stage: 'https://stageapigw.trendyol.com',
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}

function auth(authInput: unknown): { baseUrl: string; supplierId: string; authorization: string; userAgent: string } {
  const props = customAuthProps<TrendyolAuth>(authInput, 'Trendyol authentication')
  const supplierId = requireText(props.supplierId, 'Trendyol Supplier ID')
  const apiKey = requireText(props.apiKey, 'Trendyol API Key')
  const apiSecret = requireText(props.apiSecret, 'Trendyol API Secret')
  const userAgent = typeof props.userAgent === 'string' && props.userAgent.trim()
    ? props.userAgent.trim()
    : `${supplierId} - SelfIntegration`
  return {
    baseUrl: BASE_URLS[props.environment === 'stage' ? 'stage' : 'production'],
    supplierId,
    authorization: `Basic ${btoa(`${apiKey}:${apiSecret}`)}`,
    userAgent,
  }
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function trendyolRequest(authInput: unknown, pathTemplate: string, method = 'GET', body?: unknown): Promise<unknown> {
  const resolved = auth(authInput)
  const path = pathTemplate.replace(':supplierId', encodeURIComponent(resolved.supplierId))
  const response = await fetch(`${resolved.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: resolved.authorization,
      'User-Agent': resolved.userAgent,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Trendyol API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const getBrandsAction = createAction({
  name: 'get_brands',
  displayName: 'Get Brands',
  description: 'List Trendyol brands with pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trendyolRequest(context.auth, addQuery('/integration/product/brands', { page: props.page ?? 1, size: props.size ?? 1000 }))
  },
})

const searchBrandsAction = createAction({
  name: 'search_brands',
  displayName: 'Search Brands',
  description: 'Search Trendyol brands by name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as { name: string }
    return trendyolRequest(context.auth, addQuery('/integration/product/brands/by-name', { name }))
  },
})

const getCategoriesAction = createAction({
  name: 'get_categories',
  displayName: 'Get Categories',
  description: 'Get the Trendyol category tree.',
  requireAuth: true,
  props: {},
  async run(context) {
    return trendyolRequest(context.auth, '/integration/product/product-categories')
  },
})

const getCategoryAttributesAction = createAction({
  name: 'get_category_attributes',
  displayName: 'Get Category Attributes',
  description: 'Get Trendyol category attributes for product creation or update.',
  requireAuth: true,
  props: {
    categoryId: Property.ShortText({ displayName: 'Category ID', required: true }),
  },
  async run(context) {
    const { categoryId } = context.propsValue as { categoryId: string }
    return trendyolRequest(context.auth, `/integration/product/product-categories/${encodeURIComponent(categoryId)}/attributes`)
  },
})

const createProductsAction = createAction({
  name: 'create_products',
  displayName: 'Create Products',
  description: 'Create Trendyol products asynchronously. The response contains a batch request ID.',
  requireAuth: true,
  props: {
    products: Property.Json({ displayName: 'Products Payload', required: true }),
  },
  async run(context) {
    const { products } = context.propsValue as { products: JsonObject }
    return trendyolRequest(context.auth, '/integration/product/sellers/:supplierId/products', 'POST', products)
  },
})

const updateProductsAction = createAction({
  name: 'update_products',
  displayName: 'Update Products',
  description: 'Update Trendyol products asynchronously. The response contains a batch request ID.',
  requireAuth: true,
  props: {
    products: Property.Json({ displayName: 'Products Payload', required: true }),
  },
  async run(context) {
    const { products } = context.propsValue as { products: JsonObject }
    return trendyolRequest(context.auth, '/integration/product/sellers/:supplierId/products', 'PUT', products)
  },
})

const updatePriceAndInventoryAction = createAction({
  name: 'update_price_and_inventory',
  displayName: 'Update Price And Inventory',
  description: 'Update Trendyol stock and price in bulk. The response contains a batch request ID.',
  requireAuth: true,
  props: {
    items: Property.Json({ displayName: 'Items Payload', required: true }),
  },
  async run(context) {
    const { items } = context.propsValue as { items: JsonObject }
    return trendyolRequest(context.auth, '/integration/inventory/sellers/:supplierId/products/price-and-inventory', 'POST', items)
  },
})

const deleteProductsAction = createAction({
  name: 'delete_products',
  displayName: 'Delete Products',
  description: 'Delete Trendyol products asynchronously where deletion is allowed by Trendyol rules.',
  requireAuth: true,
  props: {
    products: Property.Json({ displayName: 'Products Payload', required: true }),
  },
  async run(context) {
    const { products } = context.propsValue as { products: JsonObject }
    return trendyolRequest(context.auth, '/integration/product/sellers/:supplierId/products', 'DELETE', products)
  },
})

const getBatchRequestAction = createAction({
  name: 'get_batch_request',
  displayName: 'Get Batch Request',
  description: 'Get the result of a Trendyol product, stock, or price batch request.',
  requireAuth: true,
  props: {
    batchRequestId: Property.ShortText({ displayName: 'Batch Request ID', required: true }),
  },
  async run(context) {
    const { batchRequestId } = context.propsValue as { batchRequestId: string }
    return trendyolRequest(context.auth, `/integration/product/sellers/:supplierId/products/batch-requests/${encodeURIComponent(batchRequestId)}`)
  },
})

const filterProductsAction = createAction({
  name: 'filter_products',
  displayName: 'Filter Products',
  description: 'Filter Trendyol products by barcode, approval status, and pagination using the documented filter payload.',
  requireAuth: true,
  props: {
    approved: Property.Checkbox({ displayName: 'Approved Products', required: false, defaultValue: true }),
    query: Property.Json({ displayName: 'Filter Query', required: false }),
  },
  async run(context) {
    const { approved, query } = context.propsValue as { approved?: boolean; query?: JsonObject }
    const path = approved === false
      ? '/integration/product/sellers/:supplierId/products/unapproved'
      : '/integration/product/sellers/:supplierId/products/approved'
    return trendyolRequest(context.auth, path, 'POST', query ?? {})
  },
})

const listShipmentPackagesAction = createAction({
  name: 'list_shipment_packages',
  displayName: 'List Shipment Packages',
  description: 'List Trendyol shipment packages with status, dates, and pagination.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Epoch milliseconds or documented date value.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Epoch milliseconds or documented date value.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 50 }),
    orderByField: Property.ShortText({ displayName: 'Order By Field', required: false }),
    orderByDirection: Property.ShortText({ displayName: 'Order By Direction', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trendyolRequest(context.auth, addQuery('/integration/order/sellers/:supplierId/orders', {
      status: props.status,
      startDate: props.startDate,
      endDate: props.endDate,
      page: props.page ?? 0,
      size: props.size ?? 50,
      orderByField: props.orderByField,
      orderByDirection: props.orderByDirection,
    }))
  },
})

const updatePackageStatusAction = createAction({
  name: 'update_package_status',
  displayName: 'Update Package Status',
  description: 'Update a Trendyol shipment package status, such as Picking or Invoiced.',
  requireAuth: true,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    payload: Property.Json({ displayName: 'Status Payload', required: true }),
  },
  async run(context) {
    const { packageId, payload } = context.propsValue as { packageId: string; payload: JsonObject }
    return trendyolRequest(context.auth, `/integration/order/sellers/:supplierId/shipment-packages/${encodeURIComponent(packageId)}`, 'PUT', payload)
  },
})

const updateTrackingNumberAction = createAction({
  name: 'update_tracking_number',
  displayName: 'Update Tracking Number',
  description: 'Update Trendyol tracking details for a shipment package.',
  requireAuth: true,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    payload: Property.Json({ displayName: 'Tracking Payload', required: true }),
  },
  async run(context) {
    const { packageId, payload } = context.propsValue as { packageId: string; payload: JsonObject }
    return trendyolRequest(context.auth, `/integration/order/sellers/:supplierId/shipment-packages/${encodeURIComponent(packageId)}/tracking-details`, 'PUT', payload)
  },
})

const cancelPackageItemsAction = createAction({
  name: 'cancel_package_items',
  displayName: 'Cancel Package Items',
  description: 'Cancel one or more Trendyol package items as unsupplied.',
  requireAuth: true,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    payload: Property.Json({ displayName: 'Cancellation Payload', required: true }),
  },
  async run(context) {
    const { packageId, payload } = context.propsValue as { packageId: string; payload: JsonObject }
    return trendyolRequest(context.auth, `/integration/order/sellers/:supplierId/shipment-packages/${encodeURIComponent(packageId)}/items/unsupplied`, 'PUT', payload)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Trendyol marketplace webhook registrations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return trendyolRequest(context.auth, '/integration/webhook/sellers/:supplierId')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Trendyol shipment package webhook registration.',
  requireAuth: true,
  props: {
    webhook: Property.Json({ displayName: 'Webhook Payload', required: true }),
  },
  async run(context) {
    const { webhook } = context.propsValue as { webhook: JsonObject }
    return trendyolRequest(context.auth, '/integration/webhook/sellers/:supplierId', 'POST', webhook)
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Trendyol webhook registration.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return trendyolRequest(context.auth, `/integration/webhook/sellers/:supplierId/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const shipmentPackageWebhookTrigger = createTrigger({
  name: 'shipment_package_event_received',
  displayName: 'Shipment Package Event Received',
  description: 'Receive Trendyol shipment package webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { eventType: 'PackageCreated', packageId: 123456789 },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = context.payload.body as JsonObject
    const filter = (context.propsValue as JsonObject).eventType
    const eventType = body?.eventType ?? body?.event_type ?? body?.type
    if (filter && eventType && String(filter) !== String(eventType)) return []
    return [{ ...body, _dedupe_key: `trendyol:${String(eventType ?? 'event')}:${JSON.stringify(body).slice(0, 160)}` }]
  },
})

export const trendyol = createPiece({
  displayName: 'Trendyol',
  description: 'Manage Trendyol seller products, stock, price, orders, shipment package lifecycle, questions, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/trendyol.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Trendyol Seller Credentials',
    description: 'Use Supplier ID, API Key, API Secret Key, and required User-Agent from Trendyol seller integration details.',
    required: true,
    props: {
      supplierId: Property.ShortText({ displayName: 'Supplier ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [
          { label: 'Production', value: 'production' },
          { label: 'Stage', value: 'stage' },
        ] },
      }),
      userAgent: Property.ShortText({ displayName: 'User-Agent', description: 'Defaults to "{supplierId} - SelfIntegration".', required: false }),
    },
  }),
  actions: [
    getBrandsAction,
    searchBrandsAction,
    getCategoriesAction,
    getCategoryAttributesAction,
    createProductsAction,
    updateProductsAction,
    updatePriceAndInventoryAction,
    deleteProductsAction,
    getBatchRequestAction,
    filterProductsAction,
    listShipmentPackagesAction,
    updatePackageStatusAction,
    updateTrackingNumberAction,
    cancelPackageItemsAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [shipmentPackageWebhookTrigger],
})
