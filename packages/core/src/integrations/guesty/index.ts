import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Guesty — Property management platform for short-term rentals
// ============================================================================

const BASE_URL = 'https://open-api.guesty.com/v1'

async function guestyRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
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
  if (!response.ok) throw new Error(`Guesty API error (${response.status}): ${JSON.stringify(data)}`)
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
    skip: Property.Number({ displayName: 'Skip', description: 'Number of results to skip', required: false, defaultValue: 0 }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by status (e.g. confirmed, canceled, inquiry)', required: false }),
  },
  async run(context) {
    const { limit, skip, status } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (skip) params.set('skip', String(skip))
    if (status) params.set('status', status)
    return guestyRequest(token, `/reservations?${params}`)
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
    return guestyRequest(token, `/reservations/${id}`)
  },
})

const createQuoteAction = createAction({
  name: 'create_quote',
  displayName: 'Create Quote',
  description: 'Create a Guesty price quote for a reservation.',
  requireAuth: true,
  props: {
    quote: Property.Json({ displayName: 'Quote', description: 'Guesty quote creation request body.', required: true }),
  },
  async run(context) {
    const { quote } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, '/quotes', 'POST', quote)
  },
})

const createReservationFromQuoteAction = createAction({
  name: 'create_reservation_from_quote',
  displayName: 'Create Reservation From Quote',
  description: 'Create a Guesty reservation from an existing quote using Reservations V3.',
  requireAuth: true,
  props: {
    reservation: Property.Json({ displayName: 'Reservation', description: 'Guesty reservation-from-quote request body.', required: true }),
  },
  async run(context) {
    const { reservation } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, '/reservations-v3/quote', 'POST', reservation)
  },
})

const quickBookReservationAction = createAction({
  name: 'quick_book_reservation',
  displayName: 'Quick Book Reservation',
  description: 'Create a Guesty reservation without first creating a quote.',
  requireAuth: true,
  props: {
    reservation: Property.Json({ displayName: 'Reservation', description: 'Guesty Reservations V3 quick booking request body.', required: true }),
  },
  async run(context) {
    const { reservation } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, '/reservations-v3', 'POST', reservation)
  },
})

const updateReservationStatusAction = createAction({
  name: 'update_reservation_status',
  displayName: 'Update Reservation Status',
  description: 'Update the status of a Guesty reservation using the Reservations V3 status endpoint.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    statusUpdate: Property.Json({ displayName: 'Status Update', description: 'Guesty status update request body, including the required status field.', required: true }),
  },
  async run(context) {
    const { reservationId, statusUpdate } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations-v3/${encodeURIComponent(reservationId)}/status`, 'PUT', statusUpdate)
  },
})

function guestyChannelReservationAction(name: string, displayName: string, description: string, endpoint: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
      payload: Property.Json({ displayName: 'Request Body', description: 'Guesty request body for this channel reservation operation.', required: false }),
    },
    async run(context) {
      const { reservationId, payload } = context.propsValue as any
      const token = context.auth as unknown as string
      return guestyRequest(token, `/reservations-v3/${encodeURIComponent(reservationId)}/${endpoint}`, 'POST', payload)
    },
  })
}

const approveChannelReservationAction = guestyChannelReservationAction('approve_channel_reservation', 'Approve Channel Reservation', 'Approve a Guesty channel reservation in reserved status.', 'approve')
const declineChannelReservationAction = guestyChannelReservationAction('decline_channel_reservation', 'Decline Channel Reservation', 'Decline a Guesty channel reservation in reserved status.', 'decline')
const preApproveChannelReservationAction = guestyChannelReservationAction('pre_approve_channel_reservation', 'Pre-approve Channel Reservation', 'Pre-approve a Guesty channel reservation inquiry.', 'pre-approve')
const requestChannelReservationCancellationAction = guestyChannelReservationAction('request_channel_reservation_cancellation', 'Request Channel Reservation Cancellation', 'Request cancellation of a confirmed Guesty channel reservation.', 'request-cancellation')

const listListingsAction = createAction({
  name: 'list_listings',
  displayName: 'List Listings',
  description: 'List all property listings',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', description: 'Number of results to skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, skip } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (skip) params.set('skip', String(skip))
    return guestyRequest(token, `/listings?${params}`)
  },
})

const getListingAction = createAction({
  name: 'get_listing',
  displayName: 'Get Listing',
  description: 'Get a Guesty listing by ID.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
  },
  async run(context) {
    const { listingId } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/listings/${encodeURIComponent(listingId)}`)
  },
})

const createListingAction = createAction({
  name: 'create_listing',
  displayName: 'Create Listing',
  description: 'Create a Guesty listing using the provider listing request body.',
  requireAuth: true,
  props: {
    listing: Property.Json({ displayName: 'Listing', description: 'Guesty listing creation request body.', required: true }),
  },
  async run(context) {
    const { listing } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, '/listings', 'POST', listing)
  },
})

