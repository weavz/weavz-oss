import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type StravaConnection = {
  accessToken: string
  clientId?: string
  clientSecret?: string
  verifyToken?: string
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[]

const BASE_URL = 'https://www.strava.com/api/v3'

const authMarkdown = `
## Strava API Setup

Connect a Strava OAuth access token. Add your app client ID and client secret when you want to manage Strava push subscriptions.

Common scopes:
- \`read\` for profile and public data
- \`activity:read\` or \`activity:read_all\` for activity history
- \`activity:write\` for manual activities and uploads
`

export const stravaAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Strava OAuth access token. Sent as Authorization: Bearer <token>.',
      required: true,
    }),
    clientId: Property.ShortText({
      displayName: 'Client ID',
      description: 'Strava app client ID. Required for push subscription actions.',
      required: false,
    }),
    clientSecret: PieceAuth.SecretText({
      displayName: 'Client Secret',
      description: 'Strava app client secret. Required for push subscription actions.',
      required: false,
    }),
    verifyToken: PieceAuth.SecretText({
      displayName: 'Webhook Verify Token',
      description: 'Optional token Strava sends during push subscription validation.',
      required: false,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'Custom API Base URL',
      description: 'Optional override for tests or Strava-compatible gateways.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      const response = await fetch(`${baseUrl(connection)}/athlete`, {
        method: 'GET',
        headers: requestHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `Strava API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Strava credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): StravaConnection {
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: StravaConnection }).props
    : auth as StravaConnection | undefined
  if (!value?.accessToken) throw new Error('Strava access token is required.')
  return value
}

function baseUrl(auth: StravaConnection): string {
  return (auth.apiBaseUrl || BASE_URL).replace(/\/+$/, '')
}

function requestHeaders(auth: StravaConnection, options?: { hasBody?: boolean; authMode?: 'bearer' | 'none'; contentType?: string; accept?: string }): Record<string, string> {
  return {
    Accept: options?.accept ?? 'application/json',
    ...(options?.authMode === 'none' ? {} : { Authorization: `Bearer ${auth.accessToken}` }),
    ...(options?.hasBody && options?.contentType ? { 'Content-Type': options.contentType } : {}),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function arrayValue(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const object = objectValue(value)
  for (const key of ['activities', 'data', 'items']) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate
  }
  return []
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item)).filter(Boolean)
}

function formBody(fields: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  return params.toString()
}

async function stravaRequest(
  auth: StravaConnection,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
  options?: { authMode?: 'bearer' | 'none'; bodyType?: 'json' | 'form'; accept?: string },
) {
  if (!path.startsWith('/')) throw new Error('Strava API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const contentType = options?.bodyType === 'form' ? 'application/x-www-form-urlencoded' : 'application/json'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: requestHeaders(auth, {
      hasBody,
      authMode: options?.authMode,
      contentType: hasBody ? contentType : undefined,
      accept: options?.accept,
    }),
    ...(hasBody ? { body: options?.bodyType === 'form' ? formBody(body as Record<string, unknown>) : JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Strava API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function stravaMultipartRequest(auth: StravaConnection, path: string, form: FormData) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: requestHeaders(auth, { hasBody: true }),
    body: form,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Strava API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function appCredentials(auth: StravaConnection, props: { clientId?: string; clientSecret?: string; verifyToken?: string }) {
  const clientId = props.clientId || auth.clientId
  const clientSecret = props.clientSecret || auth.clientSecret
  const verifyToken = props.verifyToken || auth.verifyToken
  if (!clientId || !clientSecret) throw new Error('Strava client ID and client secret are required for push subscription actions.')
  return { clientId, clientSecret, verifyToken }
}

function paginationProps() {
  return {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  }
}

function optionalActivityTimeProps() {
  return {
    beforeEpoch: Property.Number({ displayName: 'Before Epoch Seconds', description: 'Only return activities before this Unix timestamp.', required: false }),
    afterEpoch: Property.Number({ displayName: 'After Epoch Seconds', description: 'Only return activities after this Unix timestamp.', required: false }),
  }
}

function activityIdProp(displayName = 'Activity ID') {
  return Property.ShortText({ displayName, required: true })
}

function athleteIdProp() {
  return Property.ShortText({ displayName: 'Athlete ID', required: true })
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookQuery(context: any): Record<string, unknown> {
  return objectValue(context.payload?.queryParams) ?? {}
}

function eventDedupeKey(body: Record<string, unknown>): string {
  const objectType = body.object_type ?? body.objectType ?? 'strava'
  const aspectType = body.aspect_type ?? body.aspectType ?? 'event'
  const objectId = body.object_id ?? body.objectId ?? body.id
  const ownerId = body.owner_id ?? body.ownerId
  const eventTime = body.event_time ?? body.eventTime ?? body.timestamp ?? body.time
  return `${objectType}:${aspectType}:${objectId ?? JSON.stringify(body).slice(0, 120)}:${ownerId ?? ''}:${eventTime ?? ''}`
}

function activityId(activity: Record<string, unknown>, fallback: string): string {
  const value = activity.id ?? activity.activity_id ?? activity.object_id
  return hasValue(value) ? String(value) : fallback
}

function activityTimestamp(activity: Record<string, unknown>): string {
  const value = activity.updated_at ?? activity.start_date ?? activity.start_date_local ?? activity.created_at
  if (typeof value === 'string') return value
  if (typeof value === 'number') return new Date(value * (value > 10_000_000_000 ? 1 : 1000)).toISOString()
  return ''
}

function sportTypeOptions() {
  return {
    disabled: false,
    options: [
      { label: 'Run', value: 'Run' },
      { label: 'Ride', value: 'Ride' },
      { label: 'Swim', value: 'Swim' },
      { label: 'Walk', value: 'Walk' },
      { label: 'Hike', value: 'Hike' },
      { label: 'Virtual Ride', value: 'VirtualRide' },
      { label: 'Virtual Run', value: 'VirtualRun' },
      { label: 'Workout', value: 'Workout' },
      { label: 'Weight Training', value: 'WeightTraining' },
      { label: 'Yoga', value: 'Yoga' },
    ],
  }
}

const getAuthenticatedAthleteAction = createAction({
  name: 'get_authenticated_athlete',
  displayName: 'Get Authenticated Athlete',
  description: 'Get the Strava athlete associated with the access token',
  requireAuth: true,
  props: {},
  async run(context) {
    return stravaRequest(getAuth(context.auth), '/athlete')
  },
})

const getAthleteStatsAction = createAction({
  name: 'get_athlete_stats',
  displayName: 'Get Athlete Stats',
  description: 'Get activity stats for an athlete',
  requireAuth: true,
  props: { athleteId: athleteIdProp() },
  async run(context) {
    const { athleteId } = context.propsValue as unknown as { athleteId: string }
    return stravaRequest(getAuth(context.auth), `/athletes/${encodeSegment(athleteId)}/stats`)
  },
})

const getAthleteZonesAction = createAction({
  name: 'get_athlete_zones',
  displayName: 'Get Athlete Zones',
  description: 'Get the authenticated athlete heart-rate and power zones',
  requireAuth: true,
  props: {},
  async run(context) {
    return stravaRequest(getAuth(context.auth), '/athlete/zones')
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List activities for the authenticated athlete',
  requireAuth: true,
  props: {
    ...optionalActivityTimeProps(),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { beforeEpoch?: number; afterEpoch?: number; page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), '/athlete/activities', 'GET', undefined, {
      before: props.beforeEpoch,
      after: props.afterEpoch,
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const getActivityAction = createAction({
  name: 'get_activity',
  displayName: 'Get Activity',
  description: 'Get detailed information about an activity',
  requireAuth: true,
  props: {
    activityId: activityIdProp(),
    includeAllEfforts: Property.Checkbox({ displayName: 'Include All Efforts', required: false }),
  },
  async run(context) {
    const { activityId, includeAllEfforts } = context.propsValue as unknown as { activityId: string; includeAllEfforts?: boolean }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(activityId)}`, 'GET', undefined, {
      include_all_efforts: includeAllEfforts,
    })
  },
})

