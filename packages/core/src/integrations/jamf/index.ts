import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type JamfAuthProps = {
  baseUrl?: string
  username?: string
  password?: string
}

type JamfAuth = {
  baseUrl: string
  username: string
  password: string
}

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

function jamfAuth(auth: unknown): JamfAuth {
  const props = customAuthProps<JamfAuthProps>(auth, 'Jamf Pro authentication')
  const baseUrl = props.baseUrl ? normalizePublicHttpsServiceUrl(props.baseUrl, 'Jamf Pro base URL') : ''
  const username = props.username?.trim()
  const password = props.password?.trim()
  if (!baseUrl || !username || !password) {
    throw new Error('Jamf Pro base URL, username, and password are required.')
  }
  return { baseUrl, username, password }
}

function base64Utf8(value: string): string {
  const bytes = textEncoder.encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function encodeSegment(value: string, label = 'ID'): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[/?#\\\0]/.test(trimmed)) {
    throw new Error(`Jamf ${label} must be a single path segment.`)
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

async function jamfAccessToken(authValue: unknown): Promise<{ baseUrl: string; token: string }> {
  const auth = jamfAuth(authValue)
  const response = await fetch(`${auth.baseUrl}/api/v1/auth/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${base64Utf8(`${auth.username}:${auth.password}`)}`,
      Accept: 'application/json',
    },
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`Jamf Pro token error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  const token = data && typeof data === 'object' ? (data as JsonObject).token : undefined
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('Jamf Pro token response did not include a bearer token.')
  }
  return { baseUrl: auth.baseUrl, token: token.trim() }
}

async function jamfRequest(auth: unknown, path: string): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Jamf request path must start with "/".')
  const { baseUrl, token } = await jamfAccessToken(auth)
  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  })
  const data = await readBody(response)
  if (!response.ok) {
    throw new Error(`Jamf Pro API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function pagedProps() {
  return {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Jamf Pro sort expression, for example id:asc.', required: false }),
    filter: Property.LongText({ displayName: 'Filter', description: 'Jamf Pro RSQL filter expression.', required: false }),
  }
}

function pagedQuery(props: { page?: number; pageSize?: number; sort?: string; filter?: string }, maxPageSize = 100): JsonObject {
  return compact({
    page: clampInt(props.page, 0, 0, 100000),
    'page-size': clampInt(props.pageSize, 100, 1, maxPageSize),
    sort: props.sort,
    filter: props.filter,
  })
}

function extractItems(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  if (Array.isArray(object.results)) return object.results as JsonObject[]
  if (Array.isArray(object.data)) return object.data as JsonObject[]
  if (Array.isArray(object.items)) return object.items as JsonObject[]
  return []
}

function itemId(item: JsonObject, index: number): string {
  const general = item.general && typeof item.general === 'object' ? item.general as JsonObject : undefined
  const value = item.id
    ?? item.deviceId
    ?? item.udid
    ?? item.serialNumber
    ?? general?.id
    ?? general?.udid
    ?? general?.serialNumber
    ?? index
  return String(value)
}

function itemFingerprint(item: JsonObject): string {
  const general = item.general && typeof item.general === 'object' ? item.general as JsonObject : undefined
  const fingerprint = item.updated
    ?? item.updatedAt
    ?? item.reportDate
    ?? item.lastInventoryUpdate
    ?? general?.lastContactTime
    ?? general?.reportDate
    ?? general?.lastInventoryUpdate
  return typeof fingerprint === 'string' || typeof fingerprint === 'number' ? String(fingerprint) : JSON.stringify(item)
}

const listComputersAction = createAction({
  name: 'list_computers',
  displayName: 'List Computers',
  description: 'List Jamf Pro computer inventory records with bounded pagination.',
  requireAuth: true,
  props: {
    ...pagedProps(),
    section: Property.ShortText({ displayName: 'Section', description: 'Optional inventory section requested from Jamf Pro.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string; section?: string }
    return jamfRequest(context.auth, appendQuery('/api/v1/computers-inventory', compact({
      ...pagedQuery(props, 2000),
      section: props.section,
    })))
  },
})

const getComputerInventoryAction = createAction({
  name: 'get_computer_inventory',
  displayName: 'Get Computer Inventory',
  description: 'Retrieve one Jamf Pro computer inventory record by exact computer ID.',
  requireAuth: true,
  props: {
    computerId: Property.ShortText({ displayName: 'Computer ID', required: true }),
  },
  async run(context) {
    const { computerId } = context.propsValue as { computerId: string }
    return jamfRequest(context.auth, `/api/v1/computers-inventory-detail/${encodeSegment(computerId, 'computer ID')}`)
  },
})

const listMobileDevicesAction = createAction({
  name: 'list_mobile_devices',
  displayName: 'List Mobile Devices',
  description: 'List Jamf Pro mobile device inventory records with bounded pagination.',
  requireAuth: true,
  props: pagedProps(),
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string }
    return jamfRequest(context.auth, appendQuery('/api/v2/mobile-devices', pagedQuery(props, 2000)))
  },
})

const getMobileDeviceAction = createAction({
  name: 'get_mobile_device',
  displayName: 'Get Mobile Device',
  description: 'Retrieve one Jamf Pro mobile device by exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as { deviceId: string }
    return jamfRequest(context.auth, `/api/v2/mobile-devices/${encodeSegment(deviceId, 'device ID')}`)
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Jamf Pro user records with bounded pagination.',
  requireAuth: true,
  props: pagedProps(),
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string }
    return jamfRequest(context.auth, appendQuery('/api/v1/users', pagedQuery(props, 2000)))
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one Jamf Pro user by exact user ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return jamfRequest(context.auth, `/api/v1/users/${encodeSegment(userId, 'user ID')}`)
  },
})

const listComputerGroupsAction = createAction({
  name: 'list_computer_groups',
  displayName: 'List Computer Groups',
  description: 'List Jamf Pro computer groups.',
  requireAuth: true,
  props: pagedProps(),
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string }
    return jamfRequest(context.auth, appendQuery('/api/v1/computer-groups', pagedQuery(props, 2000)))
  },
})

