import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Hostaway — Vacation rental property management and channel manager
// ============================================================================

const BASE_URL = 'https://api.hostaway.com/v1'

async function hostawayRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Hostaway API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listReservationsAction = createAction({
  name: 'list_reservations',
  displayName: 'List Reservations',
  description: 'List reservations with optional filters',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of results to skip', required: false, defaultValue: 0 }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by status', required: false }),
  },
  async run(context) {
    const { limit, offset, status } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    if (status) params.set('status', status)
    return hostawayRequest(token, `/reservations?${params}`)
  },
})

const getReservationAction = createAction({
  name: 'get_reservation',
  displayName: 'Get Reservation',
  description: 'Get reservation details by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Reservation ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/reservations/${id}`)
  },
})

const createReservationAction = createAction({
  name: 'create_reservation',
  displayName: 'Create Reservation',
  description: 'Create a Hostaway reservation with the provider reservation request body.',
  requireAuth: true,
  props: {
    reservation: Property.Json({ displayName: 'Reservation', description: 'Hostaway reservation creation request body.', required: true }),
    forceOverbooking: Property.Checkbox({ displayName: 'Force Overbooking', description: 'Pass forceOverbooking=1 to override availability constraints when Hostaway permits it.', required: false, defaultValue: false }),
    provider: Property.ShortText({ displayName: 'Provider', description: 'Optional provider query parameter for reservation creation.', required: false }),
    validatePaymentMethod: Property.Checkbox({ displayName: 'Validate Payment Method', description: 'Pass validatePaymentMethod=1 when Hostaway should validate the payment method.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { reservation, forceOverbooking, provider, validatePaymentMethod } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (forceOverbooking) params.set('forceOverbooking', '1')
    if (provider) params.set('provider', provider)
    if (validatePaymentMethod) params.set('validatePaymentMethod', '1')
    const suffix = params.toString() ? `?${params}` : ''
    return hostawayRequest(token, `/reservations${suffix}`, 'POST', reservation)
  },
})

const updateReservationAction = createAction({
  name: 'update_reservation',
  displayName: 'Update Reservation',
  description: 'Update a Hostaway reservation by ID with the provider reservation request body.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    reservation: Property.Json({ displayName: 'Reservation Update', description: 'Hostaway reservation update request body.', required: true }),
    forceOverbooking: Property.Checkbox({ displayName: 'Force Overbooking', description: 'Pass forceOverbooking=1 to override availability constraints when Hostaway permits it.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { reservationId, reservation, forceOverbooking } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (forceOverbooking) params.set('forceOverbooking', '1')
    const suffix = params.toString() ? `?${params}` : ''
    return hostawayRequest(token, `/reservations/${encodeURIComponent(reservationId)}${suffix}`, 'PUT', reservation)
  },
})

const cancelReservationAction = createAction({
  name: 'cancel_reservation',
  displayName: 'Cancel Reservation',
  description: 'Set a Hostaway reservation status to cancelled.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
  },
  async run(context) {
    const { reservationId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/reservations/${encodeURIComponent(reservationId)}/statuses/cancelled`, 'PUT')
  },
})

const listListingsAction = createAction({
  name: 'list_listings',
  displayName: 'List Listings',
  description: 'List all property listings',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of results to skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    return hostawayRequest(token, `/listings?${params}`)
  },
})

const getListingAction = createAction({
  name: 'get_listing',
  displayName: 'Get Listing',
  description: 'Get Hostaway listing details by ID.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
  },
  async run(context) {
    const { listingId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}`)
  },
})

const createListingAction = createAction({
  name: 'create_listing',
  displayName: 'Create Listing',
  description: 'Create a Hostaway listing using the provider listing request body.',
  requireAuth: true,
  props: {
    listing: Property.Json({ displayName: 'Listing', description: 'Hostaway listing creation request body.', required: true }),
  },
  async run(context) {
    const { listing } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, '/listings', 'POST', listing)
  },
})

const updateListingAction = createAction({
  name: 'update_listing',
  displayName: 'Update Listing',
  description: 'Update a Hostaway listing by ID. Hostaway supports partial listing updates.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    listing: Property.Json({ displayName: 'Listing Update', description: 'Hostaway listing update request body.', required: true }),
  },
  async run(context) {
    const { listingId, listing } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}`, 'PUT', listing)
  },
})

const deleteListingAction = createAction({
  name: 'delete_listing',
  displayName: 'Delete Listing',
  description: 'Delete a Hostaway listing by ID.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
  },
  async run(context) {
    const { listingId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}`, 'DELETE')
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Get guest details by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Guest ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/guests/${id}`)
  },
})

const listConversationMessagesAction = createAction({
  name: 'list_conversation_messages',
  displayName: 'List Conversation Messages',
  description: 'List Hostaway conversation messages, including optional scheduled messages.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    includeScheduledMessages: Property.Checkbox({ displayName: 'Include Scheduled Messages', required: false, defaultValue: false }),
  },
  async run(context) {
    const { conversationId, limit, offset, includeScheduledMessages } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    if (includeScheduledMessages) params.set('includeScheduledMessages', '1')
    return hostawayRequest(token, `/conversations/${conversationId}/messages?${params}`)
  },
})

const getConversationMessageAction = createAction({
  name: 'get_conversation_message',
  displayName: 'Get Conversation Message',
  description: 'Get a Hostaway conversation message by ID.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { conversationId, messageId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/conversations/${conversationId}/messages/${messageId}`)
  },
})

