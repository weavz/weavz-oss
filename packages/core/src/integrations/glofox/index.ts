import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type GlofoxAuth = {
  apiKey: string
  apiToken: string
  branchId: string
}

const BASE_URL = 'https://gf-api.aws.glofox.com/prod'

function authProps(auth: unknown): GlofoxAuth {
  const props = customAuthProps<GlofoxAuth>(auth, 'Glofox authentication')
  if (!props.apiKey || !props.apiToken || !props.branchId) throw new Error('Glofox API key, API token, and branch ID are required.')
  return props
}

function clean(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(path: string, params: JsonObject): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(params))) search.set(key, String(value))
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function glofoxRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, extraHeaders: Record<string, string> = {}) {
  const auth = authProps(authInput)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': auth.apiKey,
      'x-glofox-api-token': auth.apiToken,
      'x-glofox-branch-id': auth.branchId,
      ...extraHeaders,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Glofox API error (${response.status}): ${text || response.statusText}`)
  return data
}

function responseItems(response: unknown): unknown[] {
  if (Array.isArray(response)) return response
  if (!response || typeof response !== 'object') return []
  const data = response as JsonObject
  for (const key of ['data', 'items', 'results', 'bookings', 'members']) {
    if (Array.isArray(data[key])) return data[key] as unknown[]
  }
  return []
}

function latestTimestamp(records: unknown[], fallback: string): string {
  let latest = fallback
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const value = record as JsonObject
    const candidate = value.modified ?? value.updated ?? value.created
    const normalized = typeof candidate === 'number' ? String(candidate) : typeof candidate === 'string' ? candidate : ''
    if (normalized && normalized > latest) latest = normalized
  }
  return latest
}

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'Retrieve Glofox locations available to the integration.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    namespaces: Property.Json({ displayName: 'Namespaces', description: 'Optional array of namespace filters.', required: false }),
  },
  async run(context) {
    return glofoxRequest(context.auth, '/v3.0/locations/retrieve', 'POST', context.propsValue as JsonObject)
  },
})

const searchMembersByEmailAction = createAction({
  name: 'search_members_by_email',
  displayName: 'Search Members By Email',
  description: 'Search Glofox members by email across the namespace for the configured branch.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    return glofoxRequest(context.auth, '/v3.0/namespaces/members/retrieve', 'POST', context.propsValue as JsonObject)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Glofox lead or member by user ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return glofoxRequest(context.auth, `/2.0/members/${encodeURIComponent(userId)}`)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List Glofox clients in the configured studio.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    return glofoxRequest(context.auth, query('/2.0/members', context.propsValue as JsonObject))
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a Glofox lead or client in a branch.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    type: Property.StaticDropdown({
      displayName: 'User Type',
      required: false,
      defaultValue: 'lead',
      options: { options: [{ label: 'Lead', value: 'lead' }, { label: 'Member', value: 'member' }] },
    }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    const { branchId: _branchId, extraFields, ...lead } = props
    return glofoxRequest(context.auth, `/2.1/branches/${encodeURIComponent(branchId)}/leads`, 'POST', { ...(extraFields as JsonObject | undefined), ...lead })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update personal details and consent for a Glofox lead or client.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    consent: Property.Json({ displayName: 'Consent', description: 'Optional Glofox consent object.', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { userId, extraFields, ...user } = context.propsValue as JsonObject
    return glofoxRequest(context.auth, `/2.0/members/${encodeURIComponent(String(userId))}`, 'PUT', { ...(extraFields as JsonObject | undefined), ...user })
  },
})

const listMembershipsAction = createAction({
  name: 'list_memberships',
  displayName: 'List Memberships',
  description: 'List Glofox memberships available in the studio.',
  requireAuth: true,
  props: {
    private: Property.StaticDropdown({
      displayName: 'Private Filter',
      required: false,
      options: { options: [{ label: 'Public Only', value: 'false' }, { label: 'Private Only', value: 'true' }, { label: 'Any', value: 'any' }] },
    }),
  },
  async run(context) {
    return glofoxRequest(context.auth, query('/2.0/memberships', context.propsValue as JsonObject))
  },
})

const getMembershipAction = createAction({
  name: 'get_membership',
  displayName: 'Get Membership',
  description: 'Get a single Glofox membership definition.',
  requireAuth: true,
  props: {
    membershipId: Property.ShortText({ displayName: 'Membership ID', required: true }),
  },
  async run(context) {
    const { membershipId } = context.propsValue as { membershipId: string }
    return glofoxRequest(context.auth, `/2.0/memberships/${encodeURIComponent(membershipId)}`)
  },
})

const purchaseMembershipAction = createAction({
  name: 'purchase_membership',
  displayName: 'Purchase Membership',
  description: 'Purchase a Glofox membership for a user.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    membershipId: Property.ShortText({ displayName: 'Membership ID', required: true }),
    planCode: Property.ShortText({ displayName: 'Plan Code', required: true }),
    body: Property.Json({ displayName: 'Purchase Body', description: 'Glofox MembershipPurchaseRequest body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    return glofoxRequest(context.auth, `/2.2/branches/${encodeURIComponent(branchId)}/users/${encodeURIComponent(String(props.userId))}/memberships/${encodeURIComponent(String(props.membershipId))}/plans/${encodeURIComponent(String(props.planCode))}/purchase`, 'POST', props.body as JsonObject | undefined)
  },
})

const cancelMembershipAction = createAction({
  name: 'cancel_membership',
  displayName: 'Cancel Membership',
  description: 'Cancel an open-ended recurring Glofox user membership on a specific date.',
  requireAuth: true,
  props: {
    userMembershipId: Property.ShortText({ displayName: 'User Membership ID', required: true }),
    memberId: Property.ShortText({ displayName: 'Member ID', description: 'Sent as x-glofox-impersonated-member-id.', required: true }),
    cancellationDate: Property.ShortText({ displayName: 'Cancellation Date', description: 'Date accepted by Glofox, for example YYYY-MM-DD.', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { userMembershipId, memberId, extraFields, ...body } = context.propsValue as JsonObject
    return glofoxRequest(context.auth, `/v3.0/memberships/${encodeURIComponent(String(userMembershipId))}/cancel`, 'POST', { ...(extraFields as JsonObject | undefined), ...body }, { 'x-glofox-impersonated-member-id': String(memberId) })
  },
})

const listCreditsAction = createAction({
  name: 'list_credit_packs',
  displayName: 'List Credit Packs',
  description: 'List credit packs for a Glofox user.',
  requireAuth: true,
  props: {
    user_id: Property.ShortText({ displayName: 'User ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    return glofoxRequest(context.auth, query('/2.0/credits', context.propsValue as JsonObject))
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Glofox classes, courses, appointments, or facility slots for a branch and timeframe.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    start: Property.ShortText({ displayName: 'Start Timestamp', description: 'UTC timestamp in seconds.', required: true }),
    end: Property.ShortText({ displayName: 'End Timestamp', description: 'UTC timestamp in seconds.', required: true }),
    filter: Property.StaticDropdown({
      displayName: 'Event Type Filter',
      required: false,
      defaultValue: 'event',
      options: { options: [{ label: 'Classes', value: 'event' }, { label: 'Courses', value: 'course' }, { label: 'Appointments/Facilities', value: 'timeslot' }] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    programs: Property.ShortText({ displayName: 'Program IDs', description: 'Comma-separated program IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    const { branchId: _branchId, ...params } = props
    return glofoxRequest(context.auth, query(`/2.0/branches/${encodeURIComponent(branchId)}/events`, params))
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get a Glofox class, course, appointment, or facility slot by ID.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { branchId?: string; eventId: string }
    const branchId = props.branchId || authProps(context.auth).branchId
    return glofoxRequest(context.auth, `/2.0/branches/${encodeURIComponent(branchId)}/events/${encodeURIComponent(props.eventId)}`)
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Book a Glofox user into a class, appointment, course, or facility.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    impersonatedMemberId: Property.ShortText({ displayName: 'Impersonated Member ID', required: false }),
    booking: Property.Json({ displayName: 'Booking Body', description: 'Glofox booking request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    const headers: Record<string, string> = props.impersonatedMemberId ? { 'x-glofox-impersonated-member-id': String(props.impersonatedMemberId) } : {}
    return glofoxRequest(context.auth, `/2.3/branches/${encodeURIComponent(branchId)}/bookings`, 'POST', props.booking as JsonObject, headers)
  },
})

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List bookings in a Glofox branch with optional date, modified, status, and event filters.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    modified_start_date: Property.Number({ displayName: 'Modified Start Timestamp', required: false }),
    modified_end_date: Property.Number({ displayName: 'Modified End Timestamp', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'BOOKED, WAITING, CANCELED, RESERVED, or FAILED.', required: false }),
    event_id: Property.ShortText({ displayName: 'Event ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    const { branchId: _branchId, ...params } = props
    return glofoxRequest(context.auth, query(`/2.2/branches/${encodeURIComponent(branchId)}/bookings`, params))
  },
})

const cancelBookingAction = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel a Glofox booking for a user.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { bookingId, userId } = context.propsValue as { bookingId: string; userId: string }
    return glofoxRequest(context.auth, `/booking/${encodeURIComponent(bookingId)}/user/${encodeURIComponent(userId)}/cancel`, 'POST')
  },
})

const markBookingAttendedAction = createAction({
  name: 'mark_booking_attended',
  displayName: 'Mark Booking Attended',
  description: 'Mark one or more Glofox bookings as attended.',
  requireAuth: true,
  props: {
    attendance: Property.Json({ displayName: 'Attendance Body', description: 'Glofox AttendanceRequest body.', required: true }),
  },
  async run(context) {
    const { attendance } = context.propsValue as { attendance: JsonObject }
    return glofoxRequest(context.auth, '/2.0/attendances', 'POST', attendance)
  },
})

const listPaymentMethodsAction = createAction({
  name: 'list_payment_methods',
  displayName: 'List Payment Methods',
  description: 'List payment methods available for a Glofox branch.',
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
    includes: Property.ShortText({ displayName: 'Includes', description: 'Provider-supported includes value.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const branchId = String(props.branchId || authProps(context.auth).branchId)
    return glofoxRequest(context.auth, query(`/2.1/branches/${encodeURIComponent(branchId)}/payment-methods`, { includes: props.includes }))
  },
})

const listStaffAction = createAction({
  name: 'list_staff',
  displayName: 'List Staff',
  description: 'List Glofox staff members.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    return glofoxRequest(context.auth, query('/2.0/staff', context.propsValue as JsonObject))
  },
})

const newOrUpdatedBookingsTrigger = createTrigger({
  name: 'new_or_updated_bookings',
  displayName: 'New Or Updated Bookings',
  description: 'Triggers when Glofox branch bookings are created or modified.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    branchId: Property.ShortText({ displayName: 'Branch ID', description: 'Defaults to the branch ID configured on the connection.', required: false }),
  },
  sampleData: { _id: 'booking_id', user_id: 'user_id', status: 'BOOKED', modified: 1723013930 },
  async onEnable(context) {
    await context.store.put('lastModified', String(Math.floor(Date.now() / 1000)))
  },
  async onDisable() {},
  async run(context) {
    const lastModified = (await context.store.get('lastModified')) as string | null
    const branchId = String((context.propsValue as { branchId?: string }).branchId || authProps(context.auth).branchId)
    const response = await glofoxRequest(context.auth, query(`/2.2/branches/${encodeURIComponent(branchId)}/bookings`, { modified_start_date: lastModified, page: 1, limit: 100 }))
    const items = responseItems(response)
    await context.store.put('lastModified', latestTimestamp(items, String(Math.floor(Date.now() / 1000))))
    return items
  },
})

export const glofox = createPiece({
  displayName: 'ABC Glofox',
  description: 'Gym and studio management for members, memberships, classes, bookings, and payments.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Glofox API Credentials',
    description: 'Use backend-only Glofox API credentials issued by ABC Glofox Integrations.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/glofox.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listLocationsAction,
    searchMembersByEmailAction,
    getUserAction,
    listClientsAction,
    createLeadAction,
    updateUserAction,
    listMembershipsAction,
    getMembershipAction,
    purchaseMembershipAction,
    cancelMembershipAction,
    listCreditsAction,
    listEventsAction,
    getEventAction,
    createBookingAction,
    listBookingsAction,
    cancelBookingAction,
    markBookingAttendedAction,
    listPaymentMethodsAction,
    listStaffAction,
  ],
  triggers: [newOrUpdatedBookingsTrigger],
})
