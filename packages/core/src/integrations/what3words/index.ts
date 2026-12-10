import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const WHAT3WORDS_BASE_URL = 'https://api.what3words.com/v3'

type QueryValue = string | number | boolean | undefined

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function appendQueryParams(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

function formatErrorBody(body: unknown): string {
  return typeof body === 'string' ? body : JSON.stringify(body)
}

async function what3wordsGet(apiKey: string, path: string, params: Record<string, QueryValue> = {}) {
  const url = new URL(`${WHAT3WORDS_BASE_URL}${path}`)
  url.searchParams.set('key', apiKey)
  appendQueryParams(url, params)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const body = text ? parseJson(text) : null

  if (!response.ok) {
    throw new Error(`what3words API error (${response.status}): ${formatErrorBody(body)}`)
  }

  return body
}

function validateCoordinate(lat: number, lng: number, label: string): string {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error(`${label} latitude must be between -90 and 90.`)
  }
  if (!Number.isFinite(lng)) {
    throw new Error(`${label} longitude must be a finite number.`)
  }
  return `${lat},${lng}`
}

function optionalCoordinate(lat: number | undefined, lng: number | undefined, label: string): string | undefined {
  if (lat === undefined && lng === undefined) return undefined
  if (lat === undefined || lng === undefined) {
    throw new Error(`${label} latitude and longitude must be provided together.`)
  }
  return validateCoordinate(lat, lng, label)
}

const formatDropdown = Property.StaticDropdown({
  displayName: 'Format',
  required: false,
  defaultValue: 'json',
  options: {
    options: [
      { label: 'JSON', value: 'json' },
      { label: 'GeoJSON', value: 'geojson' },
    ],
  },
})

const convertToCoordinatesAction = createAction({
  name: 'convert_to_coordinates',
  displayName: 'Convert To Coordinates',
  description: 'Convert a what3words 3 word address into WGS84 coordinates and square bounds.',
  requireAuth: true,
  props: {
    words: Property.ShortText({
      displayName: '3 Word Address',
      description: 'A 3 word address such as filled.count.soap, with or without the leading ///.',
      required: true,
    }),
    format: formatDropdown,
  },
  async run(context) {
    const props = context.propsValue as unknown as { words: string; format?: string }
    const words = props.words.trim()
    if (!words) throw new Error('3 Word Address is required.')

    return what3wordsGet(context.auth as unknown as string, '/convert-to-coordinates', {
      words,
      format: props.format || 'json',
    })
  },
})

const convertTo3waAction = createAction({
  name: 'convert_to_3wa',
  displayName: 'Convert To 3 Word Address',
  description: 'Convert WGS84 latitude and longitude into a what3words 3 word address.',
  requireAuth: true,
  props: {
    lat: Property.Number({
      displayName: 'Latitude',
      description: 'Latitude to convert.',
      required: true,
    }),
    lng: Property.Number({
      displayName: 'Longitude',
      description: 'Longitude to convert.',
      required: true,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional supported 2-letter language code. Defaults to en.',
      required: false,
      defaultValue: 'en',
    }),
    locale: Property.ShortText({
      displayName: 'Locale',
      description: 'Optional locale variant, such as mn_la, zh_tr, or oo_cy.',
      required: false,
    }),
    format: formatDropdown,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      lat: number
      lng: number
      language?: string
      locale?: string
      format?: string
    }

    return what3wordsGet(context.auth as unknown as string, '/convert-to-3wa', {
      coordinates: validateCoordinate(props.lat, props.lng, 'Coordinates'),
      language: props.language || 'en',
      locale: props.locale,
      format: props.format || 'json',
    })
  },
})