const sendConversationMessageAction = createAction({
  name: 'send_conversation_message',
  displayName: 'Send Conversation Message',
  description: 'Send a message in a Hostaway conversation using the provider message request body.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    message: Property.Json({ displayName: 'Message', description: 'Hostaway conversation message request body.', required: true }),
  },
  async run(context) {
    const { conversationId, message } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/conversations/${encodeURIComponent(conversationId)}/messages`, 'POST', message)
  },
})

const listMessageTemplatesAction = createAction({
  name: 'list_message_templates',
  displayName: 'List Message Templates',
  description: 'List Hostaway reservation message templates with placeholders filled for the reservation.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
  },
  async run(context) {
    const { reservationId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/reservations/${reservationId}/messageTemplates`)
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Hostaway tasks.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    return hostawayRequest(token, `/tasks?${params}`)
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a Hostaway task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/tasks/${encodeURIComponent(taskId)}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Hostaway task using the provider task request body.',
  requireAuth: true,
  props: {
    task: Property.Json({ displayName: 'Task', description: 'Hostaway task creation request body.', required: true }),
  },
  async run(context) {
    const { task } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, '/tasks', 'POST', task)
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Hostaway task by ID using the provider task request body.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    task: Property.Json({ displayName: 'Task Update', description: 'Hostaway task update request body.', required: true }),
  },
  async run(context) {
    const { taskId, task } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/tasks/${encodeURIComponent(taskId)}`, 'PUT', task)
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a Hostaway task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/tasks/${encodeURIComponent(taskId)}`, 'DELETE')
  },
})

const updatePricingAction = createAction({
  name: 'update_pricing',
  displayName: 'Update Pricing',
  description: 'Update pricing for a listing over a date range',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', description: 'The listing ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date (YYYY-MM-DD)', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date (YYYY-MM-DD)', required: true }),
    price: Property.Number({ displayName: 'Price', description: 'Nightly price', required: true }),
  },
  async run(context) {
    const { listingId, startDate, endDate, price } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${listingId}/calendarDays`, 'PUT', {
      startDate,
      endDate,
      price,
    })
  },
})

const getListingCalendarAction = createAction({
  name: 'get_listing_calendar',
  displayName: 'Get Listing Calendar',
  description: 'Read Hostaway calendar days for a listing.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: false }),
    includeResources: Property.Checkbox({ displayName: 'Include Resources', description: 'Include supplementary reservation resources when Hostaway supports it.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { listingId, startDate, endDate, includeResources } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)
    if (includeResources) params.set('includeResources', '1')
    const suffix = params.toString() ? `?${params}` : ''
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}/calendar${suffix}`)
  },
})

