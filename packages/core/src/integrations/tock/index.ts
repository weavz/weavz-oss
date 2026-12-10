import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type TockAuth = { apiKey?: string; apiBaseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.exploretock.com'

function auth(authValue: unknown) {
  const props = customAuthProps<TockAuth>(authValue, 'Tock API credentials')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Tock API key is required.')
  return {
    apiKey,
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Tock API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function tockRequest(authValue: unknown, path: string, method = 'GET', body?: unknown) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.apiKey}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Tock API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listDataExports = createAction({
  name: 'list_data_exports',
  displayName: 'List Data Exports',
  description: 'List Tock reservation and guest data export files made available to the business group.',
  requireAuth: true,
  props: {
    businessGroupId: Property.ShortText({ displayName: 'Business Group ID', required: true }),
  },
  async run(context) {
    const { businessGroupId } = context.propsValue as { businessGroupId: string }
    return tockRequest(context.auth, `/v1/business-groups/${encodeURIComponent(businessGroupId)}/exports`)
  },
})

const getDataExport = createAction({
  name: 'get_data_export',
  displayName: 'Get Data Export',
  description: 'Retrieve a Tock data export manifest or file metadata by export ID.',
  requireAuth: true,
  props: {
    businessGroupId: Property.ShortText({ displayName: 'Business Group ID', required: true }),
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
  },
  async run(context) {
    const { businessGroupId, exportId } = context.propsValue as { businessGroupId: string; exportId: string }
    return tockRequest(context.auth, `/v1/business-groups/${encodeURIComponent(businessGroupId)}/exports/${encodeURIComponent(exportId)}`)
  },
})

const upsertGuestProfile = createAction({
  name: 'upsert_guest_profile',
  displayName: 'Upsert Guest Profile',
  description: 'Create or update basic guest profile information in Tock using the Guest Profile Ingest API.',
  requireAuth: true,
  props: {
    businessGroupId: Property.ShortText({ displayName: 'Business Group ID', required: true }),
    guestProfile: Property.Json({ displayName: 'Guest Profile', description: 'GuestProfileUpsertRequest payload.', required: true }),
  },
  async run(context) {
    const { businessGroupId, guestProfile } = context.propsValue as { businessGroupId: string; guestProfile: JsonObject }
    return tockRequest(context.auth, `/v1/business-groups/${encodeURIComponent(businessGroupId)}/guest-profiles`, 'POST', guestProfile)
  },
})

const reservationWebhook = createTrigger({
  name: 'reservation_webhook',
  displayName: 'Reservation Webhook',
  description: 'Receive Tock real-time reservation webhook payloads configured by Tock support.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 123, partySize: 4, business: { name: 'Demo Restaurant' } },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const guestProfileWebhook = createTrigger({
  name: 'guest_profile_webhook',
  displayName: 'Guest Profile Webhook',
  description: 'Receive Tock real-time guest profile webhook payloads configured by Tock support.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const tock = createPiece({
  displayName: 'Tock',
  description: 'Tock APIs and webhooks for reservation exports, guest profiles, and real-time reservation or guest updates.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Tock API Key',
    description: 'Tock API key requested by an account owner through Tock support.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/tock.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listDataExports, getDataExport, upsertGuestProfile],
  triggers: [reservationWebhook, guestProfileWebhook],
})
