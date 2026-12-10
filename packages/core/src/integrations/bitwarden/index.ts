import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type BitwardenAuthValue = {
  access_token?: string
  props?: {
    apiBaseUrl?: string
    identityBaseUrl?: string
  }
}

const DEFAULT_API_BASE_URL = 'https://api.bitwarden.com'
const DEFAULT_IDENTITY_BASE_URL = 'https://identity.bitwarden.com'

const bitwardenAuth = PieceAuth.OAuth2({
  displayName: 'Bitwarden Public API OAuth2',
  description: 'Connect Bitwarden through a Public API client-credentials app configured in Weavz. Do not enter OAuth client credentials in action props.',
  required: true,
  props: {
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: `Bitwarden Public API base URL. Default: ${DEFAULT_API_BASE_URL}`,
      required: false,
      defaultValue: DEFAULT_API_BASE_URL,
    }),
    identityBaseUrl: Property.ShortText({
      displayName: 'Identity Base URL',
      description: `Bitwarden identity base URL for token exchange. Default: ${DEFAULT_IDENTITY_BASE_URL}`,
      required: true,
      defaultValue: DEFAULT_IDENTITY_BASE_URL,
    }),
  },
  authUrl: 'https://vault.bitwarden.com',
  tokenUrl: '{identityBaseUrl}/connect/token',
  scope: ['api.organization'],
})
;(bitwardenAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(bitwardenAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    result[key] = value
  }
  return result
}

function bitwardenApiBaseUrl(auth: unknown): string {
  const value = auth as BitwardenAuthValue | undefined
  const apiBaseUrl = value?.props?.apiBaseUrl?.trim() || DEFAULT_API_BASE_URL
  return normalizePublicHttpsServiceUrl(apiBaseUrl, 'Bitwarden API base URL')
}

function encodeSegment(value: string, label = 'ID'): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[/?#\\\0]/.test(trimmed)) {
    throw new Error(`Bitwarden ${label} must be a single path segment.`)
  }
  return encodeURIComponent(trimmed)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const suffix = params.toString()
  if (!suffix) return path
  return `${path}${path.includes('?') ? '&' : '?'}${suffix}`
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return text
    }
  }
  return text
}

async function bitwardenRequest(auth: unknown, path: string): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Bitwarden request path must start with "/".')
  const response = await fetch(`${bitwardenApiBaseUrl(auth)}${path}`, {
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Bitwarden OAuth access token')}`,
      Accept: 'application/json',
    },
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`Bitwarden Public API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function extractItems(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  if (Array.isArray(object.data)) return object.data as JsonObject[]
  if (Array.isArray(object.items)) return object.items as JsonObject[]
  if (Array.isArray(object.results)) return object.results as JsonObject[]
  return []
}

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Bitwarden organization members with continuation-token pagination.',
  requireAuth: true,
  props: {
    continuationToken: Property.LongText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const { continuationToken } = context.propsValue as { continuationToken?: string }
    return bitwardenRequest(context.auth, appendQuery('/public/members', compact({ continuationToken })))
  },
})

const getMemberAction = createAction({
  name: 'get_member',
  displayName: 'Get Member',
  description: 'Retrieve one Bitwarden organization member by ID.',
  requireAuth: true,
  props: {
    memberId: Property.ShortText({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const { memberId } = context.propsValue as { memberId: string }
    return bitwardenRequest(context.auth, `/public/members/${encodeSegment(memberId, 'member ID')}`)
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Bitwarden organization groups with continuation-token pagination.',
  requireAuth: true,
  props: {
    continuationToken: Property.LongText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const { continuationToken } = context.propsValue as { continuationToken?: string }
    return bitwardenRequest(context.auth, appendQuery('/public/groups', compact({ continuationToken })))
  },
})

const getGroupAction = createAction({
  name: 'get_group',
  displayName: 'Get Group',
  description: 'Retrieve one Bitwarden organization group by ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return bitwardenRequest(context.auth, `/public/groups/${encodeSegment(groupId, 'group ID')}`)
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Bitwarden organization collections. This returns collection metadata, not vault item values.',
  requireAuth: true,
  props: {
    continuationToken: Property.LongText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const { continuationToken } = context.propsValue as { continuationToken?: string }
    return bitwardenRequest(context.auth, appendQuery('/public/collections', compact({ continuationToken })))
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Retrieve one Bitwarden collection by ID.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  async run(context) {
    const { collectionId } = context.propsValue as { collectionId: string }
    return bitwardenRequest(context.auth, `/public/collections/${encodeSegment(collectionId, 'collection ID')}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Bitwarden organization event logs with optional time bounds and continuation-token pagination.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start Time', description: 'RFC 3339 timestamp.', required: false }),
    end: Property.ShortText({ displayName: 'End Time', description: 'RFC 3339 timestamp.', required: false }),
    continuationToken: Property.LongText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { start?: string; end?: string; continuationToken?: string }
    return bitwardenRequest(context.auth, appendQuery('/public/events', compact({
      start: props.continuationToken ? undefined : props.start,
      end: props.continuationToken ? undefined : props.end,
      continuationToken: props.continuationToken,
    })))
  },
})

