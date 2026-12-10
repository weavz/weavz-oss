import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { baselineState, changedItems, compact, customAuth, encodeSegment, isRecord, JsonObject, normalizeBaseUrl, parseJsonObject, requestJson } from '../iot-smart-home-common'

type HomeAssistantAuth = { baseUrl: string; accessToken: string }

function getAuth(auth: unknown): HomeAssistantAuth {
  const value = customAuth<HomeAssistantAuth>(auth, 'Home Assistant connection')
  return { baseUrl: normalizeBaseUrl(value.baseUrl, 'Home Assistant base URL'), accessToken: String(value.accessToken ?? '').trim() }
}

async function haRequest(authInput: unknown, path: string, options: { method?: string; body?: unknown } = {}) {
  const auth = getAuth(authInput)
  if (!auth.accessToken) throw new Error('Home Assistant long-lived access token is required.')
  return requestJson('Home Assistant', `${auth.baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${auth.accessToken}`, ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listEntitiesAction = createAction({
  name: 'list_entities',
  displayName: 'List Entities',
  description: 'List current Home Assistant entity states from /api/states.',
  requireAuth: true,
  props: {},
  async run(context) { return haRequest(context.auth, '/api/states') },
})

const getEntityStateAction = createAction({
  name: 'get_entity_state',
  displayName: 'Get Entity State',
  description: 'Get one Home Assistant entity state by exact entity ID.',
  requireAuth: true,
  props: { entityId: Property.ShortText({ displayName: 'Entity ID', required: true }) },
  async run(context) {
    return haRequest(context.auth, `/api/states/${encodeSegment((context.propsValue as { entityId: string }).entityId, 'Entity ID')}`)
  },
})

const setEntityStateAction = createAction({
  name: 'set_entity_state',
  displayName: 'Set Entity State',
  description: 'Set or override a Home Assistant entity state with optional attributes.',
  requireAuth: true,
  props: {
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
    state: Property.ShortText({ displayName: 'State', required: true }),
    attributes: Property.Json({ displayName: 'Attributes', description: 'Optional JSON object of entity attributes.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return haRequest(context.auth, `/api/states/${encodeSegment(props.entityId, 'Entity ID')}`, {
      method: 'POST',
      body: compact({ state: props.state, attributes: parseJsonObject(props.attributes, 'Attributes') }),
    })
  },
})

const callServiceAction = createAction({
  name: 'call_service',
  displayName: 'Call Service',
  description: 'Call a Home Assistant service such as light.turn_on, climate.set_temperature, or lock.unlock.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    service: Property.ShortText({ displayName: 'Service', required: true }),
    serviceData: Property.Json({ displayName: 'Service Data', description: 'JSON object sent as the service call body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return haRequest(context.auth, `/api/services/${encodeSegment(props.domain, 'Domain')}/${encodeSegment(props.service, 'Service')}`, {
      method: 'POST',
      body: parseJsonObject(props.serviceData, 'Service data'),
    })
  },
})

const fireEventAction = createAction({
  name: 'fire_event',
  displayName: 'Fire Event',
  description: 'Fire a Home Assistant event with an optional JSON event payload.',
  requireAuth: true,
  props: { eventType: Property.ShortText({ displayName: 'Event Type', required: true }), eventData: Property.Json({ displayName: 'Event Data', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return haRequest(context.auth, `/api/events/${encodeSegment(props.eventType, 'Event type')}`, { method: 'POST', body: parseJsonObject(props.eventData, 'Event data') })
  },
})

const entityStateChangedTrigger = createTrigger({
  name: 'entity_state_changed',
  displayName: 'Entity State Changed',
  description: 'Poll Home Assistant entity states and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { entityIdPrefix: Property.ShortText({ displayName: 'Entity ID Prefix', description: 'Optional prefix filter such as sensor. or light.kitchen.', required: false }) },
  sampleData: { entity_id: 'sensor.temperature', state: '21.5', last_updated: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    const rows = await haRequest(context.auth, '/api/states') as JsonObject[]
    await baselineState(context, 'home-assistant:states', rows.filter(isRecord))
  },
  async onDisable(context) { await context.store.delete('home-assistant:states') },
  async run(context) {
    const props = context.propsValue as { entityIdPrefix?: string }
    const rows = (await haRequest(context.auth, '/api/states') as JsonObject[]).filter(isRecord)
    const filtered = props.entityIdPrefix ? rows.filter(row => String(row.entity_id ?? '').startsWith(props.entityIdPrefix || '')) : rows
    return changedItems(context, 'home-assistant:states', filtered)
  },
})

export const homeAssistant = createPiece({
  displayName: 'Home Assistant',
  description: 'Home Assistant REST API for entities, states, service calls, events, and polling state changes.',
  logoUrl: 'https://weavz.io/integrations/home-assistant.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Use a public HTTPS Home Assistant URL, such as a Home Assistant Cloud/Nabu Casa URL, and a long-lived access token.',
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Public HTTPS origin for Home Assistant, without a trailing slash.', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Long-Lived Access Token', required: true }),
    },
  }),
  actions: [listEntitiesAction, getEntityStateAction, setEntityStateAction, callServiceAction, fireEventAction],
  triggers: [entityStateChangedTrigger],
})
