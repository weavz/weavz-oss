import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://public.leagueapps.io/v1/sites'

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

async function request(apiKey: string, siteId: string, path: string, query: Record<string, QueryValue> = {}) {
  const response = await fetch(`${BASE_URL}/${encodeURIComponent(siteId)}${addQuery(path, { ...query, 'la-api-key': apiKey })}`, {
    headers: { Accept: 'application/json', 'la-api-key': apiKey },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`LeagueApps API error (${response.status}): ${text || response.statusText}`)
  return data
}

const auth = PieceAuth.CustomAuth({
  displayName: 'LeagueApps Public API',
  description: 'LeagueApps public API key/client ID and site ID from API Settings.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'Public API Key / Client ID', required: true }),
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
})

function authProps(value: unknown): { apiKey: string; siteId: string } {
  const props = (value as { props?: { apiKey?: string; siteId?: string } })?.props ?? (value as { apiKey?: string; siteId?: string })
  if (!props?.apiKey || !props?.siteId) throw new Error('LeagueApps API key and site ID are required.')
  return { apiKey: props.apiKey, siteId: props.siteId }
}

function runPublic(context: { auth: unknown }, path: string, query: Record<string, QueryValue> = {}) {
  const credentials = authProps(context.auth)
  return request(credentials.apiKey, credentials.siteId, path, query)
}

const listPrograms = createAction({
  name: 'list_programs',
  displayName: 'List Programs',
  description: 'List current public LeagueApps programs.',
  requireAuth: true,
  props: {
    sportId: Property.Number({ displayName: 'Sport ID', required: false }),
    type: Property.ShortText({ displayName: 'Program Type', description: 'Optional type such as league, tournament, camp, class, or club_team.', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
  },
  async run(context) {
    return runPublic(context, '/programs/current', context.propsValue as Record<string, QueryValue>)
  },
})

const getProgram = createAction({
  name: 'get_program',
  displayName: 'Get Program',
  description: 'Get public details for one LeagueApps program.',
  requireAuth: true,
  props: { programId: Property.Number({ displayName: 'Program ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { programId: number }
    return runPublic(context, `/programs/${props.programId}`)
  },
})

const getProgramSchedule = createAction({
  name: 'get_program_schedule',
  displayName: 'Get Program Schedule',
  description: 'Get the public schedule for a LeagueApps program.',
  requireAuth: true,
  props: { programId: Property.Number({ displayName: 'Program ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { programId: number }
    return runPublic(context, `/programs/${props.programId}/schedule`)
  },
})

const listProgramTeams = createAction({
  name: 'list_program_teams',
  displayName: 'List Program Teams',
  description: 'List public teams for a LeagueApps program.',
  requireAuth: true,
  props: { programId: Property.Number({ displayName: 'Program ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { programId: number }
    return runPublic(context, `/programs/${props.programId}/teams`)
  },
})

const listLocations = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List public LeagueApps locations for the site.',
  requireAuth: true,
  props: {},
  async run(context) {
    return runPublic(context, '/locations')
  },
})

const getLocation = createAction({
  name: 'get_location',
  displayName: 'Get Location',
  description: 'Get one public LeagueApps location.',
  requireAuth: true,
  props: { locationId: Property.Number({ displayName: 'Location ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { locationId: number }
    return runPublic(context, `/locations/${props.locationId}`)
  },
})

const listSports = createAction({
  name: 'list_sports',
  displayName: 'List Sports',
  description: 'List sports configured for the LeagueApps site.',
  requireAuth: true,
  props: {},
  async run(context) {
    return runPublic(context, '/sports')
  },
})

const listAnnouncements = createAction({
  name: 'list_announcements',
  displayName: 'List Announcements',
  description: 'List public LeagueApps site announcements.',
  requireAuth: true,
  props: {},
  async run(context) {
    return runPublic(context, '/announcements')
  },
})

export const leagueapps = createPiece({
  displayName: 'LeagueApps',
  description: 'Read LeagueApps public site data for programs, schedules, teams, locations, sports, and announcements.',
  logoUrl: 'https://weavz.io/integrations/leagueapps.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth,
  actions: [listPrograms, getProgram, getProgramSchedule, listProgramTeams, listLocations, getLocation, listSports, listAnnouncements],
  triggers: [],
})
