import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type GymMasterAuth = {
  siteName: string
  apiKey: string
}

function getGymMasterAuth(auth: unknown): GymMasterAuth {
  const value = auth as { siteName?: unknown; apiKey?: unknown; props?: { siteName?: unknown; apiKey?: unknown } } | null
  const props = value?.props ?? value
  const siteName = typeof props?.siteName === 'string' ? props.siteName.trim() : ''
  const apiKey = typeof props?.apiKey === 'string' ? props.apiKey.trim() : ''
  if (!siteName || !apiKey) throw new Error('GymMaster site name and API key are required.')
  return { siteName, apiKey }
}

function siteBaseUrl(siteName: string): string {
  const normalized = siteName.trim().replace(/^https?:\/\//, '').replace(/\.gymmasteronline\.com\/?$/, '').replace(/\/$/, '')
  return `https://${normalized}.gymmasteronline.com`
}

function appendPortalQuery(path: string, apiKey: string, query: Record<string, unknown> = {}): string {
  const params = new URLSearchParams({ api_key: apiKey })
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${path}?${queryString}` : path
}

function formBody(apiKey: string, body: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams({ api_key: apiKey })
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return params
}

async function parseResponse(response: Response) {
  const contentType = response.headers.get('content-type') || ''
  const data = contentType.includes('application/json') ? await response.json() : await response.text()
  if (!response.ok) throw new Error(`GymMaster API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: unknown }).error) {
    throw new Error(`GymMaster API error: ${String((data as { error: unknown }).error)}`)
  }
  return data
}

async function portalRequest(auth: GymMasterAuth, path: string, method = 'GET', body?: Record<string, unknown>, json = false) {
  const url = `${siteBaseUrl(auth.siteName)}${method === 'GET' ? appendPortalQuery(path, auth.apiKey, body) : path}`
  const response = await fetch(url, {
    method,
    headers: json ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'application/x-www-form-urlencoded' },
    ...(method !== 'GET' ? { body: json ? JSON.stringify({ api_key: auth.apiKey, ...body }) : formBody(auth.apiKey, body ?? {}) } : {}),
  })
  return parseResponse(response)
}

async function gatekeeperRequest(auth: GymMasterAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${siteBaseUrl(auth.siteName)}/gatekeeper_api/v2${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(`${auth.siteName}:${auth.apiKey}`)}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return parseResponse(response)
}

const listClubsAction = createAction({
  name: 'list_clubs',
  displayName: 'List Clubs',
  description: 'List GymMaster clubs/companies.',
  requireAuth: true,
  props: {},
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/companies')
  },
})

