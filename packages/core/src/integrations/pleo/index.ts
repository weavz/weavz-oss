import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type PleoApiTokenAuth = {
  bearerToken: string
}

const BASE_URL = 'https://external.pleo.io'

function pleoBearerToken(auth: unknown): string {
  if (auth && typeof auth === 'object' && 'access_token' in auth) {
    return oauthAccessToken(auth, 'Pleo OAuth access token')
  }
  const value = customAuthProps<PleoApiTokenAuth>(auth, 'Pleo API token authentication')
  if (!value.bearerToken) throw new Error('Pleo bearer token is required.')
  return value.bearerToken
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`Pleo ${label} must be a single path segment.`)
  return encodeURIComponent(segment)
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function jsonBody(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function pleoRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${pleoBearerToken(auth)}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await readResponse(response)
  if (!response.ok) throw new Error(`Pleo API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return parsed
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return pleoRequest(context.auth, path, {
        query: cleanObject({
          limit: props.limit,
          cursor: props.cursor,
          from: props.from,
          to: props.to,
          since: props.since,
          status: props.status,
        }),
      })
    },
  })
}

function bodyAction(config: { name: string; displayName: string; description: string; path: (props: JsonObject) => string; method?: string; requiresId?: boolean; confirmLabel?: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: config.requiresId ?? false }),
      body: Property.Json({ displayName: 'Official JSON Body', description: 'Pleo request payload exactly as documented for this endpoint.', required: config.method !== 'DELETE' }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      const body = jsonBody(props.body, 'Official JSON Body')
      return pleoRequest(context.auth, config.path(props), { method: config.method ?? 'POST', body: Object.keys(body).length ? body : undefined })
    },
  })
}

const pleoOAuth = PieceAuth.OAuth2({
  displayName: 'Pleo OAuth2',
  description: 'Connect Pleo with the production OAuth2 authorization-code flow. Pleo recommends OAuth wherever possible; granted scopes are controlled by the Pleo OAuth client registration.',
  required: true,
  authUrl: 'https://auth.pleo.io/oauth/authorize',
  tokenUrl: 'https://auth.pleo.io/oauth/token',
  scope: [],
  pkce: true,
  pkceMethod: 'S256',
})
;(pleoOAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

const pleoApiTokenAuth = PieceAuth.CustomAuth({
  displayName: 'Pleo API/Bearer Token',
  description: 'Fallback for Pleo API keys or bearer tokens where OAuth is not available.',
  required: true,
  props: {
    bearerToken: PieceAuth.SecretText({ displayName: 'Bearer Token', required: true }),
  },
})

export const pleo = createPiece({
  displayName: 'Pleo',
  description: 'European spend management API for expenses, export items, vendors, accounts, tags, teams, employees, and bookkeeping mappings.',
  logoUrl: 'https://weavz.io/integrations/pleo.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PAYMENT_PROCESSING],
  auth: [pleoOAuth, pleoApiTokenAuth],
  actions: [
    listAction('list_expenses', 'List Expenses', 'List Pleo expenses with cursor pagination and optional date filters.', '/v1/expenses', {
      from: Property.ShortText({ displayName: 'From', description: 'Optional ISO date/time filter.', required: false }),
      to: Property.ShortText({ displayName: 'To', description: 'Optional ISO date/time filter.', required: false }),
      status: Property.ShortText({ displayName: 'Status', required: false }),
    }),
    createAction({
      name: 'get_expense',
      displayName: 'Get Expense',
      description: 'Get a Pleo expense by exact ID.',
      requireAuth: true,
      props: { id: Property.ShortText({ displayName: 'Expense ID', required: true }) },
      async run(context) {
        return pleoRequest(context.auth, `/v1/expenses/${encodeSegment((context.propsValue as JsonObject).id, 'Expense ID')}`)
      },
    }),
    listAction('list_export_items', 'List Export Items', 'List Pleo accounting export items from the documented v3 export endpoint.', '/v3/export-items', {
      since: Property.ShortText({ displayName: 'Since', description: 'Optional incremental export timestamp.', required: false }),
    }),
    bodyAction({
      name: 'update_export_item',
      displayName: 'Update Export Item',
      description: 'Update Pleo export-item bookkeeping/accounting fields using the official JSON payload.',
      path: props => `/v3/export-items/${encodeSegment(props.id, 'Export Item ID')}`,
      method: 'PATCH',
      requiresId: true,
      confirmLabel: 'Confirm Update Export Item',
    }),
    listAction('list_employees', 'List Employees', 'List Pleo employees/users for expense attribution.', '/v1/employees'),
    listAction('list_teams', 'List Teams', 'List Pleo teams.', '/v1/teams'),
    listAction('list_vendors', 'List Vendors', 'List Pleo vendors/merchants where available.', '/v1/vendors'),
    listAction('list_chart_of_accounts', 'List Chart Of Accounts', 'List Pleo chart-of-account mappings.', '/v1/accounts'),
    bodyAction({
      name: 'update_chart_account',
      displayName: 'Update Chart Account',
      description: 'Update a Pleo chart-of-account record/mapping using the official JSON payload.',
      path: props => `/v1/accounts/${encodeSegment(props.id, 'Account ID')}`,
      method: 'PATCH',
      requiresId: true,
      confirmLabel: 'Confirm Update Account',
    }),
  ],
  triggers: [],
})
