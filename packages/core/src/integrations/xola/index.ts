import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type XolaAuth = {
  apiKey: string
  environment?: 'production' | 'sandbox'
  apiVersion?: string
}

function baseUrl(auth: XolaAuth) {
  return auth.environment === 'production' ? 'https://xola.com/api' : 'https://sandbox.xola.com/api'
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function xolaRequest(auth: XolaAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-API-KEY': auth.apiKey,
      ...(auth.apiVersion ? { 'X-API-VERSION': auth.apiVersion } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Xola API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

const listExperiences = createAction({
  name: 'list_experiences',
  displayName: 'List Experiences',
  description: 'List Xola experiences with optional discovery filters.',
  requireAuth: true,
  props: {
    seller: Property.ShortText({ displayName: 'Seller ID or Email', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    geo: Property.ShortText({ displayName: 'Geo Filter', description: 'lat,lng or lat,lng,km.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { seller?: string; category?: string; geo?: string; limit?: number; skip?: number }
    return xolaRequest(context.auth as unknown as XolaAuth, `/experiences${query(props)}`)
  },
})

const getExperience = createAction({
  name: 'get_experience',
  displayName: 'Get Experience',
  description: 'Get a Xola experience by ID.',
  requireAuth: true,
  props: { experienceId: Property.ShortText({ displayName: 'Experience ID', required: true }) },
  async run(context) {
    const { experienceId } = context.propsValue as { experienceId: string }
    return xolaRequest(context.auth as unknown as XolaAuth, `/experiences/${encodeURIComponent(experienceId)}`)
  },
})

const createExperience = createAction({
  name: 'create_experience',
  displayName: 'Create Experience',
  description: 'Create a Xola experience using the documented experience payload.',
  requireAuth: true,
  props: {
    experience: Property.Json({ displayName: 'Experience Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { experience, confirmCreate } = context.propsValue as { experience: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating a Xola experience')
    return xolaRequest(context.auth as unknown as XolaAuth, '/experiences', 'POST', experience)
  },
})

const updateExperience = createAction({
  name: 'update_experience',
  displayName: 'Update Experience',
  description: 'Update a Xola experience by ID.',
  requireAuth: true,
  props: {
    experienceId: Property.ShortText({ displayName: 'Experience ID', required: true }),
    experienceFields: Property.Json({ displayName: 'Experience Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { experienceId, experienceFields, confirmUpdate } = context.propsValue as { experienceId: string; experienceFields: unknown; confirmUpdate: boolean }
    requireConfirmation(confirmUpdate, 'Updating a Xola experience')
    return xolaRequest(context.auth as unknown as XolaAuth, `/experiences/${encodeURIComponent(experienceId)}`, 'PUT', experienceFields)
  },
})

const removeExperience = createAction({
  name: 'remove_experience',
  displayName: 'Remove Experience',
  description: 'Remove a Xola experience by ID.',
  requireAuth: true,
  props: {
    experienceId: Property.ShortText({ displayName: 'Experience ID', required: true }),
    confirmRemove: Property.Checkbox({ displayName: 'Confirm Remove', required: true, defaultValue: false }),
  },
  async run(context) {
    const { experienceId, confirmRemove } = context.propsValue as { experienceId: string; confirmRemove: boolean }
    requireConfirmation(confirmRemove, 'Removing a Xola experience')
    return xolaRequest(context.auth as unknown as XolaAuth, `/experiences/${encodeURIComponent(experienceId)}`, 'DELETE')
  },
})

const getExperienceAvailability = createAction({
  name: 'get_experience_availability',
  displayName: 'Get Experience Availability',
  description: 'Get availability for a Xola experience.',
  requireAuth: true,
  props: {
    experienceId: Property.ShortText({ displayName: 'Experience ID', required: true }),
    start: Property.ShortText({ displayName: 'Start Date', required: true }),
    end: Property.ShortText({ displayName: 'End Date', required: true }),
  },
  async run(context) {
    const { experienceId, start, end } = context.propsValue as { experienceId: string; start: string; end: string }
    return xolaRequest(context.auth as unknown as XolaAuth, `/experiences/${encodeURIComponent(experienceId)}/availability${query({ start, end })}`)
  },
})

const listOrders = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Xola orders/bookings with optional operational filters.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    seller: Property.ShortText({ displayName: 'Seller', required: false }),
    experienceId: Property.ShortText({ displayName: 'Experience ID', required: false }),
    status: Property.ShortText({ displayName: 'Item Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { search?: string; seller?: string; experienceId?: string; status?: string; limit?: number; skip?: number }
    return xolaRequest(context.auth as unknown as XolaAuth, `/orders${query({ search: props.search, seller: props.seller, 'items.experience': props.experienceId, 'items.status': props.status, limit: props.limit, skip: props.skip })}`)
  },
})

const getOrder = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Xola order by ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return xolaRequest(context.auth as unknown as XolaAuth, `/orders/${encodeURIComponent(orderId)}`)
  },
})

const prepareOrder = createAction({
  name: 'prepare_order',
  displayName: 'Prepare Order',
  description: 'Prepare a Xola order and calculate required adjustments.',
  requireAuth: true,
  props: { order: Property.Json({ displayName: 'Order Payload', required: true }) },
  async run(context) {
    const { order } = context.propsValue as { order: unknown }
    return xolaRequest(context.auth as unknown as XolaAuth, '/orders/prepare', 'POST', order)
  },
})

const createOrder = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Xola order/booking using the documented order payload.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { order, confirmCreate } = context.propsValue as { order: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating a Xola order')
    return xolaRequest(context.auth as unknown as XolaAuth, '/orders', 'POST', order)
  },
})

const cancelOrder = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel an accepted Xola order and optionally refund an amount.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    amount: Property.Number({ displayName: 'Refund Amount', required: false }),
    method: Property.ShortText({ displayName: 'Refund Method', required: false }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { orderId, amount, method, confirmCancel } = context.propsValue as { orderId: string; amount?: number; method?: string; confirmCancel: boolean }
    requireConfirmation(confirmCancel, 'Canceling a Xola order')
    return xolaRequest(context.auth as unknown as XolaAuth, `/orders/${encodeURIComponent(orderId)}/cancel`, 'POST', {
      ...(amount !== undefined ? { amount } : {}),
      ...(method ? { method } : {}),
    })
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Xola webhook payload after the webhook is configured in Xola.',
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

export const xola = createPiece({
  displayName: 'Xola',
  description: 'Manage Xola experiences, availability, orders, cancellations, and webhook events.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
      apiVersion: Property.ShortText({ displayName: 'API Version Header', required: false, defaultValue: '2018-06-26' }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.xola.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listExperiences, getExperience, createExperience, updateExperience, removeExperience, getExperienceAvailability, listOrders, getOrder, prepareOrder, createOrder, cancelOrder],
  triggers: [
    manualTrigger('order_created', 'Order Created', { event: 'order.create', order: { id: 'ord_123' } }),
    manualTrigger('order_updated', 'Order Updated', { event: 'order.update', order: { id: 'ord_123' } }),
    manualTrigger('order_canceled', 'Order Canceled', { event: 'order.cancel', order: { id: 'ord_123' } }),
  ],
})
