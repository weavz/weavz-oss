import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type OnePasswordAuthProps = {
  connectServerUrl?: string
  connectApiToken?: string
  eventsApiBaseUrl?: string
  eventsApiToken?: string
}

const REVEAL_CONFIRMATION = 'REVEAL_ITEM_VALUES'
const DEFAULT_EVENTS_API_BASE_URL = 'https://events.1password.com'
const SENSITIVE_KEYS = new Set([
  'value',
  'password',
  'secret',
  'totp',
  'otp',
  'oneTimePassword',
  'privateKey',
  'sshKey',
  'content',
  'contents',
  'base64',
])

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

function onePasswordAuth(auth: unknown): Required<Pick<OnePasswordAuthProps, 'connectServerUrl' | 'connectApiToken'>> & Pick<OnePasswordAuthProps, 'eventsApiBaseUrl' | 'eventsApiToken'> {
  const props = customAuthProps<OnePasswordAuthProps>(auth, '1Password connection')
  const connectApiToken = props.connectApiToken?.trim()
  if (!props.connectServerUrl || !connectApiToken) {
    throw new Error('1Password Connect server URL and API token are required.')
  }
  return {
    connectServerUrl: normalizePublicHttpsServiceUrl(props.connectServerUrl, '1Password Connect server URL'),
    connectApiToken,
    eventsApiBaseUrl: normalizePublicHttpsServiceUrl(props.eventsApiBaseUrl, '1Password Events API base URL', DEFAULT_EVENTS_API_BASE_URL),
    eventsApiToken: props.eventsApiToken?.trim(),
  }
}

function encodeSegment(value: string, label = 'ID'): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[/?#\\\0]/.test(trimmed)) {
    throw new Error(`1Password ${label} must be a single path segment.`)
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

async function connectRequest(authValue: unknown, path: string): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('1Password Connect request path must start with "/".')
  const auth = onePasswordAuth(authValue)
  const response = await fetch(`${auth.connectServerUrl}${path}`, {
    headers: {
      Authorization: `Bearer ${auth.connectApiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`1Password Connect API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

async function eventsRequest(authValue: unknown, path: string, body: JsonObject): Promise<unknown> {
  const auth = onePasswordAuth(authValue)
  if (!auth.eventsApiToken) throw new Error('1Password Events API token is required for this action.')
  const response = await fetch(`${auth.eventsApiBaseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.eventsApiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`1Password Events API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function sanitizeSecretValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeSecretValues)
  if (!value || typeof value !== 'object') return value
  const sanitized: JsonObject = {}
  for (const [key, child] of Object.entries(value as JsonObject)) {
    if (SENSITIVE_KEYS.has(key)) {
      sanitized[key] = '[redacted]'
      continue
    }
    sanitized[key] = sanitizeSecretValues(child)
  }
  return sanitized
}

const listVaultsAction = createAction({
  name: 'list_vaults',
  displayName: 'List Vaults',
  description: 'List vaults available to the 1Password Connect token.',
  requireAuth: true,
  props: {
    filter: Property.ShortText({ displayName: 'Filter', description: 'SCIM-style filter supported by 1Password Connect, for example name eq "Demo Vault".', required: false }),
  },
  async run(context) {
    const { filter } = context.propsValue as { filter?: string }
    return connectRequest(context.auth, appendQuery('/v1/vaults', compact({ filter })))
  },
})

const getVaultAction = createAction({
  name: 'get_vault',
  displayName: 'Get Vault',
  description: 'Retrieve 1Password vault details by UUID.',
  requireAuth: true,
  props: {
    vaultUuid: Property.ShortText({ displayName: 'Vault UUID', required: true }),
  },
  async run(context) {
    const { vaultUuid } = context.propsValue as { vaultUuid: string }
    return connectRequest(context.auth, `/v1/vaults/${encodeSegment(vaultUuid, 'vault UUID')}`)
  },
})

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List 1Password item summaries in a vault without returning secret field values.',
  requireAuth: true,
  props: {
    vaultUuid: Property.ShortText({ displayName: 'Vault UUID', required: true }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'SCIM-style filter supported by 1Password Connect.', required: false }),
  },
  async run(context) {
    const { vaultUuid, filter } = context.propsValue as { vaultUuid: string; filter?: string }
    return connectRequest(context.auth, appendQuery(`/v1/vaults/${encodeSegment(vaultUuid, 'vault UUID')}/items`, compact({ filter })))
  },
})

const getItemMetadataAction = createAction({
  name: 'get_item_metadata',
  displayName: 'Get Item Metadata',
  description: 'Retrieve one 1Password item with field values redacted by default.',
  requireAuth: true,
  props: {
    vaultUuid: Property.ShortText({ displayName: 'Vault UUID', required: true }),
    itemUuid: Property.ShortText({ displayName: 'Item UUID', required: true }),
  },
  async run(context) {
    const { vaultUuid, itemUuid } = context.propsValue as { vaultUuid: string; itemUuid: string }
    const item = await connectRequest(context.auth, `/v1/vaults/${encodeSegment(vaultUuid, 'vault UUID')}/items/${encodeSegment(itemUuid, 'item UUID')}`)
    return sanitizeSecretValues(item)
  },
})

const revealItemValuesAction = createAction({
  name: 'reveal_item_values',
  displayName: 'Reveal Item Values',
  description: 'Retrieve one 1Password item including sensitive field values. Requires exact confirmation.',
  requireAuth: true,
  props: {
    vaultUuid: Property.ShortText({ displayName: 'Vault UUID', required: true }),
    itemUuid: Property.ShortText({ displayName: 'Item UUID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${REVEAL_CONFIRMATION} to return secret values.`, required: true }),
  },
  async run(context) {
    const { vaultUuid, itemUuid, confirmation } = context.propsValue as { vaultUuid: string; itemUuid: string; confirmation: string }
    if (confirmation !== REVEAL_CONFIRMATION) {
      throw new Error(`Type ${REVEAL_CONFIRMATION} to reveal this 1Password item.`)
    }
    return connectRequest(context.auth, `/v1/vaults/${encodeSegment(vaultUuid, 'vault UUID')}/items/${encodeSegment(itemUuid, 'item UUID')}`)
  },
})

const listConnectActivityAction = createAction({
  name: 'list_connect_activity',
  displayName: 'List Connect Activity',
  description: 'List 1Password Connect server API activity records.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    return connectRequest(context.auth, appendQuery('/v1/activity', {
      limit: clampInt(limit, 100, 1, 1000),
      offset: clampInt(offset, 0, 0, 1000000),
    }))
  },
})

