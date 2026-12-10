import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>

type KandjiAuth = {
  apiBaseUrl?: string
  apiToken?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`Kandji ${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function kandjiAuth(auth: unknown): { apiBaseUrl: string; apiToken: string } {
  const props = customAuthProps<KandjiAuth>(auth, 'Kandji authentication')
  const origin = normalizePublicHttpsServiceOrigin(props.apiBaseUrl, 'Kandji API base URL')
  const apiToken = props.apiToken?.trim()
  if (!apiToken) throw new Error('Kandji API token is required.')
  return { apiBaseUrl: `${origin}/api/v1`, apiToken }
}

async function kandjiRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Kandji API path must start with "/".')
  const connection = kandjiAuth(auth)
  const response = await fetch(`${connection.apiBaseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${connection.apiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`Kandji API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

const listDevicesAction = createAction({
  name: 'list_devices',
  displayName: 'List Devices',
  description: 'List Kandji Apple device records with bounded pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    blueprintId: Property.ShortText({ displayName: 'Blueprint ID', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number; blueprintId?: string; search?: string }
    return kandjiRequest(context.auth, appendQuery('/devices', compact({
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 100000),
      blueprint_id: props.blueprintId,
      search: props.search,
    })))
  },
})

const getDeviceAction = createAction({
  name: 'get_device',
  displayName: 'Get Device',
  description: 'Get Kandji device details by exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as { deviceId: string }
    return kandjiRequest(context.auth, `/devices/${encodeSegment(deviceId, 'device ID')}`)
  },
})

const listBlueprintsAction = createAction({
  name: 'list_blueprints',
  displayName: 'List Blueprints',
  description: 'List Kandji blueprints for assignment and fleet review.',
  requireAuth: true,
  props: {},
  async run(context) {
    return kandjiRequest(context.auth, '/blueprints')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Kandji user records with bounded pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number; email?: string }
    return kandjiRequest(context.auth, appendQuery('/users', compact({
      limit: clampInt(props.limit, 100, 1, 300),
      offset: clampInt(props.offset, 0, 0, 100000),
      email: props.email,
    })))
  },
})

const getLostModeDetailsAction = createAction({
  name: 'get_lost_mode_details',
  displayName: 'Get Lost Mode Details',
  description: 'Get Kandji Lost Mode details for a specific device.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as { deviceId: string }
    return kandjiRequest(context.auth, `/devices/${encodeSegment(deviceId, 'device ID')}/details/lostmode`)
  },
})

const sendDeviceAction = createAction({
  name: 'send_device_action',
  displayName: 'Send Device Action',
  description: 'Send an official Kandji device action such as lock, restart, shutdown, daily check-in, update inventory, or Lost Mode enablement.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: true,
      options: {
        options: [
          { label: 'Lock Device', value: 'lock' },
          { label: 'Restart Device', value: 'restart' },
          { label: 'Shutdown Device', value: 'shutdown' },
          { label: 'Update Inventory', value: 'updateinventory' },
          { label: 'Perform Daily Check-in', value: 'dailycheckin' },
          { label: 'Send Blank Push', value: 'blankpush' },
          { label: 'Renew MDM Profile', value: 'renewmdmprofile' },
          { label: 'Reinstall Agent', value: 'reinstallagent' },
          { label: 'Clear Passcode', value: 'clearpasscode' },
          { label: 'Erase Device', value: 'erase' },
          { label: 'Enable Lost Mode', value: 'enablelostmode' },
        ],
      },
    }),
    payload: Property.Json({ displayName: 'Payload', description: 'Optional documented action payload as a JSON object.', required: false }),
    confirmAction: Property.Checkbox({ displayName: 'Confirm Device Action', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; action: string; payload?: unknown; confirmAction?: boolean }
    if (props.confirmAction !== true) throw new Error('Confirm Device Action before running this action.')
    return kandjiRequest(context.auth, `/devices/${encodeSegment(props.deviceId, 'device ID')}/action/${encodeSegment(props.action, 'action')}`, 'POST', parseJsonObject(props.payload, 'Payload'))
  },
})

const cancelLostModeAction = createAction({
  name: 'cancel_lost_mode',
  displayName: 'Cancel Lost Mode',
  description: 'Cancel Kandji Lost Mode for one exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel Lost Mode', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; confirmCancel?: boolean }
    if (props.confirmCancel !== true) throw new Error('Confirm Cancel Lost Mode before running this action.')
    return kandjiRequest(context.auth, `/devices/${encodeSegment(props.deviceId, 'device ID')}/details/lostmode`, 'DELETE')
  },
})

export const kandji = createPiece({
  displayName: 'Kandji',
  description: 'Apple device management for Kandji devices, users, blueprints, and Lost Mode operations.',
  logoUrl: 'https://www.kandji.io/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'API Token',
    description: 'Kandji tenant API base URL and bearer token.',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Public Kandji API tenant origin, for example https://example.api.kandji.io.', required: true }),
      apiToken: Property.ShortText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listDevicesAction,
    getDeviceAction,
    listBlueprintsAction,
    listUsersAction,
    getLostModeDetailsAction,
    sendDeviceAction,
    cancelLostModeAction,
  ],
  triggers: [],
})
