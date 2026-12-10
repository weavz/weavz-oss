import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

const auth = PieceAuth.OAuth2({
  displayName: 'Provet OAuth2',
  description: 'Provet OAuth2 authorization-code or client-credentials connection for one Provet instance.',
  required: true,
  props: {
    instanceUrl: Property.ShortText({
      displayName: 'Instance URL',
      description: 'Root Provet instance URL, for example https://provetcloud.com/54321 or https://us.provetcloud.com/54321.',
      required: true,
    }),
  },
  authUrl: '{instanceUrl}/oauth2/authorize/',
  tokenUrl: '{instanceUrl}/oauth2/token/',
  scope: ['restapi'],
})

function instanceUrl(authInput: unknown): string {
  const raw = authInput && typeof authInput === 'object' && 'props' in authInput
    ? (authInput as { props?: { instanceUrl?: string } }).props?.instanceUrl
    : undefined
  if (!raw) throw new Error('Provet instance URL is required.')
  const normalized = normalizePublicHttpsServiceUrl(raw, 'Provet instance URL')
  const url = new URL(normalized)
  if (url.hostname !== 'provetcloud.com' && !url.hostname.endsWith('.provetcloud.com')) throw new Error('Use an HTTPS Provet Cloud instance URL.')
  return normalized
}

function parseJson(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  throw new Error(`${label} must be a JSON object.`)
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value))
  const out = search.toString()
  return out ? `?${out}` : ''
}

async function request(authInput: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${instanceUrl(authInput)}/api/0.1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(authInput, 'Provet OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Provet API error (${response.status}): ${text || response.statusText}`)
  return data
}

function collectionActions(path: string, singular: string, display: string) {
  const idProp = `${singular}Id`
  return [
    createAction({
      name: `list_${singular}s`,
      displayName: `List ${display}s`,
      description: `List Provet ${display.toLowerCase()} records with changed-since or identity filters.`,
      requireAuth: true,
      props: {
        modifiedSince: Property.ShortText({ displayName: 'Modified Since', description: 'ISO timestamp for modified__gte.', required: false }),
        search: Property.ShortText({ displayName: 'Search', description: 'Name/email/phone partial where supported by the resource.', required: false }),
        page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
        pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      },
      async run(context) {
        const props = context.propsValue as Record<string, unknown>
        return request(context.auth, `${path}/${query({ modified__gte: props.modifiedSince, search: props.search, page: props.page, page_size: Math.min(100, Number(props.pageSize ?? 50)) })}`)
      },
    }),
    createAction({
      name: `get_${singular}`,
      displayName: `Get ${display}`,
      description: `Get one Provet ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }) },
      async run(context) {
        return request(context.auth, `${path}/${encodeURIComponent(String((context.propsValue as Record<string, unknown>)[idProp]))}/`)
      },
    }),
    createAction({
      name: `create_${singular}`,
      displayName: `Create ${display}`,
      description: `Create a Provet ${display.toLowerCase()} using the documented API body.`,
      requireAuth: true,
      props: { body: Property.Json({ displayName: `${display} Body`, required: true }) },
      async run(context) {
        return request(context.auth, `${path}/`, 'POST', parseJson((context.propsValue as { body: unknown }).body, `${display} Body`))
      },
    }),
    createAction({
      name: `update_${singular}`,
      displayName: `Update ${display}`,
      description: `Patch a Provet ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }), body: Property.Json({ displayName: `${display} Update`, required: true }) },
      async run(context) {
        const props = context.propsValue as Record<string, unknown>
        return request(context.auth, `${path}/${encodeURIComponent(String(props[idProp]))}/`, 'PATCH', parseJson(props.body, `${display} Update`))
      },
    }),
  ]
}

export const provetCloud = createPiece({
  displayName: 'Provet Cloud',
  description: 'Nordhealth Provet REST API for veterinary clients, patients, appointments, consultations, invoices, and webhooks.',
  auth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/provet-cloud.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [
    ...collectionActions('/client', 'client', 'Client'),
    ...collectionActions('/patient', 'patient', 'Patient'),
    ...collectionActions('/appointment', 'appointment', 'Appointment'),
    ...collectionActions('/consultation', 'consultation', 'Consultation'),
    ...collectionActions('/invoice', 'invoice', 'Invoice'),
  ],
  triggers: [],
})
