import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RedpandaAuth = {
  dataplaneUrl?: string
}

type RedpandaRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const REDPANDA_AUTH_URL = 'https://auth.prd.cloud.redpanda.com/oauth/token'
const DEFAULT_CONNECT_CLUSTER = 'redpanda'

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeDataplaneUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Redpanda Data Plane API URL is required.')
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') {
      throw new Error('Redpanda Data Plane API URL must start with https://.')
    }
    if (!url.hostname.toLowerCase().endsWith('.cloud.redpanda.com')) {
      throw new Error('Redpanda Data Plane API URL must use a cloud.redpanda.com host.')
    }
    if (url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, '')) {
      throw new Error('Redpanda Data Plane API URL must include only the API origin, without path, credentials, query parameters, or fragments.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Redpanda Data Plane API URL')) throw error
    throw new Error('Redpanda Data Plane API URL must be valid, for example https://api-xyz.region.cloud.redpanda.com.')
  }
}

function redpandaAuth(authInput: unknown): { accessToken: string; dataplaneUrl: string } {
  const auth = authInput && typeof authInput === 'object' && 'props' in authInput
    ? (authInput as { props?: RedpandaAuth }).props
    : authInput as RedpandaAuth | undefined
  return {
    accessToken: oauthAccessToken(authInput, 'Redpanda Cloud OAuth access token'),
    dataplaneUrl: normalizeDataplaneUrl(auth?.dataplaneUrl),
  }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function redpandaUrl(auth: { dataplaneUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Redpanda API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.dataplaneUrl}${normalizedPath}`)
  if (url.origin !== auth.dataplaneUrl || !url.pathname.startsWith('/v1/')) {
    throw new Error('Redpanda API path escaped the /v1 boundary.')
  }
  appendQuery(url, query)
  return url
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed
}

function parseJsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON array.`)
  }
  return parsed
}

