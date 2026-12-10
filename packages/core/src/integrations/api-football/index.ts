import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://v3.football.api-sports.io'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addQuery(path: string, query: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function request(apiKey: string, path: string, query: Record<string, QueryValue> = {}) {
  const response = await fetch(`${BASE_URL}${addQuery(path, query)}`, {
    headers: { Accept: 'application/json', 'x-apisports-key': apiKey },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`API-Football error (${response.status}): ${text || response.statusText}`)
  return data
}

const league = Property.Number({ displayName: 'League ID', required: false })
const season = Property.Number({ displayName: 'Season', description: 'Four-digit season year.', required: false })

const listLeagues = createAction({
  name: 'list_leagues',
  displayName: 'List Leagues',
  description: 'List API-Football leagues by country, season, team, or current status.',
  requireAuth: true,
  props: {
    id: Property.Number({ displayName: 'League ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    code: Property.ShortText({ displayName: 'Country Code', required: false }),
    season,
    team: Property.Number({ displayName: 'Team ID', required: false }),
    current: Property.Checkbox({ displayName: 'Current Leagues Only', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/leagues', context.propsValue as Record<string, QueryValue>)
  },
})

const listTeams = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'Search teams by ID, name, league/season, country, or venue.',
  requireAuth: true,
  props: {
    id: Property.Number({ displayName: 'Team ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    league,
    season,
    country: Property.ShortText({ displayName: 'Country', required: false }),
    code: Property.ShortText({ displayName: 'Country Code', required: false }),
    venue: Property.Number({ displayName: 'Venue ID', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/teams', context.propsValue as Record<string, QueryValue>)
  },
})

const listFixtures = createAction({
  name: 'list_fixtures',
  displayName: 'List Fixtures',
  description: 'List fixtures by date, date range, league/season, team, venue, round, status, or IDs.',
  requireAuth: true,
  props: {
    id: Property.Number({ displayName: 'Fixture ID', required: false }),
    ids: Property.ShortText({ displayName: 'Fixture IDs', description: 'Optional hyphen-separated fixture IDs.', required: false }),
    live: Property.ShortText({ displayName: 'Live', description: 'Use all or hyphen-separated league IDs.', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    league,
    season,
    team: Property.Number({ displayName: 'Team ID', required: false }),
    last: Property.Number({ displayName: 'Last N Fixtures', required: false }),
    next: Property.Number({ displayName: 'Next N Fixtures', required: false }),
    from: Property.ShortText({ displayName: 'From Date', required: false }),
    to: Property.ShortText({ displayName: 'To Date', required: false }),
    round: Property.ShortText({ displayName: 'Round', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Short fixture status such as NS, FT, or live status list.', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/fixtures', context.propsValue as Record<string, QueryValue>)
  },
})

const getStandings = createAction({
  name: 'get_standings',
  displayName: 'Get Standings',
  description: 'Get standings for a league and season.',
  requireAuth: true,
  props: {
    league: Property.Number({ displayName: 'League ID', required: true }),
    season: Property.Number({ displayName: 'Season', required: true }),
    team: Property.Number({ displayName: 'Team ID', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/standings', context.propsValue as Record<string, QueryValue>)
  },
})

const getTeamStatistics = createAction({
  name: 'get_team_statistics',
  displayName: 'Get Team Statistics',
  description: 'Get team statistics for a league and season.',
  requireAuth: true,
  props: {
    league: Property.Number({ displayName: 'League ID', required: true }),
    season: Property.Number({ displayName: 'Season', required: true }),
    team: Property.Number({ displayName: 'Team ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/teams/statistics', context.propsValue as Record<string, QueryValue>)
  },
})

const listPlayers = createAction({
  name: 'list_players',
  displayName: 'List Players',
  description: 'List players by team, league, season, search term, or page.',
  requireAuth: true,
  props: {
    id: Property.Number({ displayName: 'Player ID', required: false }),
    team: Property.Number({ displayName: 'Team ID', required: false }),
    league,
    season,
    search: Property.ShortText({ displayName: 'Search', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'API-SPORTS API key'), '/players', context.propsValue as Record<string, QueryValue>)
  },
})

export const apiFootball = createPiece({
  displayName: 'API-Football',
  description: 'Football leagues, teams, fixtures, standings, statistics, and players from API-SPORTS.',
  logoUrl: 'https://weavz.io/integrations/api-football.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({ displayName: 'API Key', description: 'API-SPORTS key sent in the x-apisports-key header.', required: true }),
  actions: [listLeagues, listTeams, listFixtures, getStandings, getTeamStatistics, listPlayers],
  triggers: [],
})
