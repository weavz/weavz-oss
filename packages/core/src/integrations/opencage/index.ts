import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const OPENCAGE_API_URL = 'https://api.opencagedata.com/geocode/v1/json'

type QueryValue = string | number | boolean | undefined | null

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth
  if (auth && typeof auth === 'object') {
    const value = auth as { secret_text?: unknown; apiKey?: unknown }
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey
  }
  throw new Error('OpenCage API key is required')
}

function appendQueryParams(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function opencageRequest(apiKey: string, params: Record<string, QueryValue>): Promise<unknown> {
  const url = new URL(OPENCAGE_API_URL)
  appendQueryParams(url, params)
  url.searchParams.set('key', apiKey)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const body = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`OpenCage API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

function optionalInteger(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const numberValue = Number(value)
  if (!Number.isInteger(numberValue) || numberValue < min || numberValue > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`)
  }
  return numberValue
}

function assertLatitudeLongitude(latitude: number, longitude: number): void {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('Latitude must be between -90 and 90')
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('Longitude must be between -180 and 180')
  }
}

function privacyFlag(enabled: boolean | undefined): 1 | undefined {
  return enabled === false ? undefined : 1
}

const countrycodeProp = Property.ShortText({ displayName: 'Country Code', description: 'Optional ISO 3166-1 alpha-2 country code filter, for example us,gb.', required: false })

const commonProps = {
  language: Property.ShortText({ displayName: 'Language', description: 'IETF language code such as en, es, de, pt-BR, or native.', required: false }),
  noAnnotations: Property.Checkbox({ displayName: 'Omit Annotations', description: 'Remove timezone, currency, what3words, and other annotation details from results.', required: false, defaultValue: false }),
  noRecord: Property.Checkbox({ displayName: 'No Record', description: 'Ask OpenCage not to log the query contents.', required: false, defaultValue: true }),
}

const forwardGeocodeAction = createAction({
  name: 'forward_geocode',
  displayName: 'Forward Geocode',
  description: 'Convert an address or place name into coordinates and structured OpenCage geocoding results',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Address, place, postal code, or location text to geocode.', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results to return (1-100).', required: false, defaultValue: 10 }),
    bounds: Property.ShortText({ displayName: 'Bounds', description: 'Optional bounding box as minLon,minLat,maxLon,maxLat.', required: false }),
    proximity: Property.ShortText({ displayName: 'Proximity', description: 'Bias results toward latitude,longitude.', required: false }),
    noDedupe: Property.Checkbox({ displayName: 'No Dedupe', description: 'Return duplicate results when OpenCage has them.', required: false, defaultValue: false }),
    countrycode: countrycodeProp,
    ...commonProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      limit?: number
      bounds?: string
      proximity?: string
      noDedupe?: boolean
      countrycode?: string
      language?: string
      noAnnotations?: boolean
      noRecord?: boolean
    }
    return opencageRequest(getApiKey(context.auth), {
      q: props.query,
      limit: optionalInteger(props.limit, 'Limit', 1, 100),
      bounds: props.bounds,
      proximity: props.proximity,
      no_dedupe: props.noDedupe === true ? 1 : undefined,
      countrycode: props.countrycode,
      language: props.language,
      no_annotations: props.noAnnotations === true ? 1 : undefined,
      no_record: privacyFlag(props.noRecord),
    })
  },
})

const reverseGeocodeAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Convert latitude and longitude into the nearest address and OpenCage annotations',
  requireAuth: true,
  props: {
    latitude: Property.Number({ displayName: 'Latitude', description: 'Latitude between -90 and 90.', required: true }),
    longitude: Property.Number({ displayName: 'Longitude', description: 'Longitude between -180 and 180.', required: true }),
    roadinfo: Property.Checkbox({ displayName: 'Road Info', description: 'Attempt to match the nearest road and include roadinfo annotations.', required: false, defaultValue: false }),
    ...commonProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      latitude: number
      longitude: number
      roadinfo?: boolean
      language?: string
      noAnnotations?: boolean
      noRecord?: boolean
    }
    const latitude = Number(props.latitude)
    const longitude = Number(props.longitude)
    assertLatitudeLongitude(latitude, longitude)
    return opencageRequest(getApiKey(context.auth), {
      q: `${latitude},${longitude}`,
      roadinfo: props.roadinfo === true ? 1 : undefined,
      language: props.language,
      no_annotations: props.noAnnotations === true ? 1 : undefined,
      no_record: privacyFlag(props.noRecord),
    })
  },
})

export const opencage = createPiece({
  displayName: 'OpenCage Geocoding',
  description: 'Forward and reverse geocoding with structured addresses, coordinates, and location annotations',
  logoUrl: 'https://weavz.io/integrations/opencage.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your OpenCage API key from the OpenCage dashboard.',
    required: true,
  }),
  actions: [forwardGeocodeAction, reverseGeocodeAction],
  triggers: [],
})
