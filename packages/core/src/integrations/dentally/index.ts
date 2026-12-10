import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type Region = 'uk' | 'sandbox' | 'apac' | 'ca'
type JsonObject = Record<string, unknown>

const HOSTS: Record<Region, string> = {
  uk: 'https://api.dentally.co/v1',
  sandbox: 'https://api.sandbox.dentally.co/v1',
  apac: 'https://api.apac.dentally.com/v1',
  ca: 'https://api.ca.dentally.com/v1',
}

const auth = PieceAuth.OAuth2({
  displayName: 'Dentally OAuth2',
  description: 'Dentally OAuth2 access with the least scopes needed for the selected actions.',
  required: true,
  props: {
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: true,
      defaultValue: 'uk',
      options: { options: [
        { label: 'UK Production', value: 'uk' },
        { label: 'Sandbox', value: 'sandbox' },
        { label: 'APAC Production', value: 'apac' },
        { label: 'Canada Production', value: 'ca' },
      ] },
    }),
  },
  authUrl: 'https://api.dentally.co/oauth/authorize',
  tokenUrl: 'https://api.dentally.co/oauth/token',
  scope: ['user:read', 'patient:read', 'patient:create', 'patient:update', 'patient:delete', 'appointment:read', 'appointment:create', 'appointment:update', 'appointment:delete', 'financials:read', 'financials:create', 'financials:delete', 'practice:read', 'practice:update'],
})

function baseUrl(authInput: unknown): string {
  const region = authInput && typeof authInput === 'object' && 'props' in authInput
    ? ((authInput as { props?: { region?: Region } }).props?.region ?? 'uk')
    : 'uk'
  return HOSTS[region] ?? HOSTS.uk
}

function parseJson(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  throw new Error(`${label} must be a JSON object.`)
}

function qs(params: Record<string, unknown>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value))
  const out = search.toString()
  return out ? `?${out}` : ''
}

async function dentallyRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl(authInput)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(authInput, 'Dentally OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz Dentally Integration/1.0',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Dentally API error (${response.status}): ${text || response.statusText}`)
  return data
}

function listAction(resource: string, display: string) {
  return createAction({
    name: `list_${resource}`,
    displayName: `List ${display}`,
    description: `List Dentally ${display.toLowerCase()} with a narrow date or page filter.`,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
      sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
      sortDirection: Property.StaticDropdown({ displayName: 'Sort Direction', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return dentallyRequest(context.auth, `/${resource}${qs({ page: props.page, per_page: Math.min(100, Number(props.perPage ?? 25)), sort_by: props.sortBy, sort_direction: props.sortDirection })}`)
    },
  })
}

function resourceActions(resource: string, singular: string, display: string) {
  const idProp = `${singular}Id`
  return [
    listAction(resource, `${display}s`),
    createAction({
      name: `get_${singular}`,
      displayName: `Get ${display}`,
      description: `Get one Dentally ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }) },
      async run(context) {
        return dentallyRequest(context.auth, `/${resource}/${encodeURIComponent(String((context.propsValue as Record<string, unknown>)[idProp]))}`)
      },
    }),
    createAction({
      name: `create_${singular}`,
      displayName: `Create ${display}`,
      description: `Create a Dentally ${display.toLowerCase()} using the documented request object.`,
      requireAuth: true,
      props: { body: Property.Json({ displayName: `${display} Body`, required: true }) },
      async run(context) {
        return dentallyRequest(context.auth, `/${resource}`, 'POST', parseJson((context.propsValue as { body: unknown }).body, `${display} Body`))
      },
    }),
    createAction({
      name: `update_${singular}`,
      displayName: `Update ${display}`,
      description: `Patch a Dentally ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }), body: Property.Json({ displayName: `${display} Update`, required: true }) },
      async run(context) {
        const props = context.propsValue as Record<string, unknown>
        return dentallyRequest(context.auth, `/${resource}/${encodeURIComponent(String(props[idProp]))}`, 'PATCH', parseJson(props.body, `${display} Update`))
      },
    }),
    createAction({
      name: `delete_${singular}`,
      displayName: `Delete ${display}`,
      description: `Delete or archive a Dentally ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }) },
      async run(context) {
        return dentallyRequest(context.auth, `/${resource}/${encodeURIComponent(String((context.propsValue as Record<string, unknown>)[idProp]))}`, 'DELETE')
      },
    }),
  ]
}

export const dentally = createPiece({
  displayName: 'Dentally',
  description: 'Dentally REST API for dental practice patients, appointments, accounts, payments, and webhooks.',
  auth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/dentally.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [
    ...resourceActions('patients', 'patient', 'Patient'),
    ...resourceActions('appointments', 'appointment', 'Appointment'),
    listAction('accounts', 'Accounts'),
    listAction('payments', 'Payments'),
    listAction('invoices', 'Invoices'),
    listAction('webhooks', 'Webhooks'),
  ],
  triggers: [],
})