const listAuditEventsAction = createAction({
  name: 'list_audit_events',
  displayName: 'List Audit Events',
  description: 'List 1Password account audit events from the Events API.',
  requireAuth: true,
  props: {
    cursor: Property.LongText({ displayName: 'Cursor', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'RFC 3339 timestamp for a reset cursor request.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { cursor, startTime, limit } = context.propsValue as { cursor?: string; startTime?: string; limit?: number }
    return eventsRequest(context.auth, '/api/v2/auditevents', compact({
      cursor,
      start_time: cursor ? undefined : startTime,
      limit: cursor ? undefined : clampInt(limit, 100, 1, 1000),
    }))
  },
})

const listItemUsageEventsAction = createAction({
  name: 'list_item_usage_events',
  displayName: 'List Item Usage Events',
  description: 'List 1Password shared-vault item usage events from the Events API.',
  requireAuth: true,
  props: {
    cursor: Property.LongText({ displayName: 'Cursor', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'RFC 3339 timestamp for a reset cursor request.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { cursor, startTime, limit } = context.propsValue as { cursor?: string; startTime?: string; limit?: number }
    return eventsRequest(context.auth, '/api/v2/itemusages', compact({
      cursor,
      start_time: cursor ? undefined : startTime,
      limit: cursor ? undefined : clampInt(limit, 100, 1, 1000),
    }))
  },
})

const listSignInAttemptsAction = createAction({
  name: 'list_sign_in_attempts',
  displayName: 'List Sign-In Attempts',
  description: 'List 1Password sign-in attempts from the Events API.',
  requireAuth: true,
  props: {
    cursor: Property.LongText({ displayName: 'Cursor', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'RFC 3339 timestamp for a reset cursor request.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { cursor, startTime, limit } = context.propsValue as { cursor?: string; startTime?: string; limit?: number }
    return eventsRequest(context.auth, '/api/v2/signinattempts', compact({
      cursor,
      start_time: cursor ? undefined : startTime,
      limit: cursor ? undefined : clampInt(limit, 100, 1, 1000),
    }))
  },
})

const newAuditEventTrigger = createTrigger({
  name: 'new_audit_event',
  displayName: 'New Audit Event',
  description: 'Poll 1Password Events API audit events. The first poll stores the cursor as a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    uuid: '56YE2TYN2VFYRLNSHKPW5NVT5E',
    timestamp: '2026-06-21T12:00:00Z',
    action: 'update',
    object_type: 'vault',
    _dedupe_key: '1password:audit:56YE2TYN2VFYRLNSHKPW5NVT5E',
  },
  async onEnable(context) {
    await context.store.put('startTime', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('cursor')
    await context.store.delete('startTime')
  },
  async run(context) {
    const cursor = (await context.store.get('cursor')) as string | null
    const startTime = (await context.store.get('startTime')) as string | null
    const response = await eventsRequest(context.auth, '/api/v2/auditevents', compact({
      cursor,
      start_time: cursor ? undefined : startTime ?? new Date().toISOString(),
      limit: cursor ? undefined : 100,
    })) as JsonObject
    if (typeof response.cursor === 'string') {
      await context.store.put('cursor', response.cursor)
    }
    const items = Array.isArray(response.items) ? response.items as JsonObject[] : []
    if (!cursor) return []
    return items.map((item, index) => ({
      ...item,
      _dedupe_key: `1password:audit:${item.uuid ?? index}:${item.timestamp ?? ''}`,
    }))
  },
})

export const onePassword = createPiece({
  displayName: '1Password',
  description: 'Access 1Password Connect vault metadata, explicit item values, Connect activity, and Events API audit feeds.',
  logoUrl: 'https://weavz.io/integrations/1password.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: '1Password Connect',
    description: 'Use a 1Password Connect API token for vault/item metadata. Add an Events API token for audit feeds.',
    required: true,
    props: {
      connectServerUrl: Property.ShortText({ displayName: 'Connect Server URL', description: 'Public HTTPS URL for your 1Password Connect server.', required: true }),
      connectApiToken: PieceAuth.SecretText({ displayName: 'Connect API Token', required: true }),
      eventsApiBaseUrl: Property.ShortText({ displayName: 'Events API Base URL', description: `Default: ${DEFAULT_EVENTS_API_BASE_URL}`, required: false }),
      eventsApiToken: PieceAuth.SecretText({ displayName: 'Events API Token', description: 'Required only for Events API actions and triggers.', required: false }),
    },
  }),
  actions: [
    listVaultsAction,
    getVaultAction,
    listItemsAction,
    getItemMetadataAction,
    revealItemValuesAction,
    listConnectActivityAction,
    listAuditEventsAction,
    listItemUsageEventsAction,
    listSignInAttemptsAction,
  ],
  triggers: [newAuditEventTrigger],
})
