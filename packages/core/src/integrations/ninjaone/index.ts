import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type PollingStore = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }

type NinjaOneAuth = {
  access_token?: string
  props?: {
    region?: 'us' | 'eu' | 'ca' | 'oc'
  }
}

const REGION_BASE_URLS: Record<string, string> = {
  us: 'https://app.ninjarmm.com',
  eu: 'https://eu.ninjarmm.com',
  ca: 'https://ca.ninjarmm.com',
  oc: 'https://oc.ninjarmm.com',
}

const ninjaOneAuth = PieceAuth.OAuth2({
  displayName: 'NinjaOne OAuth2',
  description: 'Connect NinjaOne through an OAuth2 client-credentials app configured in Weavz. Do not enter OAuth client credentials in action props.',
  required: true,
  props: {
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: true,
      defaultValue: 'us',
      options: {
        options: [
          { label: 'United States', value: 'us' },
          { label: 'Europe', value: 'eu' },
          { label: 'Canada', value: 'ca' },
          { label: 'Oceania', value: 'oc' },
        ],
      },
    }),
  },
  authUrl: 'https://app.ninjarmm.com/oauth/authorize',
  tokenUrl: 'https://app.ninjarmm.com/oauth/token',
  scope: [],
})
;(ninjaOneAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(ninjaOneAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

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
    if (hasValue(value)) result[key] = value
  }
  return result
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`NinjaOne ${label} must be a single path segment.`)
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

function ninjaOneBaseUrl(auth: unknown): string {
  const value = auth as NinjaOneAuth | undefined
  const region = value?.props?.region ?? 'us'
  return REGION_BASE_URLS[region] ?? REGION_BASE_URLS.us
}

async function ninjaOneRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('NinjaOne API path must start with "/".')
  const response = await fetch(`${ninjaOneBaseUrl(auth)}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'NinjaOne OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`NinjaOne API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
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
  description: 'List NinjaOne devices with bounded pagination and optional organization filtering.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { pageSize?: number; after?: string; organizationId?: string }
    return ninjaOneRequest(context.auth, appendQuery('/v2/devices', compact({
      pageSize: clampInt(props.pageSize, 100, 1, 500),
      after: props.after,
      organizationId: props.organizationId,
    })))
  },
})

const getDeviceAction = createAction({
  name: 'get_device',
  displayName: 'Get Device',
  description: 'Get NinjaOne device details by exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as { deviceId: string }
    return ninjaOneRequest(context.auth, `/v2/device/${encodeSegment(deviceId, 'device ID')}`)
  },
})

const listDeviceAlertsAction = createAction({
  name: 'list_device_alerts',
  displayName: 'List Device Alerts',
  description: 'List triggered conditions and alerts for a NinjaOne device.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as { deviceId: string }
    return ninjaOneRequest(context.auth, `/v2/device/${encodeSegment(deviceId, 'device ID')}/alerts`)
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List NinjaOne activities for operations and alert review.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    since: Property.ShortText({ displayName: 'Since', description: 'Optional ISO timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { pageSize?: number; after?: string; since?: string }
    return ninjaOneRequest(context.auth, appendQuery('/v2/activities', compact({
      pageSize: clampInt(props.pageSize, 100, 1, 500),
      after: props.after,
      since: props.since,
    })))
  },
})

const updateDeviceAction = createAction({
  name: 'update_device',
  displayName: 'Update Device',
  description: 'Update documented NinjaOne device fields by exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Documented NinjaOne device fields to patch as a JSON object.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Device', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; fields: unknown; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Device before running this action.')
    return ninjaOneRequest(context.auth, `/v2/device/${encodeSegment(props.deviceId, 'device ID')}`, 'PATCH', parseJsonObject(props.fields, 'Fields'))
  },
})

const rebootDeviceAction = createAction({
  name: 'reboot_device',
  displayName: 'Reboot Device',
  description: 'Reboot a NinjaOne managed device by exact device ID.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    confirmReboot: Property.Checkbox({ displayName: 'Confirm Reboot Device', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; reason?: string; confirmReboot?: boolean }
    if (props.confirmReboot !== true) throw new Error('Confirm Reboot Device before running this action.')
    return ninjaOneRequest(context.auth, `/v2/device/${encodeSegment(props.deviceId, 'device ID')}/reboot`, 'POST', compact({ reason: props.reason }))
  },
})

const runScriptAction = createAction({
  name: 'run_script',
  displayName: 'Run Script',
  description: 'Run a NinjaOne script or built-in action on one exact device.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    scriptId: Property.ShortText({ displayName: 'Script ID', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', description: 'Optional script parameters as a JSON object.', required: false }),
    confirmRun: Property.Checkbox({ displayName: 'Confirm Run Script', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; scriptId: string; parameters?: unknown; confirmRun?: boolean }
    if (props.confirmRun !== true) throw new Error('Confirm Run Script before running this action.')
    return ninjaOneRequest(context.auth, `/v2/device/${encodeSegment(props.deviceId, 'device ID')}/script/run`, 'POST', {
      scriptId: props.scriptId,
      ...parseJsonObject(props.parameters, 'Parameters'),
    })
  },
})

function extractRecords(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  for (const key of ['data', 'items', 'results', 'activities']) {
    if (Array.isArray(object[key])) return object[key] as JsonObject[]
  }
  return []
}

async function pollActivities(store: PollingStore, records: JsonObject[]): Promise<JsonObject[]> {
  const previous = await store.get('ninjaone:activities') as string[] | undefined
  const fingerprints = records.map((record, index) => String(record.id ?? record.activityId ?? record.timestamp ?? index))
  await store.put('ninjaone:activities', fingerprints)
  if (!previous) return []
  const seen = new Set(previous)
  return records.filter((record, index) => !seen.has(String(record.id ?? record.activityId ?? record.timestamp ?? index)))
}

const newActivityTrigger = createTrigger({
  name: 'new_activity',
  displayName: 'New Activity',
  description: 'Triggers when NinjaOne activity polling observes a new activity after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, message: 'Device reboot requested', activityType: 'DEVICE' },
  async onEnable(context) {
    await context.store.put('ninjaone:activities', undefined)
  },
  async onDisable(context) {
    await context.store.delete('ninjaone:activities')
  },
  async run(context) {
    const data = await ninjaOneRequest(context.auth, '/v2/activities?pageSize=100')
    return pollActivities(context.store as PollingStore, extractRecords(data))
  },
})

export const ninjaone = createPiece({
  displayName: 'NinjaOne',
  description: 'RMM and endpoint operations for devices, alerts, activities, scripts, and reboot workflows.',
  logoUrl: 'https://www.ninjaone.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: ninjaOneAuth,
  actions: [
    listDevicesAction,
    getDeviceAction,
    listDeviceAlertsAction,
    listActivitiesAction,
    updateDeviceAction,
    rebootDeviceAction,
    runScriptAction,
  ],
  triggers: [newActivityTrigger],
})
