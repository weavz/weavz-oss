import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

type BuildxactAuth = {
  email?: string
  apiKey?: string
  subscriptionKey?: string
  tenantId?: string
}

const BASE_URL = 'https://api-v3.buildxact.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown) {
  const props = customAuthProps<BuildxactAuth>(auth, 'Buildxact authentication')
  if (!props.email?.trim()) throw new Error('Buildxact account email is required.')
  if (!props.apiKey?.trim()) throw new Error('Buildxact API key is required.')
  if (!props.subscriptionKey?.trim()) throw new Error('Buildxact subscription key is required.')
  return {
    email: props.email.trim(),
    apiKey: props.apiKey.trim(),
    subscriptionKey: props.subscriptionKey.trim(),
    tenantId: props.tenantId?.trim() || undefined,
  }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function login(auth: unknown) {
  const { email, apiKey, subscriptionKey, tenantId } = getAuth(auth)
  const response = await fetch(`${BASE_URL}/accounts/auth/login`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Ocp-Apim-Subscription-Key': subscriptionKey,
    },
    body: JSON.stringify({ email, apiKey, ...(tenantId ? { tenantId } : {}) }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Buildxact login error (${response.status}): ${text || response.statusText}`)
  const accessToken = (data as { accessToken?: string }).accessToken
  if (!accessToken) throw new Error('Buildxact login response did not include accessToken.')
  return { accessToken, data }
}

async function buildxactRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const { subscriptionKey } = getAuth(auth)
  const { accessToken } = await login(auth)
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'Ocp-Apim-Subscription-Key': subscriptionKey,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method !== 'GET' && body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Buildxact API error (${response.status}): ${text || response.statusText}`)
  return data
}

const getAccessTokenAction = createAction({
  name: 'get_access_token',
  displayName: 'Get Access Token',
  description: 'Exchange the configured Buildxact email, API key, subscription key, and optional tenant ID for a short-lived access token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return login(context.auth)
  },
})

const listTenantsAction = createAction({
  name: 'list_tenants',
  displayName: 'List Tenants',
  description: 'List Buildxact tenants available to the configured API key, as documented in the impersonation-token flow.',
  requireAuth: true,
  props: {},
  async run(context) {
    return buildxactRequest(context.auth, '/accounts/tenants')
  },
})

const buildxactApiRequestAction = createAction({
  name: 'buildxact_api_request',
  displayName: 'Buildxact API Request',
  description: 'Call a documented Buildxact API endpoint after obtaining a bearer token from the configured first-party API key.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://api-v3.buildxact.com, for example /accounts/tenants.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: HttpMethod; path: string; query?: unknown; body?: unknown }
    if (!props.path.startsWith('/')) throw new Error('Buildxact API path must start with /.')
    if (props.path.includes('/accounts/auth/')) throw new Error('Use Get Access Token for Buildxact auth endpoints.')
    return buildxactRequest(
      context.auth,
      props.path,
      props.method,
      parseJsonObject(props.body, 'Body'),
      parseJsonObject(props.query, 'Query Parameters'),
    )
  },
})

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive a Buildxact webhook delivery configured in Buildxact. Signature verification is not performed because this trigger receives parsed payloads only.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventName: Property.ShortText({ displayName: 'Event Name Filter', description: 'Optional Buildxact event name to match from eventName, event, or type fields.', required: false }),
  },
  sampleData: { eventName: 'Estimate Accepted', id: 'evt_123', data: { id: 'estimate_123' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const { eventName } = context.propsValue as { eventName?: string }
    const body = context.payload.body as JsonObject
    if (!eventName) return [body]
    const actual = body.eventName ?? body.event ?? body.type
    return actual === eventName ? [body] : []
  },
})

export const buildxact = createPiece({
  displayName: 'Buildxact',
  description: 'Residential construction estimating, tenant access, public API requests, and webhook intake for Buildxact.',
  logoUrl: 'https://weavz.io/integrations/buildxact.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Buildxact API Key',
    description: 'Use a Buildxact first-party API key plus subscription key. Third-party delegated OAuth requires provider app registration and is not modeled here.',
    required: true,
    props: {
      email: Property.ShortText({ displayName: 'Account Email', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      subscriptionKey: PieceAuth.SecretText({ displayName: 'Subscription Key', required: true }),
      tenantId: Property.ShortText({ displayName: 'Tenant ID', description: 'Optional tenant ID for franchise or multi-tenant impersonation.', required: false }),
    },
  }),
  actions: [getAccessTokenAction, listTenantsAction, buildxactApiRequestAction],
  triggers: [webhookReceivedTrigger],
})
