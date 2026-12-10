import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DuoAuthProps = {
  apiHost?: string
  integrationKey?: string
  secretKey?: string
}

const UPDATE_STATUS_CONFIRMATION = 'UPDATE_STATUS'
const textEncoder = new TextEncoder()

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
    throw new Error(`Duo ${label} must be a single path segment.`)
  }
  return encodeURIComponent(trimmed)
}

function duoAuth(auth: unknown): Required<DuoAuthProps> {
  const props = customAuthProps<DuoAuthProps>(auth, 'Duo Admin API credentials')
  const apiHost = props.apiHost?.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')
  const integrationKey = props.integrationKey?.trim()
  const secretKey = props.secretKey?.trim()
  if (!apiHost || /[/?#\\]/.test(apiHost)) throw new Error('Duo API hostname is required, for example api-xxxxxxxx.duosecurity.com.')
  if (!integrationKey || !secretKey) throw new Error('Duo integration key and secret key are required.')
  return { apiHost, integrationKey, secretKey }
}

function duoEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function duoParamString(params: JsonObject): string {
  return Object.entries(params)
    .filter(([, value]) => hasValue(value))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${duoEncode(key)}=${duoEncode(String(value))}`)
    .join('&')
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function base64Utf8(value: string): string {
  const bytes = textEncoder.encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha1Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(value))
  return bytesToHex(signature)
}

async function duoAuthorizationHeader(auth: Required<DuoAuthProps>, date: string, method: string, path: string, params: JsonObject): Promise<string> {
  const canonical = [
    date,
    method.toUpperCase(),
    auth.apiHost.toLowerCase(),
    path,
    duoParamString(params),
  ].join('\n')
  const signature = await hmacSha1Hex(auth.secretKey, canonical)
  return `Basic ${base64Utf8(`${auth.integrationKey}:${signature}`)}`
}

function queryPath(path: string, params: JsonObject): string {
  const query = duoParamString(params)
  return query ? `${path}?${query}` : path
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function duoRequest(authValue: unknown, path: string, method = 'GET', params: JsonObject = {}): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Duo request path must start with "/".')
  const auth = duoAuth(authValue)
  const upperMethod = method.toUpperCase()
  const date = new Date().toUTCString()
  const authorization = await duoAuthorizationHeader(auth, date, upperMethod, path, params)
  const encodedParams = duoParamString(params)
  const response = await fetch(`https://${auth.apiHost}${upperMethod === 'GET' ? queryPath(path, params) : path}`, {
    method: upperMethod,
    headers: {
      Authorization: authorization,
      Date: date,
      Accept: 'application/json',
      ...(upperMethod === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
    },
    ...(upperMethod === 'GET' || !encodedParams ? {} : { body: encodedParams }),
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`Duo Admin API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const envelope = data as JsonObject
    if (envelope.stat && envelope.stat !== 'OK') {
      throw new Error(`Duo Admin API error: ${JSON.stringify(envelope)}`)
    }
    if ('response' in envelope) return envelope.response
  }
  return data
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Duo users with optional username search and pagination.',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { username?: string; limit?: number; offset?: number }
    return duoRequest(context.auth, '/admin/v1/users', 'GET', compact({
      username: props.username,
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 1000000),
    }))
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one Duo user by user ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return duoRequest(context.auth, `/admin/v1/users/${encodeSegment(userId, 'user ID')}`)
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Duo groups.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return duoRequest(context.auth, '/admin/v1/groups', 'GET', {
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 1000000),
    })
  },
})

const getGroupAction = createAction({
  name: 'get_group',
  displayName: 'Get Group',
  description: 'Retrieve one Duo group by group ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return duoRequest(context.auth, `/admin/v1/groups/${encodeSegment(groupId, 'group ID')}`)
  },
})

const listPhonesAction = createAction({
  name: 'list_phones',
  displayName: 'List Phones',
  description: 'List Duo phones and authenticating devices.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return duoRequest(context.auth, '/admin/v1/phones', 'GET', {
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 1000000),
    })
  },
})

const getPhoneAction = createAction({
  name: 'get_phone',
  displayName: 'Get Phone',
  description: 'Retrieve one Duo phone/device by phone ID.',
  requireAuth: true,
  props: {
    phoneId: Property.ShortText({ displayName: 'Phone ID', required: true }),
  },
  async run(context) {
    const { phoneId } = context.propsValue as { phoneId: string }
    return duoRequest(context.auth, `/admin/v1/phones/${encodeSegment(phoneId, 'phone ID')}`)
  },
})

const listIntegrationsAction = createAction({
  name: 'list_integrations',
  displayName: 'List Integrations',
  description: 'List Duo protected application integrations.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return duoRequest(context.auth, '/admin/v1/integrations', 'GET', {
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 1000000),
    })
  },
})

const listAuthenticationLogsAction = createAction({
  name: 'list_authentication_logs',
  displayName: 'List Authentication Logs',
  description: 'List Duo authentication logs. Duo recommends polling no more than once per minute and has a two-minute log availability delay.',
  requireAuth: true,
  props: {
    mintime: Property.Number({ displayName: 'Min Time', description: 'Unix timestamp in milliseconds.', required: false }),
    maxtime: Property.Number({ displayName: 'Max Time', description: 'Unix timestamp in milliseconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    nextOffset: Property.ShortText({ displayName: 'Next Offset', required: false }),
    user: Property.ShortText({ displayName: 'User Filter', required: false }),
    result: Property.ShortText({ displayName: 'Result Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      mintime?: number
      maxtime?: number
      limit?: number
      nextOffset?: string
      user?: string
      result?: string
    }
    return duoRequest(context.auth, '/admin/v2/logs/authentication', 'GET', compact({
      mintime: props.mintime,
      maxtime: props.maxtime,
      limit: clampInt(props.limit, 100, 1, 1000),
      next_offset: props.nextOffset,
      user: props.user,
      result: props.result,
    }))
  },
})

const listAdministratorLogsAction = createAction({
  name: 'list_administrator_logs',
  displayName: 'List Administrator Logs',
  description: 'List Duo administrator activity logs for audit review. Duo recommends polling logs no more than once per minute.',
  requireAuth: true,
  props: {
    mintime: Property.Number({ displayName: 'Min Time', description: 'Unix timestamp in seconds.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { mintime?: number }
    return duoRequest(context.auth, '/admin/v1/logs/administrator', 'GET', compact({
      mintime: props.mintime,
    }))
  },
})

const setUserStatusAction = createAction({
  name: 'set_user_status',
  displayName: 'Set User Status',
  description: 'Update a Duo user status by exact user ID. Requires confirmation.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Bypass', value: 'bypass' },
          { label: 'Disabled', value: 'disabled' },
        ],
      },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${UPDATE_STATUS_CONFIRMATION} to update the Duo user status.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; status: string; confirmation: string }
    if (props.confirmation !== UPDATE_STATUS_CONFIRMATION) {
      throw new Error(`Type ${UPDATE_STATUS_CONFIRMATION} to update this Duo user status.`)
    }
    return duoRequest(context.auth, `/admin/v1/users/${encodeSegment(props.userId, 'user ID')}`, 'POST', { status: props.status })
  },
})

const newAuthenticationLogTrigger = createTrigger({
  name: 'new_authentication_log',
  displayName: 'New Authentication Log',
  description: 'Poll Duo authentication logs after the previous poll. The first poll establishes a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    result: Property.ShortText({ displayName: 'Result Filter', required: false }),
  },
  sampleData: {
    isotimestamp: '2026-06-21T12:00:00.000000+00:00',
    event_type: 'authentication',
    result: 'SUCCESS',
    user: { name: 'alex@example.com' },
    _dedupe_key: 'duo:authentication:activity',
  },
  async onEnable(context) {
    await context.store.put('lastPollMs', Date.now() - 120000)
  },
  async onDisable(context) {
    await context.store.delete('lastPollMs')
  },
  async run(context) {
    const lastPollMs = Number((await context.store.get('lastPollMs')) ?? (Date.now() - 120000))
    const maxtime = Date.now() - 120000
    const { result } = context.propsValue as { result?: string }
    const response = await duoRequest(context.auth, '/admin/v2/logs/authentication', 'GET', compact({
      mintime: lastPollMs,
      maxtime,
      limit: 100,
      result,
    }))
    await context.store.put('lastPollMs', maxtime)
    const items = Array.isArray(response)
      ? response as JsonObject[]
      : Array.isArray((response as JsonObject | undefined)?.authlogs)
        ? (response as { authlogs: JsonObject[] }).authlogs
        : Array.isArray((response as JsonObject | undefined)?.items)
          ? (response as { items: JsonObject[] }).items
          : []
    return items.map((item, index) => ({
      ...item,
      _dedupe_key: `duo:authentication:${item.txid ?? item.event_id ?? item.isotimestamp ?? index}`,
    }))
  },
})

export const duo = createPiece({
  displayName: 'Duo',
  description: 'Read and manage Cisco Duo users, groups, devices, protected applications, and audit logs.',
  logoUrl: 'https://weavz.io/integrations/duo.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Duo Admin API',
    description: 'Create a Duo Admin API application with the least read/write permissions needed for enabled actions.',
    required: true,
    props: {
      apiHost: Property.ShortText({ displayName: 'API Hostname', description: 'For example api-xxxxxxxx.duosecurity.com.', required: true }),
      integrationKey: Property.ShortText({ displayName: 'Integration Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [
    listUsersAction,
    getUserAction,
    listGroupsAction,
    getGroupAction,
    listPhonesAction,
    getPhoneAction,
    listIntegrationsAction,
    listAuthenticationLogsAction,
    listAdministratorLogsAction,
    setUserStatusAction,
  ],
  triggers: [newAuthenticationLogTrigger],
})