const updateListingAction = createAction({
  name: 'update_listing',
  displayName: 'Update Listing',
  description: 'Update a Guesty listing by ID.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    listing: Property.Json({ displayName: 'Listing Update', description: 'Guesty listing update request body.', required: true }),
    updateSubUnits: Property.Checkbox({ displayName: 'Update Sub-Units', description: 'Apply supported updates to a multi-unit and all sub-units.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { listingId, listing, updateSubUnits } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (updateSubUnits) params.set('updateSubUnits', 'true')
    const suffix = params.toString() ? `?${params}` : ''
    return guestyRequest(token, `/listings/${encodeURIComponent(listingId)}${suffix}`, 'PUT', listing)
  },
})

const setListingListedAction = createAction({
  name: 'set_listing_listed',
  displayName: 'List Or Unlist Property',
  description: 'List or unlist a Guesty property on connected booking channels.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
    listed: Property.Checkbox({ displayName: 'Listed', description: 'True to list the property, false to unlist it.', required: true }),
    updateSubUnits: Property.Checkbox({ displayName: 'Update Sub-Units', description: 'Apply supported updates to a multi-unit and all sub-units.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { listingId, listed, updateSubUnits } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (updateSubUnits) params.set('updateSubUnits', 'true')
    const suffix = params.toString() ? `?${params}` : ''
    return guestyRequest(token, `/listings/${encodeURIComponent(listingId)}${suffix}`, 'PUT', { isListed: Boolean(listed) })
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
    return guestyRequest(token, `/guests/${id}`)
  },
})

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List Guesty guest message conversations.',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: false }),
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { listingId, reservationId, limit, skip } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (listingId) params.set('listingId', listingId)
    if (reservationId) params.set('reservationId', reservationId)
    if (limit) params.set('limit', String(limit))
    if (skip) params.set('skip', String(skip))
    return guestyRequest(token, `/communication/conversations?${params}`)
  },
})

const sendConversationMessageAction = createAction({
  name: 'send_conversation_message',
  displayName: 'Send Conversation Message',
  description: 'Send a message in a Guesty conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
  },
  async run(context) {
    const { conversationId, body } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/communication/conversations/${encodeURIComponent(conversationId)}/send-message`, 'POST', { body })
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List Guesty payments or payment records.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { reservationId, limit, skip } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (reservationId) params.set('reservationId', reservationId)
    if (limit) params.set('limit', String(limit))
    if (skip) params.set('skip', String(skip))
    return guestyRequest(token, `/payments?${params}`)
  },
})

const getReservationFolioAction = createAction({
  name: 'get_reservation_folio',
  displayName: 'Get Reservation Folio',
  description: 'Get folio or financial details for a Guesty reservation.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
  },
  async run(context) {
    const { reservationId } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations/${reservationId}/folio`)
  },
})

const addReservationPaymentAction = createAction({
  name: 'add_reservation_payment',
  displayName: 'Add Reservation Payment',
  description: 'Create an immediate, future, or recorded Guesty payment on a reservation.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'Guesty reservation payment request body.', required: true }),
  },
  async run(context) {
    const { reservationId, payment } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations/${encodeURIComponent(reservationId)}/payments`, 'POST', payment)
  },
})

const updateReservationPaymentAction = createAction({
  name: 'update_reservation_payment',
  displayName: 'Update Reservation Payment',
  description: 'Update an upcoming Guesty reservation payment. To cancel through this endpoint, set the provider payment status to CANCELLED.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    payment: Property.Json({ displayName: 'Payment Update', description: 'Guesty reservation payment update request body.', required: true }),
  },
  async run(context) {
    const { reservationId, paymentId, payment } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations/${encodeURIComponent(reservationId)}/payments/${encodeURIComponent(paymentId)}`, 'PUT', payment)
  },
})

const cancelReservationPaymentAction = createAction({
  name: 'cancel_reservation_payment',
  displayName: 'Cancel Reservation Payment',
  description: 'Cancel a pending or recorded Guesty reservation payment.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    cancellation: Property.Json({ displayName: 'Cancellation', description: 'Optional Guesty payment cancellation request body.', required: false }),
  },
  async run(context) {
    const { reservationId, paymentId, cancellation } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations/${encodeURIComponent(reservationId)}/payments/${encodeURIComponent(paymentId)}/cancel`, 'PATCH', cancellation)
  },
})

const refundReservationPaymentAction = createAction({
  name: 'refund_reservation_payment',
  displayName: 'Refund Reservation Payment',
  description: 'Refund a Guesty payment charged on an existing reservation.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    refund: Property.Json({ displayName: 'Refund', description: 'Guesty payment refund request body.', required: true }),
  },
  async run(context) {
    const { reservationId, paymentId, refund } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations/${encodeURIComponent(reservationId)}/payments/${encodeURIComponent(paymentId)}/refund`, 'POST', refund)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task for a listing',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', description: 'The ID of the listing', required: true }),
    title: Property.ShortText({ displayName: 'Title', description: 'Task title', required: true }),
    description: Property.LongText({ displayName: 'Description', description: 'Task description', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'Due date in ISO format', required: false }),
  },
  async run(context) {
    const { listingId, title, description, dueDate } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { listingId, title }
    if (description) body.description = description
    if (dueDate) body.dueDate = dueDate
    return guestyRequest(token, '/tasks-open-api/tasks', 'POST', body)
  },
})

