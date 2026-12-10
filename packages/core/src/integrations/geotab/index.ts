import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { baselineState, changedItems, customAuth, JsonObject, normalizePublicOrigin, parseJsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

type GeotabAuth = {
  server?: string
  database?: string
  username?: string
  password?: string
}

type GeotabCredentials = {
  database: string
  sessionId: string
  userName: string
}

function geotabAuth(auth: unknown): Required<GeotabAuth> {
  const props = customAuth<GeotabAuth>(auth, 'Geotab credentials')
  return {
    server: normalizePublicOrigin(props.server, 'Geotab server', 'https://my.geotab.com'),
    database: requiredString(props.database, 'Geotab database'),
    username: requiredString(props.username, 'Geotab username'),
    password: requiredString(props.password, 'Geotab password'),
  }
}

async function geotabRpc(authInput: unknown, method: string, params: JsonObject) {
  const auth = geotabAuth(authInput)
  return requestJson('Geotab', `${auth.server}/apiv1`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, params }),
  })
}

async function geotabCredentials(authInput: unknown): Promise<GeotabCredentials> {
  const auth = geotabAuth(authInput)
  const result = await geotabRpc(authInput, 'Authenticate', {
    database: auth.database,
    userName: auth.username,
    password: auth.password,
  }) as { result?: { credentials?: GeotabCredentials } }
  const credentials = result.result?.credentials
  if (!credentials?.sessionId) throw new Error('Geotab authentication did not return a session.')
  return credentials
}

async function geotabAuthed(auth: unknown, method: string, params: JsonObject = {}) {
  return geotabRpc(auth, method, { ...params, credentials: await geotabCredentials(auth) })
}

function geotabResultRecords(value: unknown): JsonObject[] {
  const wrapper = value && typeof value === 'object' && !Array.isArray(value) ? value as { result?: unknown } : {}
  const result = wrapper.result && typeof wrapper.result === 'object' && !Array.isArray(wrapper.result) ? wrapper.result as { data?: unknown } : wrapper.result
  return recordsFromResponse(result, ['data'])
}

const getRecordsAction = createAction({
  name: 'get_records',
  displayName: 'Get Records',
  description: 'Run MyGeotab Get for a specific type name with optional documented search filters.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', description: 'For example Device, User, Driver, Trip, DutyStatusLog, or ExceptionEvent.', required: true }),
    search: Property.Json({ displayName: 'Search Object', required: false }),
    resultsLimit: Property.Number({ displayName: 'Results Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; search?: unknown; resultsLimit?: number }
    return geotabAuthed(context.auth, 'Get', {
      typeName: props.typeName,
      search: parseJsonObject(props.search, 'Search object'),
      resultsLimit: Math.min(Math.max(Math.trunc(Number(props.resultsLimit ?? 50)), 1), 500),
    })
  },
})

const getRecordByIdAction = createAction({
  name: 'get_record_by_id',
  displayName: 'Get Record By ID',
  description: 'Fetch one MyGeotab entity by type name and ID.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true }),
    id: Property.ShortText({ displayName: 'ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; id: string }
    return geotabAuthed(context.auth, 'Get', { typeName: props.typeName, search: { id: props.id }, resultsLimit: 1 })
  },
})

const addEntityAction = createAction({
  name: 'add_entity',
  displayName: 'Add Entity',
  description: 'Create a MyGeotab entity using the documented Add method for the selected type.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true }),
    entity: Property.Json({ displayName: 'Entity', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; entity: unknown }
    return geotabAuthed(context.auth, 'Add', { typeName: props.typeName, entity: parseJsonObject(props.entity, 'Entity') })
  },
})

const setEntityAction = createAction({
  name: 'set_entity',
  displayName: 'Set Entity',
  description: 'Update a MyGeotab entity using the documented Set method. Include the entity ID in the body.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true }),
    entity: Property.Json({ displayName: 'Entity', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; entity: unknown }
    return geotabAuthed(context.auth, 'Set', { typeName: props.typeName, entity: parseJsonObject(props.entity, 'Entity') })
  },
})

const removeEntityAction = createAction({
  name: 'remove_entity',
  displayName: 'Remove Entity',
  description: 'Remove a MyGeotab entity by type name and exact ID.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true }),
    id: Property.ShortText({ displayName: 'ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; id: string }
    return geotabAuthed(context.auth, 'Remove', { typeName: props.typeName, entity: { id: props.id } })
  },
})

const getFeedAction = createAction({
  name: 'get_feed',
  displayName: 'Get Feed',
  description: 'Read incremental MyGeotab changes for a type using GetFeed.',
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true, defaultValue: 'DeviceStatusInfo' }),
    fromVersion: Property.ShortText({ displayName: 'From Version', required: false }),
    resultsLimit: Property.Number({ displayName: 'Results Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; fromVersion?: string; resultsLimit?: number }
    return geotabAuthed(context.auth, 'GetFeed', { typeName: props.typeName, fromVersion: props.fromVersion, resultsLimit: Math.min(Math.max(Math.trunc(Number(props.resultsLimit ?? 100)), 1), 5000) })
  },
})

const feedUpdatedTrigger = createTrigger({
  name: 'feed_updated',
  displayName: 'Feed Updated',
  description: 'Poll a MyGeotab GetFeed type after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    typeName: Property.ShortText({ displayName: 'Type Name', required: true, defaultValue: 'DeviceStatusInfo' }),
    resultsLimit: Property.Number({ displayName: 'Results Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { id: 'entity-id', version: 'feed-version' },
  async onEnable(context) {
    const props = context.propsValue as { typeName: string; resultsLimit?: number }
    const result = await geotabAuthed(context.auth, 'GetFeed', { typeName: props.typeName, resultsLimit: Math.min(Math.max(Math.trunc(Number(props.resultsLimit ?? 100)), 1), 5000) })
    await baselineState(context, `geotab:${props.typeName}`, geotabResultRecords(result))
  },
  async onDisable(context) {
    const props = context.propsValue as { typeName: string }
    await context.store.delete(`geotab:${props.typeName}`)
  },
  async run(context) {
    const props = context.propsValue as { typeName: string; resultsLimit?: number }
    const result = await geotabAuthed(context.auth, 'GetFeed', { typeName: props.typeName, resultsLimit: Math.min(Math.max(Math.trunc(Number(props.resultsLimit ?? 100)), 1), 5000) })
    return changedItems(context, `geotab:${props.typeName}`, geotabResultRecords(result))
  },
})

export const geotab = createPiece({
  displayName: 'Geotab',
  description: 'MyGeotab fleet platform automation for vehicles, drivers, trips, exceptions, and incremental feeds.',
  logoUrl: 'https://weavz.io/integrations/geotab.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Geotab Credentials',
    description: 'Service account credentials for a MyGeotab database.',
    required: true,
    props: {
      server: Property.ShortText({ displayName: 'Server URL', required: true, defaultValue: 'https://my.geotab.com' }),
      database: Property.ShortText({ displayName: 'Database', required: true }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
    },
  }),
  actions: [getRecordsAction, getRecordByIdAction, addEntityAction, setEntityAction, removeEntityAction, getFeedAction],
  triggers: [feedUpdatedTrigger],
})
