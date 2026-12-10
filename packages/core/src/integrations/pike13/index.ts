import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type Pike13AuthProps = {
  subdomain?: string
}

type RequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
  apiHost?: 'account' | 'business'
  contentType?: string
}

const DELETE_CONFIRMATION = 'DELETE'
const JSON_API = 'application/vnd.api+json'

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function subdomainFromAuth(authInput: unknown): string {
  const props = isRecord(authInput) && isRecord(authInput.props) ? authInput.props as Pike13AuthProps : {}
  const subdomain = props.subdomain?.trim().toLowerCase()
  if (!subdomain) throw new Error('Pike13 business subdomain is required.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain)) throw new Error('Pike13 business subdomain may contain only lowercase letters, numbers, and hyphens.')
  return subdomain
}

function businessBaseUrl(authInput: unknown): string {
  return `https://${subdomainFromAuth(authInput)}.pike13.com`
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function pike13Request(authInput: unknown, path: string, options: RequestOptions = {}) {
  const accessToken = oauthAccessToken(authInput, 'Pike13 OAuth access token')
  const baseUrl = options.apiHost === 'account' ? 'https://pike13.com' : businessBaseUrl(authInput)
  const url = new URL(path, baseUrl)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const contentType = options.contentType ?? 'application/json'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: contentType === JSON_API ? JSON_API : 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(method !== 'GET' ? { 'Content-Type': contentType } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Pike13 API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireDeleteConfirmation(value: unknown, objectName: string): void {
  if (value !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this ${objectName}.`)
}

function deskPath(path: string): string {
  return `/api/v2/desk/${path.replace(/^\/+/, '')}`
}

function webhookPath(path = ''): string {
  return `/api/v3/webhooks${path ? `/${path.replace(/^\/+/, '')}` : ''}`
}

function reportPath(resource: string): string {
  return `/desk/api/v3/reports/${encodeURIComponent(resource)}/queries`
}

function commonScheduleQuery(props: {
  from?: string
  to?: string
  ids?: string
  serviceIds?: string
  staffMemberIds?: string
  locationIds?: string
  eventIds?: string
  state?: string
  page?: number
}) {
  return {
    from: props.from,
    to: props.to,
    ids: props.ids,
    service_ids: props.serviceIds,
    staff_member_ids: props.staffMemberIds,
    location_ids: props.locationIds,
    event_ids: props.eventIds,
    state: props.state,
    page: props.page,
  }
}

const pageProp = {
  page: Property.Number({ displayName: 'Page', description: 'Core API page number.', required: false }),
}

const eventFilterProps = {
  from: Property.ShortText({ displayName: 'From', description: 'Start timestamp or date.', required: false }),
  to: Property.ShortText({ displayName: 'To', description: 'End timestamp or date. Pike13 caps event date windows.', required: false }),
  ids: Property.ShortText({ displayName: 'IDs', description: 'Comma-delimited Pike13 IDs.', required: false }),
  serviceIds: Property.ShortText({ displayName: 'Service IDs', description: 'Comma-delimited service IDs.', required: false }),
}

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get the authenticated Pike13 account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pike13Request(context.auth, '/api/v2/account', { apiHost: 'account' })
  },
})

const listAccountBusinessesAction = createAction({
  name: 'list_account_businesses',
  displayName: 'List Account Businesses',
  description: 'List businesses available to the authenticated Pike13 account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pike13Request(context.auth, '/api/v2/account/businesses', { apiHost: 'account' })
  },
})

const getBusinessAction = createAction({
  name: 'get_business',
  displayName: 'Get Business',
  description: 'Get basic details for the connected Pike13 business.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pike13Request(context.auth, deskPath('business'))
  },
})

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Pike13 business locations.',
  requireAuth: true,
  props: pageProp,
  async run(context) {
    const props = context.propsValue as { page?: number }
    return pike13Request(context.auth, deskPath('locations'), { query: { page: props.page } })
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Pike13 services such as group classes, courses, and appointments.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'IDs', description: 'Comma-delimited service IDs.', required: false }),
    serviceTypes: Property.ShortText({ displayName: 'Service Types', description: 'Comma-delimited values such as Appointment,Course,GroupClass.', required: false }),
    locationIds: Property.ShortText({ displayName: 'Location IDs', description: 'Comma-delimited location IDs.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { ids?: string; serviceTypes?: string; locationIds?: string; page?: number }
    return pike13Request(context.auth, deskPath('services'), {
      query: { ids: props.ids, service_types: props.serviceTypes, location_ids: props.locationIds, page: props.page },
    })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Pike13 class/course event schedules viewable by staff.',
  requireAuth: true,
  props: {
    ...eventFilterProps,
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { from?: string; to?: string; ids?: string; serviceIds?: string; page?: number }
    return pike13Request(context.auth, deskPath('events'), { query: commonScheduleQuery(props) })
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get one Pike13 recurring event or course schedule.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: number }
    return pike13Request(context.auth, deskPath(`events/${props.eventId}`))
  },
})

const listEventOccurrencesAction = createAction({
  name: 'list_event_occurrences',
  displayName: 'List Event Occurrences',
  description: 'List scheduled Pike13 class, course, or appointment occurrences with optional filters.',
  requireAuth: true,
  props: {
    ...eventFilterProps,
    eventIds: Property.ShortText({ displayName: 'Event IDs', description: 'Comma-delimited recurring event IDs.', required: false }),
    locationIds: Property.ShortText({ displayName: 'Location IDs', description: 'Comma-delimited location IDs.', required: false }),
    staffMemberIds: Property.ShortText({ displayName: 'Staff Member IDs', description: 'Comma-delimited staff member IDs.', required: false }),
    state: Property.ShortText({ displayName: 'State', description: 'Comma-delimited values such as active,canceled,reserved,deleted.', required: false, defaultValue: 'active' }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { from?: string; to?: string; ids?: string; serviceIds?: string; staffMemberIds?: string; locationIds?: string; eventIds?: string; state?: string; page?: number }
    return pike13Request(context.auth, deskPath('event_occurrences'), { query: commonScheduleQuery(props) })
  },
})

const getEventOccurrenceAction = createAction({
  name: 'get_event_occurrence',
  displayName: 'Get Event Occurrence',
  description: 'Get one Pike13 class, course, or appointment occurrence including attendance/visit details.',
  requireAuth: true,
  props: {
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventOccurrenceId: number }
    return pike13Request(context.auth, deskPath(`event_occurrences/${props.eventOccurrenceId}`))
  },
})

const cancelEventOccurrenceAction = createAction({
  name: 'cancel_event_occurrence',
  displayName: 'Cancel Event Occurrence',
  description: 'Cancel or remove a Pike13 event occurrence; optional notes can notify clients and issue make-up passes.',
  requireAuth: true,
  props: {
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
    removeFromCalendar: Property.Checkbox({ displayName: 'Remove From Calendar', required: false, defaultValue: false }),
    notifyClients: Property.Checkbox({ displayName: 'Notify Clients', required: false, defaultValue: false }),
    note: Property.LongText({ displayName: 'Notification Note', description: 'Optional client-facing cancellation note.', required: false }),
    issueMakeUpPasses: Property.Checkbox({ displayName: 'Issue Make-Up Passes', required: false, defaultValue: false }),
    makeUpReasonId: Property.Number({ displayName: 'Make-Up Reason ID', required: false }),
    freeFormReason: Property.ShortText({ displayName: 'Free-Form Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      eventOccurrenceId: number
      removeFromCalendar?: boolean
      notifyClients?: boolean
      note?: string
      issueMakeUpPasses?: boolean
      makeUpReasonId?: number
      freeFormReason?: string
    }
    const cancellation: JsonObject = {
      remove_from_calendar: props.removeFromCalendar ?? false,
      notify_clients: props.notifyClients ?? false,
      issue_make_up_passes: props.issueMakeUpPasses ?? false,
    }
    if (props.note) cancellation.notes_attributes = { '0': { note: props.note } }
    if (props.issueMakeUpPasses) {
      cancellation.make_up_attributes = {
        make_up_reason_id: props.makeUpReasonId,
        free_form_reason: props.freeFormReason,
      }
    }
    return pike13Request(context.auth, deskPath(`event_occurrences/${props.eventOccurrenceId}/cancel`), {
      method: 'POST',
      body: { cancellation },
    })
  },
})

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List Pike13 people visible to staff. Use filters to narrow PII-heavy result sets.',
  requireAuth: true,
  props: {
    createdSince: Property.ShortText({ displayName: 'Created Since', description: 'Timestamp filter.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp filter.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { createdSince?: string; updatedSince?: string; page?: number }
    return pike13Request(context.auth, deskPath('people'), {
      query: { created_since: props.createdSince, updated_since: props.updatedSince, page: props.page },
    })
  },
})

const searchPeopleAction = createAction({
  name: 'search_people',
  displayName: 'Search People',
  description: 'Search Pike13 people by name, email, or phone.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { query: string }
    return pike13Request(context.auth, deskPath('people/search'), { query: { q: props.query } })
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get one Pike13 person/client profile by ID. This detail action may include contact and custom-field data.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number }
    return pike13Request(context.auth, deskPath(`people/${props.personId}`))
  },
})

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a Pike13 person/client. Optional send_invite sends an account invitation email.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    sendInvite: Property.Checkbox({ displayName: 'Send Invite', required: false, defaultValue: false }),
    additionalFields: Property.Json({ displayName: 'Additional Person Fields', description: 'Additional documented Pike13 person fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { firstName: string; lastName: string; email: string; phone?: string; sendInvite?: boolean; additionalFields?: JsonObject }
    return pike13Request(context.auth, deskPath('people'), {
      method: 'POST',
      body: {
        person: {
          ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
          first_name: props.firstName,
          last_name: props.lastName,
          email: props.email,
          phone: props.phone,
          send_invite: props.sendInvite ?? false,
        },
      },
    })
  },
})

const updatePersonAction = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update Pike13 person/client fields. Omitted fields are ignored.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    person: Property.Json({ displayName: 'Person Fields', description: 'Pike13 person update payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; person: JsonObject }
    return pike13Request(context.auth, deskPath(`people/${props.personId}`), { method: 'PUT', body: { person: props.person } })
  },
})

const deletePersonAction = createAction({
  name: 'delete_person',
  displayName: 'Delete Person',
  description: 'Delete a Pike13 person by exact ID.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 person')
    return pike13Request(context.auth, deskPath(`people/${props.personId}`), { method: 'DELETE' })
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Pike13 booking with one or more leases for classes, courses, or appointments.',
  requireAuth: true,
  props: {
    idempotencyToken: Property.ShortText({ displayName: 'Idempotency Token', required: false }),
    completeBooking: Property.Checkbox({ displayName: 'Complete Booking', required: false, defaultValue: false }),
    expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'Optional expiration timestamp for held capacity.', required: false }),
    leases: Property.Json({ displayName: 'Leases', description: 'Array of Pike13 lease objects. Include event_occurrence_id, event_id, service_id, person, and allow_overbook as applicable.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { idempotencyToken?: string; completeBooking?: boolean; expiresAt?: string; leases: unknown }
    return pike13Request(context.auth, deskPath('bookings'), {
      method: 'POST',
      body: {
        booking: {
          idempotency_token: props.idempotencyToken,
          complete_booking: props.completeBooking ?? false,
          expires_at: props.expiresAt,
          leases: Array.isArray(props.leases) ? props.leases : [],
        },
      },
    })
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get one Pike13 booking by ID.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { bookingId: string }
    return pike13Request(context.auth, deskPath(`bookings/${encodeURIComponent(props.bookingId)}`))
  },
})

const completeBookingAction = createAction({
  name: 'complete_booking',
  displayName: 'Complete Booking',
  description: 'Complete a Pike13 booking, turning held leases into registrations when allowed.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { bookingId: string }
    return pike13Request(context.auth, deskPath(`bookings/${encodeURIComponent(props.bookingId)}`), {
      method: 'PUT',
      body: { booking: { complete_booking: true } },
    })
  },
})

const deleteBookingAction = createAction({
  name: 'delete_booking',
  displayName: 'Delete Booking',
  description: 'Delete a Pike13 booking by exact ID. Completed bookings keep generated visits/invoices per Pike13 behavior.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { bookingId: string; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 booking')
    return pike13Request(context.auth, deskPath(`bookings/${encodeURIComponent(props.bookingId)}`), { method: 'DELETE' })
  },
})

function bookingLeaseAction(name: string, displayName: string, method: 'POST' | 'PUT' | 'DELETE', description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
      leaseId: Property.Number({ displayName: 'Lease ID', required: method === 'PUT' || method === 'DELETE' }),
      lease: Property.Json({ displayName: 'Lease Fields', description: 'Pike13 lease payload.', required: method !== 'DELETE' }),
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: method === 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { bookingId: string; leaseId?: number; lease?: JsonObject; confirmation?: string }
      if (method === 'DELETE') requireDeleteConfirmation(props.confirmation, 'Pike13 booking lease')
      const path = method === 'POST'
        ? `bookings/${encodeURIComponent(props.bookingId)}/leases`
        : `bookings/${encodeURIComponent(props.bookingId)}/leases/${props.leaseId}`
      return pike13Request(context.auth, deskPath(path), {
        method,
        body: method === 'DELETE' ? undefined : { lease: props.lease },
      })
    },
  })
}

const addBookingLeaseAction = bookingLeaseAction('add_booking_lease', 'Add Booking Lease', 'POST', 'Add a class, course, or appointment lease to an existing Pike13 booking.')
const updateBookingLeaseAction = bookingLeaseAction('update_booking_lease', 'Update Booking Lease', 'PUT', 'Update the person assigned to a Pike13 booking lease.')
const deleteBookingLeaseAction = bookingLeaseAction('delete_booking_lease', 'Delete Booking Lease', 'DELETE', 'Delete a held Pike13 booking lease and release reserved capacity.')

const listPersonVisitsAction = createAction({
  name: 'list_person_visits',
  displayName: 'List Person Visits',
  description: 'List visits/enrollments for one Pike13 person.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    from: Property.ShortText({ displayName: 'From', required: false }),
    to: Property.ShortText({ displayName: 'To', required: false }),
    state: Property.ShortText({ displayName: 'State', description: 'Optional Pike13 visit state/status filter.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { personId: number; from?: string; to?: string; state?: string; page?: number }
    return pike13Request(context.auth, deskPath(`people/${props.personId}/visits`), {
      query: { from: props.from, to: props.to, state: props.state, page: props.page },
    })
  },
})

const createVisitAction = createAction({
  name: 'create_visit',
  displayName: 'Create Visit',
  description: 'Create a Pike13 visit/enrollment or check-in record with a documented visit payload.',
  requireAuth: true,
  props: {
    visit: Property.Json({ displayName: 'Visit Fields', description: 'Pike13 visit payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { visit: JsonObject }
    return pike13Request(context.auth, deskPath('visits'), { method: 'POST', body: { visit: props.visit } })
  },
})

const updateVisitAction = createAction({
  name: 'update_visit',
  displayName: 'Update Visit',
  description: 'Update a Pike13 visit, such as marking attendance, no-show, cancellation, or completion when allowed.',
  requireAuth: true,
  props: {
    visitId: Property.Number({ displayName: 'Visit ID', required: true }),
    visit: Property.Json({ displayName: 'Visit Fields', description: 'Pike13 visit update payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { visitId: number; visit: JsonObject }
    return pike13Request(context.auth, deskPath(`visits/${props.visitId}`), { method: 'PUT', body: { visit: props.visit } })
  },
})

const deleteVisitAction = createAction({
  name: 'delete_visit',
  displayName: 'Delete Visit',
  description: 'Delete a Pike13 visit/enrollment by exact ID.',
  requireAuth: true,
  props: {
    visitId: Property.Number({ displayName: 'Visit ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { visitId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 visit')
    return pike13Request(context.auth, deskPath(`visits/${props.visitId}`), { method: 'DELETE' })
  },
})

const listInvoicesAction = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Pike13 invoices with optional page and state filters.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: false }),
    state: Property.ShortText({ displayName: 'State', description: 'Optional invoice state.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { personId?: number; state?: string; page?: number }
    return pike13Request(context.auth, deskPath('invoices'), { query: { person_id: props.personId, state: props.state, page: props.page } })
  },
})

const getInvoiceAction = createAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get one Pike13 invoice, including line items and payments.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}`))
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a Pike13 invoice for plan products, optionally tied to a booking.',
  requireAuth: true,
  props: {
    payerId: Property.Number({ displayName: 'Payer ID', required: true }),
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: false }),
    planProducts: Property.Json({ displayName: 'Plan Products', description: 'Array of Pike13 plan product objects.', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Invoice Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { payerId: number; bookingId?: string; planProducts: unknown; additionalFields?: JsonObject }
    return pike13Request(context.auth, deskPath('invoices'), {
      method: 'POST',
      body: {
        invoice: {
          ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
          payer_id: props.payerId,
          booking_id: props.bookingId,
          plan_products: Array.isArray(props.planProducts) ? props.planProducts : [],
        },
      },
    })
  },
})

const updateInvoiceAction = createAction({
  name: 'update_invoice',
  displayName: 'Update Invoice',
  description: 'Update Pike13 invoice state, coupon, receipt settings, location, commission recipient, or booking link.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
    invoice: Property.Json({ displayName: 'Invoice Fields', description: 'Pike13 invoice update payload, for example { "state_event": "close" } or { "state_event": "canceled" }.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number; invoice: JsonObject }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}`), { method: 'PUT', body: { invoice: props.invoice } })
  },
})

const listInvoicePaymentMethodsAction = createAction({
  name: 'list_invoice_payment_methods',
  displayName: 'List Invoice Payment Methods',
  description: 'List payment methods available for a Pike13 invoice.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}/payment_methods`))
  },
})

const createInvoicePaymentAction = createAction({
  name: 'create_invoice_payment',
  displayName: 'Create Invoice Payment',
  description: 'Create a Pike13 invoice payment using a documented payment payload.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
    payment: Property.Json({ displayName: 'Payment Fields', description: 'Pike13 payment payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number; payment: JsonObject }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}/payments`), { method: 'POST', body: { payment: props.payment } })
  },
})

const refundInvoicePaymentAction = createAction({
  name: 'refund_invoice_payment',
  displayName: 'Refund Invoice Payment',
  description: 'Refund a Pike13 invoice payment with an exact payment ID and refund payload.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
    paymentId: Property.Number({ displayName: 'Payment ID', required: true }),
    refund: Property.Json({ displayName: 'Refund Fields', description: 'Pike13 refund payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number; paymentId: number; refund: JsonObject }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}/payments/${props.paymentId}/refunds`), { method: 'POST', body: { refund: props.refund } })
  },
})

const addInvoiceItemAction = createAction({
  name: 'add_invoice_item',
  displayName: 'Add Invoice Item',
  description: 'Add an item to a Pike13 invoice.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
    invoiceItem: Property.Json({ displayName: 'Invoice Item Fields', description: 'Pike13 invoice_item payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number; invoiceItem: JsonObject }
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}/invoice_items`), { method: 'POST', body: { invoice_item: props.invoiceItem } })
  },
})

const deleteInvoiceItemAction = createAction({
  name: 'delete_invoice_item',
  displayName: 'Delete Invoice Item',
  description: 'Delete a Pike13 invoice item by exact invoice and item IDs.',
  requireAuth: true,
  props: {
    invoiceId: Property.Number({ displayName: 'Invoice ID', required: true }),
    invoiceItemId: Property.Number({ displayName: 'Invoice Item ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: number; invoiceItemId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 invoice item')
    return pike13Request(context.auth, deskPath(`invoices/${props.invoiceId}/invoice_items/${props.invoiceItemId}`), { method: 'DELETE' })
  },
})

const createEventOccurrenceNoteAction = createAction({
  name: 'create_event_occurrence_note',
  displayName: 'Create Event Occurrence Note',
  description: 'Create a note on a Pike13 event occurrence.',
  requireAuth: true,
  props: {
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
    note: Property.Json({ displayName: 'Note Fields', description: 'Pike13 note payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventOccurrenceId: number; note: JsonObject }
    return pike13Request(context.auth, deskPath(`event_occurrences/${props.eventOccurrenceId}/notes`), { method: 'POST', body: { note: props.note } })
  },
})

const updateEventOccurrenceNoteAction = createAction({
  name: 'update_event_occurrence_note',
  displayName: 'Update Event Occurrence Note',
  description: 'Update a Pike13 event occurrence note.',
  requireAuth: true,
  props: {
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
    noteId: Property.Number({ displayName: 'Note ID', required: true }),
    note: Property.Json({ displayName: 'Note Fields', description: 'Pike13 note update payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventOccurrenceId: number; noteId: number; note: JsonObject }
    return pike13Request(context.auth, deskPath(`event_occurrences/${props.eventOccurrenceId}/notes/${props.noteId}`), { method: 'PUT', body: { note: props.note } })
  },
})

const deleteEventOccurrenceNoteAction = createAction({
  name: 'delete_event_occurrence_note',
  displayName: 'Delete Event Occurrence Note',
  description: 'Delete a Pike13 event occurrence note by exact IDs.',
  requireAuth: true,
  props: {
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
    noteId: Property.Number({ displayName: 'Note ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventOccurrenceId: number; noteId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 event occurrence note')
    return pike13Request(context.auth, deskPath(`event_occurrences/${props.eventOccurrenceId}/notes/${props.noteId}`), { method: 'DELETE' })
  },
})

function personScopedPath(scope: 'people' | 'event_occurrences', id: number, tail: string): string {
  return deskPath(`${scope}/${id}/${tail.replace(/^\/+/, '')}`)
}

const listPersonNotesAction = createAction({
  name: 'list_person_notes',
  displayName: 'List Person Notes',
  description: 'List notes on a Pike13 person/client.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { personId: number; page?: number }
    return pike13Request(context.auth, personScopedPath('people', props.personId, 'notes'), { query: { page: props.page } })
  },
})

const createPersonNoteAction = createAction({
  name: 'create_person_note',
  displayName: 'Create Person Note',
  description: 'Create a note on a Pike13 person/client.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    note: Property.Json({ displayName: 'Note Fields', description: 'Pike13 note payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; note: JsonObject }
    return pike13Request(context.auth, personScopedPath('people', props.personId, 'notes'), { method: 'POST', body: { note: props.note } })
  },
})

const updatePersonNoteAction = createAction({
  name: 'update_person_note',
  displayName: 'Update Person Note',
  description: 'Update a Pike13 person/client note.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    noteId: Property.Number({ displayName: 'Note ID', required: true }),
    note: Property.Json({ displayName: 'Note Fields', description: 'Pike13 note update payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; noteId: number; note: JsonObject }
    return pike13Request(context.auth, personScopedPath('people', props.personId, `notes/${props.noteId}`), { method: 'PUT', body: { note: props.note } })
  },
})

const deletePersonNoteAction = createAction({
  name: 'delete_person_note',
  displayName: 'Delete Person Note',
  description: 'Delete a Pike13 person/client note by exact IDs.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    noteId: Property.Number({ displayName: 'Note ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; noteId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 person note')
    return pike13Request(context.auth, personScopedPath('people', props.personId, `notes/${props.noteId}`), { method: 'DELETE' })
  },
})

const listPlansAction = createAction({
  name: 'list_plans',
  displayName: 'List Plans',
  description: 'List Pike13 plans/memberships/passes for the business.',
  requireAuth: true,
  props: {
    includeHolds: Property.Checkbox({ displayName: 'Include Holds', required: false, defaultValue: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { includeHolds?: boolean; page?: number }
    return pike13Request(context.auth, deskPath('plans'), { query: { include_holds: props.includeHolds, page: props.page } })
  },
})

const updatePlanEndDateAction = createAction({
  name: 'update_plan_end_date',
  displayName: 'Update Plan End Date',
  description: 'Set or change a Pike13 plan end date for a membership/pass lifecycle cancellation or scheduled end.',
  requireAuth: true,
  props: {
    planId: Property.Number({ displayName: 'Plan ID', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Date in YYYY-MM-DD format.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { planId: number; endDate: string }
    return pike13Request(context.auth, deskPath(`plans/${props.planId}/end_date_updates`), { method: 'POST', body: { end_date: props.endDate } })
  },
})

const listPersonPlansAction = createAction({
  name: 'list_person_plans',
  displayName: 'List Person Plans',
  description: 'List memberships and passes for a Pike13 person.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    includeHolds: Property.Checkbox({ displayName: 'Include Holds', required: false, defaultValue: false }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'active, active_with_upcoming, current, inactive, upcoming, or usable.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { personId: number; includeHolds?: boolean; filter?: string; page?: number }
    return pike13Request(context.auth, personScopedPath('people', props.personId, 'plans'), { query: { include_holds: props.includeHolds, filter: props.filter, page: props.page } })
  },
})

const listPlanProductsAction = createAction({
  name: 'list_plan_products',
  displayName: 'List Plan Products',
  description: 'List Pike13 recurring/prepaid plan products available for invoice creation.',
  requireAuth: true,
  props: {
    locationIds: Property.ShortText({ displayName: 'Location IDs', required: false }),
    serviceIds: Property.ShortText({ displayName: 'Service IDs', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { locationIds?: string; serviceIds?: string; page?: number }
    return pike13Request(context.auth, deskPath('plan_products'), { query: { location_ids: props.locationIds, service_ids: props.serviceIds, page: props.page } })
  },
})

const listPackProductsAction = createAction({
  name: 'list_pack_products',
  displayName: 'List Pack Products',
  description: 'List Pike13 pack/pass products available for purchase or pack creation.',
  requireAuth: true,
  props: pageProp,
  async run(context) {
    const props = context.propsValue as { page?: number }
    return pike13Request(context.auth, deskPath('pack_products'), { query: { page: props.page } })
  },
})

function packProductAction(name: string, displayName: string, method: 'POST' | 'PUT' | 'DELETE', description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      packProductId: Property.Number({ displayName: 'Pack Product ID', required: method !== 'POST' }),
      packProduct: Property.Json({ displayName: 'Pack Product Fields', description: 'Pike13 pack_product payload.', required: method !== 'DELETE' }),
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: method === 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { packProductId?: number; packProduct?: JsonObject; confirmation?: string }
      if (method === 'DELETE') requireDeleteConfirmation(props.confirmation, 'Pike13 pack product')
      const path = method === 'POST' ? 'pack_products' : `pack_products/${props.packProductId}`
      return pike13Request(context.auth, deskPath(path), {
        method,
        body: method === 'DELETE' ? undefined : { pack_product: props.packProduct },
      })
    },
  })
}

const createPackProductAction = packProductAction('create_pack_product', 'Create Pack Product', 'POST', 'Create a Pike13 pack/pass product.')
const updatePackProductAction = packProductAction('update_pack_product', 'Update Pack Product', 'PUT', 'Update a Pike13 pack/pass product, including suspension/visibility fields when documented.')
const deletePackProductAction = packProductAction('delete_pack_product', 'Delete Pack Product', 'DELETE', 'Delete a Pike13 pack/pass product by exact ID.')

const getPackAction = createAction({
  name: 'get_pack',
  displayName: 'Get Pack',
  description: 'Get a Pike13 pack/pass by ID.',
  requireAuth: true,
  props: {
    packId: Property.Number({ displayName: 'Pack ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { packId: number }
    return pike13Request(context.auth, deskPath(`packs/${props.packId}`))
  },
})

const createPackAction = createAction({
  name: 'create_pack',
  displayName: 'Create Pack',
  description: 'Create a Pike13 pack/pass from a pack product for one or more people.',
  requireAuth: true,
  props: {
    packProductId: Property.Number({ displayName: 'Pack Product ID', required: true }),
    pack: Property.Json({ displayName: 'Pack Fields', description: 'Pike13 pack payload, including person_ids.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { packProductId: number; pack: JsonObject }
    return pike13Request(context.auth, deskPath(`pack_products/${props.packProductId}/packs`), { method: 'POST', body: { pack: props.pack } })
  },
})

const deletePackAction = createAction({
  name: 'delete_pack',
  displayName: 'Delete Pack',
  description: 'Delete a Pike13 pack/pass by exact ID.',
  requireAuth: true,
  props: {
    packId: Property.Number({ displayName: 'Pack ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { packId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 pack')
    return pike13Request(context.auth, deskPath(`packs/${props.packId}`), { method: 'DELETE' })
  },
})

const getPunchAction = createAction({
  name: 'get_punch',
  displayName: 'Get Punch',
  description: 'Get a Pike13 punch/payment-for-visit record by ID.',
  requireAuth: true,
  props: {
    punchId: Property.Number({ displayName: 'Punch ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { punchId: number }
    return pike13Request(context.auth, deskPath(`punches/${props.punchId}`))
  },
})

const createPunchAction = createAction({
  name: 'create_punch',
  displayName: 'Create Punch',
  description: 'Create a Pike13 punch to pay for a visit with a plan.',
  requireAuth: true,
  props: {
    visitId: Property.Number({ displayName: 'Visit ID', required: true }),
    planId: Property.Number({ displayName: 'Plan ID', description: 'Optional; Pike13 can auto-select a suitable plan when omitted.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { visitId: number; planId?: number }
    return pike13Request(context.auth, deskPath('punches'), { method: 'POST', body: { punch: { visit_id: props.visitId, plan_id: props.planId } } })
  },
})

const deletePunchAction = createAction({
  name: 'delete_punch',
  displayName: 'Delete Punch',
  description: 'Delete a Pike13 punch by exact ID. The associated visit becomes unpaid.',
  requireAuth: true,
  props: {
    punchId: Property.Number({ displayName: 'Punch ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { punchId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 punch')
    return pike13Request(context.auth, deskPath(`punches/${props.punchId}`), { method: 'DELETE' })
  },
})

const getWaitlistEntryAction = createAction({
  name: 'get_waitlist_entry',
  displayName: 'Get Waitlist Entry',
  description: 'Get a Pike13 waitlist entry by ID.',
  requireAuth: true,
  props: {
    waitlistEntryId: Property.Number({ displayName: 'Waitlist Entry ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { waitlistEntryId: number }
    return pike13Request(context.auth, deskPath(`waitlist_entries/${props.waitlistEntryId}`))
  },
})

const listWaitlistEntriesAction = createAction({
  name: 'list_waitlist_entries',
  displayName: 'List Waitlist Entries',
  description: 'List Pike13 waitlist entries for a person or event occurrence.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: false }),
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: false }),
    from: Property.ShortText({ displayName: 'From', required: false }),
    to: Property.ShortText({ displayName: 'To', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { personId?: number; eventOccurrenceId?: number; from?: string; to?: string; page?: number }
    if (!props.personId && !props.eventOccurrenceId) throw new Error('Person ID or Event Occurrence ID is required.')
    const path = props.eventOccurrenceId
      ? personScopedPath('event_occurrences', props.eventOccurrenceId, 'waitlist_entries')
      : personScopedPath('people', props.personId as number, 'waitlist_entries')
    return pike13Request(context.auth, path, { query: { from: props.from, to: props.to, page: props.page } })
  },
})

const createWaitlistEntryAction = createAction({
  name: 'create_waitlist_entry',
  displayName: 'Create Waitlist Entry',
  description: 'Add a Pike13 person to an event occurrence waitlist.',
  requireAuth: true,
  props: {
    personId: Property.Number({ displayName: 'Person ID', required: true }),
    eventOccurrenceId: Property.Number({ displayName: 'Event Occurrence ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: number; eventOccurrenceId: number }
    return pike13Request(context.auth, deskPath('waitlist_entries'), {
      method: 'POST',
      body: { waitlist_entry: { person_id: props.personId, event_occurrence_id: props.eventOccurrenceId } },
    })
  },
})

const updateWaitlistEntryAction = createAction({
  name: 'update_waitlist_entry',
  displayName: 'Update Waitlist Entry',
  description: 'Transition a Pike13 waitlist entry, for example wait or enroll.',
  requireAuth: true,
  props: {
    waitlistEntryId: Property.Number({ displayName: 'Waitlist Entry ID', required: true }),
    stateEvent: Property.ShortText({ displayName: 'State Event', description: 'Documented values include wait and enroll.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { waitlistEntryId: number; stateEvent: string }
    return pike13Request(context.auth, deskPath(`waitlist_entries/${props.waitlistEntryId}`), {
      method: 'PUT',
      body: { waitlist_entry: { state_event: props.stateEvent } },
    })
  },
})

const deleteWaitlistEntryAction = createAction({
  name: 'delete_waitlist_entry',
  displayName: 'Delete Waitlist Entry',
  description: 'Delete a Pike13 waitlist entry by exact ID.',
  requireAuth: true,
  props: {
    waitlistEntryId: Property.Number({ displayName: 'Waitlist Entry ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { waitlistEntryId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 waitlist entry')
    return pike13Request(context.auth, deskPath(`waitlist_entries/${props.waitlistEntryId}`), { method: 'DELETE' })
  },
})

const queryReportAction = createAction({
  name: 'query_report',
  displayName: 'Query Report',
  description: 'Run a Pike13 Reporting API query for a documented report resource such as clients, enrollments, event_occurrences, invoices, or transactions.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({
      displayName: 'Report Resource',
      required: true,
      options: { options: [
        { label: 'Clients', value: 'clients' },
        { label: 'Enrollments', value: 'enrollments' },
        { label: 'Event Occurrences', value: 'event_occurrences' },
        { label: 'Event Occurrence Staff Members', value: 'event_occurrence_staff_members' },
        { label: 'Invoice Items', value: 'invoice_items' },
        { label: 'Invoice Item Transactions', value: 'invoice_item_transactions' },
        { label: 'Invoices', value: 'invoices' },
        { label: 'Monthly Business Metrics', value: 'monthly_business_metrics' },
        { label: 'Pays', value: 'pays' },
        { label: 'Person Plans', value: 'person_plans' },
        { label: 'Staff Members', value: 'staff_members' },
        { label: 'Transactions', value: 'transactions' },
      ] },
    }),
    fields: Property.Json({ displayName: 'Fields', description: 'Array of Pike13 report fields.', required: true }),
    filter: Property.Json({ displayName: 'Filter', description: 'Optional Pike13 report filter expression.', required: false }),
    sort: Property.Json({ displayName: 'Sort', description: 'Optional array of sort fields.', required: false }),
    page: Property.Json({ displayName: 'Page', description: 'Optional JSON API page object, such as { "limit": 100 }.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { resource: string; fields: unknown; filter?: unknown; sort?: unknown; page?: JsonObject }
    return pike13Request(context.auth, reportPath(props.resource), {
      method: 'POST',
      contentType: JSON_API,
      body: {
        data: {
          type: 'queries',
          attributes: {
            fields: Array.isArray(props.fields) ? props.fields : [],
            filter: props.filter,
            sort: props.sort,
            page: isRecord(props.page) ? props.page : undefined,
          },
        },
      },
    })
  },
})

const listWebhookSubscriptionsAction = createAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Pike13 webhooks created for the connected business.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pike13Request(context.auth, webhookPath(), { contentType: JSON_API })
  },
})

const createWebhookSubscriptionAction = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a Pike13 webhook subscription for a documented topic and HTTPS target.',
  requireAuth: true,
  props: {
    topic: Property.ShortText({ displayName: 'Topic', description: 'For example person.created, visit.new, invoice.new, or transaction.created.', required: true }),
    target: Property.ShortText({ displayName: 'Target URL', description: 'HTTPS endpoint Pike13 will POST to.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { topic: string; target: string; name?: string; description?: string }
    return pike13Request(context.auth, webhookPath(), {
      method: 'POST',
      contentType: JSON_API,
      body: {
        data: {
          type: 'webhooks',
          attributes: {
            topic: props.topic,
            target: props.target,
            name: props.name,
            description: props.description,
          },
        },
      },
    })
  },
})

const updateWebhookSubscriptionAction = createAction({
  name: 'update_webhook_subscription',
  displayName: 'Update Webhook Subscription',
  description: 'Update a Pike13 webhook subscription target, topic, name, or description.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    attributes: Property.Json({ displayName: 'Webhook Attributes', description: 'JSON API webhook attributes to update.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; attributes: JsonObject }
    return pike13Request(context.auth, webhookPath(encodeURIComponent(props.webhookId)), {
      method: 'PATCH',
      contentType: JSON_API,
      body: { data: { type: 'webhooks', id: props.webhookId, attributes: props.attributes } },
    })
  },
})

const deleteWebhookSubscriptionAction = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete a Pike13 webhook subscription by exact ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION}.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'Pike13 webhook subscription')
    return pike13Request(context.auth, webhookPath(encodeURIComponent(props.webhookId)), { method: 'DELETE', contentType: JSON_API })
  },
})

function webhookIdFromResponse(response: unknown): string | undefined {
  if (isRecord(response) && isRecord(response.data)) {
    const id = response.data.id
    if (typeof id === 'string' || typeof id === 'number') return String(id)
  }
  return undefined
}

function createPike13WebhookTrigger(topic: string, displayName: string, description: string, sampleData: JsonObject) {
  return createTrigger({
    name: topic.replace(/\./g, '_'),
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const response = await pike13Request(context.auth, webhookPath(), {
        method: 'POST',
        contentType: JSON_API,
        body: {
          data: {
            type: 'webhooks',
            attributes: {
              topic,
              target: context.webhookUrl,
              name: `Weavz ${displayName}`,
              description: 'Managed by Weavz.',
            },
          },
        },
      })
      const webhookId = webhookIdFromResponse(response)
      if (webhookId) await context.store.put('webhookId', webhookId)
    },
    async onDisable(context) {
      const webhookId = await context.store.get('webhookId')
      if (typeof webhookId === 'string' && webhookId) {
        await pike13Request(context.auth, webhookPath(encodeURIComponent(webhookId)), { method: 'DELETE', contentType: JSON_API })
      }
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

export const pike13 = createPiece({
  displayName: 'Pike13',
  description: 'Class, appointment, client, booking, visit, invoice, payment, refund, reporting, and webhook operations for Pike13 studios.',
  logoUrl: 'https://weavz.io/integrations/pike13.svg',
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  authors: ['weavz'],
  auth: PieceAuth.OAuth2({
    displayName: 'Pike13 OAuth2',
    description: 'OAuth2 connection for an approved Pike13 app. API access requires a Pike13 Premium plan and app approval.',
    authUrl: 'https://pike13.com/oauth/authorize',
    tokenUrl: 'https://pike13.com/oauth/token',
    scope: [],
    required: true,
    props: {
      subdomain: Property.ShortText({
        displayName: 'Business Subdomain',
        description: 'The Pike13 business subdomain, for example mybiz from https://mybiz.pike13.com.',
        required: true,
      }),
    },
  }),
  actions: [
    getAccountAction,
    listAccountBusinessesAction,
    getBusinessAction,
    listLocationsAction,
    listServicesAction,
    listEventsAction,
    getEventAction,
    listEventOccurrencesAction,
    getEventOccurrenceAction,
    cancelEventOccurrenceAction,
    listPeopleAction,
    searchPeopleAction,
    getPersonAction,
    createPersonAction,
    updatePersonAction,
    deletePersonAction,
    listPersonNotesAction,
    createPersonNoteAction,
    updatePersonNoteAction,
    deletePersonNoteAction,
    createBookingAction,
    getBookingAction,
    completeBookingAction,
    deleteBookingAction,
    addBookingLeaseAction,
    updateBookingLeaseAction,
    deleteBookingLeaseAction,
    listPersonVisitsAction,
    createVisitAction,
    updateVisitAction,
    deleteVisitAction,
    listInvoicesAction,
    getInvoiceAction,
    createInvoiceAction,
    updateInvoiceAction,
    listInvoicePaymentMethodsAction,
    createInvoicePaymentAction,
    refundInvoicePaymentAction,
    addInvoiceItemAction,
    deleteInvoiceItemAction,
    createEventOccurrenceNoteAction,
    updateEventOccurrenceNoteAction,
    deleteEventOccurrenceNoteAction,
    listPlansAction,
    updatePlanEndDateAction,
    listPersonPlansAction,
    listPlanProductsAction,
    listPackProductsAction,
    createPackProductAction,
    updatePackProductAction,
    deletePackProductAction,
    getPackAction,
    createPackAction,
    deletePackAction,
    getPunchAction,
    createPunchAction,
    deletePunchAction,
    getWaitlistEntryAction,
    listWaitlistEntriesAction,
    createWaitlistEntryAction,
    updateWaitlistEntryAction,
    deleteWaitlistEntryAction,
    queryReportAction,
    listWebhookSubscriptionsAction,
    createWebhookSubscriptionAction,
    updateWebhookSubscriptionAction,
    deleteWebhookSubscriptionAction,
  ],
  triggers: [
    createPike13WebhookTrigger('person.created', 'Person Created', 'Triggers when a Pike13 person/client is created.', { topic: 'person.created', data: { id: 123, first_name: 'Alex', last_name: 'Client' } }),
    createPike13WebhookTrigger('person.updated', 'Person Updated', 'Triggers when a Pike13 person/client is updated.', { topic: 'person.updated', previous: {}, data: { id: 123, updated_at: '2026-06-21T12:00:00Z' } }),
    createPike13WebhookTrigger('person.deleted', 'Person Deleted', 'Triggers when a Pike13 person/client is deleted.', { topic: 'person.deleted', data: { id: 123 } }),
    createPike13WebhookTrigger('visit.new', 'Visit New', 'Triggers when Pike13 creates a visit through the client-facing completion flow.', { topic: 'visit.new', data: { id: 456, person_id: 123, event_occurrence_id: 789 } }),
    createPike13WebhookTrigger('visit.created', 'Visit Created', 'Triggers when an internal Pike13 visit record is created.', { topic: 'visit.created', data: { id: 456, person_id: 123, event_occurrence_id: 789 } }),
    createPike13WebhookTrigger('visit.updated', 'Visit Updated', 'Triggers when a Pike13 visit/enrollment is updated.', { topic: 'visit.updated', data: { id: 456, status: 'complete' } }),
    createPike13WebhookTrigger('visit.deleted', 'Visit Deleted', 'Triggers when a Pike13 visit/enrollment is deleted.', { topic: 'visit.deleted', data: { id: 456 } }),
    createPike13WebhookTrigger('invoice.new', 'Invoice New', 'Triggers when a Pike13 invoice is created from an end-user checkout or purchase flow.', { topic: 'invoice.new', data: { id: 789, state: 'cart' } }),
    createPike13WebhookTrigger('invoice.created', 'Invoice Created', 'Triggers when an internal Pike13 invoice record is created.', { topic: 'invoice.created', data: { id: 789, state: 'cart' } }),
    createPike13WebhookTrigger('invoice.updated', 'Invoice Updated', 'Triggers when a Pike13 invoice is updated.', { topic: 'invoice.updated', data: { id: 789, state: 'closed' } }),
    createPike13WebhookTrigger('transaction.created', 'Transaction Created', 'Triggers when a Pike13 payment or refund transaction is created.', { topic: 'transaction.created', data: { transactions: [{ id: 987, type: 'payment' }] } }),
    createPike13WebhookTrigger('transaction.updated', 'Transaction Updated', 'Triggers when a Pike13 payment or refund transaction is updated.', { topic: 'transaction.updated', data: { transactions: [{ id: 987, type: 'refund' }] } }),
    createPike13WebhookTrigger('event_occurrence.created', 'Event Occurrence Created', 'Triggers when a Pike13 event occurrence is created.', { topic: 'event_occurrence.created', data: { id: 789, start_at: '2026-06-21T12:00:00Z' } }),
    createPike13WebhookTrigger('event_occurrence.updated', 'Event Occurrence Updated', 'Triggers when a Pike13 event occurrence is updated.', { topic: 'event_occurrence.updated', data: { id: 789, state: 'active' } }),
    createPike13WebhookTrigger('event_occurrence.upcoming', 'Event Occurrence Upcoming', 'Triggers before a Pike13 event occurrence starts when configured by Pike13.', { topic: 'event_occurrence.upcoming', data: { id: 789, start_at: '2026-06-21T12:00:00Z' } }),
    createPike13WebhookTrigger('event_occurrence.staff_member_updated', 'Event Occurrence Staff Member Updated', 'Triggers when staff assignments on a Pike13 event occurrence change.', { topic: 'event_occurrence.staff_member_updated', data: { id: 789, staff_members: [] } }),
    createPike13WebhookTrigger('note.created', 'Note Created', 'Triggers when a Pike13 person or event occurrence note is created.', { topic: 'note.created', data: { id: 321, notable_type: 'Person' } }),
    createPike13WebhookTrigger('note.updated', 'Note Updated', 'Triggers when a Pike13 person or event occurrence note is updated.', { topic: 'note.updated', data: { id: 321, notable_type: 'Person' } }),
    createPike13WebhookTrigger('note.deleted', 'Note Deleted', 'Triggers when a Pike13 person or event occurrence note is deleted.', { topic: 'note.deleted', data: { id: 321, notable_type: 'Person' } }),
    createPike13WebhookTrigger('person_plan.created', 'Person Plan Created', 'Triggers when a Pike13 person plan is created.', { topic: 'person_plan.created', data: { id: 654, person_id: 123 } }),
    createPike13WebhookTrigger('person_plan.updated', 'Person Plan Updated', 'Triggers when a Pike13 person plan is updated.', { topic: 'person_plan.updated', data: { id: 654, person_id: 123 } }),
    createPike13WebhookTrigger('plan.updated', 'Plan Updated', 'Triggers when a Pike13 plan is updated.', { topic: 'plan.updated', data: { id: 654 } }),
    createPike13WebhookTrigger('plan.ended', 'Plan Ended', 'Triggers when a Pike13 plan ends.', { topic: 'plan.ended', data: { id: 654 } }),
    createPike13WebhookTrigger('plan_hold.created', 'Plan Hold Created', 'Triggers when a Pike13 plan hold is created.', { topic: 'plan_hold.created', data: { id: 222, plan_id: 654 } }),
    createPike13WebhookTrigger('plan_hold.updated', 'Plan Hold Updated', 'Triggers when a Pike13 plan hold is updated.', { topic: 'plan_hold.updated', data: { id: 222, plan_id: 654 } }),
    createPike13WebhookTrigger('plan_hold.deleted', 'Plan Hold Deleted', 'Triggers when a Pike13 plan hold is deleted.', { topic: 'plan_hold.deleted', data: { id: 222, plan_id: 654 } }),
    createPike13WebhookTrigger('punchcard.started', 'Punchcard Started', 'Triggers when a Pike13 punchcard starts.', { topic: 'punchcard.started', data: { id: 333, person_id: 123 } }),
    createPike13WebhookTrigger('punchcard.updated', 'Punchcard Updated', 'Triggers when a Pike13 punchcard is updated.', { topic: 'punchcard.updated', data: { id: 333, person_id: 123 } }),
    createPike13WebhookTrigger('punchcard.deleted', 'Punchcard Deleted', 'Triggers when a Pike13 punchcard is deleted.', { topic: 'punchcard.deleted', data: { id: 333, person_id: 123 } }),
  ],
})
