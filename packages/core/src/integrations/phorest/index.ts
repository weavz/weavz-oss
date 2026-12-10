import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type PhorestAuth = {
  username: string
  password: string
  region?: 'eu' | 'us'
}

type JsonObject = Record<string, unknown>

function encodeBase64(value: string): string {
  if (typeof btoa === 'function') return btoa(value)
  const bytes = new TextEncoder().encode(value)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    output += chars[a >> 2]
    output += chars[((a & 3) << 4) | ((b ?? 0) >> 4)]
    output += i + 1 < bytes.length ? chars[((b & 15) << 2) | ((c ?? 0) >> 6)] : '='
    output += i + 2 < bytes.length ? chars[(c ?? 0) & 63] : '='
  }
  return output
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function getAuth(auth: unknown): PhorestAuth {
  const props = customAuthProps<PhorestAuth>(auth, 'Phorest authentication')
  if (!props.username?.trim() || !props.password?.trim()) throw new Error('Phorest username and password are required.')
  return { username: props.username.trim(), password: props.password, region: props.region === 'us' ? 'us' : 'eu' }
}

function baseUrl(auth: PhorestAuth): string {
  const host = auth.region === 'us' ? 'api-gateway-us.phorest.com' : 'api-gateway-eu.phorest.com'
  return `https://${host}/third-party-api-server`
}

async function phorestRequest(auth: PhorestAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${encodeBase64(`${auth.username}:${auth.password}`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Phorest API error (${response.status}): ${text || response.statusText}`)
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

const pageProps = {
  size: Property.Number({ displayName: 'Page Size', description: 'Maximum 100 on most Phorest endpoints.', required: false, defaultValue: 50 }),
  page: Property.Number({ displayName: 'Page', description: 'Phorest pages are zero-indexed.', required: false, defaultValue: 0 }),
}

const listBranchesAction = createAction({
  name: 'list_branches',
  displayName: 'List Branches',
  description: 'List branches for a Phorest business.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
  },
  async run(context) {
    const { businessId } = context.propsValue as { businessId: string }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch`)
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List branch services for a Phorest business and branch.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    serviceCategoryId: Property.ShortText({ displayName: 'Service Category ID', required: false }),
    fetchArchived: Property.Checkbox({ displayName: 'Fetch Archived', required: false }),
    fetchOnlineCategories: Property.Checkbox({ displayName: 'Fetch Online Categories', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as {
      businessId: string
      branchId: string
      serviceCategoryId?: string
      fetchArchived?: boolean
      fetchOnlineCategories?: boolean
      size?: number
      page?: number
    }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/service`, {
      service_category_id: props.serviceCategoryId,
      fetch_archived: props.fetchArchived,
      fetch_online_categories: props.fetchOnlineCategories,
      size: props.size,
      page: props.page,
    }))
  },
})

const listStaffAction = createAction({
  name: 'list_staff',
  displayName: 'List Staff',
  description: 'List staff for a Phorest branch.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    fetchArchived: Property.Checkbox({ displayName: 'Fetch Archived', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; branchId: string; fetchArchived?: boolean }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/staff`, {
      fetch_archived: props.fetchArchived,
    }))
  },
})

