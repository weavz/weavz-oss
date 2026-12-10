import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type MixpanelAuth = {
  projectToken: string
  serviceAccountUsername?: string
  serviceAccountSecret?: string
  ingestionHost?: string
  queryHost?: string
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function mixpanelHosts(auth: MixpanelAuth) {
  return {
    ingestionHost: trimTrailingSlash(auth.ingestionHost || 'https://api.mixpanel.com'),
    queryHost: trimTrailingSlash(auth.queryHost || 'https://mixpanel.com'),
  }
}

function getAuth(auth: unknown): MixpanelAuth {
  return customAuthPropsWithLegacySecret<MixpanelAuth>(
    auth,
    projectToken => ({ projectToken }),
    'Mixpanel authentication',
  )
}

function parseObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object`)
}

async function parseResponse(response: Response, provider: string) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) {
    throw new Error(`${provider} API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function requireServiceAccount(auth: MixpanelAuth): string {
  if (!auth.serviceAccountUsername || !auth.serviceAccountSecret) {
    throw new Error('Service account username and secret are required for Mixpanel query actions')
  }
  return btoa(`${auth.serviceAccountUsername}:${auth.serviceAccountSecret}`)
}

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Send one event to Mixpanel using the Track API',
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event Name', required: true }),
    distinctId: Property.ShortText({ displayName: 'Distinct ID', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
    timestamp: Property.Number({ displayName: 'Unix Timestamp', description: 'Optional event time in seconds since epoch', required: false }),
    ip: Property.Checkbox({ displayName: 'Use Request IP', description: 'Let Mixpanel derive location from the request IP', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { ingestionHost } = mixpanelHosts(auth)
    const props = context.propsValue as unknown as {
      event: string
      distinctId: string
      properties?: Record<string, unknown>
      timestamp?: number
      ip?: boolean
    }
    const params = new URLSearchParams({ verbose: '1' })
    if (props.ip) params.set('ip', '1')
    const response = await fetch(`${ingestionHost}/track?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: props.event,
        properties: {
          token: auth.projectToken,
          distinct_id: props.distinctId,
          ...(props.timestamp !== undefined && { time: props.timestamp }),
          ...(parseObject(props.properties, 'Properties') || {}),
        },
      }),
    })
    return parseResponse(response, 'Mixpanel')
  },
})

const setProfilePropertiesAction = createAction({
  name: 'set_profile_properties',
  displayName: 'Set Profile Properties',
  description: 'Set properties on a Mixpanel user profile',
  requireAuth: true,
  props: {
    distinctId: Property.ShortText({ displayName: 'Distinct ID', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: true }),
    ip: Property.ShortText({ displayName: 'IP Address', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { ingestionHost } = mixpanelHosts(auth)
    const props = context.propsValue as unknown as {
      distinctId: string
      properties: Record<string, unknown>
      ip?: string
    }
    const response = await fetch(`${ingestionHost}/engage#profile-set`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        $token: auth.projectToken,
        $distinct_id: props.distinctId,
        $set: parseObject(props.properties, 'Properties') || {},
        ...(props.ip && { $ip: props.ip }),
      }),
    })
    return parseResponse(response, 'Mixpanel')
  },
})

const queryProfilesAction = createAction({
  name: 'query_profiles',
  displayName: 'Query Profiles',
  description: 'Query Mixpanel profiles with optional paging',
  requireAuth: true,
  props: {
    projectId: Property.Number({ displayName: 'Project ID', required: true }),
    distinctId: Property.ShortText({ displayName: 'Distinct ID', required: false }),
    where: Property.LongText({ displayName: 'Where Expression', required: false }),
    outputProperties: Property.Array({ displayName: 'Output Properties', required: false }),
    sessionId: Property.ShortText({ displayName: 'Session ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { queryHost } = mixpanelHosts(auth)
    const props = context.propsValue as unknown as {
      projectId: number
      distinctId?: string
      where?: string
      outputProperties?: string[]
      sessionId?: string
      page?: number
    }
    const params = new URLSearchParams({ project_id: String(props.projectId) })
    const form = new URLSearchParams()
    if (props.distinctId) form.set('distinct_id', props.distinctId)
    if (props.where) form.set('where', props.where)
    if (props.outputProperties?.length) form.set('output_properties', JSON.stringify(props.outputProperties))
    if (props.sessionId) form.set('session_id', props.sessionId)
    if (props.page !== undefined) form.set('page', String(props.page))
    const response = await fetch(`${queryHost}/api/query/engage?${params}`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${requireServiceAccount(auth)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
    })
    return parseResponse(response, 'Mixpanel')
  },
})

const querySavedReportAction = createAction({
  name: 'query_saved_report',
  displayName: 'Query Saved Report',
  description: 'Get data from a saved Mixpanel Insights report',
  requireAuth: true,
  props: {
    projectId: Property.Number({ displayName: 'Project ID', required: true }),
    bookmarkId: Property.Number({ displayName: 'Bookmark ID', required: true }),
    workspaceId: Property.Number({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { queryHost } = mixpanelHosts(auth)
    const props = context.propsValue as unknown as {
      projectId: number
      bookmarkId: number
      workspaceId?: number
    }
    const params = new URLSearchParams({
      project_id: String(props.projectId),
      bookmark_id: String(props.bookmarkId),
    })
    if (props.workspaceId !== undefined) params.set('workspace_id', String(props.workspaceId))
    const response = await fetch(`${queryHost}/api/query/insights?${params}`, {
      headers: { 'Authorization': `Basic ${requireServiceAccount(auth)}` },
    })
    return parseResponse(response, 'Mixpanel')
  },
})

export const mixpanel = createPiece({
  displayName: 'Mixpanel',
  description: 'Product analytics for event tracking, profiles, and saved reports',
  logoUrl: 'https://weavz.io/integrations/mixpanel.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a project token for ingestion and optional service account credentials for query actions.',
    required: true,
    props: {
      projectToken: PieceAuth.SecretText({ displayName: 'Project Token', required: true }),
      serviceAccountUsername: Property.ShortText({ displayName: 'Service Account Username', description: 'Required for query actions', required: false }),
      serviceAccountSecret: PieceAuth.SecretText({ displayName: 'Service Account Secret', description: 'Required for query actions', required: false }),
      ingestionHost: Property.ShortText({ displayName: 'Ingestion Host', description: 'Use https://api-eu.mixpanel.com for EU projects', required: false, defaultValue: 'https://api.mixpanel.com' }),
      queryHost: Property.ShortText({ displayName: 'Query Host', description: 'Use https://eu.mixpanel.com for EU projects', required: false, defaultValue: 'https://mixpanel.com' }),
    },
  }),
  actions: [trackEventAction, setProfilePropertiesAction, queryProfilesAction, querySavedReportAction],
  triggers: [],
})
