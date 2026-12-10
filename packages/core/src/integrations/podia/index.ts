import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.podia.com/api/v1'

async function podiaRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Podia API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List all products (courses, digital downloads, coaching, etc.)',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    type: Property.StaticDropdown({
      displayName: 'Product Type',
      description: 'Filter by product type',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Online Course', value: 'online_course' },
          { label: 'Digital Download', value: 'digital_download' },
          { label: 'Coaching', value: 'coaching' },
          { label: 'Webinar', value: 'webinar' },
          { label: 'Community', value: 'community' },
        ],
      },
    }),
  },
  async run(context) {
    const { page, perPage, type } = context.propsValue as unknown as { page?: number; perPage?: number; type?: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (type) params.set('type', type)
    return podiaRequest(token, `/products?${params}`)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List all customers on your Podia site',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    email: Property.ShortText({ displayName: 'Email Filter', description: 'Filter by email address', required: false }),
  },
  async run(context) {
    const { page, perPage, email } = context.propsValue as unknown as { page?: number; perPage?: number; email?: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (email) params.set('email', email)
    return podiaRequest(token, `/customers?${params}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get details of a specific customer by ID',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { customerId } = context.propsValue as unknown as { customerId: string }
    const token = context.auth as unknown as string
    return podiaRequest(token, `/customers/${customerId}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List all orders/transactions',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    customerId: Property.ShortText({ displayName: 'Customer ID', description: 'Filter orders by customer ID', required: false }),
  },
  async run(context) {
    const { page, perPage, customerId } = context.propsValue as unknown as { page?: number; perPage?: number; customerId?: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (customerId) params.set('customer_id', customerId)
    return podiaRequest(token, `/orders?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Podia API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return podiaRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const podia = createPiece({
  displayName: 'Podia',
  description: 'Platform for selling online courses, digital downloads, coaching, and community memberships',
  logoUrl: 'https://weavz.io/integrations/podia.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Podia API key',
    required: true,
  }),
  actions: [listProductsAction, listCustomersAction, getCustomerAction, listOrdersAction, customApiCallAction],
  triggers: [],
})
