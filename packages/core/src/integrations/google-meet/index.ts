import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Google Meet — Video conferencing via Google Calendar events with conferenceData
// ============================================================================

const BASE_URL = 'https://www.googleapis.com/calendar/v3'

async function googleMeetRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Meet API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createMeetingAction = createAction({
  name: 'create_meeting',
  displayName: 'Create Meeting',
  description: 'Create a new Google Meet meeting',
  requireAuth: true,
  props: {
    summary: Property.ShortText({ displayName: 'Meeting Title', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 datetime (e.g. 2024-01-15T10:00:00Z)', required: true }),
    end: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 datetime', required: true }),
    attendees: Property.ShortText({ displayName: 'Attendees', description: 'Comma-separated email addresses', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { summary, start, end, attendees, description } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = {
      summary,
      start: { dateTime: start },
      end: { dateTime: end },
      conferenceData: {
        createRequest: {
          requestId: crypto.randomUUID(),
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    }
    if (description) body.description = description
    if (attendees) {
      body.attendees = attendees.split(',').map((e: string) => ({ email: e.trim() }))
    }
    return googleMeetRequest(token, '/calendars/primary/events?conferenceDataVersion=1', 'POST', body)
  },
})

const listMeetingsAction = createAction({
  name: 'list_meetings',
  displayName: 'List Meetings',
  description: 'List calendar events that have Google Meet links',
  requireAuth: true,
  props: {
    timeMin: Property.ShortText({ displayName: 'Time Min', description: 'ISO 8601 datetime lower bound', required: false }),
    timeMax: Property.ShortText({ displayName: 'Time Max', description: 'ISO 8601 datetime upper bound', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { timeMin, timeMax, maxResults } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (timeMin) params.set('timeMin', timeMin)
    if (timeMax) params.set('timeMax', timeMax)
    if (maxResults) params.set('maxResults', String(maxResults))
    params.set('singleEvents', 'true')
    params.set('orderBy', 'startTime')
    const result = await googleMeetRequest(token, `/calendars/primary/events?${params}`)
    const events = result.items || []
    return {
      ...result,
      items: events.filter((e: any) => e.conferenceData || e.hangoutLink),
    }
  },
})

const getMeetingAction = createAction({
  name: 'get_meeting',
  displayName: 'Get Meeting',
  description: 'Get details of a specific calendar event',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return googleMeetRequest(token, `/calendars/primary/events/${eventId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Calendar API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /calendars/primary/events)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return googleMeetRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const meetingStartedTrigger = createTrigger({
  name: 'meeting_started',
  displayName: 'Meeting Started',
  description: 'Triggers when a Google Meet meeting starts (polls for events with Meet links)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'event123', summary: 'Team Standup', hangoutLink: 'https://meet.google.com/abc-defg-hij', start: { dateTime: '2024-01-15T10:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const now = new Date()
    const params = new URLSearchParams({
      timeMin: lastPoll,
      timeMax: now.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
    })
    const result = await googleMeetRequest(token, `/calendars/primary/events?${params}`)
    await context.store.put('lastPoll', now.toISOString())
    const events = (result.items || []).filter((e: any) => e.conferenceData || e.hangoutLink)
    return events.map((event: Record<string, unknown>) => ({ ...event, _triggerEvent: 'meeting_started' }))
  },
})

// --- Piece ---

export const googleMeet = createPiece({
  displayName: 'Google Meet',
  description: 'Video conferencing platform for meetings and collaboration',
  logoUrl: 'https://weavz.io/integrations/google-meet.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Meet OAuth2',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/calendar.events'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    createMeetingAction, listMeetingsAction, getMeetingAction,
    customApiCallAction,
  ],
  triggers: [meetingStartedTrigger],
})