const createActivityAction = createAction({
  name: 'create_activity',
  displayName: 'Create Manual Activity',
  description: 'Create a manual activity for the authenticated athlete',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    type: Property.StaticDropdown({ displayName: 'Activity Type', required: true, options: sportTypeOptions() }),
    startDateLocal: Property.ShortText({ displayName: 'Start Date Local', description: 'Local ISO timestamp, for example 2026-06-08T07:00:00Z.', required: true }),
    elapsedTime: Property.Number({ displayName: 'Elapsed Time Seconds', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    distance: Property.Number({ displayName: 'Distance Meters', required: false }),
    trainer: Property.Checkbox({ displayName: 'Trainer', required: false }),
    commute: Property.Checkbox({ displayName: 'Commute', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      type: string
      startDateLocal: string
      elapsedTime: number
      description?: string
      distance?: number
      trainer?: boolean
      commute?: boolean
    }
    return stravaRequest(getAuth(context.auth), '/activities', 'POST', cleanBody({
      name: props.name,
      type: props.type,
      start_date_local: props.startDateLocal,
      elapsed_time: props.elapsedTime,
      description: props.description,
      distance: props.distance,
      trainer: props.trainer,
      commute: props.commute,
    }))
  },
})

const updateActivityAction = createAction({
  name: 'update_activity',
  displayName: 'Update Activity',
  description: 'Update mutable fields on a Strava activity',
  requireAuth: true,
  props: {
    activityId: activityIdProp(),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    type: Property.StaticDropdown({ displayName: 'Activity Type', required: false, options: sportTypeOptions() }),
    gearId: Property.ShortText({ displayName: 'Gear ID', required: false }),
    trainer: Property.Checkbox({ displayName: 'Trainer', required: false }),
    commute: Property.Checkbox({ displayName: 'Commute', required: false }),
    hideFromHome: Property.Checkbox({ displayName: 'Hide From Home', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      activityId: string
      name?: string
      description?: string
      type?: string
      gearId?: string
      trainer?: boolean
      commute?: boolean
      hideFromHome?: boolean
    }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(props.activityId)}`, 'PUT', cleanBody({
      name: props.name,
      description: props.description,
      type: props.type,
      sport_type: props.type,
      gear_id: props.gearId,
      trainer: props.trainer,
      commute: props.commute,
      hide_from_home: props.hideFromHome,
    }))
  },
})

const deleteActivityAction = createAction({
  name: 'delete_activity',
  displayName: 'Delete Activity',
  description: 'Delete an activity owned by the authenticated athlete',
  requireAuth: true,
  props: { activityId: activityIdProp() },
  async run(context) {
    const { activityId } = context.propsValue as unknown as { activityId: string }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(activityId)}`, 'DELETE')
  },
})

const listActivityCommentsAction = createAction({
  name: 'list_activity_comments',
  displayName: 'List Activity Comments',
  description: 'List comments on an activity',
  requireAuth: true,
  props: {
    activityId: activityIdProp(),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { activityId: string; page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(props.activityId)}/comments`, 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const listActivityKudoersAction = createAction({
  name: 'list_activity_kudoers',
  displayName: 'List Activity Kudoers',
  description: 'List athletes who gave kudos on an activity',
  requireAuth: true,
  props: {
    activityId: activityIdProp(),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { activityId: string; page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(props.activityId)}/kudos`, 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const listActivityLapsAction = createAction({
  name: 'list_activity_laps',
  displayName: 'List Activity Laps',
  description: 'List laps for an activity',
  requireAuth: true,
  props: { activityId: activityIdProp() },
  async run(context) {
    const { activityId } = context.propsValue as unknown as { activityId: string }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(activityId)}/laps`)
  },
})

const getActivityZonesAction = createAction({
  name: 'get_activity_zones',
  displayName: 'Get Activity Zones',
  description: 'Get heart-rate and power zones for an activity',
  requireAuth: true,
  props: { activityId: activityIdProp() },
  async run(context) {
    const { activityId } = context.propsValue as unknown as { activityId: string }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(activityId)}/zones`)
  },
})

const getActivityStreamsAction = createAction({
  name: 'get_activity_streams',
  displayName: 'Get Activity Streams',
  description: 'Get detailed stream data such as time, distance, latlng, altitude, velocity, watts, and heartrate',
  requireAuth: true,
  props: {
    activityId: activityIdProp(),
    keys: Property.Array({ displayName: 'Stream Keys', description: 'Stream keys, for example time, distance, latlng, altitude, velocity_smooth, heartrate, watts.', required: true }),
    keyByType: Property.Checkbox({ displayName: 'Key By Type', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { activityId: string; keys?: unknown[]; keyByType?: boolean }
    return stravaRequest(getAuth(context.auth), `/activities/${encodeSegment(props.activityId)}/streams`, 'GET', undefined, {
      keys: stringArray(props.keys)?.join(','),
      key_by_type: props.keyByType !== false,
    })
  },
})

const listAthleteClubsAction = createAction({
  name: 'list_athlete_clubs',
  displayName: 'List Athlete Clubs',
  description: 'List clubs joined by the authenticated athlete',
  requireAuth: true,
  props: {
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), '/athlete/clubs', 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const getClubAction = createAction({
  name: 'get_club',
  displayName: 'Get Club',
  description: 'Get a Strava club by ID',
  requireAuth: true,
  props: {
    clubId: Property.ShortText({ displayName: 'Club ID', required: true }),
  },
  async run(context) {
    const { clubId } = context.propsValue as unknown as { clubId: string }
    return stravaRequest(getAuth(context.auth), `/clubs/${encodeSegment(clubId)}`)
  },
})

const listClubActivitiesAction = createAction({
  name: 'list_club_activities',
  displayName: 'List Club Activities',
  description: 'List recent activities for a club',
  requireAuth: true,
  props: {
    clubId: Property.ShortText({ displayName: 'Club ID', required: true }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clubId: string; page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), `/clubs/${encodeSegment(props.clubId)}/activities`, 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const getGearAction = createAction({
  name: 'get_gear',
  displayName: 'Get Gear',
  description: 'Get bike or shoe details by gear ID',
  requireAuth: true,
  props: {
    gearId: Property.ShortText({ displayName: 'Gear ID', required: true }),
  },
  async run(context) {
    const { gearId } = context.propsValue as unknown as { gearId: string }
    return stravaRequest(getAuth(context.auth), `/gear/${encodeSegment(gearId)}`)
  },
})

const listRoutesAction = createAction({
  name: 'list_routes',
  displayName: 'List Routes',
  description: 'List routes for an athlete',
  requireAuth: true,
  props: {
    athleteId: athleteIdProp(),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { athleteId: string; page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), `/athletes/${encodeSegment(props.athleteId)}/routes`, 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const getRouteAction = createAction({
  name: 'get_route',
  displayName: 'Get Route',
  description: 'Get route details',
  requireAuth: true,
  props: {
    routeId: Property.ShortText({ displayName: 'Route ID', required: true }),
  },
  async run(context) {
    const { routeId } = context.propsValue as unknown as { routeId: string }
    return stravaRequest(getAuth(context.auth), `/routes/${encodeSegment(routeId)}`)
  },
})

const exportRouteGpxAction = createAction({
  name: 'export_route_gpx',
  displayName: 'Export Route GPX',
  description: 'Export a route as GPX XML',
  requireAuth: true,
  props: {
    routeId: Property.ShortText({ displayName: 'Route ID', required: true }),
  },
  async run(context) {
    const { routeId } = context.propsValue as unknown as { routeId: string }
    return stravaRequest(getAuth(context.auth), `/routes/${encodeSegment(routeId)}/export_gpx`, 'GET', undefined, undefined, { accept: 'application/gpx+xml' })
  },
})

const exportRouteTcxAction = createAction({
  name: 'export_route_tcx',
  displayName: 'Export Route TCX',
  description: 'Export a route as TCX XML',
  requireAuth: true,
  props: {
    routeId: Property.ShortText({ displayName: 'Route ID', required: true }),
  },
  async run(context) {
    const { routeId } = context.propsValue as unknown as { routeId: string }
    return stravaRequest(getAuth(context.auth), `/routes/${encodeSegment(routeId)}/export_tcx`, 'GET', undefined, undefined, { accept: 'application/vnd.garmin.tcx+xml' })
  },
})

const exploreSegmentsAction = createAction({
  name: 'explore_segments',
  displayName: 'Explore Segments',
  description: 'Explore popular segments inside a bounding box',
  requireAuth: true,
  props: {
    southWestLatitude: Property.Number({ displayName: 'Southwest Latitude', required: true }),
    southWestLongitude: Property.Number({ displayName: 'Southwest Longitude', required: true }),
    northEastLatitude: Property.Number({ displayName: 'Northeast Latitude', required: true }),
    northEastLongitude: Property.Number({ displayName: 'Northeast Longitude', required: true }),
    activityType: Property.StaticDropdown({
      displayName: 'Activity Type',
      required: false,
      defaultValue: 'riding',
      options: {
        options: [
          { label: 'Riding', value: 'riding' },
          { label: 'Running', value: 'running' },
        ],
      },
    }),
    minCategory: Property.Number({ displayName: 'Minimum Climb Category', required: false }),
    maxCategory: Property.Number({ displayName: 'Maximum Climb Category', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      southWestLatitude: number
      southWestLongitude: number
      northEastLatitude: number
      northEastLongitude: number
      activityType?: string
      minCategory?: number
      maxCategory?: number
    }
    return stravaRequest(getAuth(context.auth), '/segments/explore', 'GET', undefined, {
      bounds: [props.southWestLatitude, props.southWestLongitude, props.northEastLatitude, props.northEastLongitude].join(','),
      activity_type: props.activityType || 'riding',
      min_cat: props.minCategory,
      max_cat: props.maxCategory,
    })
  },
})

const getSegmentAction = createAction({
  name: 'get_segment',
  displayName: 'Get Segment',
  description: 'Get segment details',
  requireAuth: true,
  props: {
    segmentId: Property.ShortText({ displayName: 'Segment ID', required: true }),
  },
  async run(context) {
    const { segmentId } = context.propsValue as unknown as { segmentId: string }
    return stravaRequest(getAuth(context.auth), `/segments/${encodeSegment(segmentId)}`)
  },
})

const listStarredSegmentsAction = createAction({
  name: 'list_starred_segments',
  displayName: 'List Starred Segments',
  description: 'List the authenticated athlete starred segments',
  requireAuth: true,
  props: {
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return stravaRequest(getAuth(context.auth), '/segments/starred', 'GET', undefined, {
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const starSegmentAction = createAction({
  name: 'star_segment',
  displayName: 'Star or Unstar Segment',
  description: 'Star or unstar a segment',
  requireAuth: true,
  props: {
    segmentId: Property.ShortText({ displayName: 'Segment ID', required: true }),
    starred: Property.Checkbox({ displayName: 'Starred', required: true }),
  },
  async run(context) {
    const { segmentId, starred } = context.propsValue as unknown as { segmentId: string; starred: boolean }
    return stravaRequest(getAuth(context.auth), `/segments/${encodeSegment(segmentId)}/starred`, 'PUT', { starred })
  },
})

const listSegmentEffortsAction = createAction({
  name: 'list_segment_efforts',
  displayName: 'List Segment Efforts',
  description: 'List efforts for a segment, optionally bounded by time',
  requireAuth: true,
  props: {
    segmentId: Property.ShortText({ displayName: 'Segment ID', required: true }),
    startDateLocal: Property.ShortText({ displayName: 'Start Date Local', required: false }),
    endDateLocal: Property.ShortText({ displayName: 'End Date Local', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      segmentId: string
      startDateLocal?: string
      endDateLocal?: string
      page?: number
      perPage?: number
    }
    return stravaRequest(getAuth(context.auth), '/segment_efforts', 'GET', undefined, {
      segment_id: props.segmentId,
      start_date_local: props.startDateLocal,
      end_date_local: props.endDateLocal,
      page: props.page || 1,
      per_page: props.perPage || 30,
    })
  },
})

const getSegmentEffortAction = createAction({
  name: 'get_segment_effort',
  displayName: 'Get Segment Effort',
  description: 'Get a segment effort by ID',
  requireAuth: true,
  props: {
    segmentEffortId: Property.ShortText({ displayName: 'Segment Effort ID', required: true }),
  },
  async run(context) {
    const { segmentEffortId } = context.propsValue as unknown as { segmentEffortId: string }
    return stravaRequest(getAuth(context.auth), `/segment_efforts/${encodeSegment(segmentEffortId)}`)
  },
})

const uploadActivityAction = createAction({
  name: 'upload_activity',
  displayName: 'Upload Activity File',
  description: 'Upload a FIT, TCX, GPX, or zipped activity file to Strava',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Activity File', required: true }),
    dataType: Property.StaticDropdown({
      displayName: 'Data Type',
      required: true,
      options: {
        options: [
          { label: 'FIT', value: 'fit' },
          { label: 'FIT.GZ', value: 'fit.gz' },
          { label: 'TCX', value: 'tcx' },
          { label: 'TCX.GZ', value: 'tcx.gz' },
          { label: 'GPX', value: 'gpx' },
          { label: 'GPX.GZ', value: 'gpx.gz' },
        ],
      },
    }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    trainer: Property.Checkbox({ displayName: 'Trainer', required: false }),
    commute: Property.Checkbox({ displayName: 'Commute', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      file: unknown
      dataType: string
      name?: string
      description?: string
      trainer?: boolean
      commute?: boolean
      externalId?: string
    }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.externalId || `activity.${props.dataType}`, defaultMimeType: 'application/octet-stream' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename || `activity.${props.dataType}`)
    form.append('data_type', props.dataType)
    for (const [key, value] of Object.entries(cleanBody({
      name: props.name,
      description: props.description,
      trainer: props.trainer,
      commute: props.commute,
      external_id: props.externalId,
    }))) {
      form.append(key, String(value))
    }
    return stravaMultipartRequest(getAuth(context.auth), '/uploads', form)
  },
})

const getUploadAction = createAction({
  name: 'get_upload',
  displayName: 'Get Upload',
  description: 'Get processing status for an activity upload',
  requireAuth: true,
  props: {
    uploadId: Property.ShortText({ displayName: 'Upload ID', required: true }),
  },
  async run(context) {
    const { uploadId } = context.propsValue as unknown as { uploadId: string }
    return stravaRequest(getAuth(context.auth), `/uploads/${encodeSegment(uploadId)}`)
  },
})

const listPushSubscriptionsAction = createAction({
  name: 'list_push_subscriptions',
  displayName: 'List Push Subscriptions',
  description: 'List push subscriptions for a Strava app',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID Override', required: false }),
    clientSecret: Property.ShortText({ displayName: 'Client Secret Override', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const creds = appCredentials(auth, context.propsValue as unknown as { clientId?: string; clientSecret?: string })
    return stravaRequest(auth, '/push_subscriptions', 'GET', undefined, {
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    }, { authMode: 'none' })
  },
})

const createPushSubscriptionAction = createAction({
  name: 'create_push_subscription',
  displayName: 'Create Push Subscription',
  description: 'Create an app-level Strava push subscription. Strava validates the callback URL with a GET challenge.',
  requireAuth: true,
  props: {
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    verifyToken: Property.ShortText({ displayName: 'Verify Token Override', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID Override', required: false }),
    clientSecret: Property.ShortText({ displayName: 'Client Secret Override', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as unknown as { callbackUrl: string; clientId?: string; clientSecret?: string; verifyToken?: string }
    const creds = appCredentials(auth, props)
    if (!props.callbackUrl) throw new Error('Callback URL is required.')
    const verifyToken = creds.verifyToken || 'weavz-strava'
    return stravaRequest(auth, '/push_subscriptions', 'POST', {
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      callback_url: props.callbackUrl,
      verify_token: verifyToken,
    }, undefined, { authMode: 'none', bodyType: 'form' })
  },
})

const deletePushSubscriptionAction = createAction({
  name: 'delete_push_subscription',
  displayName: 'Delete Push Subscription',
  description: 'Delete a Strava push subscription by subscription ID',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID Override', required: false }),
    clientSecret: Property.ShortText({ displayName: 'Client Secret Override', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as unknown as { subscriptionId: string; clientId?: string; clientSecret?: string }
    const creds = appCredentials(auth, props)
    return stravaRequest(auth, `/push_subscriptions/${encodeSegment(props.subscriptionId)}`, 'DELETE', undefined, {
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    }, { authMode: 'none' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any Strava API endpoint with the connected OAuth token',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /, for example /athlete/activities.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: Record<string, unknown>; body?: RequestBody }
    return stravaRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, objectValue(props.queryParams))
  },
})

async function pollActivities(context: any, mode: 'new' | 'updated' | 'new_or_updated') {
  const props = context.propsValue as { beforeEpoch?: number; afterEpoch?: number; page?: number; perPage?: number }
  const data = await stravaRequest(getAuth(context.auth), '/athlete/activities', 'GET', undefined, {
    before: props.beforeEpoch,
    after: props.afterEpoch,
    page: props.page || 1,
    per_page: props.perPage || 30,
  })
  const activities = arrayValue(data).filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const previous = objectValue(await context.store.get('activityState')) ?? {}
  const nextState: Record<string, string> = { ...previous as Record<string, string> }
  const changed: Record<string, unknown>[] = []
  for (const [index, activity] of activities.entries()) {
    const id = activityId(activity, String(index))
    const timestamp = activityTimestamp(activity)
    const priorTimestamp = previous[id]
    nextState[id] = timestamp
    const isNew = !hasValue(priorTimestamp)
    const isUpdated = hasValue(priorTimestamp) && priorTimestamp !== timestamp
    if ((mode === 'new' && isNew) || (mode === 'updated' && isUpdated) || (mode === 'new_or_updated' && (isNew || isUpdated))) {
      changed.push({
        ...activity,
        _change_type: isNew ? 'created' : 'updated',
        _dedupe_key: `activity:${id}:${timestamp || 'unknown'}`,
      })
    }
  }
  await context.store.put('activityState', nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

function webhookChallengeResult(context: any, verifyToken?: string) {
  const query = webhookQuery(context)
  const challenge = query['hub.challenge']
  if (!hasValue(challenge)) return undefined
  const incomingVerifyToken = query['hub.verify_token']
  if (verifyToken && incomingVerifyToken !== verifyToken) return []
  return [{
    'hub.challenge': String(challenge),
    _verification: true,
    _dedupe_key: `strava:challenge:${challenge}`,
  }]
}

function filterPushEvent(body: Record<string, unknown>, props: {
  objectType?: string
  aspectTypes?: string[]
  ownerId?: string
  objectId?: string
  subscriptionId?: string
}) {
  if (props.objectType && body.object_type !== props.objectType) return false
  if (props.aspectTypes?.length && !props.aspectTypes.includes(String(body.aspect_type ?? ''))) return false
  if (props.ownerId && String(body.owner_id ?? '') !== props.ownerId) return false
  if (props.objectId && String(body.object_id ?? '') !== props.objectId) return false
  if (props.subscriptionId && String(body.subscription_id ?? '') !== props.subscriptionId) return false
  return true
}

function pushEventOutput(body: Record<string, unknown>) {
  return [{ ...body, _dedupe_key: eventDedupeKey(body) }]
}

const newActivityTrigger = createTrigger({
  name: 'new_activity',
  displayName: 'New Activity',
  description: 'Poll for activities that appear after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...optionalActivityTimeProps(),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  sampleData: {
    id: 1234567890,
    name: 'Morning Run',
    sport_type: 'Run',
    start_date: '2026-06-08T06:30:00Z',
    _change_type: 'created',
    _dedupe_key: 'activity:1234567890:2026-06-08T06:30:00Z',
  },
  async onEnable(context) {
    await context.store.put('activityState', {})
  },
  async onDisable(context) {
    await context.store.delete('activityState')
  },
  async run(context) {
    return pollActivities(context, 'new')
  },
})

const updatedActivityTrigger = createTrigger({
  name: 'activity_updated',
  displayName: 'Activity Updated',
  description: 'Poll for activity records whose timestamp changed after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...optionalActivityTimeProps(),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  sampleData: {
    id: 1234567890,
    name: 'Morning Run',
    sport_type: 'Run',
    start_date: '2026-06-08T06:30:00Z',
    _change_type: 'updated',
    _dedupe_key: 'activity:1234567890:2026-06-08T06:30:00Z',
  },
  async onEnable(context) {
    await context.store.put('activityState', {})
  },
  async onDisable(context) {
    await context.store.delete('activityState')
  },
  async run(context) {
    return pollActivities(context, 'updated')
  },
})

const newOrUpdatedActivityTrigger = createTrigger({
  name: 'new_or_updated_activity',
  displayName: 'New or Updated Activity',
  description: 'Poll for new or changed activities after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...optionalActivityTimeProps(),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  sampleData: {
    id: 1234567890,
    name: 'Morning Run',
    sport_type: 'Run',
    start_date: '2026-06-08T06:30:00Z',
    _change_type: 'created',
    _dedupe_key: 'activity:1234567890:2026-06-08T06:30:00Z',
  },
  async onEnable(context) {
    await context.store.put('activityState', {})
  },
  async onDisable(context) {
    await context.store.delete('activityState')
  },
  async run(context) {
    return pollActivities(context, 'new_or_updated')
  },
})

const pushEventReceivedTrigger = createTrigger({
  name: 'push_event_received',
  displayName: 'Push Event Received',
  description: 'Receive manually configured Strava push subscription events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    verifyToken: Property.ShortText({ displayName: 'Verify Token', description: 'Optional token to validate Strava challenge requests.', required: false }),
    objectType: Property.StaticDropdown({
      displayName: 'Object Type',
      required: false,
      options: {
        options: [
          { label: 'Activity', value: 'activity' },
          { label: 'Athlete', value: 'athlete' },
        ],
      },
    }),
    aspectTypes: Property.Array({ displayName: 'Aspect Types', description: 'Filter aspect_type values such as create, update, delete.', required: false }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: false }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: false }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: false }),
  },
  sampleData: {
    object_type: 'activity',
    object_id: 1234567890,
    aspect_type: 'create',
    owner_id: 111111,
    subscription_id: 999,
    event_time: 1780916082,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      verifyToken?: string
      objectType?: string
      aspectTypes?: unknown[]
      ownerId?: string
      objectId?: string
      subscriptionId?: string
    }
    const challenge = webhookChallengeResult(context, props.verifyToken)
    if (challenge) return challenge
    const body = webhookBody(context)
    if (!filterPushEvent(body, {
      objectType: props.objectType,
      aspectTypes: stringArray(props.aspectTypes),
      ownerId: props.ownerId,
      objectId: props.objectId,
      subscriptionId: props.subscriptionId,
    })) return []
    return pushEventOutput(body)
  },
})

const activityPushEventReceivedTrigger = createTrigger({
  name: 'activity_push_event_received',
  displayName: 'Activity Push Event Received',
  description: 'Receive Strava push events for activity create, update, or delete changes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    verifyToken: Property.ShortText({ displayName: 'Verify Token', required: false }),
    aspectTypes: Property.Array({ displayName: 'Aspect Types', required: false, defaultValue: ['create', 'update', 'delete'] }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: false }),
    activityId: Property.ShortText({ displayName: 'Activity ID', required: false }),
  },
  sampleData: {
    object_type: 'activity',
    object_id: 1234567890,
    aspect_type: 'update',
    owner_id: 111111,
    event_time: 1780916082,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { verifyToken?: string; aspectTypes?: unknown[]; ownerId?: string; activityId?: string }
    const challenge = webhookChallengeResult(context, props.verifyToken)
    if (challenge) return challenge
    const body = webhookBody(context)
    if (!filterPushEvent(body, {
      objectType: 'activity',
      aspectTypes: stringArray(props.aspectTypes),
      ownerId: props.ownerId,
      objectId: props.activityId,
    })) return []
    return pushEventOutput(body)
  },
})

const athletePushEventReceivedTrigger = createTrigger({
  name: 'athlete_push_event_received',
  displayName: 'Athlete Push Event Received',
  description: 'Receive Strava push events for athlete authorization changes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    verifyToken: Property.ShortText({ displayName: 'Verify Token', required: false }),
    aspectTypes: Property.Array({ displayName: 'Aspect Types', required: false, defaultValue: ['update', 'delete'] }),
    athleteId: Property.ShortText({ displayName: 'Athlete ID', required: false }),
  },
  sampleData: {
    object_type: 'athlete',
    object_id: 111111,
    aspect_type: 'update',
    owner_id: 111111,
    event_time: 1780916082,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { verifyToken?: string; aspectTypes?: unknown[]; athleteId?: string }
    const challenge = webhookChallengeResult(context, props.verifyToken)
    if (challenge) return challenge
    const body = webhookBody(context)
    if (!filterPushEvent(body, {
      objectType: 'athlete',
      aspectTypes: stringArray(props.aspectTypes),
      objectId: props.athleteId,
    })) return []
    return pushEventOutput(body)
  },
})

export const strava = createPiece({
  displayName: 'Strava',
  description: 'Manage Strava athletes, activities, routes, segments, clubs, uploads, and push events',
  logoUrl: 'https://cdn.activepieces.com/pieces/strava.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: stravaAuth,
  actions: [
    getAuthenticatedAthleteAction,
    getAthleteStatsAction,
    getAthleteZonesAction,
    listActivitiesAction,
    getActivityAction,
    createActivityAction,
    updateActivityAction,
    deleteActivityAction,
    listActivityCommentsAction,
    listActivityKudoersAction,
    listActivityLapsAction,
    getActivityZonesAction,
    getActivityStreamsAction,
    listAthleteClubsAction,
    getClubAction,
    listClubActivitiesAction,
    getGearAction,
    listRoutesAction,
    getRouteAction,
    exportRouteGpxAction,
    exportRouteTcxAction,
    exploreSegmentsAction,
    getSegmentAction,
    listStarredSegmentsAction,
    starSegmentAction,
    listSegmentEffortsAction,
    getSegmentEffortAction,
    uploadActivityAction,
    getUploadAction,
    listPushSubscriptionsAction,
    createPushSubscriptionAction,
    deletePushSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [
    newActivityTrigger,
    updatedActivityTrigger,
    newOrUpdatedActivityTrigger,
    pushEventReceivedTrigger,
    activityPushEventReceivedTrigger,
    athletePushEventReceivedTrigger,
  ],
})
