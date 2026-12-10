import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type PostHogAuth = {
  projectToken: string
  personalApiKey: string
  apiHost?: string
  ingestionHost?: string
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function postHogHosts(auth: PostHogAuth) {
  return {
    apiHost: trimTrailingSlash(auth.apiHost || 'https://us.posthog.com'),
    ingestionHost: trimTrailingSlash(auth.ingestionHost || 'https://us.i.posthog.com'),
  }
}

function getAuth(auth: unknown): PostHogAuth {
  return customAuthPropsWithLegacySecret<PostHogAuth>(
    auth,
    secret => ({ projectToken: secret, personalApiKey: secret }),
    'PostHog authentication',
  )
}

function parseObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object`)
}

async function parseResponse(response: Response) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) {
    throw new Error(`PostHog API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function postHogPrivateRequest(auth: PostHogAuth, path: string, init?: RequestInit) {
  const { apiHost } = postHogHosts(auth)
  const response = await fetch(`${apiHost}${path}`, {
    ...init,
    headers: {
      'Authorization': `Bearer ${auth.personalApiKey}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  })
  return parseResponse(response)
}

const captureEventAction = createAction({
  name: 'capture_event',
  displayName: 'Capture Event',
  description: 'Send one event to PostHog using the Capture API',
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event Name', required: true }),
    distinctId: Property.ShortText({ displayName: 'Distinct ID', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'Optional ISO 8601 timestamp', required: false }),
    processPersonProfile: Property.Checkbox({ displayName: 'Process Person Profile', description: 'Create or update the person profile for this event', required: false, defaultValue: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { ingestionHost } = postHogHosts(auth)
    const props = context.propsValue as unknown as {
      event: string
      distinctId: string
      properties?: Record<string, unknown>
      timestamp?: string
      processPersonProfile?: boolean
    }
    const eventProperties = {
      ...(parseObject(props.properties, 'Properties') || {}),
      distinct_id: props.distinctId,
      $process_person_profile: props.processPersonProfile !== false,
    }
    const response = await fetch(`${ingestionHost}/i/v0/e/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: auth.projectToken,
        event: props.event,
        distinct_id: props.distinctId,
        properties: eventProperties,
        ...(props.timestamp && { timestamp: props.timestamp }),
      }),
    })
    return parseResponse(response)
  },
})

const identifyPersonAction = createAction({
  name: 'identify_person',
  displayName: 'Identify Person',
  description: 'Create or update a PostHog person profile using the $identify capture event',
  requireAuth: true,
  props: {
    distinctId: Property.ShortText({ displayName: 'Distinct ID', required: true }),
    personProperties: Property.Json({ displayName: 'Person Properties', required: true }),
    setOnceProperties: Property.Json({ displayName: 'Set Once Properties', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { ingestionHost } = postHogHosts(auth)
    const props = context.propsValue as unknown as {
      distinctId: string
      personProperties: Record<string, unknown>
      setOnceProperties?: Record<string, unknown>
    }
    const response = await fetch(`${ingestionHost}/i/v0/e/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: auth.projectToken,
        event: '$identify',
        distinct_id: props.distinctId,
        properties: {
          distinct_id: props.distinctId,
          $set: parseObject(props.personProperties, 'Person Properties') || {},
          ...(props.setOnceProperties && { $set_once: parseObject(props.setOnceProperties, 'Set Once Properties') }),
        },
      }),
    })
    return parseResponse(response)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects for a PostHog organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { organizationId, search, limit, offset } = context.propsValue as unknown as {
      organizationId: string
      search?: string
      limit?: number
      offset?: number
    }
    const params = new URLSearchParams()
    params.set('limit', String(Math.min(Math.max(Number(limit ?? 50), 1), 100)))
    if (offset !== undefined) params.set('offset', String(Math.max(Number(offset), 0)))
    if (search) params.set('search', search)
    return postHogPrivateRequest(getAuth(context.auth), `/api/organizations/${encodeURIComponent(organizationId)}/projects/?${params}`)
  },
})

const listPersonsAction = createAction({
  name: 'list_persons',
  displayName: 'List Persons',
  description: 'List people in a PostHog environment',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { environmentId, search, limit, offset } = context.propsValue as unknown as {
      environmentId: string
      search?: string
      limit?: number
      offset?: number
    }
    const params = new URLSearchParams()
    params.set('limit', String(Math.min(Math.max(Number(limit ?? 50), 1), 100)))
    if (offset !== undefined) params.set('offset', String(Math.max(Number(offset), 0)))
    if (search) params.set('search', search)
    return postHogPrivateRequest(getAuth(context.auth), `/api/environments/${encodeURIComponent(environmentId)}/persons/?${params}`)
  },
})

const runHogqlQueryAction = createAction({
  name: 'run_hogql_query',
  displayName: 'Run HogQL Query',
  description: 'Run a bounded read-only HogQL query in a PostHog environment',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    query: Property.LongText({ displayName: 'HogQL Query', description: 'Use SELECT queries only; a LIMIT is appended when one is not present', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { environmentId, query, limit } = context.propsValue as unknown as {
      environmentId: string
      query: string
      limit?: number
    }
    const normalizedQuery = query.trim()
    if (!/^select\b/i.test(normalizedQuery)) {
      throw new Error('Only SELECT HogQL queries are allowed')
    }
    if (/;.+/.test(normalizedQuery)) {
      throw new Error('Only one HogQL SELECT statement is allowed')
    }
    const boundedLimit = Math.min(Math.max(Number(limit ?? 100), 1), 1000)
    const finalQuery = /\blimit\s+\d+\b/i.test(normalizedQuery) ? normalizedQuery : `${normalizedQuery} LIMIT ${boundedLimit}`
    return postHogPrivateRequest(
      getAuth(context.auth),
      `/api/environments/${encodeURIComponent(environmentId)}/query/`,
      {
        method: 'POST',
        body: JSON.stringify({
          query: {
            kind: 'HogQLQuery',
            query: finalQuery,
          },
        }),
      },
    )
  },
})

export const posthog = createPiece({
  displayName: 'PostHog',
  description: 'Product analytics for events, users, projects, and HogQL insights',
  logoUrl: 'https://weavz.io/integrations/posthog.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a PostHog project token for event capture and a personal API key for read/query actions.',
    required: true,
    props: {
      projectToken: PieceAuth.SecretText({ displayName: 'Project Token', description: 'PostHog project token for capture endpoints', required: true }),
      personalApiKey: PieceAuth.SecretText({ displayName: 'Personal API Key', description: 'Personal API key with scoped read access', required: true }),
      apiHost: Property.ShortText({ displayName: 'API Host', description: 'Private API host, e.g. https://us.posthog.com or https://eu.posthog.com', required: false, defaultValue: 'https://us.posthog.com' }),
      ingestionHost: Property.ShortText({ displayName: 'Ingestion Host', description: 'Capture API host, e.g. https://us.i.posthog.com or https://eu.i.posthog.com', required: false, defaultValue: 'https://us.i.posthog.com' }),
    },
  }),
  actions: [captureEventAction, identifyPersonAction, listProjectsAction, listPersonsAction, runHogqlQueryAction],
  triggers: [],
})