function compact(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!hasValue(entry)) continue
    if (Array.isArray(entry) && entry.length === 0) continue
    if (isRecord(entry) && Object.keys(entry).length === 0) continue
    result[key] = entry
  }
  return result
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function redpandaRequest(authInput: unknown, path: string, options: RedpandaRequestOptions = {}): Promise<unknown> {
  const auth = redpandaAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(redpandaUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Redpanda Cloud API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

function requireExactConfirmation(value: unknown, expected: string, label: string): void {
  if (String(value ?? '') !== expected) {
    throw new Error(`${label} must exactly match ${expected}.`)
  }
}

function responseTopics(value: unknown): unknown[] {
  if (isRecord(value) && Array.isArray(value.topics)) return value.topics
  return []
}

function topicListSignature(value: unknown): string {
  return JSON.stringify(responseTopics(value).map(topic => {
    if (!isRecord(topic)) return topic
    return {
      name: topic.name ?? topic.topic_name,
      partitionCount: topic.partition_count,
      replicationFactor: topic.replication_factor,
      internal: topic.internal,
    }
  }))
}

function connectorStatusSignature(value: unknown): string {
  if (!isRecord(value)) return JSON.stringify(value)
  return JSON.stringify({
    name: value.name,
    type: value.type,
    holisticState: value.holistic_state,
    connector: isRecord(value.connector) ? value.connector.state : undefined,
    tasks: Array.isArray(value.tasks) ? value.tasks.map(task => isRecord(task) ? { id: task.id, state: task.state, workerId: task.worker_id } : task) : undefined,
    errors: value.errors,
  })
}

function connectClusterPath(clusterName: unknown): string {
  return `/v1/kafka-connect/clusters/${encodePathPart(clusterName || DEFAULT_CONNECT_CLUSTER, 'Connect Cluster Name')}`
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Redpanda Cloud credentials by requesting the first topic page.',
  requireAuth: true,
  props: {},
  async run(context) {
    return redpandaRequest(context.auth, '/v1/topics', { query: { page_size: 1 } })
  },
})

const listTopicsAction = createAction({
  name: 'list_topics',
  displayName: 'List Topics',
  description: 'List Redpanda Cloud topics with optional name filtering and pagination.',
  requireAuth: true,
  props: {
    nameContains: Property.ShortText({ displayName: 'Name Contains', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { nameContains, pageSize, pageToken } = context.propsValue as { nameContains?: string; pageSize?: number; pageToken?: string }
    return redpandaRequest(context.auth, '/v1/topics', {
      query: {
        'filter.name_contains': nameContains,
        page_size: clampInteger(pageSize, 100, 1, 1000),
        page_token: pageToken,
      },
    })
  },
})

const createTopicAction = createAction({
  name: 'create_topic',
  displayName: 'Create Topic',
  description: 'Create a Redpanda Cloud topic. Use validate-only for a dry run before creating.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Topic Name', required: true }),
    partitionCount: Property.Number({ displayName: 'Partition Count', required: true, defaultValue: 3 }),
    replicationFactor: Property.Number({ displayName: 'Replication Factor', required: false }),
    configs: Property.Json({ displayName: 'Configs', description: 'Optional JSON array of { "name": "...", "value": "..." } topic configs.', required: false }),
    validateOnly: Property.Checkbox({ displayName: 'Validate Only', required: false, defaultValue: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { name, partitionCount, replicationFactor, configs, validateOnly, confirmCreate } = context.propsValue as {
      name: string
      partitionCount?: number
      replicationFactor?: number
      configs?: unknown
      validateOnly?: boolean
      confirmCreate?: boolean
    }
    requireConfirmation(confirmCreate, 'Confirm Create is required before creating a Redpanda topic.')
    return redpandaRequest(context.auth, '/v1/topics', {
      method: 'POST',
      query: { validate_only: Boolean(validateOnly) },
      body: compact({
        name,
        partition_count: clampInteger(partitionCount, 3, 1, 100000),
        replication_factor: hasValue(replicationFactor) ? clampInteger(replicationFactor, 3, 1, 1000) : undefined,
        configs: parseJsonArray(configs, 'Configs'),
      }),
    })
  },
})

const deleteTopicAction = createAction({
  name: 'delete_topic',
  displayName: 'Delete Topic',
  description: 'Delete one Redpanda topic. Requires the exact topic name to be repeated for confirmation.',
  requireAuth: true,
  props: {
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
    confirmTopicName: Property.ShortText({ displayName: 'Confirm Topic Name', description: 'Must exactly match Topic Name.', required: true }),
  },
  async run(context) {
    const { topicName, confirmTopicName } = context.propsValue as { topicName: string; confirmTopicName: string }
    requireExactConfirmation(confirmTopicName, topicName, 'Confirm Topic Name')
    return redpandaRequest(context.auth, `/v1/topics/${encodePathPart(topicName, 'Topic Name')}`, { method: 'DELETE' })
  },
})

const getTopicConfigurationsAction = createAction({
  name: 'get_topic_configurations',
  displayName: 'Get Topic Configurations',
  description: 'Get configuration entries for a Redpanda topic.',
  requireAuth: true,
  props: {
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
  },
  async run(context) {
    const { topicName } = context.propsValue as { topicName: string }
    return redpandaRequest(context.auth, `/v1/topics/${encodePathPart(topicName, 'Topic Name')}/configurations`)
  },
})

const setTopicConfigurationsAction = createAction({
  name: 'set_topic_configurations',
  displayName: 'Set Topic Configurations',
  description: 'Replace configuration entries for a Redpanda topic.',
  requireAuth: true,
  props: {
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
    configs: Property.Json({ displayName: 'Configs', description: 'JSON array of { "name": "...", "value": "..." } config entries.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { topicName, configs, confirmUpdate } = context.propsValue as { topicName: string; configs: unknown; confirmUpdate?: boolean }
    requireConfirmation(confirmUpdate, 'Confirm Update is required before replacing Redpanda topic configurations.')
    return redpandaRequest(context.auth, `/v1/topics/${encodePathPart(topicName, 'Topic Name')}/configurations`, {
      method: 'PUT',
      body: { configs: parseJsonArray(configs, 'Configs') ?? [] },
    })
  },
})

const listConnectClustersAction = createAction({
  name: 'list_connect_clusters',
  displayName: 'List Connect Clusters',
  description: 'List Kafka Connect clusters in the Redpanda data plane.',
  requireAuth: true,
  props: {},
  async run(context) {
    return redpandaRequest(context.auth, '/v1/kafka-connect/clusters')
  },
})

const getConnectClusterAction = createAction({
  name: 'get_connect_cluster',
  displayName: 'Get Connect Cluster',
  description: 'Get a Redpanda Kafka Connect cluster. For Redpanda Cloud, the default cluster name is redpanda.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
  },
  async run(context) {
    const { clusterName } = context.propsValue as { clusterName: string }
    return redpandaRequest(context.auth, connectClusterPath(clusterName))
  },
})

const listConnectorsAction = createAction({
  name: 'list_connectors',
  displayName: 'List Connectors',
  description: 'List connectors managed by Redpanda Kafka Connect.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
  },
  async run(context) {
    const { clusterName } = context.propsValue as { clusterName: string }
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors`)
  },
})

const createConnectorAction = createAction({
  name: 'create_connector',
  displayName: 'Create Connector',
  description: 'Create a Redpanda Kafka Connect connector with an explicit configuration body.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    name: Property.ShortText({ displayName: 'Connector Name', required: true }),
    config: Property.Json({ displayName: 'Connector Config', description: 'Kafka Connect connector config object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { clusterName, name, config, confirmCreate } = context.propsValue as {
      clusterName: string
      name: string
      config: unknown
      confirmCreate?: boolean
    }
    requireConfirmation(confirmCreate, 'Confirm Create is required before creating a Redpanda connector.')
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors`, {
      method: 'POST',
      body: { name, config: parseJsonObject(config, 'Connector Config') },
    })
  },
})

const getConnectorAction = createAction({
  name: 'get_connector',
  displayName: 'Get Connector',
  description: 'Get a Redpanda Kafka Connect connector by exact name.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    name: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  async run(context) {
    const { clusterName, name } = context.propsValue as { clusterName: string; name: string }
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(name, 'Connector Name')}`)
  },
})

const getConnectorStatusAction = createAction({
  name: 'get_connector_status',
  displayName: 'Get Connector Status',
  description: 'Get connector and task state for a Redpanda Kafka Connect connector.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    name: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  async run(context) {
    const { clusterName, name } = context.propsValue as { clusterName: string; name: string }
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(name, 'Connector Name')}/status`)
  },
})

