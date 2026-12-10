import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type MarginEdgeAuth = { apiKey?: string; apiBaseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.marginedge.com'
const RESOURCES = [
  { label: 'Raw Invoices', value: 'raw-invoices' },
  { label: 'Products', value: 'products' },
  { label: 'Categories', value: 'categories' },
  { label: 'Vendors', value: 'vendors' },
  { label: 'Vendor Items', value: 'vendor-items' },
  { label: 'Restaurant Unit Groups', value: 'restaurant-unit-groups' },
  { label: 'Restaurant Unit Group Categories', value: 'restaurant-unit-group-categories' },
]

function auth(authValue: unknown) {
  const props = customAuthProps<MarginEdgeAuth>(authValue, 'MarginEdge API credentials')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('MarginEdge API key is required.')
  return {
    apiKey,
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'MarginEdge API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function qs(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

async function marginEdgeRequest(authValue: unknown, path: string, query?: JsonObject) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}${qs(query)}`, {
    headers: {
      Authorization: `Bearer ${credentials.apiKey}`,
      Accept: 'application/json',
    },
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`MarginEdge API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function listAction(name: string, displayName: string, resource: string) {
  return createAction({
    name,
    displayName,
    description: `Retrieve MarginEdge ${displayName.toLowerCase()} from the public read-only API.`,
    requireAuth: true,
    props: {
      restaurantUnitGroupId: Property.ShortText({ displayName: 'Restaurant Unit Group ID', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO-8601 timestamp when supported.', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    },
    async run(context) {
      const { restaurantUnitGroupId, updatedSince, limit, cursor } = context.propsValue as JsonObject
      return marginEdgeRequest(context.auth, `/public-api/${resource}`, { restaurantUnitGroupId, updatedSince, limit, cursor })
    },
  })
}

const listResource = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'Retrieve a documented MarginEdge public API resource.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as { resource: string; query?: JsonObject }
    return marginEdgeRequest(context.auth, `/public-api/${resource}`, query)
  },
})

const newRawInvoices = createTrigger({
  name: 'new_raw_invoices',
  displayName: 'New Raw Invoices',
  description: 'Poll MarginEdge raw invoice data after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    restaurantUnitGroupId: Property.ShortText({ displayName: 'Restaurant Unit Group ID', required: false }),
  },
  sampleData: { id: 'invoice-id', updatedAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const { restaurantUnitGroupId } = context.propsValue as { restaurantUnitGroupId?: string }
    const data = await marginEdgeRequest(context.auth, '/public-api/raw-invoices', { restaurantUnitGroupId, updatedSince: lastPoll, limit: 100 }) as JsonObject
    await context.store.put('lastPoll', now)
    return Array.isArray(data.data) ? data.data : Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []
  },
})

export const marginedge = createPiece({
  displayName: 'MarginEdge',
  description: 'MarginEdge read-only public API for raw invoices, products, categories, vendors, vendor items, and restaurant unit groups.',
  auth: PieceAuth.CustomAuth({
    displayName: 'MarginEdge API Key',
    description: 'MarginEdge API key created from the Security settings after public API access is enabled.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/marginedge.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.ACCOUNTING],
  actions: [
    listAction('list_raw_invoices', 'List Raw Invoices', 'raw-invoices'),
    listAction('list_products', 'List Products', 'products'),
    listAction('list_vendors', 'List Vendors', 'vendors'),
    listAction('list_vendor_items', 'List Vendor Items', 'vendor-items'),
    listResource,
  ],
  triggers: [newRawInvoices],
})
