import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, compact, customAuth, JsonObject, normalizeBaseUrl, parseJsonObject, requestJson, requiredString } from '../iot-smart-home-common'

type ShellyAuth = { serverUrl: string; authKey: string }

function getAuth(auth: unknown): ShellyAuth {
  const value = customAuth<ShellyAuth>(auth, 'Shelly Cloud connection')
  return { serverUrl: normalizeBaseUrl(value.serverUrl, 'Shelly Cloud server URL'), authKey: requiredString(value.authKey, 'Shelly Cloud authorization key') }
}

async function shellyRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const auth = getAuth(authInput)
  const url = new URL(`${auth.serverUrl}${path}`)
  appendQuery(url, compact({ auth_key: auth.authKey, ...(options.query ?? {}) }))
  return requestJson('Shelly Cloud', url.toString(), {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listDevicesAction = createAction({
  name: 'list_devices',
  displayName: 'List Devices',
  description: 'List devices available to the Shelly Cloud authorization key.',
  requireAuth: true,
  props: {},
  async run(context) { return shellyRequest(context.auth, '/device/all_status') },
})

const getDeviceStatusAction = createAction({
  name: 'get_device_status',
  displayName: 'Get Device Status',
  description: 'Get current Shelly Cloud status for a specific device ID.',
  requireAuth: true,
  props: { deviceId: Property.ShortText({ displayName: 'Device ID', required: true }) },
  async run(context) { return shellyRequest(context.auth, '/device/status', { query: { id: (context.propsValue as { deviceId: string }).deviceId } }) },
})

const controlRelayAction = createAction({
  name: 'control_relay',
  displayName: 'Control Relay',
  description: 'Send a Shelly Cloud relay command using the documented device, channel, and turn parameters.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    channel: Property.Number({ displayName: 'Channel', required: false, defaultValue: 0 }),
    turn: Property.StaticDropdown({ displayName: 'Turn', required: true, options: { options: [{ label: 'On', value: 'on' }, { label: 'Off', value: 'off' }, { label: 'Toggle', value: 'toggle' }] } }),
    extraParameters: Property.Json({ displayName: 'Extra Parameters', description: 'Optional documented Shelly control parameters as JSON.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shellyRequest(context.auth, '/device/relay/control', {
      method: 'POST',
      body: compact({ id: props.deviceId, channel: props.channel ?? 0, turn: props.turn, ...parseJsonObject(props.extraParameters, 'Extra parameters') }),
    })
  },
})

const deviceStatusChangedTrigger = createTrigger({
  name: 'device_status_changed',
  displayName: 'Device Status Changed',
  description: 'Poll Shelly Cloud device statuses and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'device-id', online: true, relays: [{ ison: true }] },
  async onEnable(context) {
    const result = await shellyRequest(context.auth, '/device/all_status')
    const rows = Object.entries((result && typeof result === 'object' ? result : {}) as JsonObject).map(([id, value]) => ({ id, ...(value && typeof value === 'object' ? value as JsonObject : { value }) }))
    await baselineState(context, 'shelly-cloud:devices', rows)
  },
  async onDisable(context) { await context.store.delete('shelly-cloud:devices') },
  async run(context) {
    const result = await shellyRequest(context.auth, '/device/all_status')
    const rows = Object.entries((result && typeof result === 'object' ? result : {}) as JsonObject).map(([id, value]) => ({ id, ...(value && typeof value === 'object' ? value as JsonObject : { value }) }))
    return changedItems(context, 'shelly-cloud:devices', rows)
  },
})

export const shellyCloud = createPiece({
  displayName: 'Shelly Cloud',
  description: 'Shelly Cloud device listing, status reads, relay control, and polling status changes.',
  logoUrl: 'https://weavz.io/integrations/shelly-cloud.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Use the Shelly Cloud authorization key and the cloud server URL shown in the Shelly app.',
    props: {
      serverUrl: Property.ShortText({ displayName: 'Server URL', description: 'Public HTTPS Shelly Cloud server URL, for example https://shelly-xx-eu.shelly.cloud.', required: true }),
      authKey: PieceAuth.SecretText({ displayName: 'Authorization Cloud Key', required: true }),
    },
  }),
  actions: [listDevicesAction, getDeviceStatusAction, controlRelayAction],
  triggers: [deviceStatusChangedTrigger],
})