const upsertConnectorConfigAction = createAction({
  name: 'upsert_connector_config',
  displayName: 'Upsert Connector Config',
  description: 'Create or replace the configuration for an existing Redpanda connector.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    name: Property.ShortText({ displayName: 'Connector Name', required: true }),
    config: Property.Json({ displayName: 'Connector Config', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { clusterName, name, config, confirmUpdate } = context.propsValue as {
      clusterName: string
      name: string
      config: unknown
      confirmUpdate?: boolean
    }
    requireConfirmation(confirmUpdate, 'Confirm Update is required before replacing a Redpanda connector configuration.')
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(name, 'Connector Name')}/config`, {
      method: 'PUT',
      body: parseJsonObject(config, 'Connector Config'),
    })
  },
})

function connectorLifecycleAction(name: string, displayName: string, verbPath: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
      connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
      confirmConnectorName: Property.ShortText({ displayName: 'Confirm Connector Name', description: 'Must exactly match Connector Name.', required: true }),
    },
    async run(context) {
      const { clusterName, connectorName, confirmConnectorName } = context.propsValue as {
        clusterName: string
        connectorName: string
        confirmConnectorName: string
      }
      requireExactConfirmation(confirmConnectorName, connectorName, 'Confirm Connector Name')
      return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(connectorName, 'Connector Name')}${verbPath}`, {
        method: verbPath ? 'PUT' : 'DELETE',
      })
    },
  })
}

const pauseConnectorAction = connectorLifecycleAction('pause_connector', 'Pause Connector', '/pause', 'Pause a Redpanda connector by exact name.')
const resumeConnectorAction = connectorLifecycleAction('resume_connector', 'Resume Connector', '/resume', 'Resume a Redpanda connector by exact name.')
const stopConnectorAction = connectorLifecycleAction('stop_connector', 'Stop Connector', '/stop', 'Stop a Redpanda connector by exact name.')
const deleteConnectorAction = connectorLifecycleAction('delete_connector', 'Delete Connector', '', 'Delete a Redpanda connector by exact name.')

