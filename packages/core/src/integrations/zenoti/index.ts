import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type ZenotiAuth = {
  apiKey: string
  baseUrl?: string
}

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://api.zenoti.com'

function cleanBaseUrl(value?: string): string {
  return normalizePublicHttpsServiceUrl(value, 'Zenoti Base URL', DEFAULT_BASE_URL)
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function getAuth(auth: unknown): ZenotiAuth {
  const props = customAuthProps<ZenotiAuth>(auth, 'Zenoti authentication')
  if (!props.apiKey?.trim()) throw new Error('Zenoti API key is required.')
  return { apiKey: props.apiKey.trim(), baseUrl: cleanBaseUrl(props.baseUrl) }
}

async function zenotiRequest(auth: ZenotiAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${cleanBaseUrl(auth.baseUrl)}${path}`, {
    method,
    headers: {
      Authorization: `apikey ${auth.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Zenoti API error (${response.status}): ${text || response.statusText}`)
  return data
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', description: 'Zenoti pages are one-indexed.', required: false, defaultValue: 1 }),
  size: Property.Number({ displayName: 'Page Size', description: 'Maximum records per page; Zenoti caps many endpoints at 100.', required: false, defaultValue: 50 }),
}

const listCentersAction = createAction({
  name: 'list_centers',
  displayName: 'List Centers',
  description: 'List organization centers, optionally expanding working hours.',
  requireAuth: true,
  props: {
    expandWorkingHours: Property.Checkbox({ displayName: 'Expand Working Hours', required: false, defaultValue: true }),
  },
  async run(context) {
    const { expandWorkingHours } = context.propsValue as { expandWorkingHours?: boolean }
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/centers', { expand: expandWorkingHours === false ? undefined : 'working_hours' }))
  },
})

const getCenterAction = createAction({
  name: 'get_center',
  displayName: 'Get Center',
  description: 'Retrieve one Zenoti center by ID.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
  },
  async run(context) {
    const { centerId } = context.propsValue as { centerId: string }
    return zenotiRequest(getAuth(context.auth), `/v1/Centers/${encodeURIComponent(centerId)}`)
  },
})

const listCenterServicesAction = createAction({
  name: 'list_center_services',
  displayName: 'List Center Services',
  description: 'List active services for a Zenoti center.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated Zenoti expand fields such as additional_info,catalog_info,variants_info.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; categoryId?: string; expand?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/Centers/${encodeURIComponent(props.centerId)}/services`, {
      category_id: props.categoryId,
      expand: props.expand,
      page: props.page,
      size: props.size,
    }))
  },
})

const listCenterEmployeesAction = createAction({
  name: 'list_center_employees',
  displayName: 'List Center Employees',
  description: 'List employees active at a center on a date.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Date to evaluate employee activity, usually YYYY-MM-DD.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; date?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/centers/${encodeURIComponent(props.centerId)}/employees`, {
      date: props.date,
      page: props.page,
      size: props.size,
    }))
  },
})

const listCenterGuestsAction = createAction({
  name: 'list_center_guests',
  displayName: 'List Center Guests',
  description: 'List guests for a Zenoti center, optionally filtered by last update time.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    lastUpdated: Property.ShortText({ displayName: 'Last Updated Since', description: 'Zenoti last_updated filter value.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; lastUpdated?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/guests', {
      center_id: props.centerId,
      last_updated: props.lastUpdated,
      page: props.page,
      size: props.size,
    }))
  },
})

const searchGuestsAction = createAction({
  name: 'search_guests',
  displayName: 'Search Guests',
  description: 'Search Zenoti guests by center, name, email, phone, code, or tags.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    userCode: Property.ShortText({ displayName: 'User Code', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { centerId?: string; firstName?: string; lastName?: string; email?: string; phone?: string; userCode?: string; tags?: string }
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/guests/search', {
      center_id: props.centerId,
      first_name: props.firstName,
      last_name: props.lastName,
      user_email: props.email,
      phone: props.phone,
      user_code: props.userCode,
      tags: props.tags,
    }))
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Retrieve Zenoti guest details by guest ID.',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Optional comma-separated expand fields.', required: false }),
  },
  async run(context) {
    const { guestId, expand } = context.propsValue as { guestId: string; expand?: string }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/guests/${encodeURIComponent(guestId)}`, { expand }))
  },
})

const createGuestAction = createAction({
  name: 'create_guest',
  displayName: 'Create Guest',
  description: 'Create a Zenoti guest with basic personal and preference fields.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone Number', required: false }),
    mobileCountryCode: Property.Number({ displayName: 'Mobile Country Code ID', description: 'Zenoti country ID, for example 225 for United States.', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', required: false }),
    receiveMarketingEmail: Property.Checkbox({ displayName: 'Receive Marketing Email', required: false }),
    receiveMarketingSms: Property.Checkbox({ displayName: 'Receive Marketing SMS', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      centerId: string
      firstName: string
      lastName: string
      email?: string
      mobilePhone?: string
      mobileCountryCode?: number
      dateOfBirth?: string
      receiveMarketingEmail?: boolean
      receiveMarketingSms?: boolean
      tags?: string
      expand?: string
    }
    const body = compactObject({
      center_id: props.centerId,
      tags: props.tags,
      personal_info: compactObject({
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        date_of_birth: props.dateOfBirth,
        mobile_phone: props.mobilePhone ? compactObject({ country_code: props.mobileCountryCode, number: props.mobilePhone }) : undefined,
      }),
      preferences: compactObject({
        receive_marketing_email: props.receiveMarketingEmail,
        receive_marketing_sms: props.receiveMarketingSms,
      }),
    })
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/guests', { expand: props.expand }), 'POST', body)
  },
})

const updateGuestAction = createAction({
  name: 'update_guest',
  displayName: 'Update Guest',
  description: 'Update a Zenoti guest. Zenoti requires the expanded guest object from Get Guest, including unchanged fields.',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
    guest: Property.Json({ displayName: 'Expanded Guest Object', description: 'Full expanded guest object to send to Zenoti, including unchanged fields.', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Optional comma-separated expand fields.', required: false }),
  },
  async run(context) {
    const { guestId, guest, expand } = context.propsValue as { guestId: string; guest: JsonObject; expand?: string }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/guests/${encodeURIComponent(guestId)}`, { expand }), 'PUT', guest)
  },
})