const listClassScheduleAction = createAction({
  name: 'list_class_schedule',
  displayName: 'List Class Schedule',
  description: 'List available classes for a week.',
  requireAuth: true,
  props: {
    week: Property.ShortText({ displayName: 'Week', description: 'Week start date in YYYY-MM-DD format.', required: true }),
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    resourceid: Property.Number({ displayName: 'Resource ID', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/classes/schedule', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listAvailableClassesAction = createAction({
  name: 'list_available_classes',
  displayName: 'List Available Classes',
  description: 'List GymMaster classes available for booking.',
  requireAuth: true,
  props: {
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    token: Property.ShortText({ displayName: 'Member Token', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/booking/classes', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listServiceBookingTimesAction = createAction({
  name: 'list_service_booking_times',
  displayName: 'List Service Booking Times',
  description: 'List available GymMaster service booking times.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: false }),
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    serviceid: Property.Number({ displayName: 'Service ID', required: false }),
    resourceid: Property.Number({ displayName: 'Resource ID', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/resources_and_sessions', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listBookingServicesAction = createAction({
  name: 'list_booking_services',
  displayName: 'List Booking Services',
  description: 'List GymMaster services available for booking.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: false }),
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/services', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const bookServiceBookingAction = createAction({
  name: 'book_service_booking',
  displayName: 'Book Service Booking',
  description: 'Create a GymMaster service booking for a member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    serviceid: Property.Number({ displayName: 'Service ID', required: true }),
    resourceid: Property.Number({ displayName: 'Resource ID', required: false }),
    startdatetime: Property.ShortText({ displayName: 'Start Date Time', description: 'Provider-accepted date/time value.', required: true }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...booking } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/servicebookings', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...booking })
  },
})

const listServiceBookingEquipmentAction = createAction({
  name: 'list_service_booking_equipment',
  displayName: 'List Service Booking Equipment',
  description: 'List GymMaster equipment available for service bookings.',
  requireAuth: true,
  props: {
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    serviceid: Property.Number({ displayName: 'Service ID', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/servicebookings/equipment', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listServiceBookingRoomsAction = createAction({
  name: 'list_service_booking_rooms',
  displayName: 'List Service Booking Rooms',
  description: 'List GymMaster rooms available for service bookings.',
  requireAuth: true,
  props: {
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    serviceid: Property.Number({ displayName: 'Service ID', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/booking/servicebookings/rooms', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const createProspectAction = createAction({
  name: 'create_prospect',
  displayName: 'Create Prospect',
  description: 'Create a GymMaster prospect.',
  requireAuth: true,
  props: {
    firstname: Property.ShortText({ displayName: 'First Name', required: true }),
    surname: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...prospect } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/prospect/create', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...prospect })
  },
})

const signupMemberAction = createAction({
  name: 'signup_member',
  displayName: 'Sign Up Member',
  description: 'Sign up a new GymMaster member with a membership.',
  requireAuth: true,
  props: {
    firstname: Property.ShortText({ displayName: 'First Name', required: true }),
    surname: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    membershiptypeid: Property.Number({ displayName: 'Membership Type ID', required: true }),
    companyid: Property.Number({ displayName: 'Company ID', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...member } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/signup', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...member })
  },
})

const loginMemberAction = createAction({
  name: 'login_member',
  displayName: 'Login Member',
  description: 'Login as a member and return a member token for member-scoped actions.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    password: Property.ShortText({ displayName: 'Password', required: false }),
    memberid: Property.Number({ displayName: 'Member ID', description: 'Requires a staff API key when used without password.', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/login', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const getMemberProfileAction = createAction({
  name: 'get_member_profile',
  displayName: 'Get Member Profile',
  description: 'Get the profile for a logged-in GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/member/profile', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const updateMemberProfileAction = createAction({
  name: 'update_member_profile',
  displayName: 'Update Member Profile',
  description: 'Update the profile for a logged-in GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    firstname: Property.ShortText({ displayName: 'First Name', required: false }),
    surname: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    dob: Property.ShortText({ displayName: 'Date Of Birth', description: 'YYYY-MM-DD.', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...profile } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/member/profile', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...profile })
  },
})

const listMemberMembershipsAction = createAction({
  name: 'list_member_memberships',
  displayName: 'List Member Memberships',
  description: 'List current memberships for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/member/memberships', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listMembershipCancellationReasonsAction = createAction({
  name: 'list_membership_cancellation_reasons',
  displayName: 'List Membership Cancellation Reasons',
  description: 'List GymMaster membership cancellation reasons.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/memberships/cancel', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const cancelMembershipAction = createAction({
  name: 'cancel_membership',
  displayName: 'Cancel Membership',
  description: 'Cancel a GymMaster member membership.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    membershipid: Property.Number({ displayName: 'Membership ID', required: true }),
    reasonid: Property.Number({ displayName: 'Cancellation Reason ID', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...body } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/memberships/cancel', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...body })
  },
})

const listOutstandingBalanceAction = createAction({
  name: 'list_outstanding_balance',
  displayName: 'List Outstanding Balance',
  description: 'List outstanding charges for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/member/outstandingbalance', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const logPaymentAction = createAction({
  name: 'log_payment',
  displayName: 'Log Payment',
  description: 'Log an external payment for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    paymentmethod_name: Property.ShortText({ displayName: 'Payment Method Name', required: true }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/payment/log', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const bookClassAction = createAction({
  name: 'book_class',
  displayName: 'Book Class',
  description: 'Book a logged-in GymMaster member into a class.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
    waitlist: Property.Number({ displayName: 'Waitlist', description: 'Use 1 for waitlist booking when applicable.', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/booking/classes', 'POST', context.propsValue as Record<string, unknown>, true)
  },
})

const cancelBookingAction = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel a GymMaster member booking.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
    waitlist: Property.Number({ displayName: 'Waitlist', description: 'Use 1 for waitlist booking when applicable.', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v1/member/cancelbooking', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const checkoutBookingAction = createAction({
  name: 'checkout_booking',
  displayName: 'Checkout Booking',
  description: 'Checkout a GymMaster member booking to mark that the member attended and left.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/bookings/checkout', 'POST', context.propsValue as Record<string, unknown>, true)
  },
})

const rateBookingAction = createAction({
  name: 'rate_booking',
  displayName: 'Rate Booking',
  description: 'Submit a rating for a GymMaster booking.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
    rating: Property.Number({ displayName: 'Rating', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/booking/rate', 'POST', context.propsValue as Record<string, unknown>, true)
  },
})

const listUpcomingBookingsAction = createAction({
  name: 'list_upcoming_bookings',
  displayName: 'List Upcoming Bookings',
  description: 'List upcoming bookings for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/bookings', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listPastBookingsAction = createAction({
  name: 'list_past_bookings',
  displayName: 'List Past Bookings',
  description: 'List past bookings for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/bookings/past', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listClassAttendeesAction = createAction({
  name: 'list_class_attendees',
  displayName: 'List Class Attendees',
  description: 'List members attending a GymMaster class booking.',
  requireAuth: true,
  props: {
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
    token: Property.ShortText({ displayName: 'Member Token', required: false }),
  },
  async run(context) {
    const { bookingid, ...query } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), `/portal/api/v2/booking/classes/${encodeURIComponent(String(bookingid))}/attendees`, 'GET', query)
  },
})

const checkInBookingAction = createAction({
  name: 'check_in_booking',
  displayName: 'Check In Booking',
  description: 'Check in a GymMaster member booking.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    bookingid: Property.Number({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/bookings/checkin', 'POST', context.propsValue as Record<string, unknown>, true)
  },
})

const listMemberVisitsAction = createAction({
  name: 'list_member_visits',
  displayName: 'List Member Visits',
  description: 'List daily visit counts for a GymMaster member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/member/visits/daily', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List GymMaster products available online.',
  requireAuth: true,
  props: {},
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/products')
  },
})

const purchaseProductsAction = createAction({
  name: 'purchase_products',
  displayName: 'Purchase Products',
  description: 'Purchase products through the GymMaster member portal API.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    products: Property.Json({ displayName: 'Products', description: 'GymMaster products purchase payload.', required: true }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { extraFields, ...body } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/products', 'POST', { ...(extraFields as Record<string, unknown> | undefined), ...body }, true)
  },
})

const getCommunicationPreferencesAction = createAction({
  name: 'get_communication_preferences',
  displayName: 'Get Communication Preferences',
  description: 'Retrieve GymMaster email and SMS/notification preferences for a member.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
  },
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/email/member/communication/preference', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const updateCommunicationPreferencesAction = createAction({
  name: 'update_communication_preferences',
  displayName: 'Update Communication Preferences',
  description: 'Update GymMaster member communication preferences. Enabling SMS/notifications may trigger provider opt-in messaging.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Member Token', required: true }),
    preferences: Property.Json({ displayName: 'Preferences', description: 'GymMaster communication preference payload.', required: true }),
  },
  async run(context) {
    const { preferences, ...body } = context.propsValue as Record<string, unknown>
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/email/member/communication/preference', 'POST', { ...(preferences as Record<string, unknown>), ...body }, true)
  },
})

const listSalesRepsAction = createAction({
  name: 'list_sales_reps',
  displayName: 'List Sales Reps',
  description: 'List GymMaster sales reps.',
  requireAuth: true,
  props: {},
  async run(context) {
    return portalRequest(getGymMasterAuth(context.auth), '/portal/api/v2/staff/salesrep')
  },
})

const processGateSwipeAction = createAction({
  name: 'process_gate_swipe',
  displayName: 'Process Gate Swipe',
  description: 'Process a GymMaster Gatekeeper card swipe and return whether access should be granted.',
  requireAuth: true,
  props: {
    doorid: Property.Number({ displayName: 'Door ID', required: true }),
    cardserial: Property.ShortText({ displayName: 'Card Serial', required: true }),
  },
  async run(context) {
    return gatekeeperRequest(getGymMasterAuth(context.auth), '/swipe', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const logGateSwipeAction = createAction({
  name: 'log_gate_swipe',
  displayName: 'Log Gate Swipe',
  description: 'Log a GymMaster Gatekeeper access decision after a door reader interaction.',
  requireAuth: true,
  props: {
    swipe: Property.Json({ displayName: 'Swipe Events', description: 'GymMaster log_swipe swipe array payload.', required: true }),
  },
  async run(context) {
    return gatekeeperRequest(getGymMasterAuth(context.auth), '/log_swipe', 'POST', context.propsValue as Record<string, unknown>)
  },
})

export const gymmaster = createPiece({
  displayName: 'GymMaster',
  description: 'Gym management for prospects, members, memberships, bookings, payments, visits, and gate access.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    required: true,
    props: {
      siteName: Property.ShortText({ displayName: 'Site Name', description: 'GymMaster site subdomain, for example mygym for mygym.gymmasteronline.com.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/gymmaster.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listClubsAction,
    listClassScheduleAction,
    listAvailableClassesAction,
    listBookingServicesAction,
    listServiceBookingTimesAction,
    bookServiceBookingAction,
    listServiceBookingEquipmentAction,
    listServiceBookingRoomsAction,
    createProspectAction,
    signupMemberAction,
    loginMemberAction,
    getMemberProfileAction,
    updateMemberProfileAction,
    listMemberMembershipsAction,
    listMembershipCancellationReasonsAction,
    cancelMembershipAction,
    listOutstandingBalanceAction,
    logPaymentAction,
    bookClassAction,
    cancelBookingAction,
    checkInBookingAction,
    checkoutBookingAction,
    rateBookingAction,
    listUpcomingBookingsAction,
    listPastBookingsAction,
    listClassAttendeesAction,
    listMemberVisitsAction,
    listProductsAction,
    purchaseProductsAction,
    getCommunicationPreferencesAction,
    updateCommunicationPreferencesAction,
    listSalesRepsAction,
    processGateSwipeAction,
    logGateSwipeAction,
  ],
  triggers: [],
})
