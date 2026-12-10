import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, JsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

const BASE_URL = 'https://api.aviationstack.com/v1'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function aviationstackRequest(auth: unknown, path: string, query: JsonObject = {}) {
  const accessKey = requiredString(auth, 'aviationstack access key')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, { access_key: accessKey, ...query })
  return requestJson('aviationstack', url.toString(), { method: 'GET', headers: { Accept: 'application/json' } })
}

const listFlightsAction = createAction({
  name: 'list_flights',
  displayName: 'List Flights',
  description: 'List live or historical aviationstack flights with explicit flight, airport, airline, and status filters.',
  requireAuth: true,
  props: {
    flightDate: Property.ShortText({ displayName: 'Flight Date', description: 'YYYY-MM-DD for historical flight data where supported.', required: false }),
    flightIata: Property.ShortText({ displayName: 'Flight IATA', required: false }),
    flightIcao: Property.ShortText({ displayName: 'Flight ICAO', required: false }),
    depIata: Property.ShortText({ displayName: 'Departure IATA', required: false }),
    arrIata: Property.ShortText({ displayName: 'Arrival IATA', required: false }),
    airlineIata: Property.ShortText({ displayName: 'Airline IATA', required: false }),
    flightStatus: Property.ShortText({ displayName: 'Flight Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aviationstackRequest(context.auth, '/flights', {
      flight_date: props.flightDate,
      flight_iata: props.flightIata,
      flight_icao: props.flightIcao,
      dep_iata: props.depIata,
      arr_iata: props.arrIata,
      airline_iata: props.airlineIata,
      flight_status: props.flightStatus,
      limit: boundedNumber(props.limit, 25, 1, 100),
      offset: boundedNumber(props.offset, 0, 0, 100000),
    })
  },
})

const listAirportsAction = createAction({
  name: 'list_airports',
  displayName: 'List Airports',
  description: 'List aviationstack airports by IATA/ICAO/country/city filters.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    countryName: Property.ShortText({ displayName: 'Country Name', required: false }),
    iataCode: Property.ShortText({ displayName: 'IATA Code', required: false }),
    icaoCode: Property.ShortText({ displayName: 'ICAO Code', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aviationstackRequest(context.auth, '/airports', { search: props.search, country_name: props.countryName, iata_code: props.iataCode, icao_code: props.icaoCode, limit: boundedNumber(props.limit, 50, 1, 100), offset: boundedNumber(props.offset, 0, 0, 100000) })
  },
})

const listAirlinesAction = createAction({
  name: 'list_airlines',
  displayName: 'List Airlines',
  description: 'List aviationstack airlines by name, country, IATA, or ICAO filters.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    countryName: Property.ShortText({ displayName: 'Country Name', required: false }),
    iataCode: Property.ShortText({ displayName: 'IATA Code', required: false }),
    icaoCode: Property.ShortText({ displayName: 'ICAO Code', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aviationstackRequest(context.auth, '/airlines', { search: props.search, country_name: props.countryName, iata_code: props.iataCode, icao_code: props.icaoCode, limit: boundedNumber(props.limit, 50, 1, 100), offset: boundedNumber(props.offset, 0, 0, 100000) })
  },
})

const listRoutesAction = createAction({
  name: 'list_routes',
  displayName: 'List Routes',
  description: 'List aviationstack airline routes with optional departure, arrival, airline, and flight filters.',
  requireAuth: true,
  props: {
    depIata: Property.ShortText({ displayName: 'Departure IATA', required: false }),
    arrIata: Property.ShortText({ displayName: 'Arrival IATA', required: false }),
    airlineIata: Property.ShortText({ displayName: 'Airline IATA', required: false }),
    flightNumber: Property.ShortText({ displayName: 'Flight Number', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aviationstackRequest(context.auth, '/routes', { dep_iata: props.depIata, arr_iata: props.arrIata, airline_iata: props.airlineIata, flight_number: props.flightNumber, limit: boundedNumber(props.limit, 50, 1, 100), offset: boundedNumber(props.offset, 0, 0, 100000) })
  },
})

const flightStatusUpdatedTrigger = createTrigger({
  name: 'flight_status_updated',
  displayName: 'Flight Status Updated',
  description: 'Poll aviationstack flights for a specific flight or route after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    flightIata: Property.ShortText({ displayName: 'Flight IATA', required: false }),
    flightIcao: Property.ShortText({ displayName: 'Flight ICAO', required: false }),
    depIata: Property.ShortText({ displayName: 'Departure IATA', required: false }),
    arrIata: Property.ShortText({ displayName: 'Arrival IATA', required: false }),
  },
  sampleData: { flight: { iata: 'UA100' }, flight_status: 'active' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const result = await aviationstackRequest(context.auth, '/flights', { flight_iata: props.flightIata, flight_icao: props.flightIcao, dep_iata: props.depIata, arr_iata: props.arrIata, limit: 25 })
    await baselineState(context, 'aviationstack:flights', recordsFromResponse(result, ['data']))
  },
  async onDisable(context) {
    await context.store.delete('aviationstack:flights')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await aviationstackRequest(context.auth, '/flights', { flight_iata: props.flightIata, flight_icao: props.flightIcao, dep_iata: props.depIata, arr_iata: props.arrIata, limit: 25 })
    return changedItems(context, 'aviationstack:flights', recordsFromResponse(result, ['data']))
  },
})

export const aviationstack = createPiece({
  displayName: 'aviationstack',
  description: 'Global flight status, historical flight, airport, airline, and route lookup API.',
  logoUrl: 'https://weavz.io/integrations/aviationstack.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Access Key',
    description: 'aviationstack access key sent as the access_key query parameter.',
    required: true,
  }),
  actions: [listFlightsAction, listAirportsAction, listAirlinesAction, listRoutesAction],
  triggers: [flightStatusUpdatedTrigger],
})