const searchClientsAction = createAction({
  name: 'search_clients',
  displayName: 'Search Clients',
  description: 'List or search Phorest clients with email, phone, name, external ID, and updated filters.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: "Format yyyy-MM-dd'T'HH:mm:ss.SSZ.", required: false }),
    updatedBefore: Property.ShortText({ displayName: 'Updated Before', required: false }),
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false }),
    includeDeleted: Property.Checkbox({ displayName: 'Include Deleted', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as {
      businessId: string
      email?: string
      phone?: string
      firstName?: string
      lastName?: string
      externalId?: string
      updatedAfter?: string
      updatedBefore?: string
      includeArchived?: boolean
      includeDeleted?: boolean
      size?: number
      page?: number
    }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(props.businessId)}/client`, {
      email: props.email,
      phone: props.phone,
      firstName: props.firstName,
      lastName: props.lastName,
      externalId: props.externalId,
      updatedAfter: props.updatedAfter,
      updatedBefore: props.updatedBefore,
      includeArchived: props.includeArchived,
      includeDeleted: props.includeDeleted,
      size: props.size,
      page: props.page,
    }))
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Retrieve a Phorest client by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { businessId, clientId } = context.propsValue as { businessId: string; clientId: string }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/client/${encodeURIComponent(clientId)}`)
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a Phorest client.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobile: Property.ShortText({ displayName: 'Mobile', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', required: false }),
    gender: Property.ShortText({ displayName: 'Gender', required: false }),
    address: Property.Json({ displayName: 'Address', description: 'Optional Phorest AddressData object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; firstName: string; lastName: string; email?: string; mobile?: string; dateOfBirth?: string; gender?: string; address?: JsonObject }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(props.businessId)}/client`, 'POST', compactObject({
      firstName: props.firstName,
      lastName: props.lastName,
      email: props.email,
      mobile: props.mobile,
      dateOfBirth: props.dateOfBirth,
      gender: props.gender,
      address: props.address,
    }))
  },
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update selected Phorest client fields.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Phorest client fields to update.', required: true }),
  },
  async run(context) {
    const { businessId, clientId, fields } = context.propsValue as { businessId: string; clientId: string; fields: JsonObject }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/client/${encodeURIComponent(clientId)}`, 'PUT', fields)
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Phorest appointments for a branch. Phorest allows a maximum one-month date range.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    updatedFrom: Property.ShortText({ displayName: 'Updated From', required: false }),
    updatedTo: Property.ShortText({ displayName: 'Updated To', required: false }),
    staffId: Property.ShortText({ displayName: 'Staff ID', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    fetchCanceled: Property.Checkbox({ displayName: 'Fetch Canceled', required: false }),
    fetchDeleted: Property.Checkbox({ displayName: 'Fetch Deleted', required: false }),
    fetchArchived: Property.Checkbox({ displayName: 'Fetch Archived', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as {
      businessId: string
      branchId: string
      fromDate?: string
      toDate?: string
      updatedFrom?: string
      updatedTo?: string
      staffId?: string
      clientId?: string
      fetchCanceled?: boolean
      fetchDeleted?: boolean
      fetchArchived?: boolean
      size?: number
      page?: number
    }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/appointment`, {
      from_date: props.fromDate,
      to_date: props.toDate,
      updated_from: props.updatedFrom,
      updated_to: props.updatedTo,
      staff_id: props.staffId,
      client_id: props.clientId,
      fetch_canceled: props.fetchCanceled,
      fetch_deleted: props.fetchDeleted,
      fetch_archived: props.fetchArchived,
      size: props.size,
      page: props.page,
    }))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Retrieve a Phorest appointment by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; branchId: string; appointmentId: string }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/appointment/${encodeURIComponent(props.appointmentId)}`)
  },
})

const findAppointmentAvailabilityAction = createAction({
  name: 'find_appointment_availability',
  displayName: 'Find Appointment Availability',
  description: 'Find available appointment times for selected services in a date range.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 date-time.', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 date-time.', required: true }),
    clientServiceSelections: Property.Json({ displayName: 'Client Service Selections', description: 'Array of Phorest clientServiceSelections.', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    isOnlineAvailability: Property.Checkbox({ displayName: 'Online Availability', required: false }),
    rescheduleBookingId: Property.ShortText({ displayName: 'Reschedule Booking ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      businessId: string
      branchId: string
      startTime: string
      endTime: string
      clientServiceSelections: unknown
      clientId?: string
      isOnlineAvailability?: boolean
      rescheduleBookingId?: string
    }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/appointments/availability`, 'POST', compactObject({
      clientId: props.clientId,
      startTime: props.startTime,
      endTime: props.endTime,
      clientServiceSelections: props.clientServiceSelections,
      isOnlineAvailability: props.isOnlineAvailability,
      rescheduleBookingId: props.rescheduleBookingId,
    }))
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Phorest booking with appointment schedules.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    bookingStatus: Property.StaticDropdown({
      displayName: 'Booking Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'ACTIVE' }, { label: 'Reserved', value: 'RESERVED' }, { label: 'Canceled', value: 'CANCELED' }] },
    }),
    clientAppointmentSchedules: Property.Json({ displayName: 'Client Appointment Schedules', description: 'Array of Phorest clientAppointmentSchedules.', required: true }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    forceSelectedTime: Property.Checkbox({ displayName: 'Force Selected Time', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      businessId: string
      branchId: string
      clientId: string
      bookingStatus?: string
      clientAppointmentSchedules: unknown
      note?: string
      forceSelectedTime?: boolean
    }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(props.businessId)}/branch/${encodeURIComponent(props.branchId)}/booking`, {
      force_selected_time: props.forceSelectedTime,
    }), 'POST', compactObject({
      clientId: props.clientId,
      bookingStatus: props.bookingStatus,
      clientAppointmentSchedules: props.clientAppointmentSchedules,
      note: props.note,
    }))
  },
})

const activateBookingAction = createAction({
  name: 'activate_booking',
  displayName: 'Activate Booking',
  description: 'Activate a reserved Phorest booking.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    depositAmount: Property.Number({ displayName: 'Deposit Amount', required: false }),
  },
  async run(context) {
    const { businessId, branchId, bookingId, depositAmount } = context.propsValue as { businessId: string; branchId: string; bookingId: string; depositAmount?: number }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/booking/${encodeURIComponent(bookingId)}/activate`, 'POST', compactObject({ depositAmount }))
  },
})

