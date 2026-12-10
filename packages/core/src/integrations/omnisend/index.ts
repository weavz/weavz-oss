import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const OMNISEND_BASE_URL = 'https://api.omnisend.com/api'
const OMNISEND_V3_BASE_URL = 'https://api.omnisend.com/v3'
const OMNISEND_VERSION = '2026-03-15'

async function omnisendRequest(apiKey: string, path: string, method = 'GET', body?: unknown, baseUrl = OMNISEND_BASE_URL): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Omnisend API path must start with /.')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Omnisend-API-Key ${apiKey}`,
      'X-API-KEY': apiKey,
      'Omnisend-Version': OMNISEND_VERSION,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) throw new Error(`Omnisend API error (${response.status}): ${text || response.statusText}`)
  return data
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a contact in Omnisend.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    emailStatus: Property.StaticDropdown({
      displayName: 'Email Status',
      required: false,
      defaultValue: 'subscribed',
      options: { options: [{ label: 'Subscribed', value: 'subscribed' }, { label: 'Unsubscribed', value: 'unsubscribed' }, { label: 'Non Subscribed', value: 'nonSubscribed' }] },
    }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    customProperties: Property.Json({ displayName: 'Custom Properties', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Array of tag strings.', required: false }),
    sendWelcomeMessage: Property.Checkbox({ displayName: 'Send Welcome Message', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const identifiers: Record<string, unknown>[] = [{
      type: 'email',
      id: props.email,
      sendWelcomeMessage: props.sendWelcomeMessage,
      channels: { email: { status: props.emailStatus ?? 'subscribed' } },
    }]
    if (props.phone) identifiers.push({ type: 'phone', id: props.phone })
    return omnisendRequest(context.auth as unknown as string, '/contacts', 'POST', {
      identifiers,
      firstName: props.firstName,
      lastName: props.lastName,
      customProperties: props.customProperties,
      tags: props.tags,
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update an Omnisend contact by contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    identifiers: Property.Json({ displayName: 'Identifiers', description: 'Optional Omnisend identifiers array.', required: false }),
    fields: Property.Json({ displayName: 'Fields', description: 'Fields to patch on the contact.', required: true }),
  },
  async run(context) {
    const { contactId, identifiers, fields } = context.propsValue as { contactId: string; identifiers?: unknown; fields: Record<string, unknown> }
    return omnisendRequest(context.auth as unknown as string, `/contacts/${encodeURIComponent(contactId)}`, 'PATCH', { identifiers, ...fields })
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Retrieve an Omnisend contact by contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as { contactId: string }
    return omnisendRequest(context.auth as unknown as string, `/contacts/${encodeURIComponent(contactId)}`)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Omnisend contacts.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const { limit, offset, email } = context.propsValue as { limit?: number; offset?: number; email?: string }
    return omnisendRequest(context.auth as unknown as string, `/contacts${query({ limit: limit ?? 100, offset: offset ?? 0, email })}`)
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete an Omnisend contact by contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const { contactId, confirmDelete } = context.propsValue as { contactId: string; confirmDelete: boolean }
    if (confirmDelete !== true) throw new Error('Set Confirm Delete to continue.')
    return omnisendRequest(context.auth as unknown as string, `/contacts/${encodeURIComponent(contactId)}`, 'DELETE')
  },
})

const sendEventAction = createAction({
  name: 'send_event',
  displayName: 'Send Event',
  description: 'Send an event to Omnisend to trigger segmentation and automations.',
  requireAuth: true,
  props: {
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: false }),
    eventVersion: Property.ShortText({ displayName: 'Event Version', required: false }),
    contact: Property.Json({ displayName: 'Contact', description: 'Contact object with id, email, or phone.', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const { eventName, eventId, eventVersion, contact, properties } = context.propsValue as Record<string, unknown>
    return omnisendRequest(context.auth as unknown as string, '/events', 'POST', {
      eventName,
      eventID: eventId,
      origin: 'api',
      eventVersion,
      contact,
      properties: properties ?? {},
    })
  },
})

const createBatchAction = createAction({
  name: 'create_batch',
  displayName: 'Create Batch',
  description: 'Create an Omnisend batch for contacts or events.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Batch endpoint such as contacts or events.', required: true }),
    items: Property.Json({ displayName: 'Items', description: 'Array of batch items.', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', description: 'Required for event batches when applicable.', required: false }),
  },
  async run(context) {
    const { method, endpoint, items, eventId } = context.propsValue as Record<string, unknown>
    return omnisendRequest(context.auth as unknown as string, '/batches', 'POST', { method, endpoint, items, eventID: eventId })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Omnisend campaigns.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    return omnisendRequest(context.auth as unknown as string, `/campaigns${query({ limit: limit ?? 50, offset: offset ?? 0 })}`)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get one Omnisend campaign by campaign ID.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as { campaignId: string }
    return omnisendRequest(context.auth as unknown as string, `/campaigns/${encodeURIComponent(campaignId)}`, 'GET', undefined, OMNISEND_V3_BASE_URL)
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List Omnisend segments with cursor pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  async run(context) {
    const { limit, after, before } = context.propsValue as { limit?: number; after?: string; before?: string }
    if (after && before) throw new Error('Use either After Cursor or Before Cursor, not both.')
    return omnisendRequest(context.auth as unknown as string, `/segments${query({ limit: Math.min(Math.max(Number(limit ?? 100), 1), 250), after, before })}`)
  },
})

const getSegmentAction = createAction({
  name: 'get_segment',
  displayName: 'Get Segment',
  description: 'Get an Omnisend segment by segment ID.',
  requireAuth: true,
  props: {
    segmentId: Property.ShortText({ displayName: 'Segment ID', required: true }),
  },
  async run(context) {
    const { segmentId } = context.propsValue as { segmentId: string }
    return omnisendRequest(context.auth as unknown as string, `/segments/${encodeURIComponent(segmentId)}`)
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create or sync an ecommerce order in Omnisend. Provide email, phone, or contact ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    orderNumber: Property.Number({ displayName: 'Order Number', required: false }),
    orderStatus: Property.ShortText({ displayName: 'Order Status', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    orderSum: Property.Number({ displayName: 'Order Sum', required: false }),
    items: Property.Json({ displayName: 'Items', description: 'Optional array of order item objects.', required: false }),
    fields: Property.Json({ displayName: 'Additional Fields', description: 'Optional additional Omnisend order fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (!props.email && !props.phone && !props.contactId) throw new Error('Provide email, phone, or contact ID for the Omnisend order.')
    const fields = props.fields && typeof props.fields === 'object' && !Array.isArray(props.fields) ? props.fields as Record<string, unknown> : {}
    return omnisendRequest(context.auth as unknown as string, '/orders', 'POST', {
      ...fields,
      orderID: props.orderId,
      email: props.email,
      phone: props.phone,
      contactID: props.contactId,
      orderNumber: props.orderNumber,
      orderStatus: props.orderStatus,
      currency: props.currency,
      orderSum: props.orderSum,
      products: Array.isArray(props.items) ? props.items : undefined,
    }, OMNISEND_V3_BASE_URL)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Omnisend ecommerce orders with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const { limit, offset, email } = context.propsValue as { limit?: number; offset?: number; email?: string }
    return omnisendRequest(context.auth as unknown as string, `/orders${query({ limit: Math.min(Math.max(Number(limit ?? 100), 1), 250), offset: offset ?? 0, email })}`, 'GET', undefined, OMNISEND_V3_BASE_URL)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Omnisend API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /api, for example /contacts.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: unknown }
    return omnisendRequest(context.auth as unknown as string, path, method, body)
  },
})

export const omnisend = createPiece({
  displayName: 'Omnisend',
  description: 'Email and SMS marketing automation for ecommerce',
  logoUrl: 'https://weavz.io/integrations/omnisend.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Merchant API Key',
    description: 'Omnisend Merchant API key.',
    required: true,
  }),
  actions: [
    createContactAction,
    updateContactAction,
    getContactAction,
    listContactsAction,
    deleteContactAction,
    sendEventAction,
    createBatchAction,
    listCampaignsAction,
    getCampaignAction,
    listSegmentsAction,
    getSegmentAction,
    createOrderAction,
    listOrdersAction,
    customApiCallAction,
  ],
  triggers: [],
})
