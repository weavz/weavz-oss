import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://api.sportmonks.com/v3/football'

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

function limit(value: unknown, fallback = 25): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(numeric)))
}

async function request(apiToken: string, path: string, query: Record<string, QueryValue> = {}) {
  const response = await fetch(`${BASE_URL}${addQuery(path, { ...query, api_token: apiToken })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Sportmonks API error (${response.status}): ${text || response.statusText}`)
  return data
}

const include = Property.ShortText({ displayName: 'Includes', description: 'Optional comma-separated Sportmonks includes, such as country,season,participants,scores.', required: false })
const filters = Property.ShortText({ displayName: 'Filters', description: 'Optional Sportmonks filters expression.', required: false })
const page = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const perPage = Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 })

function commonQuery(props: Record<string, unknown>) {
  return {
    include: props.include as string | undefined,
    filters: props.filters as string | undefined,
    page: props.page ? Math.max(1, Number(props.page)) : undefined,
    per_page: limit(props.perPage),
  }
}

const listLeagues = createAction({
  name: 'list_leagues',
  displayName: 'List Leagues',
  description: 'List Sportmonks football leagues with optional includes and filters.',
  requireAuth: true,
  props: { include, filters, page, perPage },
  async run(context) {
    return request(secretTextValue(context.auth, 'Sportmonks API token'), '/leagues', commonQuery(context.propsValue as Record<string, unknown>))
  },
})

const searchTeams = createAction({
  name: 'search_teams',
  displayName: 'Search Teams',
  description: 'Search football teams by name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Team Name', required: true }),
    include,
    filters,
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { name: string }
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/teams/search/${encodeURIComponent(props.name)}`, commonQuery(props))
  },
})

const getTeam = createAction({
  name: 'get_team',
  displayName: 'Get Team',
  description: 'Get a Sportmonks team by ID.',
  requireAuth: true,
  props: {
    teamId: Property.Number({ displayName: 'Team ID', required: true }),
    include,
  },
  async run(context) {
    const props = context.propsValue as { teamId: number; include?: string }
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/teams/${props.teamId}`, { include: props.include })
  },
})

const listFixturesByDate = createAction({
  name: 'list_fixtures_by_date',
  displayName: 'List Fixtures by Date',
  description: 'List football fixtures for one date.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
    include,
    filters,
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { date: string }
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/fixtures/date/${encodeURIComponent(props.date)}`, commonQuery(props))
  },
})

const listFixturesBetween = createAction({
  name: 'list_fixtures_between',
  displayName: 'List Fixtures Between Dates',
  description: 'List football fixtures between two dates, optionally scoped to one team.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    teamId: Property.Number({ displayName: 'Team ID', required: false }),
    include,
    filters,
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { startDate: string; endDate: string; teamId?: number }
    const suffix = hasValue(props.teamId) ? `/${props.teamId}` : ''
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/fixtures/between/${encodeURIComponent(props.startDate)}/${encodeURIComponent(props.endDate)}${suffix}`, commonQuery(props))
  },
})

const getStandingsBySeason = createAction({
  name: 'get_standings_by_season',
  displayName: 'Get Standings by Season',
  description: 'Get football standings for a Sportmonks season.',
  requireAuth: true,
  props: {
    seasonId: Property.Number({ displayName: 'Season ID', required: true }),
    include,
    filters,
  },
  async run(context) {
    const props = context.propsValue as { seasonId: number; include?: string; filters?: string }
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/standings/seasons/${props.seasonId}`, { include: props.include, filters: props.filters })
  },
})

const getTeamSchedule = createAction({
  name: 'get_team_schedule',
  displayName: 'Get Team Schedule',
  description: 'Get a team schedule for a season.',
  requireAuth: true,
  props: {
    seasonId: Property.Number({ displayName: 'Season ID', required: true }),
    teamId: Property.Number({ displayName: 'Team ID', required: true }),
    include,
  },
  async run(context) {
    const props = context.propsValue as { seasonId: number; teamId: number; include?: string }
    return request(secretTextValue(context.auth, 'Sportmonks API token'), `/schedules/seasons/${props.seasonId}/teams/${props.teamId}`, { include: props.include })
  },
})

export const sportmonks = createPiece({
  displayName: 'Sportmonks',
  description: 'Football leagues, teams, fixtures, schedules, and standings from the Sportmonks API v3.',
  logoUrl: 'https://weavz.io/integrations/sportmonks.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({ displayName: 'API Token', description: 'Sportmonks API token.', required: true }),
  actions: [listLeagues, searchTeams, getTeam, listFixturesByDate, listFixturesBetween, getStandingsBySeason, getTeamSchedule],
  triggers: [],
})
