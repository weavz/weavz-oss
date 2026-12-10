import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { appendQuery, baselineState, changedItems, JsonObject, requestJson } from '../niche-regional-ops-common'

const BASE_URL = 'https://opensky-network.org/api'

const openskyAuth = PieceAuth.OAuth2({
  displayName: 'OpenSky OAuth2 Client Credentials',
  description: 'Use an OpenSky OAuth2 client-credentials app configured in Weavz custom OAuth apps.',
  required: true,
  authUrl: 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/auth',
  tokenUrl: 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
  scope: [],
})
;(openskyAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(openskyAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

async function openskyRequest(auth: unknown, path: string, query?: JsonObject) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  return requestJson('OpenSky Network', url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'OpenSky access token')}`,
      Accept: 'application/json',
    },
  })
}

function icaoList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map(String).map(item => item.trim().toLowerCase()).filter(Boolean)
}

function stateVectorRecords(value: unknown): JsonObject[] {
  const container = value && typeof value === 'object' && !Array.isArray(value) ? value as { states?: unknown } : {}
  if (!Array.isArray(container.states)) return []
  return container.states
    .filter(Array.isArray)
    .map(row => ({
      icao24: row[0],
      callsign: row[1],
      origin_country: row[2],
      time_position: row[3],
      last_contact: row[4],
      longitude: row[5],
      latitude: row[6],
      baro_altitude: row[7],
      on_ground: row[8],
      velocity: row[9],
      true_track: row[10],
      vertical_rate: row[11],
      geo_altitude: row[13],
      squawk: row[14],
      spi: row[15],
      position_source: row[16],
      category: row[17],
    }))
}

const getAllStateVectorsAction = createAction({
  name: 'get_all_state_vectors',
  displayName: 'Get All State Vectors',
  description: 'Retrieve OpenSky state vectors for aircraft, time, or bounding box filters. Use bounding boxes or ICAO filters to control credit usage.',
  requireAuth: true,
  props: {
    time: Property.Number({ displayName: 'Unix Time', required: false }),
    icao24: Property.Array({ displayName: 'ICAO24 Addresses', required: false }),
    lamin: Property.Number({ displayName: 'Min Latitude', required: false }),
    lomin: Property.Number({ displayName: 'Min Longitude', required: false }),
    lamax: Property.Number({ displayName: 'Max Latitude', required: false }),
    lomax: Property.Number({ displayName: 'Max Longitude', required: false }),
    extended: Property.Number({ displayName: 'Extended', description: 'Set to 1 to request category fields where supported.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { icao24?: unknown[] }
    return openskyRequest(context.auth, '/states/all', {
      time: props.time,
      icao24: icaoList(props.icao24),
      lamin: props.lamin,
      lomin: props.lomin,
      lamax: props.lamax,
      lomax: props.lomax,
      extended: props.extended,
    })
  },
})

const getOwnStateVectorsAction = createAction({
  name: 'get_own_state_vectors',
  displayName: 'Get Own State Vectors',
  description: 'Retrieve state vectors for receivers owned by the authenticated OpenSky account.',
  requireAuth: true,
  props: {
    time: Property.Number({ displayName: 'Unix Time', required: false }),
    icao24: Property.Array({ displayName: 'ICAO24 Addresses', required: false }),
    serials: Property.Array({ displayName: 'Sensor Serials', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { icao24?: unknown[]; serials?: unknown[] }
    return openskyRequest(context.auth, '/states/own', { time: props.time, icao24: icaoList(props.icao24), serials: icaoList(props.serials) })
  },
})

const getFlightsByAircraftAction = createAction({
  name: 'get_flights_by_aircraft',
  displayName: 'Get Flights By Aircraft',
  description: 'Retrieve OpenSky flights for an aircraft within a Unix-time interval.',
  requireAuth: true,
  props: {
    icao24: Property.ShortText({ displayName: 'ICAO24 Address', required: true }),
    begin: Property.Number({ displayName: 'Begin Unix Time', required: true }),
    end: Property.Number({ displayName: 'End Unix Time', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { icao24: string; begin: number; end: number }
    return openskyRequest(context.auth, '/flights/aircraft', { icao24: props.icao24, begin: props.begin, end: props.end })
  },
})

const getAirportArrivalsAction = createAction({
  name: 'get_airport_arrivals',
  displayName: 'Get Airport Arrivals',
  description: 'Retrieve OpenSky airport arrivals for a Unix-time interval.',
  requireAuth: true,
  props: {
    airport: Property.ShortText({ displayName: 'Airport ICAO', required: true }),
    begin: Property.Number({ displayName: 'Begin Unix Time', required: true }),
    end: Property.Number({ displayName: 'End Unix Time', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { airport: string; begin: number; end: number }
    return openskyRequest(context.auth, '/flights/arrival', { airport: props.airport, begin: props.begin, end: props.end })
  },
})

const getAirportDeparturesAction = createAction({
  name: 'get_airport_departures',
  displayName: 'Get Airport Departures',
  description: 'Retrieve OpenSky airport departures for a Unix-time interval.',
  requireAuth: true,
  props: {
    airport: Property.ShortText({ displayName: 'Airport ICAO', required: true }),
    begin: Property.Number({ displayName: 'Begin Unix Time', required: true }),
    end: Property.Number({ displayName: 'End Unix Time', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { airport: string; begin: number; end: number }
    return openskyRequest(context.auth, '/flights/departure', { airport: props.airport, begin: props.begin, end: props.end })
  },
})

const getTrackAction = createAction({
  name: 'get_track',
  displayName: 'Get Track',
  description: 'Retrieve OpenSky aircraft track by ICAO24 address and optional Unix time.',
  requireAuth: true,
  props: {
    icao24: Property.ShortText({ displayName: 'ICAO24 Address', required: true }),
    time: Property.Number({ displayName: 'Unix Time', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { icao24: string; time?: number }
    return openskyRequest(context.auth, '/tracks/all', { icao24: props.icao24, time: props.time })
  },
})

const stateVectorUpdatedTrigger = createTrigger({
  name: 'state_vector_updated',
  displayName: 'State Vector Updated',
  description: 'Poll OpenSky state vectors for a bounded aircraft or area query after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    icao24: Property.Array({ displayName: 'ICAO24 Addresses', required: false }),
    lamin: Property.Number({ displayName: 'Min Latitude', required: false }),
    lomin: Property.Number({ displayName: 'Min Longitude', required: false }),
    lamax: Property.Number({ displayName: 'Max Latitude', required: false }),
    lomax: Property.Number({ displayName: 'Max Longitude', required: false }),
  },
  sampleData: { icao24: '3c6444', callsign: 'DLH123', last_contact: 1719000000 },
  async onEnable(context) {
    const props = context.propsValue as JsonObject & { icao24?: unknown[] }
    const result = await openskyRequest(context.auth, '/states/all', { icao24: icaoList(props.icao24), lamin: props.lamin, lomin: props.lomin, lamax: props.lamax, lomax: props.lomax })
    await baselineState(context, 'opensky:states', stateVectorRecords(result))
  },
  async onDisable(context) {
    await context.store.delete('opensky:states')
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { icao24?: unknown[] }
    const result = await openskyRequest(context.auth, '/states/all', { icao24: icaoList(props.icao24), lamin: props.lamin, lomin: props.lomin, lamax: props.lamax, lomax: props.lomax })
    return changedItems(context, 'opensky:states', stateVectorRecords(result))
  },
})

export const openskyNetwork = createPiece({
  displayName: 'OpenSky Network',
  description: 'OpenSky Network aircraft state vectors, tracks, airport movements, and flight interval lookups.',
  logoUrl: 'https://weavz.io/integrations/opensky-network.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: openskyAuth,
  actions: [getAllStateVectorsAction, getOwnStateVectorsAction, getFlightsByAircraftAction, getAirportArrivalsAction, getAirportDeparturesAction, getTrackAction],
  triggers: [stateVectorUpdatedTrigger],
})
