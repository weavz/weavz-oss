import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://api.football-data.org/v4'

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

async function request(token: string, path: string, query: Record<string, QueryValue> = {}) {
  const response = await fetch(`${BASE_URL}${addQuery(path, query)}`, {
    headers: { Accept: 'application/json', 'X-Auth-Token': token },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`football-data.org API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listCompetitions = createAction({
  name: 'list_competitions',
  displayName: 'List Competitions',
  description: 'List football-data.org competitions, optionally filtered by areas or plan.',
  requireAuth: true,
  props: {
    areas: Property.ShortText({ displayName: 'Area IDs', description: 'Optional comma-separated area IDs.', required: false }),
    plan: Property.ShortText({ displayName: 'Plan', description: 'Optional plan filter such as TIER_ONE.', required: false }),
  },
  async run(context) {
    return request(secretTextValue(context.auth, 'football-data.org API token'), '/competitions', context.propsValue as Record<string, QueryValue>)
  },
})

const getCompetition = createAction({
  name: 'get_competition',
  displayName: 'Get Competition',
  description: 'Get one competition by ID or code.',
  requireAuth: true,
  props: { competition: Property.ShortText({ displayName: 'Competition ID or Code', required: true }) },
  async run(context) {
    const props = context.propsValue as { competition: string }
    return request(secretTextValue(context.auth, 'football-data.org API token'), `/competitions/${encodeURIComponent(props.competition)}`)
  },
})

const listCompetitionTeams = createAction({
  name: 'list_competition_teams',
  displayName: 'List Competition Teams',
  description: 'List teams for a competition season.',
  requireAuth: true,
  props: {
    competition: Property.ShortText({ displayName: 'Competition ID or Code', required: true }),
    season: Property.Number({ displayName: 'Season', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { competition: string; season?: number }
    return request(secretTextValue(context.auth, 'football-data.org API token'), `/competitions/${encodeURIComponent(props.competition)}/teams`, { season: props.season })
  },
})

const listMatches = createAction({
  name: 'list_matches',
  displayName: 'List Matches',
  description: 'List matches globally or for a competition using date/status/stage/group/matchday filters.',
  requireAuth: true,
  props: {
    competition: Property.ShortText({ displayName: 'Competition ID or Code', description: 'Optional. Leave empty to use the global matches endpoint.', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    matchday: Property.Number({ displayName: 'Matchday', required: false }),
    season: Property.Number({ displayName: 'Season', required: false }),
    stage: Property.ShortText({ displayName: 'Stage', required: false }),
    group: Property.ShortText({ displayName: 'Group', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue> & { competition?: string }
    const path = props.competition ? `/competitions/${encodeURIComponent(props.competition)}/matches` : '/matches'
    const { competition, ...query } = props
    return request(secretTextValue(context.auth, 'football-data.org API token'), path, query)
  },
})

const getMatch = createAction({
  name: 'get_match',
  displayName: 'Get Match',
  description: 'Get a match by ID.',
  requireAuth: true,
  props: { matchId: Property.Number({ displayName: 'Match ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { matchId: number }
    return request(secretTextValue(context.auth, 'football-data.org API token'), `/matches/${props.matchId}`)
  },
})

const getStandings = createAction({
  name: 'get_standings',
  displayName: 'Get Standings',
  description: 'Get latest standings for a competition.',
  requireAuth: true,
  props: {
    competition: Property.ShortText({ displayName: 'Competition ID or Code', required: true }),
    season: Property.Number({ displayName: 'Season', required: false }),
    matchday: Property.Number({ displayName: 'Matchday', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { competition: string; season?: number; matchday?: number }
    return request(secretTextValue(context.auth, 'football-data.org API token'), `/competitions/${encodeURIComponent(props.competition)}/standings`, { season: props.season, matchday: props.matchday })
  },
})

const getTeam = createAction({
  name: 'get_team',
  displayName: 'Get Team',
  description: 'Get a team by ID, including squad where available.',
  requireAuth: true,
  props: { teamId: Property.Number({ displayName: 'Team ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { teamId: number }
    return request(secretTextValue(context.auth, 'football-data.org API token'), `/teams/${props.teamId}`)
  },
})

export const footballDataOrg = createPiece({
  displayName: 'football-data.org',
  description: 'Football competitions, teams, matches, standings, and squads from football-data.org API v4.',
  logoUrl: 'https://weavz.io/integrations/football-data-org.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({ displayName: 'API Token', description: 'football-data.org X-Auth-Token.', required: true }),
  actions: [listCompetitions, getCompetition, listCompetitionTeams, listMatches, getMatch, getStandings, getTeam],
  triggers: [],
})
