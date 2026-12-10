import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  appendQuery,
  baselineState,
  changedItems,
  JsonObject,
  jsonBodyProp,
  pageLimitProps,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

const BASE_URL = 'https://api.repairdesk.co/api/web/v1'

async function repairDeskRequest(apiKeyInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject) {
  const apiKey = requiredString(apiKeyInput, 'RepairDesk API key')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  return requestJson('RepairDesk', url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List RepairDesk tickets with bounded pagination. Ticket responses may contain customer/device PII.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    ...pageLimitProps,
  },
  async run(context) {
    const props = context.propsValue as { status?: string; customerId?: string; page?: number; limit?: number }
    return repairDeskRequest(context.auth, '/tickets', 'GET', undefined, {
      status: props.status,
      customer_id: props.customerId,
      page: props.page ?? 1,
      limit: props.limit ?? 50,
    })
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Fetch one RepairDesk ticket by exact ID.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    return repairDeskRequest(context.auth, `/tickets/${encodeURIComponent((context.propsValue as { ticketId: string }).ticketId)}`)
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a RepairDesk repair ticket using the official ticket body.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return repairDeskRequest(context.auth, '/tickets', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Ticket body'))
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update a RepairDesk ticket with the documented update ticket body.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { ticketId: string; body?: unknown }
    return repairDeskRequest(context.auth, '/ticket/updateticket', 'PUT', {
      ticket_id: props.ticketId,
      ...parseJsonObject(props.body, 'Ticket body'),
    })
  },
})

const updateTicketStatusAction = createAction({
  name: 'update_ticket_status',
  displayName: 'Update Ticket Status',
  description: 'Update a RepairDesk ticket status by exact ticket/status identifiers.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    statusId: Property.ShortText({ displayName: 'Status ID', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { ticketId: string; statusId: string; body?: unknown }
    return repairDeskRequest(context.auth, '/ticket/updateticketstatus', 'POST', {
      ticket_id: props.ticketId,
      status_id: props.statusId,
      ...parseJsonObject(props.body, 'Additional body fields'),
    })
  },
})

const convertTicketToInvoiceAction = createAction({
  name: 'convert_ticket_to_invoice',
  displayName: 'Convert Ticket to Invoice',
  description: 'Convert a RepairDesk ticket to an invoice.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    body: Property.Json({ displayName: 'Conversion Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { ticketId: string; body?: unknown }
    return repairDeskRequest(context.auth, `/tickets/${encodeURIComponent(props.ticketId)}/converttoinvoice`, 'POST', parseJsonObject(props.body, 'Conversion body'))
  },
})

const sendTicketEmailAction = createAction({
  name: 'send_ticket_email',
  displayName: 'Send Ticket Email',
  description: 'Send a RepairDesk ticket email. Message bodies are explicit workflow input.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return repairDeskRequest(context.auth, '/v1/ticket/sendemail', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Email body'))
  },
})

const sendTicketSmsAction = createAction({
  name: 'send_ticket_sms',
  displayName: 'Send Ticket SMS',
  description: 'Send a RepairDesk ticket SMS. Message bodies are explicit workflow input.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return repairDeskRequest(context.auth, '/v1/ticket/sendsms', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'SMS body'))
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List RepairDesk customers with bounded pagination.',
  requireAuth: true,
  props: pageLimitProps,
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    return repairDeskRequest(context.auth, '/customers', 'GET', undefined, { page: props.page ?? 1, limit: props.limit ?? 50 })
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a RepairDesk customer. Provide only required PII fields for the workflow.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return repairDeskRequest(context.auth, '/customer', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Customer body'))
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a RepairDesk appointment using the documented appointment body.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return repairDeskRequest(context.auth, '/appointment/create', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Appointment body'))
  },
})

const recordInvoicePaymentAction = createAction({
  name: 'record_invoice_payment',
  displayName: 'Record Invoice Payment',
  description: 'Record a payment against a RepairDesk invoice by exact invoice ID.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: string; body?: unknown }
    return repairDeskRequest(context.auth, `/invoices/${encodeURIComponent(props.invoiceId)}/payments`, 'POST', parseJsonObject(props.body, 'Payment body'))
  },
})

const ticketPollingTrigger = createTrigger({
  name: 'ticket_created_or_updated',
  displayName: 'Ticket Created or Updated',
  description: 'Poll recent RepairDesk tickets after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  sampleData: { id: '123', ticket_id: '123', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    const result = await repairDeskRequest(context.auth, '/tickets', 'GET', undefined, { page: 1, limit: 50 })
    await baselineState(context, 'repairdesk:tickets', recordsFromResponse(result, ['tickets']))
  },
  async onDisable(context) {
    await context.store.delete('repairdesk:tickets')
  },
  async run(context) {
    const props = context.propsValue as { status?: string }
    const result = await repairDeskRequest(context.auth, '/tickets', 'GET', undefined, { status: props.status, page: 1, limit: 50 })
    return changedItems(context, 'repairdesk:tickets', recordsFromResponse(result, ['tickets']))
  },
})

export const repairdesk = createPiece({
  displayName: 'RepairDesk',
  description: 'Repair shop POS and ticket operations for customers, repair tickets, appointments, invoices, messages, and payments.',
  logoUrl: 'https://weavz.io/integrations/repairdesk.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'RepairDesk API Key',
    description: 'API key generated from RepairDesk settings.',
    required: true,
  }),
  actions: [
    listTicketsAction,
    getTicketAction,
    createTicketAction,
    updateTicketAction,
    updateTicketStatusAction,
    convertTicketToInvoiceAction,
    sendTicketEmailAction,
    sendTicketSmsAction,
    listCustomersAction,
    createCustomerAction,
    createAppointmentAction,
    recordInvoicePaymentAction,
  ],
  triggers: [ticketPollingTrigger],
})
