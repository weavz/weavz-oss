import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type PretixAuth = {
  baseUrl?: string
  apiToken: string
}

function rootUrl(auth: PretixAuth) {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'pretix Base URL', 'https://pretix.eu')
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function pretixRequest(auth: PretixAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${rootUrl(auth)}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Token ${auth.apiToken}`,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`pretix API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

function eventPath(organizer: string, event: string, suffix = '') {
  return `/api/v1/organizers/${encodeURIComponent(organizer)}/events/${encodeURIComponent(event)}${suffix}`
}

const listOrganizers = createAction({
  name: 'list_organizers',
  displayName: 'List Organizers',
  description: 'List pretix organizers available to the API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pretixRequest(context.auth as unknown as PretixAuth, '/api/v1/organizers/')
  },
})

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events within a pretix organizer.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const { organizer, search } = context.propsValue as { organizer: string; search?: string }
    return pretixRequest(context.auth as unknown as PretixAuth, `/api/v1/organizers/${encodeURIComponent(organizer)}/events/${query({ search })}`)
  },
})

const getEvent = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get a pretix event by organizer and event slug.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
  },
  async run(context) {
    const { organizer, event } = context.propsValue as { organizer: string; event: string }
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, '/'))
  },
})

const listItems = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List pretix products/items for an event.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
  },
  async run(context) {
    const { organizer, event } = context.propsValue as { organizer: string; event: string }
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, '/items/'))
  },
})

const listOrders = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List pretix orders with optional status filter.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { organizer, event, status, page } = context.propsValue as { organizer: string; event: string; status?: string; page?: number }
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/orders/${query({ status, page })}`))
  },
})

const getOrder = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a pretix order by order code.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    orderCode: Property.ShortText({ displayName: 'Order Code', required: true }),
  },
  async run(context) {
    const { organizer, event, orderCode } = context.propsValue as { organizer: string; event: string; orderCode: string }
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/orders/${encodeURIComponent(orderCode)}/`))
  },
})

const createOrder = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a pretix order using the documented order payload.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    order: Property.Json({ displayName: 'Order Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, order, confirmCreate } = context.propsValue as { organizer: string; event: string; order: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating a pretix order')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, '/orders/'), 'POST', order)
  },
})

const updateOrder = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Patch editable pretix order fields by order code.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    orderCode: Property.ShortText({ displayName: 'Order Code', required: true }),
    orderFields: Property.Json({ displayName: 'Order Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, orderCode, orderFields, confirmUpdate } = context.propsValue as { organizer: string; event: string; orderCode: string; orderFields: unknown; confirmUpdate: boolean }
    requireConfirmation(confirmUpdate, 'Updating a pretix order')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/orders/${encodeURIComponent(orderCode)}/`), 'PATCH', orderFields)
  },
})

const deleteOrder = createAction({
  name: 'delete_order',
  displayName: 'Delete Order',
  description: 'Delete a pretix order by order code when the API permits deletion.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    orderCode: Property.ShortText({ displayName: 'Order Code', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, orderCode, confirmDelete } = context.propsValue as { organizer: string; event: string; orderCode: string; confirmDelete: boolean }
    requireConfirmation(confirmDelete, 'Deleting a pretix order')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/orders/${encodeURIComponent(orderCode)}/`), 'DELETE')
  },
})

const listVouchers = createAction({
  name: 'list_vouchers',
  displayName: 'List Vouchers',
  description: 'List pretix vouchers for an event.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
  },
  async run(context) {
    const { organizer, event } = context.propsValue as { organizer: string; event: string }
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, '/vouchers/'))
  },
})

const createVoucher = createAction({
  name: 'create_voucher',
  displayName: 'Create Voucher',
  description: 'Create a pretix voucher using the documented voucher payload.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    voucher: Property.Json({ displayName: 'Voucher Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, voucher, confirmCreate } = context.propsValue as { organizer: string; event: string; voucher: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating a pretix voucher')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, '/vouchers/'), 'POST', voucher)
  },
})

const updateVoucher = createAction({
  name: 'update_voucher',
  displayName: 'Update Voucher',
  description: 'Patch a pretix voucher by internal voucher ID.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    voucherId: Property.ShortText({ displayName: 'Voucher ID', required: true }),
    voucherFields: Property.Json({ displayName: 'Voucher Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, voucherId, voucherFields, confirmUpdate } = context.propsValue as { organizer: string; event: string; voucherId: string; voucherFields: unknown; confirmUpdate: boolean }
    requireConfirmation(confirmUpdate, 'Updating a pretix voucher')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/vouchers/${encodeURIComponent(voucherId)}/`), 'PATCH', voucherFields)
  },
})

const deleteVoucher = createAction({
  name: 'delete_voucher',
  displayName: 'Delete Voucher',
  description: 'Delete an unredeemed pretix voucher by internal voucher ID.',
  requireAuth: true,
  props: {
    organizer: Property.ShortText({ displayName: 'Organizer Slug', required: true }),
    event: Property.ShortText({ displayName: 'Event Slug', required: true }),
    voucherId: Property.ShortText({ displayName: 'Voucher ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizer, event, voucherId, confirmDelete } = context.propsValue as { organizer: string; event: string; voucherId: string; confirmDelete: boolean }
    requireConfirmation(confirmDelete, 'Deleting a pretix voucher')
    return pretixRequest(context.auth as unknown as PretixAuth, eventPath(organizer, event, `/vouchers/${encodeURIComponent(voucherId)}/`), 'DELETE')
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a pretix webhook payload after the webhook URL is configured in pretix.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

export const pretix = createPiece({
  displayName: 'pretix',
  description: 'Manage pretix organizers, events, products, orders, vouchers, and webhook events.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Use https://pretix.eu or your self-hosted pretix origin.', required: false, defaultValue: 'https://pretix.eu' }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://pretix.eu/about/en/',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listOrganizers, listEvents, getEvent, listItems, listOrders, getOrder, createOrder, updateOrder, deleteOrder, listVouchers, createVoucher, updateVoucher, deleteVoucher],
  triggers: [
    manualTrigger('order_created_or_changed', 'Order Created or Changed', { action: 'pretix.event.order.placed', code: 'ABC12' }),
    manualTrigger('payment_changed', 'Payment Changed', { action: 'pretix.event.order.paid', code: 'ABC12' }),
    manualTrigger('ticket_checked_in', 'Ticket Checked In', { action: 'pretix.event.checkin', positionid: 123 }),
  ],
})
