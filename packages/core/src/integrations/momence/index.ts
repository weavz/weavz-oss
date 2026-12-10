import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.momence.com'

function clean(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(path: string, params: JsonObject): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(params))) {
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null && item !== '') search.append(key, String(item))
    } else {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function momenceRequest(auth: unknown, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'Momence OAuth access token')}`,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Momence API error (${response.status}): ${text || response.statusText}`)
  return data
}

function items(response: unknown): unknown[] {
  if (Array.isArray(response)) return response
  if (!response || typeof response !== 'object') return []
  const data = response as JsonObject
  for (const key of ['payload', 'data', 'items', 'results']) {
    if (Array.isArray(data[key])) return data[key] as unknown[]
  }
  return []
}

function latest(records: unknown[], fallback: string): string {
  let value = fallback
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const row = record as JsonObject
    const candidate = row.updatedAt ?? row.createdAt ?? row.firstSeenAt ?? row.startsAt
    if (typeof candidate === 'string' && candidate > value) value = candidate
  }
  return value
}

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Logged User Profile',
  description: 'Get the Momence user profile associated with the OAuth token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return momenceRequest(context.auth, '/api/v2/auth/profile')
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Momence host members with optional search and active-membership filter.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', description: 'Starts at 0.', required: true, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: true, defaultValue: 50 }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: ['lastSeenAt', 'firstSeenAt', 'firstName', 'lastName', 'email'].map(value => ({ label: value, value })) },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] },
    }),
    onlyActiveMembership: Property.Checkbox({ displayName: 'Only Active Membership', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return momenceRequest(context.auth, query('/api/v2/host/members', { ...props, filterPreset: props.onlyActiveMembership ? 'with-active-membership' : undefined, onlyActiveMembership: undefined }))
  },
})

const createMemberAction = createAction({
  name: 'create_member',
  displayName: 'Add Member',
  description: 'Add a Momence host member.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const { body, ...member } = context.propsValue as JsonObject
    return momenceRequest(context.auth, '/api/v2/host/members', 'POST', { ...(body as JsonObject | undefined), ...member })
  },
})

const getMemberAction = createAction({
  name: 'get_member',
  displayName: 'Get Member',
  description: 'Get a Momence host member by ID.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const { memberId } = context.propsValue as { memberId: number }
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}`)
  },
})

const updateMemberNameAction = createAction({
  name: 'update_member_name',
  displayName: 'Update Member Name',
  description: 'Update a Momence member first and last name.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
  },
  async run(context) {
    const { memberId, ...body } = context.propsValue as JsonObject
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/name`, 'PUT', body)
  },
})

const updateMemberEmailAction = createAction({
  name: 'update_member_email',
  displayName: 'Update Member Email',
  description: 'Update a Momence member email address.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { memberId, ...body } = context.propsValue as JsonObject
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/email`, 'PUT', body)
  },
})

const updateMemberPhoneAction = createAction({
  name: 'update_member_phone_number',
  displayName: 'Update Member Phone Number',
  description: 'Update a Momence member phone number.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: true }),
  },
  async run(context) {
    const { memberId, ...body } = context.propsValue as JsonObject
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/phone-number`, 'PUT', body)
  },
})

const deleteMemberPhoneAction = createAction({
  name: 'delete_member_phone_number',
  displayName: 'Delete Member Phone Number',
  description: 'Delete all phone number records for a Momence member.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { memberId, confirmDelete } = context.propsValue as { memberId: number; confirmDelete: boolean }
    if (!confirmDelete) throw new Error('Confirm deletion of the Momence member phone number records.')
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/phone-number`, 'DELETE')
  },
})

const listHostMembershipsAction = createAction({
  name: 'list_host_memberships',
  displayName: 'List Host Memberships',
  description: 'List memberships available for the Momence host.',
  requireAuth: true,
  props: {},
  async run(context) {
    return momenceRequest(context.auth, '/api/v2/host/memberships')
  },
})

const listMemberBoughtMembershipsAction = createAction({
  name: 'list_member_bought_memberships',
  displayName: 'List Member Bought Memberships',
  description: 'List active subscriptions and packs for a specific Momence member.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const { memberId } = context.propsValue as { memberId: number }
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/bought-memberships`)
  },
})

