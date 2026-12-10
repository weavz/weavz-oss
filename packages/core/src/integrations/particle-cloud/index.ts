import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { appendQuery, compact, encodeSegment, JsonObject, parseJsonObject, requestJson, requiredString } from '../iot-smart-home-common'

const BASE_URL = 'https://api.particle.io'

function token(auth: unknown): string {
  return requiredString(auth, 'Particle Cloud access token')
}

async function particleRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  return requestJson('Particle Cloud', url.toString(), {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token(auth)}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listDevicesAction = createAction({
  name: 'list_devices',
  displayName: 'List Devices',
  description: 'List Particle devices associated with the access token.',
  requireAuth: true,
  props: {},
  async run(context) { return particleRequest(context.auth, '/v1/devices') },
})

const getDeviceAction = createAction({
  name: 'get_device',
  displayName: 'Get Device',
  description: 'Get Particle device details by exact device ID.',
  requireAuth: true,
  props: { deviceId: Property.ShortText({ displayName: 'Device ID', required: true }) },
  async run(context) { return particleRequest(context.auth, `/v1/devices/${encodeSegment((context.propsValue as { deviceId: string }).deviceId, 'Device ID')}`) },
})

const getVariableAction = createAction({
  name: 'get_variable',
  displayName: 'Get Variable',
  description: 'Read a Particle Cloud variable exposed by a device.',
  requireAuth: true,
  props: { deviceId: Property.ShortText({ displayName: 'Device ID', required: true }), variableName: Property.ShortText({ displayName: 'Variable Name', required: true }) },
  async run(context) {
    const props = context.propsValue as { deviceId: string; variableName: string }
    return particleRequest(context.auth, `/v1/devices/${encodeSegment(props.deviceId, 'Device ID')}/${encodeSegment(props.variableName, 'Variable name')}`)
  },
})

const callFunctionAction = createAction({
  name: 'call_function',
  displayName: 'Call Function',
  description: 'Call a Particle Cloud function on a device with a string argument.',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
    functionName: Property.ShortText({ displayName: 'Function Name', required: true }),
    argument: Property.ShortText({ displayName: 'Argument', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { deviceId: string; functionName: string; argument?: string }
    return particleRequest(context.auth, `/v1/devices/${encodeSegment(props.deviceId, 'Device ID')}/${encodeSegment(props.functionName, 'Function name')}`, {
      method: 'POST',
      body: { arg: props.argument ?? '' },
    })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Particle webhook integration for a device or product event.',
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event Name', required: true }),
    url: Property.ShortText({ displayName: 'Target URL', required: true }),
    requestType: Property.StaticDropdown({ displayName: 'Request Type', required: false, defaultValue: 'POST', options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    deviceId: Property.ShortText({ displayName: 'Device ID Filter', required: false }),
    productIdOrSlug: Property.ShortText({ displayName: 'Product ID Or Slug', required: false }),
    json: Property.Json({ displayName: 'JSON Body Template', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Webhook Fields', description: 'Optional documented Particle integration fields as JSON.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return particleRequest(context.auth, '/v1/integrations', {
      method: 'POST',
      body: compact({
        integration_type: 'Webhook',
        event: props.event,
        url: props.url,
        requestType: props.requestType ?? 'POST',
        name: props.name,
        deviceID: props.deviceId,
        productIdOrSlug: props.productIdOrSlug,
        json: parseJsonObject(props.json, 'JSON body template'),
        ...parseJsonObject(props.extraFields, 'Extra webhook fields'),
      }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Particle webhook payloads. Configure this trigger URL in Particle; signature verification is not performed.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventName: Property.ShortText({ displayName: 'Event Name Filter', required: false }) },
  sampleData: { event: 'temperature', data: '21.5', coreid: 'device-id', published_at: '2026-06-22T10:00:00Z' },
  async onEnable(context) { await context.store.put('particleWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('particleWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { eventName?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.eventName && String(body.event ?? body.name ?? '') !== props.eventName) return []
    return [body]
  },
})

export const particleCloud = createPiece({
  displayName: 'Particle Cloud',
  description: 'Particle Cloud devices, variables, function calls, webhook creation, and device event webhooks.',
  logoUrl: 'https://weavz.io/integrations/particle-cloud.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Particle Cloud access token created with the Particle CLI or console.',
    required: true,
  }),
  actions: [listDevicesAction, getDeviceAction, getVariableAction, callFunctionAction, createWebhookAction],
  triggers: [webhookEventReceivedTrigger],
})
