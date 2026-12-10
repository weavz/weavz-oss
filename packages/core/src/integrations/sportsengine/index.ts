import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const GRAPHQL_URL = 'https://api.sportsengine.com/graphql'

async function sportsEngineGraphql(auth: unknown, query: string, variables: JsonObject = {}) {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'SportsEngine OAuth access token')}`,
    },
    body: JSON.stringify({ query, variables }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok || data.errors) {
    throw new Error(`SportsEngine GraphQL error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const organizationId = Property.Number({ displayName: 'Organization ID', required: true })
const page = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const perPage = Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 })

const listTeams = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List teams for a SportsEngine organization with roster status and program context.',
  requireAuth: true,
  props: {
    organizationId,
    status: Property.ShortText({ displayName: 'Status', required: false }),
    rosterStatus: Property.ShortText({ displayName: 'Roster Status', required: false }),
    type: Property.ShortText({ displayName: 'Team Type', required: false }),
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sportsEngineGraphql(context.auth, `query Teams($organizationId: Int!, $status: String, $rosterStatus: String, $type: String, $page: Int, $perPage: Int) {
      teams(organizationId: $organizationId, status: $status, rosterStatus: $rosterStatus, type: $type, page: $page, perPage: $perPage) {
        pageInformation { pages count page perPage }
        results { id name code gender type sport status updated approved rosterStatus program { primaryName secondaryName } }
      }
    }`, props)
  },
})

const getTeam = createAction({
  name: 'get_team',
  displayName: 'Get Team',
  description: 'Get a team with players, staff, and optionally nested events.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    includeEvents: Property.Checkbox({ displayName: 'Include Events', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { teamId: string; includeEvents?: boolean }
    return sportsEngineGraphql(context.auth, `query Team($teamId: ID!) {
      team(id: $teamId) {
        created id name code gender type sport status updated approved rosterStatus
        program { primaryName secondaryName }
        players { firstName lastName profileId rosterStatus jerseyNumber }
        staff { firstName lastName profileId rosterStatus title }
        ${props.includeEvents ? 'events { pageInformation { pages count page perPage } results { id organizationId name description type status start end created updated } }' : ''}
      }
    }`, { teamId: props.teamId })
  },
})

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List SportsEngine events for an organization and optional UTC date range.',
  requireAuth: true,
  props: {
    organizationId,
    start: Property.ShortText({ displayName: 'Start', description: 'Optional UTC ISO timestamp.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'Optional UTC ISO timestamp.', required: false }),
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sportsEngineGraphql(context.auth, `query Events($organizationId: Int!, $start: String, $end: String, $page: Int, $perPage: Int) {
      events(organizationId: $organizationId, start: $start, end: $end, page: $page, perPage: $perPage) {
        pageInformation { pages count page perPage }
        results { id organizationId name description type status start end created updated location { name description url address } eventTeams { score primaryColor homeTeam name } }
      }
    }`, props)
  },
})

const listRegistrations = createAction({
  name: 'list_registrations',
  displayName: 'List Registrations',
  description: 'List SportsEngine registrations for an organization, including status and result counts.',
  requireAuth: true,
  props: {
    organizationId,
    page,
    perPage,
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `query Registrations($organizationId: Int!, $page: Int, $perPage: Int) {
      registrations(id: $organizationId, page: $page, perPage: $perPage) {
        pageInformation { pages count page perPage }
        results { id close created indexed monetary name open resultsCompleted sport status updated url }
      }
    }`, context.propsValue as JsonObject)
  },
})

const getRegistration = createAction({
  name: 'get_registration',
  displayName: 'Get Registration',
  description: 'Get one SportsEngine registration, optionally including forms, questions, choices, and result stubs.',
  requireAuth: true,
  props: {
    registrationId: Property.Number({ displayName: 'Registration ID', required: true }),
    includeForms: Property.Checkbox({ displayName: 'Include Forms and Questions', required: false, defaultValue: false }),
    includeResultStubs: Property.Checkbox({ displayName: 'Include Result Stubs', required: false, defaultValue: false }),
    page,
    perPage,
  },
  async run(context) {
    const props = context.propsValue as { registrationId: number; includeForms?: boolean; includeResultStubs?: boolean; page?: number; perPage?: number }
    return sportsEngineGraphql(context.auth, `query Registration($registrationId: Int!, $page: Int, $perPage: Int) {
      registration(id: $registrationId) {
        id close created indexed monetary name open resultsCompleted sport status updated url
        ${props.includeForms ? 'forms { id name questions { key name type choices { id name position } } }' : ''}
        ${props.includeResultStubs ? 'results(page: $page, perPage: $perPage) { id name }' : ''}
      }
    }`, { registrationId: props.registrationId, page: props.page ?? 1, perPage: props.perPage ?? 25 })
  },
})

const listRegistrationProfiles = createAction({
  name: 'list_registration_profiles',
  displayName: 'List Registration Profiles',
  description: 'List profiles that submitted a SportsEngine registration.',
  requireAuth: true,
  props: {
    organizationId,
    registrationId: Property.ShortText({ displayName: 'Registration ID', required: true }),
    page,
    perPage,
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `query Profiles($organizationId: Int!, $registrationId: String!, $page: Int, $perPage: Int) {
      profiles(
        organizationId: $organizationId
        page: $page
        perPage: $perPage
        filter: { key: registration_submitted, value: "true", source: registration, sourceId: $registrationId, operator: equal }
      ) {
        pageInformation { count page pages perPage }
        results { id firstName lastName }
      }
    }`, context.propsValue as JsonObject)
  },
})