const cancelBookingAction = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel an activated Phorest booking by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const { businessId, branchId, bookingId, reason } = context.propsValue as { businessId: string; branchId: string; bookingId: string; reason?: string }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/booking/${encodeURIComponent(bookingId)}/cancel`, 'POST', compactObject({ reason }))
  },
})

const appendBookingNoteAction = createAction({
  name: 'append_booking_note',
  displayName: 'Append Booking Note',
  description: 'Append a note to a specific Phorest booking.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
  },
  async run(context) {
    const { businessId, branchId, bookingId, note } = context.propsValue as { businessId: string; branchId: string; bookingId: string; note: string }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/booking/${encodeURIComponent(bookingId)}/appendnote`, 'POST', { note })
  },
})

const confirmAppointmentsAction = createAction({
  name: 'confirm_appointments',
  displayName: 'Confirm Appointments',
  description: 'Confirm all Phorest appointments for a client on a specified branch/date.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD. Defaults to today when omitted by Phorest.', required: false }),
  },
  async run(context) {
    const { businessId, branchId, clientId, date } = context.propsValue as { businessId: string; branchId: string; clientId: string; date?: string }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/appointment/confirm`, {
      client_id: clientId,
      date,
    }), 'POST')
  },
})

const cancelAppointmentsAction = createAction({
  name: 'cancel_appointments',
  displayName: 'Cancel Appointments',
  description: 'Cancel one or more Phorest appointments by exact appointment IDs.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    appointmentIds: Property.Json({ displayName: 'Appointment IDs', description: 'Array of Phorest appointment IDs to cancel.', required: true }),
  },
  async run(context) {
    const { businessId, branchId, appointmentIds } = context.propsValue as { businessId: string; branchId: string; appointmentIds: unknown }
    if (!Array.isArray(appointmentIds) || appointmentIds.length === 0) throw new Error('Appointment IDs must be a non-empty array.')
    const query = new URLSearchParams()
    for (const appointmentId of appointmentIds) {
      if (typeof appointmentId !== 'string' || !appointmentId.trim()) throw new Error('Every appointment ID must be a non-empty string.')
      query.append('appointment_id', appointmentId)
    }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/appointment/cancel?${query.toString()}`, 'POST')
  },
})

const checkInClientAppointmentsAction = createAction({
  name: 'check_in_client_appointments',
  displayName: 'Check In Client Appointments',
  description: 'Check in Phorest appointments for one client at a branch, optionally scoped to a date.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD. Defaults to today when omitted by Phorest.', required: false }),
  },
  async run(context) {
    const { businessId, branchId, clientId, date } = context.propsValue as { businessId: string; branchId: string; clientId: string; date?: string }
    return phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/client/${encodeURIComponent(clientId)}/checkin`, { date }), 'POST')
  },
})

const createPurchaseAction = createAction({
  name: 'create_purchase',
  displayName: 'Create Purchase',
  description: 'Create a Phorest purchase for appointments, products, courses, or vouchers. Phorest does not expose card processing; pass a valid purchase body from the API docs.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    purchase: Property.Json({ displayName: 'Purchase Body', description: 'Phorest purchase request body, including items and payment details accepted by the API.', required: true }),
  },
  async run(context) {
    const { businessId, branchId, purchase } = context.propsValue as { businessId: string; branchId: string; purchase: JsonObject }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/purchase`, 'POST', purchase)
  },
})