const updateListingCalendarAction = createAction({
  name: 'update_listing_calendar',
  displayName: 'Update Listing Calendar',
  description: 'Block, unblock, or update price/minimum-stay calendar values for a Hostaway listing date range.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    calendarUpdate: Property.Json({ displayName: 'Calendar Update', description: 'Hostaway calendar update body, including startDate/endDate and availability fields.', required: true }),
  },
  async run(context) {
    const { listingId, calendarUpdate } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}/calendar`, 'PUT', calendarUpdate)
  },
})

const calculateReservationPriceAction = createAction({
  name: 'calculate_reservation_price',
  displayName: 'Calculate Reservation Price',
  description: 'Calculate Hostaway reservation price details for a listing and stay request.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    priceRequest: Property.Json({ displayName: 'Price Request', description: 'Hostaway price calculation request body. Use version 2 for the current calculator.', required: true }),
  },
  async run(context) {
    const { listingId, priceRequest } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, `/listings/${encodeURIComponent(listingId)}/calendar/priceDetails`, 'POST', priceRequest)
  },
})

const getListingFinancialsReportAction = createAction({
  name: 'get_listing_financials_report',
  displayName: 'Get Listing Financials Report',
  description: 'Generate a Hostaway listing financials report using the provider report request body.',
  requireAuth: true,
  props: {
    reportRequest: Property.Json({ displayName: 'Report Request', description: 'Hostaway listing financials report request body.', required: true }),
  },
  async run(context) {
    const { reportRequest } = context.propsValue as any
    const token = context.auth as unknown as string
    return hostawayRequest(token, '/finance/report/listingFinancials', 'POST', reportRequest)
  },
})

// --- Triggers ---

function hostawayWebhookEvent(payload: Record<string, unknown>) {
  return String(payload.event ?? payload.eventType ?? payload.type ?? payload.object ?? '').toLowerCase()
}

function hostawayUnifiedTrigger(name: string, displayName: string, description: string, matches: (payload: Record<string, unknown>) => boolean) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData: { event: 'reservation.updated', reservationId: 12345, listingMapId: 678 },
    async onEnable(context) {
      const token = context.auth as unknown as string
      const res = await hostawayRequest(token, '/webhooks/unifiedWebhooks', 'POST', {
        name: `Weavz ${displayName}`,
        url: context.webhookUrl,
      })
      await context.store.put('webhookId', res.result?.id || res.id)
    },
    async onDisable(context) {
      const token = context.auth as unknown as string
      const id = await context.store.get('webhookId')
      if (id) await hostawayRequest(token, `/webhooks/unifiedWebhooks/${id}`, 'DELETE')
      await context.store.delete('webhookId')
    },
    async run(context) {
      const payload = context.payload.body as Record<string, unknown>
      return matches(payload) ? [payload] : []
    },
  })
}

const newReservationTrigger = hostawayUnifiedTrigger('new_reservation', 'New Reservation', 'Triggers when a new Hostaway reservation webhook is received.', payload => {
  const event = hostawayWebhookEvent(payload)
  return event.includes('reservation') && (event.includes('new') || event.includes('created'))
})

const reservationUpdatedTrigger = hostawayUnifiedTrigger('reservation_updated', 'Reservation Updated', 'Triggers when a Hostaway reservation update webhook is received.', payload => {
  return hostawayWebhookEvent(payload).includes('reservation') && hostawayWebhookEvent(payload).includes('updated')
})

const reservationCancelledTrigger = hostawayUnifiedTrigger('reservation_cancelled', 'Reservation Cancelled', 'Triggers when a Hostaway reservation cancellation webhook is received.', payload => {
  const event = hostawayWebhookEvent(payload)
  const status = String(payload.status ?? (payload.reservation as any)?.status ?? '').toLowerCase()
  return event.includes('reservation') && (event.includes('cancel') || status === 'cancelled' || status === 'canceled')
})

const messageReceivedTrigger = hostawayUnifiedTrigger('message_received', 'Message Received', 'Triggers when a Hostaway conversation message webhook is received.', payload => {
  const event = hostawayWebhookEvent(payload)
  return event.includes('message') || event.includes('conversation')
})

// --- Piece Definition ---

export const hostaway = createPiece({
  displayName: 'Hostaway',
  description: 'Vacation rental property management and channel manager',
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Hostaway API token',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/hostaway.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listReservationsAction,
    getReservationAction,
    createReservationAction,
    updateReservationAction,
    cancelReservationAction,
    listListingsAction,
    getListingAction,
    createListingAction,
    updateListingAction,
    deleteListingAction,
    getListingCalendarAction,
    updateListingCalendarAction,
    calculateReservationPriceAction,
    getGuestAction,
    listConversationMessagesAction,
    getConversationMessageAction,
    sendConversationMessageAction,
    listMessageTemplatesAction,
    listTasksAction,
    getTaskAction,
    createTaskAction,
    updateTaskAction,
    deleteTaskAction,
    updatePricingAction,
    getListingFinancialsReportAction,
  ],
  triggers: [newReservationTrigger, reservationUpdatedTrigger, reservationCancelledTrigger, messageReceivedTrigger],
})
