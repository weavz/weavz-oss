import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type FinchAuth = {
  accessToken?: string
  apiVersion?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.tryfinch.com'
const defaultApiVersion = '2020-09-17'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Finch employer access token or JWT API key. Finch access tokens are scoped to an employer connection.',
  props: {
    accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    apiVersion: Property.ShortText({ displayName: 'Finch API Version', required: false, defaultValue: defaultApiVersion }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await finchRequest(auth, 'GET', '/employer/company')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Finch credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<FinchAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: FinchAuth }).props : value as FinchAuth | undefined
  if (!props?.accessToken) throw new Error('Finch access token is required.')
  return {
    accessToken: props.accessToken,
    apiVersion: props.apiVersion || defaultApiVersion,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Finch API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => hasValue(item) && params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function finchRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject) {
  if (/^https?:\/\//i.test(path)) throw new Error('Finch API path must be relative.')
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      'Finch-API-Version': auth.apiVersion,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Finch API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const getCompany = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Read company information for the connected employer.',
  requireAuth: true,
  props: {
    entity_ids: Property.Array({ displayName: 'Entity IDs', required: false }),
  },
  async run(context) {
    return finchRequest(context.auth, 'GET', '/employer/company', cleanObject(context.propsValue as JsonObject))
  },
})

const listDirectory = createAction({
  name: 'list_directory',
  displayName: 'List Directory',
  description: 'Read the company directory and organization structure.',
  requireAuth: true,
  props: {
    entity_ids: Property.Array({ displayName: 'Entity IDs', required: false }),
  },
  async run(context) {
    return finchRequest(context.auth, 'GET', '/employer/directory', cleanObject(context.propsValue as JsonObject))
  },
})

function postCollectionAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      requests: Property.Array({
        displayName: 'Requests',
        description: 'Array of Finch request objects, usually containing individual_id and optional entity_id.',
        required: true,
      }),
    },
    async run(context) {
      const { requests } = context.propsValue as { requests: unknown[] }
      return finchRequest(context.auth, 'POST', path, undefined, { requests })
    },
  })
}

const listPayments = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'Read payroll payments for a date range.',
  requireAuth: true,
  props: {
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD inclusive.', required: true }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD inclusive.', required: true }),
    entity_ids: Property.Array({ displayName: 'Entity IDs', required: false }),
  },
  async run(context) {
    return finchRequest(context.auth, 'GET', '/employer/payment', cleanObject(context.propsValue as JsonObject))
  },
})

const listProviders = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'List Finch providers.',
  requireAuth: true,
  props: {},
  async run(context) {
    return finchRequest(context.auth, 'GET', '/providers')
  },
})

const introspectConnection = createAction({
  name: 'introspect_connection',
  displayName: 'Introspect Connection',
  description: 'Inspect the employer/provider connection and granted products for the access token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return finchRequest(context.auth, 'GET', '/introspect')
  },
})

const disconnectConnection = createAction({
  name: 'disconnect_connection',
  displayName: 'Disconnect Connection',
  description: 'Disconnect all entities associated with this Finch access token and revoke the connection.',
  requireAuth: true,
  props: {
    confirmDisconnect: Property.Checkbox({ displayName: 'Confirm Disconnect', required: true, defaultValue: false }),
  },
  async run(context) {
    const { confirmDisconnect } = context.propsValue as { confirmDisconnect?: boolean }
    if (confirmDisconnect !== true) throw new Error('Set confirmDisconnect to true to disconnect this Finch connection.')
    return finchRequest(context.auth, 'POST', '/disconnect')
  },
})

const disconnectEntity = createAction({
  name: 'disconnect_entity',
  displayName: 'Disconnect Entity',
  description: 'Disconnect specific entities from a multi-entity Finch connection.',
  requireAuth: true,
  props: {
    entity_ids: Property.Array({ displayName: 'Entity IDs', required: true }),
    confirmDisconnect: Property.Checkbox({ displayName: 'Confirm Disconnect', required: true, defaultValue: false }),
  },
  async run(context) {
    const { entity_ids, confirmDisconnect } = context.propsValue as { entity_ids: string[]; confirmDisconnect?: boolean }
    if (confirmDisconnect !== true) throw new Error('Set confirmDisconnect to true to disconnect Finch entities.')
    return finchRequest(context.auth, 'POST', '/disconnect-entity', undefined, { entity_ids })
  },
})

const requestForwarding = createAction({
  name: 'request_forwarding',
  displayName: 'Request Forwarding',
  description: 'Use Finch Request Forwarding for a provider-supported custom data request.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Forwarding Payload', required: true }),
  },
  async run(context) {
    return finchRequest(context.auth, 'POST', '/request-forwarding', undefined, jsonObject((context.propsValue as { body: unknown }).body, 'Forwarding Payload'))
  },
})

export const finch = createPiece({
  displayName: 'Finch',
  description: 'Read Finch unified employment, payroll, and connection management data.',
  logoUrl: 'https://weavz.io/integrations/finch.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth,
  actions: [
    getCompany,
    listDirectory,
    postCollectionAction('get_individuals', 'Get Individuals', '/employer/individual', 'Read individual employee/person records by request array.'),
    postCollectionAction('get_employments', 'Get Employments', '/employer/employment', 'Read employment records by request array.'),
    listPayments,
    postCollectionAction('get_pay_statements', 'Get Pay Statements', '/employer/pay-statement', 'Read pay statements by request array.'),
    listProviders,
    introspectConnection,
    disconnectConnection,
    disconnectEntity,
    requestForwarding,
  ],
  triggers: [],
})