const listCenterAppointmentsAction = createAction({
  name: 'list_center_appointments',
  displayName: 'List Center Appointments',
  description: 'List appointments for a center between start and end dates. Zenoti limits this range to seven days.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD. Maximum seven-day range.', required: true }),
    includeNoShowCancel: Property.Checkbox({ displayName: 'Include No-Show/Canceled', required: false }),
    therapistId: Property.ShortText({ displayName: 'Therapist ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; startDate: string; endDate: string; includeNoShowCancel?: boolean; therapistId?: string }
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/appointments', {
      center_id: props.centerId,
      start_date: props.startDate,
      end_date: props.endDate,
      include_no_show_cancel: props.includeNoShowCancel,
      therapist_id: props.therapistId,
    }))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Retrieve a Zenoti appointment by appointment ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const { appointmentId } = context.propsValue as { appointmentId: string }
    return zenotiRequest(getAuth(context.auth), `/v1/appointments/${encodeURIComponent(appointmentId)}`)
  },
})

const updateAppointmentProgressAction = createAction({
  name: 'update_appointment_progress',
  displayName: 'Update Appointment Progress',
  description: 'Mark a Zenoti appointment progress state, such as start, open, or complete, using the provider-documented request body.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    progress: Property.Json({ displayName: 'Progress Body', description: 'Zenoti progress request body from the API docs.', required: true }),
  },
  async run(context) {
    const { appointmentId, progress } = context.propsValue as { appointmentId: string; progress: JsonObject }
    return zenotiRequest(getAuth(context.auth), `/v1/appointments/${encodeURIComponent(appointmentId)}/progress`, 'PUT', progress)
  },
})

const createServiceBookingAction = createAction({
  name: 'create_service_booking',
  displayName: 'Create Service Booking',
  description: 'Create a Zenoti service booking request. The response includes the booking ID used to retrieve slots, reserve a slot, and confirm the booking.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking Body', description: 'Zenoti Create a service booking request body, including guests and items.', required: true }),
    isDoubleBookingEnabled: Property.Checkbox({ displayName: 'Double Booking Enabled', required: false }),
  },
  async run(context) {
    const { booking, isDoubleBookingEnabled } = context.propsValue as { booking: JsonObject; isDoubleBookingEnabled?: boolean }
    return zenotiRequest(getAuth(context.auth), withQuery('/v1/bookings', { is_double_booking_enabled: isDoubleBookingEnabled }), 'POST', booking)
  },
})

const retrieveBookingSlotsAction = createAction({
  name: 'retrieve_booking_slots',
  displayName: 'Retrieve Booking Slots',
  description: 'Retrieve available slots for a Zenoti service booking on a given day.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
  },
  async run(context) {
    const { bookingId, date } = context.propsValue as { bookingId: string; date: string }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/bookings/${encodeURIComponent(bookingId)}/slots`, { date }))
  },
})

const reserveBookingSlotAction = createAction({
  name: 'reserve_booking_slot',
  displayName: 'Reserve Booking Slot',
  description: 'Reserve a slot for a Zenoti service booking. Optionally request invoice creation as supported by Zenoti.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    reservation: Property.Json({ displayName: 'Reservation Body', description: 'Zenoti reserve slot request body, including slot_time and optional create_invoice.', required: true }),
  },
  async run(context) {
    const { bookingId, reservation } = context.propsValue as { bookingId: string; reservation: JsonObject }
    return zenotiRequest(getAuth(context.auth), `/v1/bookings/${encodeURIComponent(bookingId)}/slots/reserve`, 'POST', reservation)
  },
})

const confirmServiceBookingAction = createAction({
  name: 'confirm_service_booking',
  displayName: 'Confirm Service Booking',
  description: 'Confirm a reserved Zenoti service booking before the reservation expires.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    confirmation: Property.Json({ displayName: 'Confirmation Body', description: 'Zenoti confirm service booking request body.', required: true }),
  },
  async run(context) {
    const { bookingId, confirmation } = context.propsValue as { bookingId: string; confirmation: JsonObject }
    return zenotiRequest(getAuth(context.auth), `/v1/bookings/${encodeURIComponent(bookingId)}/slots/confirm`, 'POST', confirmation)
  },
})

const listCenterPackagesAction = createAction({
  name: 'list_center_packages',
  displayName: 'List Center Packages',
  description: 'List active packages for a Zenoti center.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/centers/${encodeURIComponent(props.centerId)}/packages`, { page: props.page, size: props.size }))
  },
})