function membershipLifecycleAction(name: string, displayName: string, description: string, pathSuffix: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      memberId: Property.Number({ displayName: 'Member ID', required: true }),
      boughtMembershipId: Property.Number({ displayName: 'Bought Membership ID', required: true }),
      body: Property.Json({ displayName: 'Request Body', required: false }),
    },
    async run(context) {
      const { memberId, boughtMembershipId, body } = context.propsValue as { memberId: number; boughtMembershipId: number; body?: JsonObject }
      return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/bought-memberships/${encodeURIComponent(String(boughtMembershipId))}/${pathSuffix}`, method, body)
    },
  })
}

const freezeMembershipAction = membershipLifecycleAction('freeze_membership', 'Freeze Membership', 'Freeze a bought membership immediately or schedule freeze/unfreeze.', 'freeze')
const unfreezeMembershipAction = membershipLifecycleAction('unfreeze_membership', 'Unfreeze Membership', 'Unfreeze a bought membership or remove a scheduled freeze.', 'freeze', 'DELETE')
const scheduleMembershipFreezeAction = membershipLifecycleAction('schedule_membership_freeze', 'Schedule Membership Freeze', 'Schedule a Momence bought membership freeze.', 'freeze/schedule')
const scheduleMembershipUnfreezeAction = membershipLifecycleAction('schedule_membership_unfreeze', 'Schedule Membership Unfreeze', 'Schedule a Momence bought membership unfreeze.', 'unfreeze/schedule')
const removeScheduledUnfreezeAction = membershipLifecycleAction('remove_scheduled_unfreeze', 'Remove Scheduled Unfreeze', 'Remove a scheduled Momence bought membership unfreeze.', 'unfreeze/schedule', 'DELETE')

const updateMembershipCreditsAction = createAction({
  name: 'update_membership_credits',
  displayName: 'Update Membership Credits',
  description: 'Update credits of a package-events or package-money bought membership for a member.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    boughtMembershipId: Property.Number({ displayName: 'Bought Membership ID', required: true }),
    body: Property.Json({ displayName: 'Credits Update Body', required: true }),
  },
  async run(context) {
    const { memberId, boughtMembershipId, body } = context.propsValue as { memberId: number; boughtMembershipId: number; body: JsonObject }
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/bought-memberships/${encodeURIComponent(String(boughtMembershipId))}/credits`, 'PUT', body)
  },
})

const listSessionsAction = createAction({
  name: 'list_sessions',
  displayName: 'List Sessions',
  description: 'List Momence host sessions with date, location, teacher, type, and cancellation filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', description: 'Starts at 0.', required: true, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 200.', required: true, defaultValue: 50 }),
    startAfter: Property.ShortText({ displayName: 'Start After', required: false }),
    startBefore: Property.ShortText({ displayName: 'Start Before', required: false }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    teacherId: Property.Number({ displayName: 'Teacher ID', required: false }),
    includeCancelled: Property.Checkbox({ displayName: 'Include Cancelled', required: false, defaultValue: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: ['name', 'startsAt', 'endsAt'].map(value => ({ label: value, value })) },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] },
    }),
  },
  async run(context) {
    return momenceRequest(context.auth, query('/api/v2/host/sessions', context.propsValue as JsonObject))
  },
})

const getSessionAction = createAction({
  name: 'get_session',
  displayName: 'Get Session',
  description: 'Get a Momence host session by ID.',
  requireAuth: true,
  props: {
    sessionId: Property.Number({ displayName: 'Session ID', required: true }),
  },
  async run(context) {
    const { sessionId } = context.propsValue as { sessionId: number }
    return momenceRequest(context.auth, `/api/v2/host/sessions/${encodeURIComponent(String(sessionId))}`)
  },
})