const autosuggestAction = createAction({
  name: 'autosuggest',
  displayName: 'AutoSuggest',
  description: 'Suggest valid 3 word addresses from partial or slightly incorrect input, with optional focus and clipping.',
  requireAuth: true,
  props: {
    input: Property.ShortText({
      displayName: 'Input',
      description: 'Full or partial 3 word address. Partial input must include the first two words and at least one character of the third.',
      required: true,
    }),
    focusLat: Property.Number({
      displayName: 'Focus Latitude',
      description: 'Optional latitude used with Focus Longitude to rank suggestions near a user or place.',
      required: false,
    }),
    focusLng: Property.Number({
      displayName: 'Focus Longitude',
      description: 'Optional longitude used with Focus Latitude to rank suggestions near a user or place.',
      required: false,
    }),
    clipToCountry: Property.ShortText({
      displayName: 'Clip To Country',
      description: 'Optional comma-separated ISO 3166-1 alpha-2 country codes, such as GB,BE.',
      required: false,
    }),
    clipToBoundingBox: Property.ShortText({
      displayName: 'Clip To Bounding Box',
      description: 'Optional south_lat,west_lng,north_lat,east_lng bounding box.',
      required: false,
    }),
    clipToCircle: Property.ShortText({
      displayName: 'Clip To Circle',
      description: 'Optional lat,lng,kilometres circle used to restrict results.',
      required: false,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional fallback 2-letter language code. Required for voice input modes.',
      required: false,
    }),
    locale: Property.ShortText({
      displayName: 'Locale',
      description: 'Optional locale variant, such as mn_la, zh_tr, or oo_cy.',
      required: false,
    }),
    inputType: Property.StaticDropdown({
      displayName: 'Input Type',
      required: false,
      defaultValue: 'text',
      options: {
        options: [
          { label: 'Text', value: 'text' },
          { label: 'Generic Voice', value: 'generic-voice' },
        ],
      },
    }),
    preferLand: Property.Checkbox({
      displayName: 'Prefer Land',
      description: 'Prefer land-based suggestions. Enabled by default in what3words.',
      required: false,
      defaultValue: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      input: string
      focusLat?: number
      focusLng?: number
      clipToCountry?: string
      clipToBoundingBox?: string
      clipToCircle?: string
      language?: string
      locale?: string
      inputType?: string
      preferLand?: boolean
    }
    const input = props.input.trim()
    if (!input) throw new Error('Input is required.')
    if (props.inputType === 'generic-voice' && !props.language?.trim()) {
      throw new Error('Language is required when Input Type is Generic Voice.')
    }

    return what3wordsGet(context.auth as unknown as string, '/autosuggest', {
      input,
      focus: optionalCoordinate(props.focusLat, props.focusLng, 'Focus'),
      'clip-to-country': props.clipToCountry,
      'clip-to-bounding-box': props.clipToBoundingBox,
      'clip-to-circle': props.clipToCircle,
      language: props.language,
      locale: props.locale,
      'input-type': props.inputType || 'text',
      'prefer-land': props.preferLand === false ? false : undefined,
    })
  },
})

const getAvailableLanguagesAction = createAction({
  name: 'get_available_languages',
  displayName: 'Get Available Languages',
  description: 'Retrieve all what3words address languages with their codes, English names, and native names.',
  requireAuth: true,
  props: {},
  async run(context) {
    return what3wordsGet(context.auth as unknown as string, '/available-languages')
  },
})

const getGridSectionAction = createAction({
  name: 'get_grid_section',
  displayName: 'Get Grid Section',
  description: 'Return what3words 3m x 3m grid lines for a bounding box no larger than 4 km corner to corner.',
  requireAuth: true,
  props: {
    southLat: Property.Number({ displayName: 'South Latitude', required: true }),
    westLng: Property.Number({ displayName: 'West Longitude', required: true }),
    northLat: Property.Number({ displayName: 'North Latitude', required: true }),
    eastLng: Property.Number({ displayName: 'East Longitude', required: true }),
    format: formatDropdown,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      southLat: number
      westLng: number
      northLat: number
      eastLng: number
      format?: string
    }
    validateCoordinate(props.southLat, props.westLng, 'Southwest')
    validateCoordinate(props.northLat, props.eastLng, 'Northeast')
    if (props.southLat > props.northLat) {
      throw new Error('South Latitude must be less than or equal to North Latitude.')
    }

    return what3wordsGet(context.auth as unknown as string, '/grid-section', {
      'bounding-box': `${props.southLat},${props.westLng},${props.northLat},${props.eastLng}`,
      format: props.format || 'json',
    })
  },
})

export const what3words = createPiece({
  displayName: 'what3words',
  description: 'Convert between 3 word addresses and coordinates, suggest addresses, and inspect what3words grid metadata.',
  logoUrl: 'https://weavz.io/integrations/what3words.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your what3words API key from the what3words developer account.',
    required: true,
  }),
  actions: [
    convertToCoordinatesAction,
    convertTo3waAction,
    autosuggestAction,
    getAvailableLanguagesAction,
    getGridSectionAction,
  ],
  triggers: [],
})