const createReservationCommentAction = createAction({
  name: 'create_reservation_comment',
  displayName: 'Create Reservation Comment',
  description: 'Create an internal Guesty reservation comment or reply.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    comment: Property.Json({ displayName: 'Comment', description: 'Guesty reservation comment request body.', required: true }),
  },
  async run(context) {
    const { reservationId, comment } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations-v3/${encodeURIComponent(reservationId)}/comments`, 'POST', comment)
  },
})

const updateReservationCommentAction = createAction({
  name: 'update_reservation_comment',
  displayName: 'Update Reservation Comment',
  description: 'Update an internal Guesty reservation comment.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    comment: Property.Json({ displayName: 'Comment Update', description: 'Guesty reservation comment update request body.', required: true }),
  },
  async run(context) {
    const { reservationId, commentId, comment } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations-v3/${encodeURIComponent(reservationId)}/comments/${encodeURIComponent(commentId)}`, 'PUT', comment)
  },
})

const deleteReservationCommentAction = createAction({
  name: 'delete_reservation_comment',
  displayName: 'Delete Reservation Comment',
  description: 'Soft-delete an internal Guesty reservation comment.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const { reservationId, commentId } = context.propsValue as any
    const token = context.auth as unknown as string
    return guestyRequest(token, `/reservations-v3/${encodeURIComponent(reservationId)}/comments/${encodeURIComponent(commentId)}`, 'DELETE')
  },
})

// --- Triggers ---

const newReservationTrigger = createTrigger({
  name: 'new_reservation',
  displayName: 'New Reservation',
  description: 'Triggers when a new reservation is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { _id: 'abc123', status: 'confirmed', listingId: 'lst-456' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const res = await guestyRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'reservation.new',
    })
    await context.store.put('webhookId', res._id || res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const id = await context.store.get('webhookId')
    if (id) await guestyRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const reservationUpdatedTrigger = createTrigger({
  name: 'reservation_updated',
  displayName: 'Reservation Updated',
  description: 'Triggers when a reservation is updated',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { _id: 'abc123', status: 'confirmed', listingId: 'lst-456' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const res = await guestyRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'reservation.updated',
    })
    await context.store.put('webhookId', res._id || res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const id = await context.store.get('webhookId')
    if (id) await guestyRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const reservationCancelledTrigger = createTrigger({
  name: 'reservation_cancelled',
  displayName: 'Reservation Cancelled',
  description: 'Triggers when a reservation is cancelled',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { _id: 'abc123', status: 'canceled', listingId: 'lst-456' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const res = await guestyRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'reservation.canceled',
    })
    await context.store.put('webhookId', res._id || res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const id = await context.store.get('webhookId')
    if (id) await guestyRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const messageReceivedTrigger = createTrigger({
  name: 'message_received',
  displayName: 'Message Received',
  description: 'Triggers when a Guesty message webhook is received',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { event: 'message.received', conversationId: 'conv-123', reservationId: 'abc123' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const res = await guestyRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'message.received',
    })
    await context.store.put('webhookId', res._id || res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const id = await context.store.get('webhookId')
    if (id) await guestyRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece Definition ---

export const guesty = createPiece({
  displayName: 'Guesty',
  description: 'Property management platform for short-term rentals',
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Guesty API token',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/guesty.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listReservationsAction,
    getReservationAction,
    createQuoteAction,
    createReservationFromQuoteAction,
    quickBookReservationAction,
    updateReservationStatusAction,
    approveChannelReservationAction,
    declineChannelReservationAction,
    preApproveChannelReservationAction,
    requestChannelReservationCancellationAction,
    listListingsAction,
    getListingAction,
    createListingAction,
    updateListingAction,
    setListingListedAction,
    getGuestAction,
    listConversationsAction,
    sendConversationMessageAction,
    listPaymentsAction,
    getReservationFolioAction,
    addReservationPaymentAction,
    updateReservationPaymentAction,
    cancelReservationPaymentAction,
    refundReservationPaymentAction,
    createTaskAction,
    createReservationCommentAction,
    updateReservationCommentAction,
    deleteReservationCommentAction,
  ],
  triggers: [newReservationTrigger, reservationUpdatedTrigger, reservationCancelledTrigger, messageReceivedTrigger],
})
