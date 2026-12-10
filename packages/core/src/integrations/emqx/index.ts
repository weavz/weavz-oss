import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { appendQuery, baselineState, boundedLimitProp, changedItems, compact, customAuth, encodeSegment, isRecord, JsonObject, normalizeBaseUrl, parseJsonValue, requestJson } from '../iot-smart-home-common'

type EmqxAuth = { baseUrl: string; apiKey?: string; apiSecret?: string; bearerToken?: string }

function getAuth(auth: unknown): EmqxAuth {
  const value = customAuth<EmqxAuth>(auth, 'EMQX connection')
  return {
    baseUrl: normalizeBaseUrl(value.baseUrl, 'EMQX Dashboard API base URL'),
    apiKey: String(value.apiKey ?? '').trim() || undefined,
    apiSecret: String(value.apiSecret ?? '').trim() || undefined,
    bearerToken: String(value.bearerToken ?? '').trim() || undefined,
  }
}

function authHeader(auth: EmqxAuth): string {
  if (auth.bearerToken) return `Bearer ${auth.bearerToken}`
  if (auth.apiKey && auth.apiSecret) return `Basic ${btoa(`${auth.apiKey}:${auth.apiSecret}`)}`
  throw new Error('EMQX bearer token or API key and secret are required.')
}

async function emqxRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const auth = getAuth(authInput)
  const url = new URL(`${auth.baseUrl}/api/v5${path}`)
  appendQuery(url, options.query)
  return requestJson('EMQX', url.toString(), {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', Authorization: authHeader(auth), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List MQTT clients connected to an EMQX broker.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: boundedLimitProp,
    clientid: Property.ShortText({ displayName: 'MQTT Client Identifier Filter', required: false }),
    username: Property.ShortText({ displayName: 'Username Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return emqxRequest(context.auth, '/clients', { query: compact({ page: props.page ?? 1, limit: props.limit ?? 50, clientid: props.clientid, username: props.username }) })
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get one EMQX MQTT client by exact client ID.',
  requireAuth: true,
  props: { mqttClientId: Property.ShortText({ displayName: 'MQTT Client ID', required: true }) },
  async run(context) { return emqxRequest(context.auth, `/clients/${encodeSegment((context.propsValue as { mqttClientId: string }).mqttClientId, 'MQTT client ID')}`) },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List EMQX MQTT subscriptions, optionally filtered by client ID or topic.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: boundedLimitProp,
    clientid: Property.ShortText({ displayName: 'MQTT Client Identifier Filter', required: false }),
    topic: Property.ShortText({ displayName: 'Topic Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return emqxRequest(context.auth, '/subscriptions', { query: compact({ page: props.page ?? 1, limit: props.limit ?? 50, clientid: props.clientid, topic: props.topic }) })
  },
})

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a message through EMQX to an MQTT topic.',
  requireAuth: true,
  props: {
    topic: Property.ShortText({ displayName: 'Topic', required: true }),
    payload: Property.LongText({ displayName: 'Payload', required: true }),
    qos: Property.StaticDropdown({ displayName: 'QoS', required: false, defaultValue: 0, options: { options: [0, 1, 2].map(value => ({ label: String(value), value })) } }),
    retain: Property.Checkbox({ displayName: 'Retain', required: false, defaultValue: false }),
    payloadFormatIndicator: Property.StaticDropdown({ displayName: 'Payload Format Indicator', required: false, options: { options: [{ label: 'UTF-8', value: 1 }, { label: 'Bytes', value: 0 }] } }),
    properties: Property.Json({ displayName: 'MQTT Properties', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return emqxRequest(context.auth, '/publish', {
      method: 'POST',
      body: compact({
        topic: props.topic,
        payload: props.payload,
        qos: props.qos ?? 0,
        retain: props.retain ?? false,
        payload_format_indicator: props.payloadFormatIndicator,
        properties: parseJsonValue(props.properties, 'MQTT properties'),
      }),
    })
  },
})

const kickClientAction = createAction({
  name: 'kick_client',
  displayName: 'Kick Client',
  description: 'Disconnect one MQTT client from EMQX by exact client ID.',
  requireAuth: true,
  props: { mqttClientId: Property.ShortText({ displayName: 'MQTT Client ID', required: true }) },
  async run(context) { return emqxRequest(context.auth, `/clients/${encodeSegment((context.propsValue as { mqttClientId: string }).mqttClientId, 'MQTT client ID')}`, { method: 'DELETE' }) },
})

const clientChangedTrigger = createTrigger({
  name: 'client_changed',
  displayName: 'Client Changed',
  description: 'Poll EMQX clients and emit newly seen or changed clients after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { username: Property.ShortText({ displayName: 'Username Filter', required: false }) },
  sampleData: { clientid: 'sensor-1', username: 'device', connected: true },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const result = await emqxRequest(context.auth, '/clients', { query: compact({ page: 1, limit: 100, username: props.username }) })
    const rows = Array.isArray((result as JsonObject).data) ? (result as JsonObject).data as JsonObject[] : []
    await baselineState(context, 'emqx:clients', rows.filter(isRecord))
  },
  async onDisable(context) { await context.store.delete('emqx:clients') },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await emqxRequest(context.auth, '/clients', { query: compact({ page: 1, limit: 100, username: props.username }) })
    const rows = Array.isArray((result as JsonObject).data) ? (result as JsonObject).data as JsonObject[] : []
    return changedItems(context, 'emqx:clients', rows.filter(isRecord))
  },
})

export const emqx = createPiece({
  displayName: 'EMQX',
  description: 'EMQX MQTT broker management for clients, subscriptions, publishing, and client lifecycle actions.',
  logoUrl: 'https://weavz.io/integrations/emqx.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Use the public HTTPS EMQX Dashboard API origin and either API key/secret basic auth or a bearer token.',
    props: {
      baseUrl: Property.ShortText({ displayName: 'Dashboard API Base URL', description: 'Public HTTPS origin for EMQX Dashboard API, without /api/v5.', required: true }),
      apiKey: Property.ShortText({ displayName: 'API Key', required: false }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: false }),
      bearerToken: PieceAuth.SecretText({ displayName: 'Bearer Token', required: false }),
    },
  }),
  actions: [listClientsAction, getClientAction, listSubscriptionsAction, publishMessageAction, kickClientAction],
  triggers: [clientChangedTrigger],
})
