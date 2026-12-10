import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.infusionsoft.com/crm/rest/v1'

async function keapRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Keap API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Keap',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    given_name: Property.ShortText({ displayName: 'First Name', required: false }),
    family_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone1: Property.ShortText({ displayName: 'Phone', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
  },
  async run(context) {
    const { email, given_name, family_name, phone1, company } = context.propsValue as unknown as {
      email: string; given_name?: string; family_name?: string; phone1?: string; company?: string
    }
    const body: Record<string, unknown> = {
      email_addresses: [{ email, field: 'EMAIL1' }],
    }
    if (given_name) body.given_name = given_name
    if (family_name) body.family_name = family_name
    if (phone1) body.phone_numbers = [{ number: phone1, field: 'PHONE1' }]
    if (company) body.company = { company_name: company }
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/contacts', 'POST', body,
    )
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in Keap',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    email: Property.ShortText({ displayName: 'Email', description: 'Filter by email address', required: false }),
  },
  async run(context) {
    const { limit, offset, email } = context.propsValue as unknown as {
      limit?: number; offset?: number; email?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    if (offset !== undefined) params.set('offset', String(offset))
    if (email) params.set('email', email)
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/contacts?${params}`,
    )
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a specific contact by ID',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: number }
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/contacts/${contactId}`,
    )
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a new order in Keap',
  requireAuth: true,
  props: {
    contact_id: Property.Number({ displayName: 'Contact ID', required: true }),
    order_title: Property.ShortText({ displayName: 'Order Title', required: true }),
    order_items: Property.Json({ displayName: 'Order Items', description: 'Array of {description, price, quantity}', required: true }),
  },
  async run(context) {
    const { contact_id, order_title, order_items } = context.propsValue as unknown as {
      contact_id: number; order_title: string; order_items: unknown
    }
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/orders', 'POST', {
        contact_id,
        order_title,
        order_items,
      },
    )
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products in Keap',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/products?limit=${limit ?? 50}`,
    )
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email to contacts in Keap',
  requireAuth: true,
  props: {
    contacts: Property.Json({ displayName: 'Contact IDs', description: 'Array of contact ID numbers', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', description: 'HTML email body', required: true }),
  },
  async run(context) {
    const { contacts, subject, body } = context.propsValue as unknown as {
      contacts: number[]; subject: string; body: string
    }
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/emails', 'POST', { contacts, subject, body },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Keap API',
  requireAuth: true,
  props: {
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
    const { method, path, body, queryParams } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `${path}${params}`, method, body ?? undefined,
    )
  },
})

// --- Triggers ---

const newContactTrigger = createTrigger({
  name: 'new_contact',
  displayName: 'New Contact',
  description: 'Triggers when a new contact is added',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const res = await keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/hooks', 'POST', {
        eventKey: 'contact.add',
        hookUrl: context.webhookUrl,
      },
    )
    await context.store.put('hookId', (res as { key: string }).key)
  },
  async onDisable(context) {
    const hookId = (await context.store.get('hookId')) as string | null
    if (hookId) {
      try {
        await keapRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/hooks/${hookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is added',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    order_id: 123,
    contact_id: 456,
    total: 50.00,
  },
  async onEnable(context) {
    const res = await keapRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/hooks', 'POST', {
        eventKey: 'order.add',
        hookUrl: context.webhookUrl,
      },
    )
    await context.store.put('hookId', (res as { key: string }).key)
  },
  async onDisable(context) {
    const hookId = (await context.store.get('hookId')) as string | null
    if (hookId) {
      try {
        await keapRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/hooks/${hookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const keap = createPiece({
  displayName: 'Keap',
  description: 'CRM and sales automation platform for small businesses',
  logoUrl: 'https://weavz.io/integrations/keap.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Keap account',
    required: true,
    authUrl: 'https://accounts.infusionsoft.com/app/oauth/authorize',
    tokenUrl: 'https://api.infusionsoft.com/token',
    scope: ['full'],
  }),
  actions: [createContactAction, listContactsAction, getContactAction, createOrderAction, listProductsAction, sendEmailAction, customApiCallAction],
  triggers: [newContactTrigger, newOrderTrigger],
})
