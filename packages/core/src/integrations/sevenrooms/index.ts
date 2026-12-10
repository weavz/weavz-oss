import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type SevenRoomsAuth = { accessToken?: string; apiBaseUrl?: string; venueGroupId?: string }

const DEFAULT_BASE_URL = 'https://api.sevenrooms.com'
const RESOURCES = [
  { label: 'Venues', value: 'venues' },
  { label: 'Reservations', value: 'reservations' },
  { label: 'Clients', value: 'clients' },
  { label: 'Orders', value: 'orders' },
  { label: 'Availability', value: 'availability' },
]

function auth(authValue: unknown) {
  const props = customAuthProps<SevenRoomsAuth>(authValue, 'SevenRooms API credentials')
  const accessToken = props.accessToken?.trim()
  if (!accessToken) throw new Error('SevenRooms access token is required.')
  return {
    accessToken,
    venueGroupId: props.venueGroupId?.trim(),
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'SevenRooms API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try { return JSON.parse(text) } catch { return text }
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return params.toString() ? `?${params}` : ''
}

async function sevenRoomsRequest(authValue: unknown, path: string, method = 'GET', body?: unknown, query?: JsonObject) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}${queryString({ venue_group_id: credentials.venueGroupId, ...query })}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`SevenRooms API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listResource = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'List SevenRooms venues, reservations, guests/clients, orders, or availability data.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as { resource: string; query?: JsonObject }
    return sevenRoomsRequest(context.auth, `/api-yoa/${resource}`, 'GET', undefined, query)
  },
})

const createReservation = createAction({
  name: 'create_reservation',
  displayName: 'Create Reservation',
  description: 'Create a SevenRooms reservation when the venue group token has write access.',
  requireAuth: true,
  props: {
    reservation: Property.Json({ displayName: 'Reservation', required: true }),
  },
  async run(context) {
    const { reservation } = context.propsValue as { reservation: JsonObject }
    return sevenRoomsRequest(context.auth, '/api-yoa/reservations', 'POST', reservation)
  },
})

const updateReservation = createAction({
  name: 'update_reservation',
  displayName: 'Update Reservation',
  description: 'Update SevenRooms reservation details by exact reservation ID.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    reservation: Property.Json({ displayName: 'Reservation Update', required: true }),
  },
  async run(context) {
    const { reservationId, reservation } = context.propsValue as { reservationId: string; reservation: JsonObject }
    return sevenRoomsRequest(context.auth, `/api-yoa/reservations/${encodeURIComponent(reservationId)}`, 'PATCH', reservation)
  },
})

const cancelReservation = createAction({
  name: 'cancel_reservation',
  displayName: 'Cancel Reservation',
  description: 'Cancel a SevenRooms reservation by exact reservation ID.',
  requireAuth: true,
  props: {
    reservationId: Property.ShortText({ displayName: 'Reservation ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const { reservationId, reason } = context.propsValue as { reservationId: string; reason?: string }
    return sevenRoomsRequest(context.auth, `/api-yoa/reservations/${encodeURIComponent(reservationId)}/cancel`, 'POST', reason ? { reason } : {})
  },
})

const upsertClient = createAction({
  name: 'upsert_client',
  displayName: 'Upsert Client',
  description: 'Create or update a SevenRooms guest/client profile.',
  requireAuth: true,
  props: {
    client: Property.Json({ displayName: 'Client', required: true }),
  },
  async run(context) {
    const { client } = context.propsValue as { client: JsonObject }
    return sevenRoomsRequest(context.auth, '/api-yoa/clients', 'POST', client)
  },
})

const reservationWebhook = createTrigger({
  name: 'reservation_webhook',
  displayName: 'Reservation Webhook',
  description: 'Receive externally configured SevenRooms reservation webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'reservation-id', status: 'booked' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) { return [context.payload.body] },
})

export const sevenrooms = createPiece({
  displayName: 'SevenRooms',
  description: 'SevenRooms guest management APIs for reservations, clients, availability, orders, and externally configured reservation events.',
  auth: PieceAuth.CustomAuth({
    displayName: 'SevenRooms Access Token',
    description: 'SevenRooms access token issued through an approved API partner setup.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      venueGroupId: Property.ShortText({ displayName: 'Venue Group ID', required: false }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/sevenrooms.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.MARKETING],
  actions: [listResource, createReservation, updateReservation, cancelReservation, upsertClient],
  triggers: [reservationWebhook],
})
