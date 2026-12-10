import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://www.wixapis.com'

async function wixRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>, siteId?: string) {
  const headers: Record<string, string> = {
    'Authorization': token,
    'Content-Type': 'application/json',
  }
  if (siteId) headers['wix-site-id'] = siteId
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Wix API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List all Wix sites',
  requireAuth: true,
  props: {},
  async run(context) {
    return wixRequest(context.auth as unknown as string, '/site-list/v2/sites/query', 'POST', {})
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Wix',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    emails: Property.ShortText({ displayName: 'Emails', description: 'Comma-separated email addresses', required: false }),
    phones: Property.ShortText({ displayName: 'Phones', description: 'Comma-separated phone numbers', required: false }),
  },
  async run(context) {
    const { siteId, firstName, lastName, emails, phones } = context.propsValue as unknown as {
      siteId: string; firstName?: string; lastName?: string; emails?: string; phones?: string
    }
    const info: Record<string, unknown> = {}
    if (firstName || lastName) {
      info.name = { first: firstName, last: lastName }
    }
    if (emails) {
      info.emails = emails.split(',').map(e => ({ email: e.trim() }))
    }
    if (phones) {
      info.phones = phones.split(',').map(p => ({ phone: p.trim() }))
    }
    return wixRequest(context.auth as unknown as string, '/contacts/v4/contacts', 'POST', { info }, siteId)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in a Wix site',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { siteId, limit } = context.propsValue as unknown as { siteId: string; limit?: number }
    return wixRequest(
      context.auth as unknown as string,
      '/contacts/v4/contacts/query',
      'POST',
      { query: { paging: { limit: limit ?? 50 } } },
      siteId,
    )
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a new order in Wix Stores',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    lineItems: Property.Json({ displayName: 'Line Items', description: 'Array of line item objects', required: true }),
    buyerInfo: Property.Json({ displayName: 'Buyer Info', description: 'Buyer information object', required: false }),
  },
  async run(context) {
    const { siteId, lineItems, buyerInfo } = context.propsValue as unknown as {
      siteId: string; lineItems: unknown; buyerInfo?: Record<string, unknown>
    }
    const body: Record<string, unknown> = { lineItems }
    if (buyerInfo) body.buyerInfo = buyerInfo
    return wixRequest(context.auth as unknown as string, '/stores/v2/orders', 'POST', body, siteId)
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products in a Wix Store',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { siteId, limit } = context.propsValue as unknown as { siteId: string; limit?: number }
    return wixRequest(
      context.auth as unknown as string,
      '/stores/v1/products/query',
      'POST',
      { query: { paging: { limit: limit ?? 50 } } },
      siteId,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Wix API',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', description: 'Wix Site ID for the request header', required: false }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { siteId, method, path, body, queryParams } = context.propsValue as unknown as {
      siteId?: string; method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return wixRequest(context.auth as unknown as string, `${path}${params}`, method, body ?? undefined, siteId)
  },
})

// --- Triggers ---

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is created in Wix Stores',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastCreatedDate', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastCreatedDate', null)
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    const lastCreatedDate = (await context.store.get('lastCreatedDate') as string | null) ?? '1970-01-01T00:00:00Z'

    const result = await wixRequest(
      context.auth as unknown as string,
      '/stores/v2/orders/query',
      'POST',
      {
        query: {
          filter: { dateCreated: { $gt: lastCreatedDate } },
          sort: [{ fieldName: 'dateCreated', order: 'DESC' }],
          paging: { limit: 50 },
        },
      },
      siteId,
    ) as { orders?: Array<Record<string, unknown>> }

    const orders = result.orders ?? []
    if (orders.length > 0) {
      const newest = orders[0].dateCreated as string
      if (newest) await context.store.put('lastCreatedDate', newest)
    }

    return orders
  },
})

const newContactTrigger = createTrigger({
  name: 'new_contact',
  displayName: 'New Contact',
  description: 'Triggers when a new contact is created in Wix',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  sampleData: {
    id: 'contact_123',
    info: { name: { first: 'John', last: 'Doe' } },
    createdDate: '2024-01-01T00:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastCreatedDate', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastCreatedDate', null)
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    const lastCreatedDate = (await context.store.get('lastCreatedDate') as string | null) ?? '1970-01-01T00:00:00Z'

    const result = await wixRequest(
      context.auth as unknown as string,
      '/contacts/v4/contacts/query',
      'POST',
      {
        query: {
          filter: { 'info.createdDate': { $gt: lastCreatedDate } },
          sort: [{ fieldName: 'info.createdDate', order: 'DESC' }],
          paging: { limit: 50 },
        },
      },
      siteId,
    ) as { contacts?: Array<Record<string, unknown>> }

    const contacts = result.contacts ?? []
    if (contacts.length > 0) {
      const newest = contacts[0].createdDate as string
      if (newest) await context.store.put('lastCreatedDate', newest)
    }

    return contacts
  },
})

// --- Piece ---

export const wix = createPiece({
  displayName: 'Wix',
  description: 'Website builder and eCommerce platform for online stores, contacts, and content management',
  logoUrl: 'https://weavz.io/integrations/wix.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Wix API key',
    required: true,
  }),
  actions: [listSitesAction, createContactAction, listContactsAction, createOrderAction, listProductsAction, customApiCallAction],
  triggers: [newOrderTrigger, newContactTrigger],
})
