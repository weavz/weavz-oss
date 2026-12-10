import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const TOMTOM_BASE_URL = 'https://api.tomtom.com'

type QueryValue = string | number | boolean | undefined

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function formatErrorBody(body: unknown): string {
  return typeof body === 'string' ? body : JSON.stringify(body)
}

function appendQueryParams(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function tomtomGet(apiKey: string, path: string, params: Record<string, QueryValue> = {}) {
  const url = new URL(path, TOMTOM_BASE_URL)
  url.searchParams.set('key', apiKey)
  appendQueryParams(url, params)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const body = text ? parseJson(text) : null

  if (!response.ok) {
    throw new Error(`TomTom API error (${response.status}): ${formatErrorBody(body)}`)
  }

  return body
}

function validateCoordinate(lat: number, lon: number, label: string): string {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error(`${label} latitude must be between -90 and 90.`)
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`${label} longitude must be between -180 and 180.`)
  }
  return `${lat},${lon}`
}

function cappedLimit(value: number | undefined, defaultValue: number, maxValue: number): number {
  return Math.min(Math.max(Math.trunc(value ?? defaultValue), 1), maxValue)
}

function optionalInteger(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const numberValue = Number(value)
  if (!Number.isInteger(numberValue) || numberValue < min || numberValue > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`)
  }
  return numberValue
}

function optionalCoordinateBias(lat: number | undefined, lon: number | undefined): { lat?: number; lon?: number } {
  if (lat === undefined && lon === undefined) return {}
  if (lat === undefined || lon === undefined) {
    throw new Error('Latitude and longitude must be provided together.')
  }
  validateCoordinate(lat, lon, 'Bias')
  return { lat, lon }
}

function parseWaypoints(waypoints?: string): string[] {
  if (!waypoints?.trim()) return []

  return waypoints.split(';').map((raw, index) => {
    const [latRaw, lonRaw, extra] = raw.split(',').map(part => part.trim())
    if (!latRaw || !lonRaw || extra !== undefined) {
      throw new Error(`Waypoint ${index + 1} must be formatted as "latitude,longitude".`)
    }
    return validateCoordinate(Number(latRaw), Number(lonRaw), `Waypoint ${index + 1}`)
  })
}

const geocodeAddressAction = createAction({
  name: 'geocode_address',
  displayName: 'Geocode Address',
  description: 'Convert an address or place description into TomTom coordinates and address candidates.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Address or Query',
      description: 'Address, intersection, street, postal code, city, or geography to geocode.',
      required: true,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum results to return. TomTom supports up to 100.',
      required: false,
      defaultValue: 5,
    }),
    countrySet: Property.ShortText({
      displayName: 'Country Set',
      description: 'Optional comma-separated ISO 3166-1 alpha-2 or alpha-3 country codes, such as US,CA or USA,CAN.',
      required: false,
    }),
    lat: Property.Number({
      displayName: 'Bias Latitude',
      description: 'Optional latitude used with Bias Longitude to rank nearby results.',
      required: false,
    }),
    lon: Property.Number({
      displayName: 'Bias Longitude',
      description: 'Optional longitude used with Bias Latitude to rank nearby results.',
      required: false,
    }),
    radius: Property.Number({
      displayName: 'Radius In Meters',
      description: 'Optional radius around the bias coordinates.',
      required: false,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional TomTom-supported IETF language tag, such as en-US or fr-FR.',
      required: false,
    }),
    typeahead: Property.Checkbox({
      displayName: 'Typeahead',
      description: 'Interpret the query as partial predictive input.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      limit?: number
      countrySet?: string
      lat?: number
      lon?: number
      radius?: number
      language?: string
      typeahead?: boolean
    }
    const query = props.query.trim()
    if (!query) throw new Error('Address or Query is required.')

    return tomtomGet(
      context.auth as unknown as string,
      `/search/2/geocode/${encodeURIComponent(query)}.json`,
      {
        limit: cappedLimit(props.limit, 5, 100),
        countrySet: props.countrySet,
        ...optionalCoordinateBias(props.lat, props.lon),
        radius: props.radius,
        language: props.language,
        typeahead: props.typeahead === true ? true : undefined,
      },
    )
  },
})

const reverseGeocodeAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Convert TomTom coordinates into the nearest human-readable address, street, or geography.',
  requireAuth: true,
  props: {
    lat: Property.Number({
      displayName: 'Latitude',
      description: 'Latitude of the position to reverse geocode.',
      required: true,
    }),
    lon: Property.Number({
      displayName: 'Longitude',
      description: 'Longitude of the position to reverse geocode.',
      required: true,
    }),
    radius: Property.Number({
      displayName: 'Radius In Meters',
      description: 'Optional search radius around the position.',
      required: false,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional TomTom-supported IETF language tag, such as en-US or fr-FR.',
      required: false,
    }),
    returnSpeedLimit: Property.Checkbox({
      displayName: 'Return Speed Limit',
      description: 'Include speed limit information when available.',
      required: false,
      defaultValue: false,
    }),
    returnRoadClass: Property.Checkbox({
      displayName: 'Return Road Class',
      description: 'Include road class information when available.',
      required: false,
      defaultValue: false,
    }),
    returnMatchType: Property.Checkbox({
      displayName: 'Return Match Type',
      description: 'Include the match type in the response.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      lat: number
      lon: number
      radius?: number
      language?: string
      returnSpeedLimit?: boolean
      returnRoadClass?: boolean
      returnMatchType?: boolean
    }
    const position = validateCoordinate(props.lat, props.lon, 'Position')

    return tomtomGet(
      context.auth as unknown as string,
      `/search/2/reverseGeocode/${position}.json`,
      {
        radius: props.radius,
        language: props.language,
        returnSpeedLimit: props.returnSpeedLimit === true ? true : undefined,
        returnRoadClass: props.returnRoadClass === true ? true : undefined,
        returnMatchType: props.returnMatchType === true ? true : undefined,
      },
    )
  },
})

const searchPlacesAction = createAction({
  name: 'search_places',
  displayName: 'Search Places',
  description: 'Run TomTom fuzzy search across addresses, POIs, streets, cross streets, and geographies.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Search Query',
      description: 'Free-form search text, such as a business name, address, or landmark.',
      required: true,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum results to return. TomTom supports up to 100.',
      required: false,
      defaultValue: 10,
    }),
    countrySet: Property.ShortText({
      displayName: 'Country Set',
      description: 'Optional comma-separated ISO 3166-1 alpha-2 or alpha-3 country codes.',
      required: false,
    }),
    lat: Property.Number({
      displayName: 'Bias Latitude',
      description: 'Optional latitude used with Bias Longitude to rank nearby results.',
      required: false,
    }),
    lon: Property.Number({
      displayName: 'Bias Longitude',
      description: 'Optional longitude used with Bias Latitude to rank nearby results.',
      required: false,
    }),
    radius: Property.Number({
      displayName: 'Radius In Meters',
      description: 'Optional radius around the bias coordinates.',
      required: false,
    }),
    categorySet: Property.ShortText({
      displayName: 'Category Set',
      description: 'Optional comma-separated TomTom POI category IDs to restrict results.',
      required: false,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional TomTom-supported IETF language tag.',
      required: false,
    }),
    typeahead: Property.Checkbox({
      displayName: 'Typeahead',
      description: 'Interpret the query as partial predictive input.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      limit?: number
      countrySet?: string
      lat?: number
      lon?: number
      radius?: number
      categorySet?: string
      language?: string
      typeahead?: boolean
    }
    const query = props.query.trim()
    if (!query) throw new Error('Search Query is required.')

    return tomtomGet(
      context.auth as unknown as string,
      `/search/2/search/${encodeURIComponent(query)}.json`,
      {
        limit: cappedLimit(props.limit, 10, 100),
        countrySet: props.countrySet,
        ...optionalCoordinateBias(props.lat, props.lon),
        radius: props.radius,
        categorySet: props.categorySet,
        language: props.language,
        typeahead: props.typeahead === true ? true : undefined,
      },
    )
  },
})

const searchPoisAction = createAction({
  name: 'search_pois',
  displayName: 'Search POIs',
  description: 'Search TomTom points of interest by text, location, category, brand, EV connector, or fuel filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'POI Query',
      description: 'Point-of-interest search text, such as coffee, airport, or Eiffel.',
      required: true,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum results to return. TomTom supports up to 100.',
      required: false,
      defaultValue: 10,
    }),
    countrySet: Property.ShortText({
      displayName: 'Country Set',
      description: 'Optional comma-separated ISO 3166-1 alpha-2 or alpha-3 country codes.',
      required: false,
    }),
    lat: Property.Number({
      displayName: 'Latitude',
      description: 'Optional latitude used with Longitude to search nearby.',
      required: false,
    }),
    lon: Property.Number({
      displayName: 'Longitude',
      description: 'Optional longitude used with Latitude to search nearby.',
      required: false,
    }),
    radius: Property.Number({
      displayName: 'Radius In Meters',
      description: 'Optional radius around the latitude and longitude.',
      required: false,
    }),
    categorySet: Property.ShortText({
      displayName: 'Category Set',
      description: 'Optional comma-separated TomTom POI category IDs.',
      required: false,
    }),
    brandSet: Property.ShortText({
      displayName: 'Brand Set',
      description: 'Optional comma-separated brand names to restrict POIs.',
      required: false,
    }),
    connectorSet: Property.ShortText({
      displayName: 'Connector Set',
      description: 'Optional comma-separated EV connector types for EV station searches.',
      required: false,
    }),
    fuelSet: Property.ShortText({
      displayName: 'Fuel Set',
      description: 'Optional comma-separated fuel types for fuel station searches.',
      required: false,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional TomTom-supported IETF language tag.',
      required: false,
    }),
    openingHours: Property.StaticDropdown({
      displayName: 'Opening Hours',
      description: 'Include opening hours when supported.',
      required: false,
      options: {
        options: [
          { label: 'Next Seven Days', value: 'nextSevenDays' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      limit?: number
      countrySet?: string
      lat?: number
      lon?: number
      radius?: number
      categorySet?: string
      brandSet?: string
      connectorSet?: string
      fuelSet?: string
      language?: string
      openingHours?: string
    }
    const query = props.query.trim()
    if (!query) throw new Error('POI Query is required.')

    return tomtomGet(
      context.auth as unknown as string,
      `/search/2/poiSearch/${encodeURIComponent(query)}.json`,
      {
        limit: cappedLimit(props.limit, 10, 100),
        countrySet: props.countrySet,
        ...optionalCoordinateBias(props.lat, props.lon),
        radius: props.radius,
        categorySet: props.categorySet,
        brandSet: props.brandSet,
        connectorSet: props.connectorSet,
        fuelSet: props.fuelSet,
        language: props.language,
        openingHours: props.openingHours,
      },
    )
  },
})

const calculateRouteAction = createAction({
  name: 'calculate_route',
  displayName: 'Calculate Route',
  description: 'Calculate a TomTom route between coordinates with optional waypoints, traffic, and travel-mode settings.',
  requireAuth: true,
  props: {
    originLat: Property.Number({ displayName: 'Origin Latitude', required: true }),
    originLon: Property.Number({ displayName: 'Origin Longitude', required: true }),
    destinationLat: Property.Number({ displayName: 'Destination Latitude', required: true }),
    destinationLon: Property.Number({ displayName: 'Destination Longitude', required: true }),
    waypoints: Property.LongText({
      displayName: 'Waypoints',
      description: 'Optional semicolon-separated coordinates between origin and destination, formatted as "lat,lon;lat,lon".',
      required: false,
    }),
    travelMode: Property.StaticDropdown({
      displayName: 'Travel Mode',
      required: false,
      defaultValue: 'car',
      options: {
        options: [
          { label: 'Car', value: 'car' },
          { label: 'Truck', value: 'truck' },
          { label: 'Taxi', value: 'taxi' },
          { label: 'Bus', value: 'bus' },
          { label: 'Van', value: 'van' },
          { label: 'Motorcycle', value: 'motorcycle' },
          { label: 'Bicycle', value: 'bicycle' },
          { label: 'Pedestrian', value: 'pedestrian' },
        ],
      },
    }),
    routeType: Property.StaticDropdown({
      displayName: 'Route Type',
      required: false,
      defaultValue: 'fastest',
      options: {
        options: [
          { label: 'Fastest', value: 'fastest' },
          { label: 'Shortest', value: 'shortest' },
          { label: 'Eco', value: 'eco' },
          { label: 'Thrilling', value: 'thrilling' },
        ],
      },
    }),
    routeRepresentation: Property.StaticDropdown({
      displayName: 'Route Representation',
      description: 'Use Summary Only for compact agent responses, or Polyline when geometry is needed.',
      required: false,
      defaultValue: 'summaryOnly',
      options: {
        options: [
          { label: 'Summary Only', value: 'summaryOnly' },
          { label: 'Polyline', value: 'polyline' },
        ],
      },
    }),
    traffic: Property.Checkbox({
      displayName: 'Use Traffic',
      description: 'Include current traffic when calculating the route.',
      required: false,
      defaultValue: true,
    }),
    departAt: Property.ShortText({
      displayName: 'Depart At',
      description: 'Optional departure time, such as now or an ISO 8601 timestamp. Do not combine with Arrive At.',
      required: false,
    }),
    arriveAt: Property.ShortText({
      displayName: 'Arrive At',
      description: 'Optional arrival time as an ISO 8601 timestamp. Do not combine with Depart At.',
      required: false,
    }),
    avoid: Property.ShortText({
      displayName: 'Avoid',
      description: 'Optional comma-separated avoid values, such as tollRoads, motorways, ferries, or unpavedRoads.',
      required: false,
    }),
    instructionsType: Property.StaticDropdown({
      displayName: 'Instructions Type',
      description: 'Optionally include route guidance instructions.',
      required: false,
      options: {
        options: [
          { label: 'Text', value: 'text' },
          { label: 'Tagged', value: 'tagged' },
          { label: 'Coded', value: 'coded' },
        ],
      },
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional language for route instructions.',
      required: false,
    }),
    maxAlternatives: Property.Number({
      displayName: 'Max Alternatives',
      description: 'Optional number of alternative routes to request.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      originLat: number
      originLon: number
      destinationLat: number
      destinationLon: number
      waypoints?: string
      travelMode?: string
      routeType?: string
      routeRepresentation?: string
      traffic?: boolean
      departAt?: string
      arriveAt?: string
      avoid?: string
      instructionsType?: string
      language?: string
      maxAlternatives?: number
    }
    if (props.departAt && props.arriveAt) {
      throw new Error('Depart At and Arrive At cannot both be provided.')
    }

    const routeLocations = [
      validateCoordinate(props.originLat, props.originLon, 'Origin'),
      ...parseWaypoints(props.waypoints),
      validateCoordinate(props.destinationLat, props.destinationLon, 'Destination'),
    ].join(':')

    return tomtomGet(
      context.auth as unknown as string,
      `/routing/1/calculateRoute/${routeLocations}/json`,
      {
        travelMode: props.travelMode || 'car',
        routeType: props.routeType || 'fastest',
        routeRepresentation: props.routeRepresentation || 'summaryOnly',
        traffic: props.traffic !== false,
        departAt: props.departAt,
        arriveAt: props.arriveAt,
        avoid: props.avoid,
        instructionsType: props.instructionsType,
        language: props.language,
        maxAlternatives: optionalInteger(props.maxAlternatives, 'Max Alternatives', 0, 5),
      },
    )
  },
})

const getTrafficFlowAction = createAction({
  name: 'get_traffic_flow',
  displayName: 'Get Traffic Flow',
  description: 'Get current TomTom traffic flow speed and travel-time data for the road segment nearest a coordinate.',
  requireAuth: true,
  props: {
    lat: Property.Number({ displayName: 'Latitude', required: true }),
    lon: Property.Number({ displayName: 'Longitude', required: true }),
    style: Property.StaticDropdown({
      displayName: 'Style',
      required: false,
      defaultValue: 'relative0',
      options: {
        options: [
          { label: 'Absolute', value: 'absolute' },
          { label: 'Relative', value: 'relative' },
          { label: 'Relative 0', value: 'relative0' },
          { label: 'Relative 0 Dark', value: 'relative0-dark' },
          { label: 'Relative Delay', value: 'relative-delay' },
          { label: 'Reduced Sensitivity', value: 'reduced-sensitivity' },
        ],
      },
    }),
    zoom: Property.Number({
      displayName: 'Zoom',
      description: 'Traffic zoom level from 0 to 22.',
      required: false,
      defaultValue: 10,
    }),
    unit: Property.StaticDropdown({
      displayName: 'Speed Unit',
      required: false,
      defaultValue: 'kmph',
      options: {
        options: [
          { label: 'Kilometers per hour', value: 'kmph' },
          { label: 'Miles per hour', value: 'mph' },
        ],
      },
    }),
    openLr: Property.Checkbox({
      displayName: 'Include OpenLR',
      description: 'Include OpenLR code in the response.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      lat: number
      lon: number
      style?: string
      zoom?: number
      unit?: string
      openLr?: boolean
    }
    const point = validateCoordinate(props.lat, props.lon, 'Point')
    const zoom = Math.min(Math.max(Math.trunc(props.zoom ?? 10), 0), 22)

    return tomtomGet(
      context.auth as unknown as string,
      `/traffic/services/4/flowSegmentData/${encodeURIComponent(props.style || 'relative0')}/${zoom}/json`,
      {
        point,
        unit: props.unit || 'kmph',
        openLr: props.openLr === true ? true : undefined,
      },
    )
  },
})

const INCIDENT_FIELDS_DEFAULT = '{ incidents { type, geometry{ type,coordinates }, properties{ iconCategory } } }'
const INCIDENT_FIELDS_DETAILS = '{ incidents{ type, geometry{ type, coordinates }, properties{ id, iconCategory, magnitudeOfDelay, events{ description, code, iconCategory }, startTime, endTime, from, to, length, delay, roadNumbers, timeValidity, probabilityOfOccurrence, numberOfReports, lastReportTime } } }'

const getTrafficIncidentsAction = createAction({
  name: 'get_traffic_incidents',
  displayName: 'Get Traffic Incidents',
  description: 'Get current TomTom traffic incidents inside a longitude/latitude bounding box.',
  requireAuth: true,
  props: {
    minLon: Property.Number({ displayName: 'Minimum Longitude', required: true }),
    minLat: Property.Number({ displayName: 'Minimum Latitude', required: true }),
    maxLon: Property.Number({ displayName: 'Maximum Longitude', required: true }),
    maxLat: Property.Number({ displayName: 'Maximum Latitude', required: true }),
    includeDetails: Property.Checkbox({
      displayName: 'Include Details',
      description: 'Return incident IDs, delay, road names, timing, and event descriptions when available.',
      required: false,
      defaultValue: true,
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'Optional language code for incident descriptions. Defaults to en-GB in TomTom.',
      required: false,
    }),
    timeValidityFilter: Property.StaticDropdown({
      displayName: 'Time Validity Filter',
      required: false,
      defaultValue: 'present',
      options: {
        options: [
          { label: 'Present', value: 'present' },
          { label: 'Future', value: 'future' },
        ],
      },
    }),
    categoryFilter: Property.ShortText({
      displayName: 'Category Filter',
      description: 'Optional comma-separated incident category filter values.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      minLon: number
      minLat: number
      maxLon: number
      maxLat: number
      includeDetails?: boolean
      language?: string
      timeValidityFilter?: string
      categoryFilter?: string
    }
    validateCoordinate(props.minLat, props.minLon, 'Minimum corner')
    validateCoordinate(props.maxLat, props.maxLon, 'Maximum corner')
    if (props.minLon >= props.maxLon || props.minLat >= props.maxLat) {
      throw new Error('Bounding box must use increasing longitude and latitude values.')
    }

    return tomtomGet(
      context.auth as unknown as string,
      '/traffic/services/5/incidentDetails',
      {
        bbox: `${props.minLon},${props.minLat},${props.maxLon},${props.maxLat}`,
        fields: props.includeDetails === false ? INCIDENT_FIELDS_DEFAULT : INCIDENT_FIELDS_DETAILS,
        language: props.language,
        timeValidityFilter: props.timeValidityFilter || 'present',
        categoryFilter: props.categoryFilter,
      },
    )
  },
})

export const tomtom = createPiece({
  displayName: 'TomTom',
  description: 'Location, search, routing, geocoding, and traffic APIs from TomTom.',
  logoUrl: 'https://weavz.io/integrations/tomtom.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your TomTom API key from the TomTom Developer Portal.',
    required: true,
  }),
  actions: [
    geocodeAddressAction,
    reverseGeocodeAction,
    searchPlacesAction,
    searchPoisAction,
    calculateRouteAction,
    getTrafficFlowAction,
    getTrafficIncidentsAction,
  ],
  triggers: [],
})