const updateVoucherBalanceAction = createAction({
  name: 'update_voucher_balance',
  displayName: 'Update Voucher Balance',
  description: 'Update the remaining balance on a specific Phorest voucher.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    voucherId: Property.ShortText({ displayName: 'Voucher ID', required: true }),
    remainingBalance: Property.Number({ displayName: 'Remaining Balance', required: true }),
  },
  async run(context) {
    const { businessId, voucherId, remainingBalance } = context.propsValue as { businessId: string; voucherId: string; remainingBalance: number }
    return phorestRequest(getAuth(context.auth), `/api/business/${encodeURIComponent(businessId)}/voucher/${encodeURIComponent(voucherId)}`, 'PUT', { remainingBalance })
  },
})

function extractItems(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!result || typeof result !== 'object' || Array.isArray(result)) return []
  const record = result as Record<string, unknown>
  const embedded = record._embedded
  if (embedded && typeof embedded === 'object' && !Array.isArray(embedded)) {
    const firstArray = Object.values(embedded).find(Array.isArray)
    if (Array.isArray(firstArray)) return firstArray.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  for (const key of ['data', 'results', 'items', 'clients', 'appointments']) {
    const value = record[key]
    if (Array.isArray(value)) return value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

const clientUpdatedTrigger = createTrigger({
  name: 'client_updated',
  displayName: 'Client Updated',
  description: 'Polls Phorest for clients updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { businessId } = context.propsValue as { businessId: string }
    const lastPoll = (await context.store.get('lastPoll') as string | null) || new Date().toISOString()
    const result = await phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(businessId)}/client`, {
      updatedAfter: lastPoll,
      size: 100,
      page: 0,
    }))
    await context.store.put('lastPoll', new Date().toISOString())
    return extractItems(result)
  },
})

const appointmentUpdatedTrigger = createTrigger({
  name: 'appointment_updated',
  displayName: 'Appointment Updated',
  description: 'Polls Phorest for branch appointments updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
  },
  sampleData: { appointmentId: 'appointment-id', branchId: 'branch-id', updatedAt: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { businessId, branchId } = context.propsValue as { businessId: string; branchId: string }
    const lastPoll = (await context.store.get('lastPoll') as string | null) || new Date().toISOString()
    const result = await phorestRequest(getAuth(context.auth), withQuery(`/api/business/${encodeURIComponent(businessId)}/branch/${encodeURIComponent(branchId)}/appointment`, {
      updated_from: lastPoll,
      size: 100,
      page: 0,
    }))
    await context.store.put('lastPoll', new Date().toISOString())
    return extractItems(result)
  },
})

export const phorest = createPiece({
  displayName: 'Phorest',
  description: 'Salon management API for branches, services, staff, clients, appointments, bookings, and polling updates.',
  logoUrl: 'https://weavz.io/integrations/phorest.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Phorest Basic Auth',
    description: 'Phorest API username and password issued by Phorest support.',
    required: true,
    props: {
      username: Property.ShortText({ displayName: 'Username', description: 'Often includes a global/ prefix.', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'eu',
        options: { options: [{ label: 'EU', value: 'eu' }, { label: 'US/Canada/Australia', value: 'us' }] },
      }),
    },
  }),
  actions: [
    listBranchesAction,
    listServicesAction,
    listStaffAction,
    searchClientsAction,
    getClientAction,
    createClientAction,
    updateClientAction,
    listAppointmentsAction,
    getAppointmentAction,
    findAppointmentAvailabilityAction,
    createBookingAction,
    activateBookingAction,
    cancelBookingAction,
    appendBookingNoteAction,
    confirmAppointmentsAction,
    cancelAppointmentsAction,
    checkInClientAppointmentsAction,
    createPurchaseAction,
    updateVoucherBalanceAction,
  ],
  triggers: [clientUpdatedTrigger, appointmentUpdatedTrigger],
})