const listCenterMembershipsAction = createAction({
  name: 'list_center_memberships',
  displayName: 'List Center Memberships',
  description: 'List memberships for a Zenoti center, optionally expanding benefits.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expand fields such as benefit_all, benefit_services, benefit_classes, benefit_workshops, or benefit_discounts.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; expand?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/centers/${encodeURIComponent(props.centerId)}/memberships`, { expand: props.expand, page: props.page, size: props.size }))
  },
})

const listCenterMembersAction = createAction({
  name: 'list_center_members',
  displayName: 'List Center Members',
  description: 'List Zenoti membership members for a center by status, created date, or last updated date.',
  requireAuth: true,
  props: {
    centerId: Property.ShortText({ displayName: 'Center ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    createdDate: Property.ShortText({ displayName: 'Created Date', description: 'YYYY-MM-DD.', required: false }),
    lastUpdatedDate: Property.ShortText({ displayName: 'Last Updated Date', description: 'YYYY-MM-DD.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { centerId: string; status?: string; createdDate?: string; lastUpdatedDate?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/centers/${encodeURIComponent(props.centerId)}/members`, {
      status: props.status,
      created_date: props.createdDate,
      last_updated_date: props.lastUpdatedDate,
      page: props.page,
      size: props.size,
    }))
  },
})

const listGuestAppointmentsAction = createAction({
  name: 'list_guest_appointments',
  displayName: 'List Guest Appointments',
  description: 'List appointment history for a Zenoti guest.',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { guestId: string; startDate?: string; endDate?: string; page?: number; size?: number }
    return zenotiRequest(getAuth(context.auth), withQuery(`/v1/guests/${encodeURIComponent(props.guestId)}/appointments`, {
      start_date: props.startDate,
      end_date: props.endDate,
      page: props.page,
      size: props.size,
    }))
  },
})

const listGuestProductsAction = createAction({
  name: 'list_guest_products',
  displayName: 'List Guest Products',
  description: 'List products purchased by a Zenoti guest.',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
  },
  async run(context) {
    const { guestId } = context.propsValue as { guestId: string }
    return zenotiRequest(getAuth(context.auth), `/v1/guests/${encodeURIComponent(guestId)}/products`)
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

const guestCreatedTrigger = webhookTrigger(
  'guest_created',
  'Guest Created',
  'Receives a Zenoti Guest Created webhook. Configure the Weavz webhook URL in Zenoti.',
  { event_type: 'guest.created', guest_id: 'guest-id', center_id: 'center-id' },
)

const appointmentBookingCreatedTrigger = webhookTrigger(
  'appointment_booking_created',
  'Appointment Booking Created',
  'Receives a Zenoti appointment booking created webhook. Configure the Weavz webhook URL in Zenoti.',
  { event_type: 'appointment.booking_created', appointment_id: 'appointment-id', center_id: 'center-id' },
)

const invoiceClosedTrigger = webhookTrigger(
  'invoice_closed',
  'Invoice Closed',
  'Receives a Zenoti Invoice Closed webhook. Configure the Weavz webhook URL in Zenoti.',
  { event_type: 'invoice.closed', invoice_id: 'invoice-id', center_id: 'center-id' },
)

export const zenoti = createPiece({
  displayName: 'Zenoti',
  description: 'Spa, salon, med-spa, and wellness platform for centers, guests, services, appointments, and invoice events.',
  logoUrl: 'https://weavz.io/integrations/zenoti.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Zenoti API Key',
    description: 'Backend app API key from Zenoti. Requests send it as Authorization: apikey <key>.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    listCentersAction,
    getCenterAction,
    listCenterServicesAction,
    listCenterEmployeesAction,
    listCenterGuestsAction,
    searchGuestsAction,
    getGuestAction,
    createGuestAction,
    updateGuestAction,
    listCenterAppointmentsAction,
    getAppointmentAction,
    updateAppointmentProgressAction,
    createServiceBookingAction,
    retrieveBookingSlotsAction,
    reserveBookingSlotAction,
    confirmServiceBookingAction,
    listCenterPackagesAction,
    listCenterMembershipsAction,
    listCenterMembersAction,
    listGuestAppointmentsAction,
    listGuestProductsAction,
  ],
  triggers: [guestCreatedTrigger, appointmentBookingCreatedTrigger, invoiceClosedTrigger],
})