const restartConnectorAction = createAction({
  name: 'restart_connector',
  displayName: 'Restart Connector',
  description: 'Restart a Redpanda Kafka Connect connector by exact name.',
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
    includeTasks: Property.Checkbox({ displayName: 'Include Tasks', required: false, defaultValue: false }),
    onlyFailed: Property.Checkbox({ displayName: 'Only Failed', required: false, defaultValue: false }),
    confirmConnectorName: Property.ShortText({ displayName: 'Confirm Connector Name', description: 'Must exactly match Connector Name.', required: true }),
  },
  async run(context) {
    const { clusterName, connectorName, includeTasks, onlyFailed, confirmConnectorName } = context.propsValue as {
      clusterName: string
      connectorName: string
      includeTasks?: boolean
      onlyFailed?: boolean
      confirmConnectorName: string
    }
    requireExactConfirmation(confirmConnectorName, connectorName, 'Confirm Connector Name')
    return redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(connectorName, 'Connector Name')}/restart`, {
      method: 'POST',
      query: { include_tasks: Boolean(includeTasks), only_failed: Boolean(onlyFailed) },
    })
  },
})

const connectorStatusChangedTrigger = createTrigger({
  name: 'connector_status_changed',
  displayName: 'Connector Status Changed',
  description: 'Polls one Redpanda Kafka Connect connector and triggers when connector or task status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    clusterName: Property.ShortText({ displayName: 'Connect Cluster Name', required: true, defaultValue: DEFAULT_CONNECT_CLUSTER }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  sampleData: {
    name: 's3-sink',
    holistic_state: 'CONNECTOR_HOLISTIC_STATE_RUNNING',
    connector: { state: 'RUNNING' },
  },
  async onEnable(context) {
    const { clusterName, connectorName } = context.propsValue as { clusterName: string; connectorName: string }
    const status = await redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(connectorName, 'Connector Name')}/status`)
    await context.store.put(`connector:${clusterName}:${connectorName}`, connectorStatusSignature(status))
  },
  async onDisable(context) {
    const { clusterName, connectorName } = context.propsValue as { clusterName: string; connectorName: string }
    await context.store.delete(`connector:${clusterName}:${connectorName}`)
  },
  async run(context) {
    const { clusterName, connectorName } = context.propsValue as { clusterName: string; connectorName: string }
    const status = await redpandaRequest(context.auth, `${connectClusterPath(clusterName)}/connectors/${encodePathPart(connectorName, 'Connector Name')}/status`)
    const key = `connector:${clusterName}:${connectorName}`
    const signature = connectorStatusSignature(status)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [status]
    }
    return []
  },
})

const topicListChangedTrigger = createTrigger({
  name: 'topic_list_changed',
  displayName: 'Topic List Changed',
  description: 'Polls Redpanda topics and triggers when the visible topic list changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    nameContains: Property.ShortText({ displayName: 'Name Contains', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  sampleData: {
    name: 'orders',
    partition_count: 3,
    replication_factor: 3,
  },
  async onEnable(context) {
    const { nameContains, pageSize } = context.propsValue as { nameContains?: string; pageSize?: number }
    const topics = await redpandaRequest(context.auth, '/v1/topics', {
      query: { 'filter.name_contains': nameContains, page_size: clampInteger(pageSize, 100, 1, 1000) },
    })
    await context.store.put(`topics:${nameContains || '_all'}`, topicListSignature(topics))
  },
  async onDisable(context) {
    const { nameContains } = context.propsValue as { nameContains?: string }
    await context.store.delete(`topics:${nameContains || '_all'}`)
  },
  async run(context) {
    const { nameContains, pageSize } = context.propsValue as { nameContains?: string; pageSize?: number }
    const topics = await redpandaRequest(context.auth, '/v1/topics', {
      query: { 'filter.name_contains': nameContains, page_size: clampInteger(pageSize, 100, 1, 1000) },
    })
    const key = `topics:${nameContains || '_all'}`
    const signature = topicListSignature(topics)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return responseTopics(topics)
    }
    return []
  },
})

const redpandaOAuth = PieceAuth.OAuth2({
  displayName: 'Redpanda Cloud OAuth2',
  description: 'Connect Redpanda Cloud with a service account OAuth app configured in Weavz.',
  required: true,
  props: {
    dataplaneUrl: Property.ShortText({
      displayName: 'Data Plane API URL',
      description: 'Cluster Data Plane API origin from Redpanda Cloud, for example https://api-xyz.region.cloud.redpanda.com.',
      required: true,
    }),
  },
  authUrl: 'https://cloud.redpanda.com',
  tokenUrl: REDPANDA_AUTH_URL,
  scope: [],
})
;(redpandaOAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(redpandaOAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

export const redpanda = createPiece({
  displayName: 'Redpanda Cloud',
  description: 'Manage Redpanda Cloud topics and Kafka Connect resources through the HTTP Data Plane API.',
  logoUrl: 'https://weavz.io/integrations/redpanda.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: redpandaOAuth,
  actions: [
    validateConnectionAction,
    listTopicsAction,
    createTopicAction,
    deleteTopicAction,
    getTopicConfigurationsAction,
    setTopicConfigurationsAction,
    listConnectClustersAction,
    getConnectClusterAction,
    listConnectorsAction,
    createConnectorAction,
    getConnectorAction,
    getConnectorStatusAction,
    upsertConnectorConfigAction,
    pauseConnectorAction,
    resumeConnectorAction,
    restartConnectorAction,
    stopConnectorAction,
    deleteConnectorAction,
  ],
  triggers: [connectorStatusChangedTrigger, topicListChangedTrigger],
})
