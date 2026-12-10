import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type ClubReadyAuth = {
  apiKey: string
  storeId?: string
  chainId?: string
}

const BASE_URL = 'https://www.clubready.com/api'

function authProps(auth: unknown): ClubReadyAuth {
  const props = customAuthProps<ClubReadyAuth>(auth, 'ClubReady authentication')
  if (!props.apiKey) throw new Error('ClubReady API key is required.')
  return props
}

function clean(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function params(auth: ClubReadyAuth, input: JsonObject): URLSearchParams {
  const result = new URLSearchParams({ ApiKey: auth.apiKey })
  if (auth.storeId) result.set('StoreId', auth.storeId)
  if (auth.chainId) result.set('ChainId', auth.chainId)
  for (const [key, value] of Object.entries(clean(input))) result.set(key, String(value))
  return result
}

async function clubReadyRequest(authInput: unknown, operation: string, input: JsonObject = {}) {
  const auth = authProps(authInput)
  const response = await fetch(`${BASE_URL}/json/reply/${operation}?${params(auth, input).toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ClubReady API error (${response.status}): ${text || response.statusText}`)
  return data
}

const createProspectAction = createAction({
  name: 'create_prospect',
  displayName: 'Create Prospect',
  description: 'Create a ClubReady prospect/lead.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    FirstName: Property.ShortText({ displayName: 'First Name', required: true }),
    LastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    Email: Property.ShortText({ displayName: 'Email', required: true }),
    SendEmail: Property.Checkbox({ displayName: 'Send Welcome Email', required: true, defaultValue: false }),
    Phone: Property.ShortText({ displayName: 'Phone', required: false }),
    CellPhone: Property.ShortText({ displayName: 'Cell Phone', required: false }),
    DateOfBirth: Property.ShortText({ displayName: 'Date Of Birth', description: 'YYYY-MM-DD.', required: false }),
    AddPackageId: Property.Number({ displayName: 'Add Package ID', required: false }),
    ProspectTypeId: Property.Number({ displayName: 'Prospect Type ID', required: false }),
    ReferralTypeId: Property.Number({ displayName: 'Referral Type ID', required: false }),
    Note: Property.LongText({ displayName: 'Internal Note', required: false }),
    ExternalId: Property.ShortText({ displayName: 'External ID', required: false }),
    AssignToId: Property.Number({ displayName: 'Assign To Staff User ID', required: false }),
    EmailOptOut: Property.Checkbox({ displayName: 'Email Opt Out', required: false, defaultValue: false }),
    NonPromotionalSmsOptedIn: Property.Checkbox({ displayName: 'Non-Promotional SMS Opted In', required: false, defaultValue: false }),
    PromotionalSmsOptedIn: Property.Checkbox({ displayName: 'Promotional SMS Opted In', required: false, defaultValue: false }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'CreateProspectRequest', context.propsValue as JsonObject)
  },
})

const createClassBookingAction = createAction({
  name: 'create_class_booking',
  displayName: 'Create Class Booking',
  description: 'Book a ClubReady user into a class schedule.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    UserId: Property.Number({ displayName: 'User ID', required: true }),
    ScheduleId: Property.Number({ displayName: 'Schedule ID', required: true }),
    AllowWaitList: Property.Checkbox({ displayName: 'Allow Waitlist', required: false, defaultValue: false }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'CreateClassBookingRequest', context.propsValue as JsonObject)
  },
})

const updateBookingStatusAction = createAction({
  name: 'update_booking_status',
  displayName: 'Update Booking Status',
  description: 'Update a ClubReady booking status.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    UserId: Property.Number({ displayName: 'User ID', required: true }),
    BookingId: Property.Number({ displayName: 'Booking ID', required: true }),
    StatusId: Property.Number({ displayName: 'Status ID', required: true }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'BookingStatusUpdateRequest', context.propsValue as JsonObject)
  },
})

const cancelWaitlistAction = createAction({
  name: 'cancel_waitlist',
  displayName: 'Cancel Waitlist',
  description: 'Cancel a ClubReady waitlist record for a class schedule.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    ChainId: Property.Number({ displayName: 'Chain ID', description: 'Defaults to the connection Chain ID when provided.', required: false }),
    ClassScheduleId: Property.Number({ displayName: 'Class Schedule ID', required: true }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'CancelWaitListRequest', context.propsValue as JsonObject)
  },
})

const doCheckInAction = createAction({
  name: 'check_in_user',
  displayName: 'Check In User',
  description: 'Check a ClubReady user into a club by barcode and optional user ID.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    Barcode: Property.ShortText({ displayName: 'Barcode', required: true }),
    UserId: Property.Number({ displayName: 'User ID', required: false }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'DoCheckInRequest', context.propsValue as JsonObject)
  },
})

const makePaymentAction = createAction({
  name: 'make_payment',
  displayName: 'Make Payment',
  description: 'Apply a payment to a ClubReady member invoice.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    ChainId: Property.Number({ displayName: 'Chain ID', description: 'Defaults to the connection Chain ID when provided.', required: false }),
    Amount: Property.Number({ displayName: 'Amount', required: true }),
    Invoice: Property.Number({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'MakePayment', context.propsValue as JsonObject)
  },
})

const createUserNoteAction = createAction({
  name: 'create_user_note',
  displayName: 'Create User Note',
  description: 'Add an internal note to a ClubReady user account.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    UserId: Property.Number({ displayName: 'User ID', required: true }),
    Subject: Property.ShortText({ displayName: 'Subject', required: true }),
    Text: Property.LongText({ displayName: 'Text', required: true }),
    PostedBy: Property.Number({ displayName: 'Posted By User ID', required: false }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'CreateUserNoteRequest', context.propsValue as JsonObject)
  },
})

const tagUserAction = createAction({
  name: 'tag_user',
  displayName: 'Tag User',
  description: 'Add a tag to a ClubReady user account.',
  requireAuth: true,
  props: {
    StoreId: Property.Number({ displayName: 'Store ID', description: 'Defaults to the connection Store ID when provided.', required: false }),
    UserId: Property.Number({ displayName: 'User ID', required: true }),
    Tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    return clubReadyRequest(context.auth, 'TagUserRequest', context.propsValue as JsonObject)
  },
})

export const clubready = createPiece({
  displayName: 'ClubReady',
  description: 'Studio fitness management for prospects, class bookings, check-ins, payments, notes, and user tags.',
  auth: PieceAuth.CustomAuth({
    displayName: 'ClubReady API Credentials',
    description: 'Use an API key authorized by ClubReady, with optional default Store ID and Chain ID.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      storeId: Property.ShortText({ displayName: 'Default Store ID', required: false }),
      chainId: Property.ShortText({ displayName: 'Default Chain ID', required: false }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/clubready.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    createProspectAction,
    createClassBookingAction,
    updateBookingStatusAction,
    cancelWaitlistAction,
    doCheckInAction,
    makePaymentAction,
    createUserNoteAction,
    tagUserAction,
  ],
  triggers: [],
})
