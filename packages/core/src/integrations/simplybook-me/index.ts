import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type SimplyBookAuth = {
  companyLogin: string
  apiKey: string
  apiUrl?: string
}

type JsonObject = Record<string, unknown>

const DEFAULT_API_URL = 'https://user-api.simplybook.me'

function cleanApiUrl(value?: string): string {
  return normalizePublicHttpsServiceUrl(value, 'SimplyBook.me User API URL', DEFAULT_API_URL)
}

function getAuth(auth: unknown): SimplyBookAuth {
  const props = customAuthProps<SimplyBookAuth>(auth, 'SimplyBook.me authentication')
  if (!props.companyLogin?.trim() || !props.apiKey?.trim()) throw new Error('SimplyBook.me company login and API key are required.')
  return { companyLogin: props.companyLogin.trim(), apiKey: props.apiKey.trim(), apiUrl: cleanApiUrl(props.apiUrl) }
}

async function jsonRpc(url: string, method: string, params: unknown[], headers?: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(headers ?? {}) },
    body: JSON.stringify({ jsonrpc: '2.0', method, params, id: Date.now() }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`SimplyBook.me API error (${response.status}): ${text || response.statusText}`)
  if (data.error) throw new Error(`SimplyBook.me API error: ${JSON.stringify(data.error)}`)
  return data.result
}

async function simplyBookRequest(auth: SimplyBookAuth, method: string, params: unknown[] = []): Promise<unknown> {
  const apiUrl = cleanApiUrl(auth.apiUrl)
  const token = await jsonRpc(`${apiUrl}/login`, 'getToken', [auth.companyLogin, auth.apiKey])
  return jsonRpc(apiUrl, method, params, { 'X-Company-Login': auth.companyLogin, 'X-Token': String(token) })
}

const getEventListAction = createAction({
  name: 'get_event_list',
  displayName: 'List Services',
  description: 'List SimplyBook.me services/events available for booking.',
  requireAuth: true,
  props: {},
  async run(context) {
    return simplyBookRequest(getAuth(context.auth), 'getEventList')
  },
})

const getUnitListAction = createAction({
  name: 'get_unit_list',
  displayName: 'List Performers',
  description: 'List SimplyBook.me performers/providers.',
  requireAuth: true,
  props: {},
  async run(context) {
    return simplyBookRequest(getAuth(context.auth), 'getUnitList')
  },
})

const getStartTimeMatrixAction = createAction({
  name: 'get_start_time_matrix',
  displayName: 'Get Available Time Slots',
  description: 'Get available start times for a service, performer, date range, and participant count.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: true }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: true }),
    eventId: Property.ShortText({ displayName: 'Service/Event ID', required: true }),
    unitId: Property.ShortText({ displayName: 'Performer ID', description: 'Leave blank only when SimplyBook.me Any Employee logic should apply.', required: false }),
    count: Property.Number({ displayName: 'Participant Count', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { from: string; to: string; eventId: string; unitId?: string; count?: number }
    return simplyBookRequest(getAuth(context.auth), 'getStartTimeMatrix', [props.from, props.to, props.eventId, props.unitId || null, props.count ?? 1])
  },
})

const bookAction = createAction({
  name: 'book',
  displayName: 'Create Booking',
  description: 'Create a SimplyBook.me booking for a selected service, performer, date, and time.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Service/Event ID', required: true }),
    unitId: Property.ShortText({ displayName: 'Performer ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
    time: Property.ShortText({ displayName: 'Start Time', description: 'HH:mm.', required: true }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: true }),
    clientEmail: Property.ShortText({ displayName: 'Client Email', required: false }),
    clientPhone: Property.ShortText({ displayName: 'Client Phone', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Field Values', description: 'Optional values keyed by SimplyBook.me additional field name.', required: false }),
    count: Property.Number({ displayName: 'Participant Count', required: false, defaultValue: 1 }),
    batchId: Property.ShortText({ displayName: 'Batch ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; unitId: string; date: string; time: string; clientName: string; clientEmail?: string; clientPhone?: string; additionalFields?: JsonObject; count?: number; batchId?: string }
    return simplyBookRequest(getAuth(context.auth), 'book', [
      props.eventId,
      props.unitId,
      props.date,
      props.time,
      { name: props.clientName, email: props.clientEmail, phone: props.clientPhone },
      props.additionalFields ?? {},
      props.count ?? 1,
      props.batchId,
    ])
  },
})

const rescheduleBookAction = createAction({
  name: 'reschedule_book',
  displayName: 'Reschedule Booking',
  description: 'Reschedule a SimplyBook.me booking using the public service API.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    eventId: Property.ShortText({ displayName: 'Service/Event ID', required: true }),
    unitId: Property.ShortText({ displayName: 'Performer ID', required: true }),
    date: Property.ShortText({ displayName: 'New Date', required: true }),
    time: Property.ShortText({ displayName: 'New Time', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { bookingId: string; eventId: string; unitId: string; date: string; time: string }
    return simplyBookRequest(getAuth(context.auth), 'rescheduleBook', [props.bookingId, props.eventId, props.unitId, props.date, props.time])
  },
})

const getBookingDetailsAction = createAction({
  name: 'get_booking_details',
  displayName: 'Get Booking Details',
  description: 'Retrieve SimplyBook.me booking details by booking ID.',
  requireAuth: true,
  props: { bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }) },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return simplyBookRequest(getAuth(context.auth), 'getBookingDetails', [bookingId])
  },
})

function webhookTrigger(name: string, displayName: string, description: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

const zapierBookingTrigger = webhookTrigger('booking_webhook_received', 'Booking Webhook Received', 'Receives a SimplyBook.me Zapier/API plugin booking webhook. Configure the Weavz webhook URL in SimplyBook.me.', { booking_id: 'booking-id', event: 'booking_created' })
const zapierClientTrigger = webhookTrigger('client_webhook_received', 'Client Webhook Received', 'Receives a SimplyBook.me Zapier/API plugin client webhook. Configure the Weavz webhook URL in SimplyBook.me.', { customer_ref: 'client-id', event: 'client_updated' })

export const simplybookMe = createPiece({
  displayName: 'SimplyBook.me',
  description: 'JSON-RPC scheduling API for services, performers, availability, booking, rescheduling, and plugin webhooks.',
  logoUrl: 'https://weavz.io/integrations/simplybook-me.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'SimplyBook.me API Key',
    description: 'Company login and API key from the SimplyBook.me API plugin settings.',
    required: true,
    props: {
      companyLogin: Property.ShortText({ displayName: 'Company Login', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiUrl: Property.ShortText({ displayName: 'User API URL', description: 'Defaults to https://user-api.simplybook.me.', required: false }),
    },
  }),
  actions: [getEventListAction, getUnitListAction, getStartTimeMatrixAction, bookAction, rescheduleBookAction, getBookingDetailsAction],
  triggers: [zapierBookingTrigger, zapierClientTrigger],
})