const listPoliciesAction = createAction({
  name: 'list_policies',
  displayName: 'List Policies',
  description: 'List Bitwarden organization policies.',
  requireAuth: true,
  props: {
    continuationToken: Property.LongText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const { continuationToken } = context.propsValue as { continuationToken?: string }
    return bitwardenRequest(context.auth, appendQuery('/public/policies', compact({ continuationToken })))
  },
})

const newEventTrigger = createTrigger({
  name: 'new_event',
  displayName: 'New Event',
  description: 'Poll Bitwarden organization event logs. The first run establishes a baseline timestamp.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    lookbackMinutes: Property.Number({ displayName: 'Initial Lookback Minutes', required: false, defaultValue: 0 }),
  },
  sampleData: {
    type: 1000,
    itemId: null,
    memberId: 'member-id',
    date: '2026-06-21T12:00:00Z',
    _dedupe_key: 'bitwarden:event:1000:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    const { lookbackMinutes } = context.propsValue as { lookbackMinutes?: number }
    const lookbackMs = clampInt(lookbackMinutes, 0, 0, 1440) * 60 * 1000
    await context.store.put('lastPoll', new Date(Date.now() - lookbackMs).toISOString())
    await context.store.delete('continuationToken')
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
    await context.store.delete('continuationToken')
  },
  async run(context) {
    const continuationToken = (await context.store.get('continuationToken')) as string | null
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const now = new Date().toISOString()
    const response = await bitwardenRequest(context.auth, appendQuery('/public/events', compact(
      continuationToken
        ? { continuationToken }
        : { start: lastPoll ?? now, end: now },
    ))) as JsonObject

    if (typeof response.continuationToken === 'string' && response.continuationToken) {
      await context.store.put('continuationToken', response.continuationToken)
    } else {
      await context.store.delete('continuationToken')
      await context.store.put('lastPoll', now)
    }

    return extractItems(response).map((event, index) => ({
      ...event,
      _dedupe_key: `bitwarden:event:${event.id ?? event.eventId ?? event.type ?? index}:${event.date ?? event.timestamp ?? now}`,
    }))
  },
})

export const bitwarden = createPiece({
  displayName: 'Bitwarden',
  description: 'Read Bitwarden organization members, groups, collections, policies, and event logs through the Public API.',
  logoUrl: 'https://weavz.io/integrations/bitwarden.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: bitwardenAuth,
  actions: [
    listMembersAction,
    getMemberAction,
    listGroupsAction,
    getGroupAction,
    listCollectionsAction,
    getCollectionAction,
    listEventsAction,
    listPoliciesAction,
  ],
  triggers: [newEventTrigger],
})