const listSessionBookingsAction = createAction({
  name: 'list_session_bookings',
  displayName: 'List Session Bookings',
  description: 'List bookings for a Momence session.',
  requireAuth: true,
  props: {
    sessionId: Property.Number({ displayName: 'Session ID', required: true }),
  },
  async run(context) {
    const { sessionId } = context.propsValue as { sessionId: number }
    return momenceRequest(context.auth, `/api/v2/host/sessions/${encodeURIComponent(String(sessionId))}/bookings`)
  },
})

const addMemberToSessionForFreeAction = createAction({
  name: 'add_member_to_session_for_free',
  displayName: 'Add Member To Session For Free',
  description: 'Add a Momence member to a session for free.',
  requireAuth: true,
  props: {
    sessionId: Property.Number({ displayName: 'Session ID', required: true }),
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    createRecurringBooking: Property.Checkbox({ displayName: 'Create Recurring Booking', required: false, defaultValue: false }),
  },
  async run(context) {
    const { sessionId, ...body } = context.propsValue as JsonObject
    return momenceRequest(context.auth, `/api/v2/host/sessions/${encodeURIComponent(String(sessionId))}/bookings/free`, 'POST', clean(body))
  },
})

const addMemberToWaitlistAction = createAction({
  name: 'add_member_to_waitlist',
  displayName: 'Add Member To Waitlist',
  description: 'Add a Momence member to a session waitlist.',
  requireAuth: true,
  props: {
    sessionId: Property.Number({ displayName: 'Session ID', required: true }),
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const { sessionId, body, ...payload } = context.propsValue as JsonObject
    return momenceRequest(context.auth, `/api/v2/host/sessions/${encodeURIComponent(String(sessionId))}/waitlist`, 'POST', { ...(body as JsonObject | undefined), ...payload })
  },
})

const cancelSessionBookingAction = createAction({
  name: 'cancel_session_booking',
  displayName: 'Cancel Session Booking',
  description: 'Cancel a single Momence session booking by booking ID.',
  requireAuth: true,
  props: {
    bookingId: Property.Number({ displayName: 'Session Booking ID', required: true }),
    body: Property.Json({ displayName: 'Cancellation Body', required: false }),
  },
  async run(context) {
    const { bookingId, body } = context.propsValue as { bookingId: number; body?: JsonObject }
    return momenceRequest(context.auth, `/api/v2/host/session-bookings/${encodeURIComponent(String(bookingId))}/cancel`, 'POST', body)
  },
})

const cancelRecurringBookingAction = createAction({
  name: 'cancel_recurring_session_booking',
  displayName: 'Cancel Recurring Session Booking',
  description: 'Cancel a recurring Momence session booking and related session bookings.',
  requireAuth: true,
  props: {
    recurringBookingId: Property.Number({ displayName: 'Recurring Booking ID', required: true }),
    body: Property.Json({ displayName: 'Cancellation Body', required: false }),
  },
  async run(context) {
    const { recurringBookingId, body } = context.propsValue as { recurringBookingId: number; body?: JsonObject }
    return momenceRequest(context.auth, `/api/v2/host/session-recurring-bookings/${encodeURIComponent(String(recurringBookingId))}/cancel`, 'POST', body)
  },
})

