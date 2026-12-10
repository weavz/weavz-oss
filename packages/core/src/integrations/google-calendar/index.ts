import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://www.googleapis.com/calendar/v3'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function calendarRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Calendar API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listCalendarsAction = createAction({
  name: 'list_calendars',
  displayName: 'List Calendars',
  description: 'List all calendars accessible by the authenticated user',
  requireAuth: true,
  props: {
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { pageToken } = context.propsValue as unknown as { pageToken?: string }
    const params = new URLSearchParams()
    if (pageToken) params.set('pageToken', pageToken)
    return calendarRequest(token, `/users/me/calendarList?${params}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events on a specific calendar',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
    timeMin: Property.ShortText({ displayName: 'Time Min', description: 'Lower bound (ISO 8601)', required: false }),
    timeMax: Property.ShortText({ displayName: 'Time Max', description: 'Upper bound (ISO 8601)', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    singleEvents: Property.Checkbox({ displayName: 'Expand Recurring Events', required: false, defaultValue: true }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: 'startTime',
      options: { options: [
        { label: 'Start Time', value: 'startTime' },
        { label: 'Updated', value: 'updated' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId, timeMin, timeMax, maxResults, pageToken, query, singleEvents, orderBy } = context.propsValue as unknown as {
      calendarId: string; timeMin?: string; timeMax?: string; maxResults?: number; pageToken?: string; query?: string; singleEvents?: boolean; orderBy?: string
    }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 50) })
    if (timeMin) params.set('timeMin', timeMin)
    if (timeMax) params.set('timeMax', timeMax)
    if (pageToken) params.set('pageToken', pageToken)
    if (query) params.set('q', query)
    if (singleEvents !== false) params.set('singleEvents', 'true')
    if (orderBy) params.set('orderBy', orderBy)
    return calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events?${params}`)
  },
})

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create a new event on a calendar',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
    summary: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
    startDateTime: Property.ShortText({ displayName: 'Start Date Time', description: 'ISO 8601 datetime (e.g., 2024-01-01T10:00:00-05:00)', required: true }),
    endDateTime: Property.ShortText({ displayName: 'End Date Time', description: 'ISO 8601 datetime', required: true }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', description: 'IANA timezone (e.g., America/New_York)', required: false }),
    attendees: Property.ShortText({ displayName: 'Attendees', description: 'Comma-separated email addresses', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId, summary, description, location, startDateTime, endDateTime, timeZone, attendees } = context.propsValue as unknown as {
      calendarId: string; summary: string; description?: string; location?: string; startDateTime: string; endDateTime: string; timeZone?: string; attendees?: string
    }
    const event: Record<string, unknown> = {
      summary,
      start: { dateTime: startDateTime, ...(timeZone ? { timeZone } : {}) },
      end: { dateTime: endDateTime, ...(timeZone ? { timeZone } : {}) },
    }
    if (description) event.description = description
    if (location) event.location = location
    if (attendees) event.attendees = attendees.split(',').map(e => ({ email: e.trim() }))
    return calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events`, 'POST', event)
  },
})

const updateEventAction = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update an existing calendar event',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    summary: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
    startDateTime: Property.ShortText({ displayName: 'Start Date Time', required: false }),
    endDateTime: Property.ShortText({ displayName: 'End Date Time', required: false }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId, eventId, summary, description, location, startDateTime, endDateTime, timeZone } = context.propsValue as unknown as {
      calendarId: string; eventId: string; summary?: string; description?: string; location?: string; startDateTime?: string; endDateTime?: string; timeZone?: string
    }
    const patch: Record<string, unknown> = {}
    if (summary) patch.summary = summary
    if (description) patch.description = description
    if (location) patch.location = location
    if (startDateTime) patch.start = { dateTime: startDateTime, ...(timeZone ? { timeZone } : {}) }
    if (endDateTime) patch.end = { dateTime: endDateTime, ...(timeZone ? { timeZone } : {}) }
    return calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`, 'PATCH', patch)
  },
})

const deleteEventAction = createAction({
  name: 'delete_event',
  displayName: 'Delete Event',
  description: 'Delete a calendar event',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId, eventId } = context.propsValue as unknown as { calendarId: string; eventId: string }
    await calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`, 'DELETE')
    return { success: true, deletedEventId: eventId }
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get details for a specific calendar event',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId, eventId } = context.propsValue as unknown as { calendarId: string; eventId: string }
    return calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Calendar API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const newEventTrigger = createTrigger({
  name: 'new_event',
  displayName: 'New Event',
  description: 'Triggers when a new event is created on a calendar',
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'abc123', summary: 'Meeting', start: { dateTime: '2024-01-01T10:00:00Z' }, end: { dateTime: '2024-01-01T11:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {
    // no cleanup needed
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId } = context.propsValue as unknown as { calendarId: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    const params = new URLSearchParams({
      updatedMin: lastPoll,
      singleEvents: 'true',
      orderBy: 'updated',
      maxResults: '100',
    })
    const result = await calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events?${params}`) as { items?: any[] }
    const now = new Date().toISOString()
    await context.store.put('lastPoll', now)
    // Filter for events created since last poll (created === updated roughly)
    return (result.items ?? []).filter((e: any) => e.created && e.created >= lastPoll)
  },
})

const eventUpdatedTrigger = createTrigger({
  name: 'event_updated',
  displayName: 'Event Updated',
  description: 'Triggers when an event is updated on a calendar',
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true, defaultValue: 'primary' }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'abc123', summary: 'Updated Meeting', updated: '2024-01-01T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {
    // no cleanup needed
  },
  async run(context) {
    const token = getToken(context)
    const { calendarId } = context.propsValue as unknown as { calendarId: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    const params = new URLSearchParams({
      updatedMin: lastPoll,
      singleEvents: 'true',
      orderBy: 'updated',
      maxResults: '100',
    })
    const result = await calendarRequest(token, `/calendars/${encodeURIComponent(calendarId)}/events?${params}`) as { items?: any[] }
    const now = new Date().toISOString()
    await context.store.put('lastPoll', now)
    return result.items ?? []
  },
})

export const googleCalendar = createPiece({
  displayName: 'Google Calendar',
  description: 'Schedule and manage events with Google Calendar',
  logoUrl: 'https://weavz.io/integrations/google-calendar.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/calendar'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listCalendarsAction,
    listEventsAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
    getEventAction,
    customApiCallAction,
  ],
  triggers: [newEventTrigger, eventUpdatedTrigger],
})
