import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type OneLoginAuthValue = {
  access_token?: string
  props?: {
    subdomain?: string
  }
}

const STATUS_CONFIRMATION = 'UPDATE_STATUS'

const oneloginAuth = PieceAuth.OAuth2({
  displayName: 'OneLogin OAuth2',
  description: 'Connect OneLogin through an OAuth2 client-credentials app configured in Weavz. Do not enter OAuth client credentials in action props.',
  required: true,
  props: {
    subdomain: Property.ShortText({
      displayName: 'Subdomain',
      description: 'Your OneLogin subdomain, without .onelogin.com.',
      required: true,
    }),
  },
  authUrl: 'https://{subdomain}.onelogin.com',
  tokenUrl: 'https://{subdomain}.onelogin.com/auth/oauth2/v2/token',
  scope: ['Read All'],
})
;(oneloginAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(oneloginAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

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

function encodeSegment(value: string, label = 'ID'): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[/?#\\\0]/.test(trimmed)) {
    throw new Error(`OneLogin ${label} must be a single path segment.`)
  }
  return encodeURIComponent(trimmed)
}

function oneloginSubdomain(auth: unknown): string {
  const value = auth as OneLoginAuthValue | undefined
  const subdomain = value?.props?.subdomain?.trim()
  if (!subdomain || !/^[a-z0-9][a-z0-9-]*$/i.test(subdomain)) {
    throw new Error('OneLogin subdomain is required and must not include a protocol or domain suffix.')
  }
  return subdomain.toLowerCase()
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

async function oneloginRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('OneLogin request path must start with "/".')
  const response = await fetch(`https://${oneloginSubdomain(auth)}.onelogin.com${path}`, {
    method,
    headers: {
      Authorization: `bearer:${oauthAccessToken(auth, 'OneLogin OAuth access token')}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`OneLogin API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List OneLogin users with bounded pagination and optional search filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 1000 for OneLogin API v2 pagination.', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstname: Property.ShortText({ displayName: 'First Name', required: false }),
    lastname: Property.ShortText({ displayName: 'Last Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      limit?: number
      page?: number
      username?: string
      email?: string
      firstname?: string
      lastname?: string
    }
    return oneloginRequest(context.auth, appendQuery('/api/2/users', compact({
      limit: clampInt(props.limit, 100, 1, 1000),
      page: clampInt(props.page, 1, 1, 100000),
      username: props.username,
      email: props.email,
      firstname: props.firstname,
      lastname: props.lastname,
    })))
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one OneLogin user by numeric ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return oneloginRequest(context.auth, `/api/2/users/${encodeSegment(userId, 'user ID')}`)
  },
})

const listUserAppsAction = createAction({
  name: 'list_user_apps',
  displayName: 'List User Apps',
  description: 'List apps assigned to a OneLogin user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    ignoreVisibility: Property.Checkbox({ displayName: 'Ignore Visibility', required: false, defaultValue: false }),
  },
  async run(context) {
    const { userId, ignoreVisibility } = context.propsValue as { userId: string; ignoreVisibility?: boolean }
    return oneloginRequest(
      context.auth,
      appendQuery(`/api/2/users/${encodeSegment(userId, 'user ID')}/apps`, compact({ ignore_visibility: ignoreVisibility === true ? true : undefined })),
    )
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List OneLogin groups.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { page } = context.propsValue as { page?: number }
    return oneloginRequest(context.auth, appendQuery('/api/1/groups', compact({ page: clampInt(page, 1, 1, 100000) })))
  },
})

const getGroupAction = createAction({
  name: 'get_group',
  displayName: 'Get Group',
  description: 'Retrieve one OneLogin group by numeric ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return oneloginRequest(context.auth, `/api/1/groups/${encodeSegment(groupId, 'group ID')}`)
  },
})

const listRolesAction = createAction({
  name: 'list_roles',
  displayName: 'List Roles',
  description: 'List OneLogin roles with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as { limit?: number; page?: number }
    return oneloginRequest(context.auth, appendQuery('/api/2/roles', compact({
      limit: clampInt(limit, 100, 1, 1000),
      page: clampInt(page, 1, 1, 100000),
    })))
  },
})