const markSessionBookingCheckedInAction = createAction({
  name: 'mark_session_booking_checked_in',
  displayName: 'Mark Session Booking Checked In',
  description: 'Mark a Momence session booking as checked in.',
  requireAuth: true,
  props: {
    bookingId: Property.Number({ displayName: 'Session Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: number }
    return momenceRequest(context.auth, `/api/v2/host/session-bookings/${encodeURIComponent(String(bookingId))}/check-in`, 'POST')
  },
})

const removeSessionBookingCheckInAction = createAction({
  name: 'remove_session_booking_check_in',
  displayName: 'Remove Session Booking Check In',
  description: 'Mark a Momence session booking as not checked in.',
  requireAuth: true,
  props: {
    bookingId: Property.Number({ displayName: 'Session Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: number }
    return momenceRequest(context.auth, `/api/v2/host/session-bookings/${encodeURIComponent(String(bookingId))}/check-in`, 'DELETE')
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List available Momence host tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return momenceRequest(context.auth, '/api/v2/host/tags')
  },
})

const assignTagAction = createAction({
  name: 'assign_tag_to_member',
  displayName: 'Assign Tag To Member',
  description: 'Assign a Momence tag to a member.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    tagId: Property.Number({ displayName: 'Tag ID', required: true }),
  },
  async run(context) {
    const { memberId, tagId } = context.propsValue as { memberId: number; tagId: number }
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/tags/${encodeURIComponent(String(tagId))}`, 'POST')
  },
})

const unassignTagAction = createAction({
  name: 'unassign_tag_from_member',
  displayName: 'Unassign Tag From Member',
  description: 'Remove a Momence tag assignment from a member.',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    tagId: Property.Number({ displayName: 'Tag ID', required: true }),
  },
  async run(context) {
    const { memberId, tagId } = context.propsValue as { memberId: number; tagId: number }
    return momenceRequest(context.auth, `/api/v2/host/members/${encodeURIComponent(String(memberId))}/tags/${encodeURIComponent(String(tagId))}`, 'DELETE')
  },
})

const newOrUpdatedMembersTrigger = createTrigger({
  name: 'new_or_updated_members',
  displayName: 'New Or Updated Members',
  description: 'Triggers when Momence host members appear in the newest member list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastSeen', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastSeen = (await context.store.get('lastSeen')) as string | null
    const response = await momenceRequest(context.auth, query('/api/v2/host/members', { page: 0, pageSize: 100, sortBy: 'firstSeenAt', sortOrder: 'DESC' }))
    const rows = items(response).filter(row => {
      if (!lastSeen || !row || typeof row !== 'object') return true
      const seen = (row as JsonObject).firstSeenAt
      return typeof seen === 'string' && seen > lastSeen
    })
    await context.store.put('lastSeen', latest(rows, new Date().toISOString()))
    return rows
  },
})

const newOrUpdatedSessionsTrigger = createTrigger({
  name: 'new_or_updated_sessions',
  displayName: 'New Or Updated Sessions',
  description: 'Triggers when Momence sessions appear in the upcoming session list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 1, name: 'Morning Pilates', startsAt: '2026-06-22T08:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastSessionStart', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastSessionStart = (await context.store.get('lastSessionStart')) as string | null
    const response = await momenceRequest(context.auth, query('/api/v2/host/sessions', { page: 0, pageSize: 100, sortBy: 'startsAt', sortOrder: 'ASC', startAfter: lastSessionStart || new Date().toISOString() }))
    const rows = items(response)
    await context.store.put('lastSessionStart', latest(rows, new Date().toISOString()))
    return rows
  },
})

export const momence = createPiece({
  displayName: 'Momence',
  description: 'Fitness, wellness, and experience platform for members, memberships, sessions, bookings, and checkout workflows.',
  auth: PieceAuth.OAuth2({
    displayName: 'Momence OAuth2',
    description: 'Connect Momence using OAuth2 authorization code credentials from a Momence public API client.',
    required: true,
    authUrl: 'https://api.momence.com/api/v2/auth/authorize',
    tokenUrl: 'https://api.momence.com/api/v2/auth/token',
    scope: [],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/momence.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    getProfileAction,
    listMembersAction,
    createMemberAction,
    getMemberAction,
    updateMemberNameAction,
    updateMemberEmailAction,
    updateMemberPhoneAction,
    deleteMemberPhoneAction,
    listHostMembershipsAction,
    listMemberBoughtMembershipsAction,
    freezeMembershipAction,
    unfreezeMembershipAction,
    scheduleMembershipFreezeAction,
    scheduleMembershipUnfreezeAction,
    removeScheduledUnfreezeAction,
    updateMembershipCreditsAction,
    listSessionsAction,
    getSessionAction,
    listSessionBookingsAction,
    addMemberToSessionForFreeAction,
    addMemberToWaitlistAction,
    cancelSessionBookingAction,
    cancelRecurringBookingAction,
    markSessionBookingCheckedInAction,
    removeSessionBookingCheckInAction,
    listTagsAction,
    assignTagAction,
    unassignTagAction,
  ],
  triggers: [newOrUpdatedMembersTrigger, newOrUpdatedSessionsTrigger],
})
