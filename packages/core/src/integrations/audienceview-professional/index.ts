import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AudienceViewAuth = {
  clientIdentifier?: string
  clientId?: string
  username?: string
  password?: string
}

const BASE_URL = 'https://api.ovationtix.com/public'

async function audienceViewRequest(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`AudienceView Professional API error (${response.status}): ${JSON.stringify(data)}`)
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: unknown }).error) {
    throw new Error(`AudienceView Professional API error: ${JSON.stringify(data)}`)
  }
  return data
}

async function scanningToken(auth: AudienceViewAuth) {
  if (!auth.username || !auth.password) throw new Error('AudienceView scanning actions require username and password in the connection.')
  const response = await audienceViewRequest('/scanning/authenticate', 'POST', { username: auth.username, password: auth.password })
  const token = (response as { accessToken?: string }).accessToken
  if (!token) throw new Error(`AudienceView Professional did not return an access token: ${JSON.stringify(response)}`)
  return token
}

function clientIdentifier(auth: AudienceViewAuth): string {
  const value = auth.clientIdentifier ?? auth.clientId
  if (!value) throw new Error('AudienceView Professional client identifier is required.')
  return String(value)
}

const listCalendar = createAction({
  name: 'list_calendar',
  displayName: 'List Calendar',
  description: 'List future AudienceView Professional calendar events for the connected client.',
  requireAuth: true,
  props: {
    productionId: Property.ShortText({ displayName: 'Production ID', required: false }),
    departmentId: Property.ShortText({ displayName: 'Department ID', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    const clientId = clientIdentifier(auth)
    const suffix = context.propsValue.productionId
      ? `/production(${encodeURIComponent(String(context.propsValue.productionId))})`
      : context.propsValue.departmentId
        ? `/department(${encodeURIComponent(String(context.propsValue.departmentId))})`
        : ''
    return audienceViewRequest(`/calendar/client(${encodeURIComponent(clientId)})${suffix}`, 'GET', undefined, { clientId })
  },
})

const authenticateScanner = createAction({
  name: 'authenticate_scanner',
  displayName: 'Authenticate Scanner',
  description: 'Authenticate an AudienceView Professional scanning user and return the access token response.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    return audienceViewRequest('/scanning/authenticate', 'POST', { username: auth.username, password: auth.password })
  },
})

const getScanningFilters = createAction({
  name: 'get_scanning_filters',
  displayName: 'Get Scanning Filters',
  description: 'Get AudienceView Professional client, production, and performance filters available to a scanning user.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    const token = await scanningToken(auth)
    return audienceViewRequest('/scanning/filters', 'GET', undefined, { accessToken: token })
  },
})

const validateTicketBarcode = createAction({
  name: 'validate_ticket_barcode',
  displayName: 'Validate Ticket Barcode',
  description: 'Validate an AudienceView Professional ticket barcode against optional production/performance filters.',
  requireAuth: true,
  props: {
    barcodeString: Property.ShortText({ displayName: 'Barcode', required: true }),
    productionId: Property.Number({ displayName: 'Production ID', required: false }),
    performanceId: Property.Number({ displayName: 'Performance ID', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    const token = await scanningToken(auth)
    const clientId = clientIdentifier(auth)
    const { barcodeString, productionId, performanceId } = context.propsValue as { barcodeString: string; productionId?: number; performanceId?: number }
    return audienceViewRequest('/scanning/validate', 'POST', {
      barcodeString,
      clientId: Number(clientId),
      ...(productionId !== undefined ? { productionId } : {}),
      ...(performanceId !== undefined ? { performanceId } : {}),
    }, { accessToken: token })
  },
})

const cacheValidTickets = createAction({
  name: 'cache_valid_tickets',
  displayName: 'Cache Valid Tickets',
  description: 'Fetch valid AudienceView Professional tickets for offline scanning cache.',
  requireAuth: true,
  props: {
    productionId: Property.Number({ displayName: 'Production ID', required: false }),
    performanceId: Property.Number({ displayName: 'Performance ID', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    const token = await scanningToken(auth)
    const clientId = clientIdentifier(auth)
    const { productionId, performanceId } = context.propsValue as { productionId?: number; performanceId?: number }
    const query = new URLSearchParams()
    query.set('clientId', clientId)
    if (productionId !== undefined) query.set('productionId', String(productionId))
    if (performanceId !== undefined) query.set('performanceId', String(performanceId))
    return audienceViewRequest(`/scanning/cache?${query.toString()}`, 'GET', undefined, { accessToken: token })
  },
})

const syncCachedScans = createAction({
  name: 'sync_cached_scans',
  displayName: 'Sync Cached Scans',
  description: 'Sync locally cached AudienceView Professional scan results.',
  requireAuth: true,
  props: {
    scans: Property.Json({ displayName: 'Scans Payload', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AudienceViewAuth
    const token = await scanningToken(auth)
    const { scans } = context.propsValue as { scans: unknown }
    return audienceViewRequest('/scanning/sync', 'POST', scans, { accessToken: token })
  },
})

export const audienceviewProfessional = createPiece({
  displayName: 'AudienceView Professional',
  description: 'Access AudienceView Professional public event calendars and ticket scanning workflows.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      clientIdentifier: Property.ShortText({ displayName: 'Client Identifier', description: 'AudienceView Professional account/client identifier used by the public and scanning APIs.', required: true }),
      username: Property.ShortText({ displayName: 'Scanner Username', required: false }),
      password: PieceAuth.SecretText({ displayName: 'Scanner Password', required: false }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://audienceview.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listCalendar, authenticateScanner, getScanningFilters, validateTicketBarcode, cacheValidTickets, syncCachedScans],
  triggers: [],
})