const listAppsAction = createAction({
  name: 'list_apps',
  displayName: 'List Apps',
  description: 'List OneLogin applications.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    name: Property.ShortText({ displayName: 'Name Search', description: 'Append * for partial searches supported by OneLogin.', required: false }),
    authMethod: Property.Number({ displayName: 'Auth Method', description: 'Optional OneLogin auth method ID.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; page?: number; name?: string; authMethod?: number }
    return oneloginRequest(context.auth, appendQuery('/api/2/apps', compact({
      limit: clampInt(props.limit, 100, 1, 1000),
      page: clampInt(props.page, 1, 1, 100000),
      name: props.name,
      auth_method: props.authMethod,
    })))
  },
})

const getAppAction = createAction({
  name: 'get_app',
  displayName: 'Get App',
  description: 'Retrieve one OneLogin app by ID.',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
  },
  async run(context) {
    const { appId } = context.propsValue as { appId: string }
    return oneloginRequest(context.auth, `/api/2/apps/${encodeSegment(appId, 'app ID')}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List OneLogin event records. Use date filters for bounded audit reads.',
  requireAuth: true,
  props: {
    since: Property.ShortText({ displayName: 'Since', description: 'Lower bound timestamp accepted by OneLogin Events API.', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'Upper bound timestamp accepted by OneLogin Events API.', required: false }),
    eventTypeId: Property.ShortText({ displayName: 'Event Type ID', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { since?: string; until?: string; eventTypeId?: string; userId?: string; page?: number }
    return oneloginRequest(context.auth, appendQuery('/api/1/events', compact({
      since: props.since,
      until: props.until,
      event_type_id: props.eventTypeId,
      user_id: props.userId,
      page: clampInt(props.page, 1, 1, 100000),
    })))
  },
})

const setUserStatusAction = createAction({
  name: 'set_user_status',
  displayName: 'Set User Status',
  description: 'Update a OneLogin user status by exact user ID. Requires confirmation.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: {
        options: [
          { label: 'Unactivated', value: 0 },
          { label: 'Active', value: 1 },
          { label: 'Suspended', value: 2 },
          { label: 'Locked', value: 3 },
        ],
      },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${STATUS_CONFIRMATION} to update the user status.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; status: number; confirmation: string }
    if (props.confirmation !== STATUS_CONFIRMATION) {
      throw new Error(`Type ${STATUS_CONFIRMATION} to update this OneLogin user status.`)
    }
    return oneloginRequest(context.auth, `/api/2/users/${encodeSegment(props.userId, 'user ID')}`, 'PUT', { status: props.status })
  },
})

const getRateLimitAction = createAction({
  name: 'get_rate_limit',
  displayName: 'Get Rate Limit',
  description: 'Return OneLogin rate-limit details for the current access token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return oneloginRequest(context.auth, '/auth/rate_limit')
  },
})

const newEventTrigger = createTrigger({
  name: 'new_event',
  displayName: 'New Event',
  description: 'Poll OneLogin events created after the previous poll. The first poll establishes a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    eventTypeId: Property.ShortText({ displayName: 'Event Type ID', required: false }),
  },
  sampleData: {
    id: 123456,
    event_type_id: 13,
    created_at: '2026-06-21T12:00:00Z',
    user_id: 12345,
    _dedupe_key: 'onelogin:event:123456',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const now = new Date().toISOString()
    const { eventTypeId } = context.propsValue as { eventTypeId?: string }
    const result = await oneloginRequest(context.auth, appendQuery('/api/1/events', compact({
      since: lastPoll,
      event_type_id: eventTypeId,
    })))
    await context.store.put('lastPoll', now)
    const events = Array.isArray(result) ? result as JsonObject[] : []
    return events.map((event, index) => ({
      ...event,
      _dedupe_key: `onelogin:event:${event.id ?? event.event_id ?? index}:${event.created_at ?? now}`,
    }))
  },
})

export const onelogin = createPiece({
  displayName: 'OneLogin',
  description: 'Manage OneLogin identity users, groups, apps, roles, events, and guarded status changes.',
  logoUrl: 'https://weavz.io/integrations/onelogin.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: oneloginAuth,
  actions: [
    listUsersAction,
    getUserAction,
    listUserAppsAction,
    listGroupsAction,
    getGroupAction,
    listRolesAction,
    listAppsAction,
    getAppAction,
    listEventsAction,
    setUserStatusAction,
    getRateLimitAction,
  ],
  triggers: [newEventTrigger],
})