const getProfileRegistrationResults = createAction({
  name: 'get_profile_registration_results',
  displayName: 'Get Profile Registration Results',
  description: 'Get registration result answers and sale status for a SportsEngine profile.',
  requireAuth: true,
  props: {
    organizationId,
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    page,
    perPage,
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `query ProfileRegistrationResults($organizationId: Int!, $profileId: Int!, $page: Int, $perPage: Int) {
      profile(id: $profileId, organizationId: $organizationId) {
        id firstName lastName
        registrationResults(page: $page, perPage: $perPage) {
          pageInformation { pages count page perPage }
          results {
            id registrationId registrationName created updated
            answers { name format value }
            sale { id status }
          }
        }
      }
    }`, context.propsValue as JsonObject)
  },
})

const createEvent = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create a SportsEngine event using the provider GraphQL createEvent mutation.',
  requireAuth: true,
  props: {
    input: Property.Json({ displayName: 'Create Event Input', description: 'GraphQL createEvent input, for example name, type, start, end, status, description, organizationId/team fields allowed by SportsEngine.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { input: JsonObject }
    return sportsEngineGraphql(context.auth, `mutation CreateEvent($input: EventInput!) {
      createEvent(input: $input) { id organizationId name description type start end created updated status }
    }`, { input: props.input })
  },
})

const updateEvent = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update an existing SportsEngine event. The provider requires eventId plus only changed fields in input.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    input: Property.Json({ displayName: 'Update Event Input', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; input: JsonObject }
    return sportsEngineGraphql(context.auth, `mutation UpdateEvent($eventId: ID!, $input: EventInput!) {
      updateEvent(eventId: $eventId, input: $input) { id name updated description type status start end }
    }`, props as unknown as JsonObject)
  },
})

const updateScore = createAction({
  name: 'update_score',
  displayName: 'Update Score',
  description: 'Update the score for a SportsEngine game event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    scoreTeam1: Property.ShortText({ displayName: 'Score Team 1', required: false }),
    scoreTeam2: Property.ShortText({ displayName: 'Score Team 2', required: false }),
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `mutation UpdateScore($eventId: ID!, $scoreTeam1: String, $scoreTeam2: String) {
      updateScore(eventId: $eventId, scoreTeam1: $scoreTeam1, scoreTeam2: $scoreTeam2) { name eventTeams { name score homeTeam } }
    }`, context.propsValue as JsonObject)
  },
})

const addOfficial = createAction({
  name: 'add_official',
  displayName: 'Add Official',
  description: 'Add a referee, umpire, judge, or other official to a SportsEngine event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    official: Property.Json({ displayName: 'Official', description: 'Object with firstName, lastName, role, and profileId.', required: true }),
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `mutation AddOfficial($eventId: ID!, $official: OfficialInput!) {
      addOfficial(eventId: $eventId, official: $official) { name officials { firstName lastName role profileId } }
    }`, context.propsValue as JsonObject)
  },
})

const addVideo = createAction({
  name: 'add_video',
  displayName: 'Add Event Video',
  description: 'Add a video or stream link to a SportsEngine event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `mutation AddVideo($eventId: ID!, $url: String!, $title: String, $description: String) {
      addVideo(eventId: $eventId, url: $url, title: $title, description: $description) { name videos { title description url } }
    }`, context.propsValue as JsonObject)
  },
})

const removeOfficial = createAction({
  name: 'remove_official',
  displayName: 'Remove Official',
  description: 'Remove an official from a SportsEngine event by profile ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `mutation RemoveOfficial($eventId: ID!, $profileId: Int!) {
      removeOfficial(eventId: $eventId, profileId: $profileId) { name officials { firstName lastName role profileId } }
    }`, context.propsValue as JsonObject)
  },
})

const removeVideo = createAction({
  name: 'remove_video',
  displayName: 'Remove Event Video',
  description: 'Remove a video or stream link from a SportsEngine event by URL.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: true }),
  },
  async run(context) {
    return sportsEngineGraphql(context.auth, `mutation RemoveVideo($eventId: ID!, $url: String!) {
      removeVideo(eventId: $eventId, url: $url) { name videos { title description url } }
    }`, context.propsValue as JsonObject)
  },
})

const sportsEngineAuth = PieceAuth.OAuth2({
  displayName: 'SportsEngine OAuth2',
  description: 'Connect SportsEngine with OAuth2. Configure the SportsEngine application credentials as a Weavz OAuth app.',
  authUrl: 'https://user.sportsengine.com/oauth/authorize',
  tokenUrl: 'https://user.sportsengine.com/oauth/token',
  scope: [],
  required: true,
} as any)
;(sportsEngineAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'BODY'

export const sportsengine = createPiece({
  displayName: 'SportsEngine',
  description: 'Manage SportsEngine teams, rosters, registrations, schedules, events, scores, officials, and video links through the GraphQL Integrations API.',
  logoUrl: 'https://weavz.io/integrations/sportsengine.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: sportsEngineAuth,
  actions: [listTeams, getTeam, listEvents, listRegistrations, getRegistration, listRegistrationProfiles, getProfileRegistrationResults, createEvent, updateEvent, updateScore, addOfficial, addVideo, removeOfficial, removeVideo],
  triggers: [],
})