const getComputerGroupAction = createAction({
  name: 'get_computer_group',
  displayName: 'Get Computer Group',
  description: 'Retrieve one Jamf Pro computer group by exact group ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return jamfRequest(context.auth, `/api/v1/computer-groups/${encodeSegment(groupId, 'group ID')}`)
  },
})

const listMobileDeviceGroupsAction = createAction({
  name: 'list_mobile_device_groups',
  displayName: 'List Mobile Device Groups',
  description: 'List Jamf Pro mobile device groups.',
  requireAuth: true,
  props: pagedProps(),
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string }
    return jamfRequest(context.auth, appendQuery('/api/v1/mobile-device-groups', pagedQuery(props, 2000)))
  },
})

const getMobileDeviceGroupAction = createAction({
  name: 'get_mobile_device_group',
  displayName: 'Get Mobile Device Group',
  description: 'Retrieve one Jamf Pro mobile device group by exact group ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return jamfRequest(context.auth, `/api/v1/mobile-device-groups/${encodeSegment(groupId, 'group ID')}`)
  },
})

const listApiIntegrationsAction = createAction({
  name: 'list_api_integrations',
  displayName: 'List API Integrations',
  description: 'List Jamf Pro API integration records for audit review.',
  requireAuth: true,
  props: pagedProps(),
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; sort?: string; filter?: string }
    return jamfRequest(context.auth, appendQuery('/api/v1/api-integrations', pagedQuery(props, 2000)))
  },
})

const newOrUpdatedComputerInventoryTrigger = createTrigger({
  name: 'new_or_updated_computer_inventory',
  displayName: 'New or Updated Computer Inventory',
  description: 'Poll the first page of Jamf Pro computer inventory records and emit new or changed records after the baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    filter: Property.LongText({ displayName: 'Filter', description: 'Jamf Pro RSQL filter expression.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  sampleData: {
    id: '1',
    general: {
      name: 'macbook-01',
      serialNumber: 'C02EXAMPLE',
      lastContactTime: '2026-06-21T12:00:00Z',
    },
    _dedupe_key: 'jamf:computer:1:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('computerInventoryFingerprints', {})
    await context.store.put('initialized', false)
  },
  async onDisable(context) {
    await context.store.delete('computerInventoryFingerprints')
    await context.store.delete('initialized')
  },
  async run(context) {
    const { filter, pageSize } = context.propsValue as { filter?: string; pageSize?: number }
    const previous = ((await context.store.get('computerInventoryFingerprints')) ?? {}) as Record<string, string>
    const initialized = (await context.store.get('initialized')) === true
    const response = await jamfRequest(context.auth, appendQuery('/api/v1/computers-inventory', compact({
      page: 0,
      'page-size': clampInt(pageSize, 100, 1, 500),
      sort: 'id:asc',
      filter,
    })))
    const current: Record<string, string> = {}
    const changed: JsonObject[] = []
    extractItems(response).forEach((item, index) => {
      const id = itemId(item, index)
      const fingerprint = itemFingerprint(item)
      current[id] = fingerprint
      if (initialized && previous[id] !== fingerprint) {
        changed.push({
          ...item,
          _dedupe_key: `jamf:computer:${id}:${fingerprint}`,
        })
      }
    })
    await context.store.put('computerInventoryFingerprints', current)
    await context.store.put('initialized', true)
    return changed
  },
})

export const jamf = createPiece({
  displayName: 'Jamf Pro',
  description: 'Read Jamf Pro users, computers, mobile devices, groups, API integrations, and computer inventory changes.',
  logoUrl: 'https://weavz.io/integrations/jamf.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Jamf Pro API',
    description: 'Use a least-privilege Jamf Pro API account with only the read privileges required for enabled actions.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Public HTTPS Jamf Pro URL, for example https://example.jamfcloud.com.', required: true }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
    },
  }),
  actions: [
    listComputersAction,
    getComputerInventoryAction,
    listMobileDevicesAction,
    getMobileDeviceAction,
    listUsersAction,
    getUserAction,
    listComputerGroupsAction,
    getComputerGroupAction,
    listMobileDeviceGroupsAction,
    getMobileDeviceGroupAction,
    listApiIntegrationsAction,
  ],
  triggers: [newOrUpdatedComputerInventoryTrigger],
})
