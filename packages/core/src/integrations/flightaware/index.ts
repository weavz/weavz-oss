import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, JsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

const BASE_URL = 'https://aeroapi.flightaware.com/aeroapi'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function flightAwareRequest(auth: unknown, path: string, query?: JsonObject) {
  const apiKey = requiredString(auth, 'FlightAware AeroAPI key')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  return requestJson('FlightAware AeroAPI', url.toString(), {
    method: 'GET',
    headers: {
      'x-apikey': apiKey,
      Accept: 'application/json',
    },
  })
}

const listFlightsAction = createAction({
  name: 'list_flights',
  displayName: 'List Flights',
  description: 'List AeroAPI flights for an ident such as a tail number, flight number, or fa_flight_id.',
  requireAuth: true,
  props: {
    ident: Property.ShortText({ displayName: 'Ident', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'Optional ISO/RFC3339 start time where supported.', required: false }),
    end: Property.ShortText({ displayName: 'End Time', description: 'Optional ISO/RFC3339 end time where supported.', required: false }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { ident: string; start?: string; end?: string; maxPages?: number }
    return flightAwareRequest(context.auth, `/flights/${encodeURIComponent(props.ident)}`, {
      start: props.start,
      end: props.end,
      max_pages: boundedNumber(props.maxPages, 1, 1, 10),
    })
  },
})

const getFlightAction = createAction({
  name: 'get_flight',
  displayName: 'Get Flight',
  description: 'Fetch one AeroAPI flight by fa_flight_id.',
  requireAuth: true,
  props: { faFlightId: Property.ShortText({ displayName: 'FA Flight ID', required: true }) },
  async run(context) {
    const { faFlightId } = context.propsValue as { faFlightId: string }
    return flightAwareRequest(context.auth, `/flights/${encodeURIComponent(faFlightId)}`)
  },
})

const getFlightTrackAction = createAction({
  name: 'get_flight_track',
  displayName: 'Get Flight Track',
  description: 'Fetch AeroAPI positional track points for one flight by fa_flight_id.',
  requireAuth: true,
  props: { faFlightId: Property.ShortText({ displayName: 'FA Flight ID', required: true }) },
  async run(context) {
    const { faFlightId } = context.propsValue as { faFlightId: string }
    return flightAwareRequest(context.auth, `/flights/${encodeURIComponent(faFlightId)}/track`)
  },
})

const listAirportFlightsAction = createAction({
  name: 'list_airport_flights',
  displayName: 'List Airport Flights',
  description: 'List AeroAPI airport flight activity for arrivals, departures, scheduled, or enroute operations.',
  requireAuth: true,
  props: {
    airport: Property.ShortText({ displayName: 'Airport Code', description: 'ICAO/IATA airport code.', required: true }),
    operation: Property.StaticDropdown({
      displayName: 'Operation',
      required: true,
      defaultValue: 'flights',
      options: {
        options: [
          { label: 'All Flights', value: 'flights' },
          { label: 'Arrivals', value: 'flights/arrivals' },
          { label: 'Departures', value: 'flights/departures' },
          { label: 'Scheduled', value: 'flights/scheduled' },
        ],
      },
    }),
    start: Property.ShortText({ displayName: 'Start Time', required: false }),
    end: Property.ShortText({ displayName: 'End Time', required: false }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { airport: string; operation: string; start?: string; end?: string; maxPages?: number }
    return flightAwareRequest(context.auth, `/airports/${encodeURIComponent(props.airport)}/${props.operation}`, {
      start: props.start,
      end: props.end,
      max_pages: boundedNumber(props.maxPages, 1, 1, 10),
    })
  },
})

const searchAirportsAction = createAction({
  name: 'search_airports',
  displayName: 'Search Airports',
  description: 'Search AeroAPI airport records with a bounded query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; maxPages?: number }
    return flightAwareRequest(context.auth, '/airports', { query: props.query, max_pages: boundedNumber(props.maxPages, 1, 1, 10) })
  },
})

const flightStatusUpdatedTrigger = createTrigger({
  name: 'flight_status_updated',
  displayName: 'Flight Status Updated',
  description: 'Poll AeroAPI flights for an ident after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ident: Property.ShortText({ displayName: 'Ident', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', required: false }),
    end: Property.ShortText({ displayName: 'End Time', required: false }),
  },
  sampleData: { ident: 'UAL100', fa_flight_id: 'UAL100-1234567890-airline-0000', status: 'En Route' },
  async onEnable(context) {
    const props = context.propsValue as { ident: string; start?: string; end?: string }
    const result = await flightAwareRequest(context.auth, `/flights/${encodeURIComponent(props.ident)}`, { start: props.start, end: props.end, max_pages: 1 })
    await baselineState(context, 'flightaware:flights', recordsFromResponse(result, ['flights']))
  },
  async onDisable(context) {
    await context.store.delete('flightaware:flights')
  },
  async run(context) {
    const props = context.propsValue as { ident: string; start?: string; end?: string }
    const result = await flightAwareRequest(context.auth, `/flights/${encodeURIComponent(props.ident)}`, { start: props.start, end: props.end, max_pages: 1 })
    return changedItems(context, 'flightaware:flights', recordsFromResponse(result, ['flights']))
  },
})

export const flightaware = createPiece({
  displayName: 'FlightAware AeroAPI',
  description: 'FlightAware AeroAPI flight status, track, airport activity, and operational flight monitoring.',
  logoUrl: 'https://weavz.io/integrations/flightaware.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'AeroAPI Key',
    description: 'FlightAware AeroAPI key sent in the x-apikey header.',
    required: true,
  }),
  actions: [listFlightsAction, getFlightAction, getFlightTrackAction, listAirportFlightsAction, searchAirportsAction],
  triggers: [flightStatusUpdatedTrigger],
})
