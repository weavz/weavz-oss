import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ConfluentCloudAuth = {
  apiKey?: string
  apiSecret?: string
  baseUrl?: string
  metricsBaseUrl?: string
  kafkaRestEndpoint?: string
  kafkaApiKey?: string
  kafkaApiSecret?: string
}

type ConfluentRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
  surface?: 'management' | 'metrics' | 'kafkaRest'
}

const CONFLUENT_BASE_URL = 'https://api.confluent.cloud'
const CONFLUENT_METRICS_BASE_URL = 'https://api.telemetry.confluent.cloud'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const
const PRIVATE_IPV4_RANGES = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^0\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeConfluentBaseUrl(value: unknown, label: string, hostname: string, fallback: string): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error(`${label} must start with https://.`)
    }
    if (url.hostname.toLowerCase() !== hostname) {
      throw new Error(`${label} must use ${hostname}.`)
    }
    if (url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, '')) {
      throw new Error(`${label} must include only the origin, without path, credentials, query parameters, or fragments.`)
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error
    throw new Error(`${label} must be a valid URL, for example ${fallback}.`)
  }
}

function normalizeConfluentKafkaRestEndpoint(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Kafka REST endpoint must be a valid Confluent Cloud endpoint URL.')
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') {
      throw new Error('Kafka REST endpoint must start with https://.')
    }
    if (url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, '')) {
      throw new Error('Kafka REST endpoint must include only the origin, without path, credentials, query parameters, or fragments.')
    }
    const hostname = url.hostname.toLowerCase()
    if (!hostname.endsWith('.confluent.cloud')) {
      throw new Error('Kafka REST endpoint must use a Confluent Cloud host.')
    }
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.startsWith('[') || PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('Kafka REST endpoint must use a public Confluent Cloud host.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Kafka REST endpoint')) throw error
    throw new Error('Kafka REST endpoint must be a valid URL, for example https://pkc-00000.us-central1.gcp.confluent.cloud.')
  }
}

function confluentAuth(authInput: unknown): {
  apiKey: string
  apiSecret: string
  baseUrl: string
  metricsBaseUrl: string
  kafkaRestEndpoint?: string
  kafkaApiKey?: string
  kafkaApiSecret?: string
} {
  const auth = customAuthProps<ConfluentCloudAuth>(authInput, 'Confluent Cloud authentication')
  if (typeof auth.apiKey !== 'string' || !auth.apiKey.trim()) {
    throw new Error('Confluent Cloud API key is required.')
  }
  if (typeof auth.apiSecret !== 'string' || !auth.apiSecret.trim()) {
    throw new Error('Confluent Cloud API secret is required.')
  }
  return {
    apiKey: auth.apiKey.trim(),
    apiSecret: auth.apiSecret.trim(),
    baseUrl: normalizeConfluentBaseUrl(auth.baseUrl, 'Confluent Cloud API base URL', 'api.confluent.cloud', CONFLUENT_BASE_URL),
    metricsBaseUrl: normalizeConfluentBaseUrl(auth.metricsBaseUrl, 'Confluent Metrics API base URL', 'api.telemetry.confluent.cloud', CONFLUENT_METRICS_BASE_URL),
    kafkaRestEndpoint: normalizeConfluentKafkaRestEndpoint(auth.kafkaRestEndpoint),
    kafkaApiKey: typeof auth.kafkaApiKey === 'string' && auth.kafkaApiKey.trim() ? auth.kafkaApiKey.trim() : undefined,
    kafkaApiSecret: typeof auth.kafkaApiSecret === 'string' && auth.kafkaApiSecret.trim() ? auth.kafkaApiSecret.trim() : undefined,
  }
}

function basicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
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

function confluentUrl(
  auth: { baseUrl: string; metricsBaseUrl: string; kafkaRestEndpoint?: string },
  path: string,
  surface: 'management' | 'metrics' | 'kafkaRest',
  query?: JsonObject,
): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Confluent API path must not contain encoded dot, slash, or backslash characters.')
  }
  if (surface === 'kafkaRest' && !auth.kafkaRestEndpoint) {
    throw new Error('Kafka REST endpoint is required for Confluent Kafka topic actions.')
  }
  const baseUrl = surface === 'metrics' ? auth.metricsBaseUrl : surface === 'kafkaRest' ? auth.kafkaRestEndpoint! : auth.baseUrl
  const url = new URL(`${baseUrl}${normalizedPath}`)
  const expectedOrigin = surface === 'metrics' ? CONFLUENT_METRICS_BASE_URL : surface === 'kafkaRest' ? auth.kafkaRestEndpoint! : CONFLUENT_BASE_URL
  if (url.origin !== expectedOrigin) {
    throw new Error('Confluent API path escaped the configured API boundary.')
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

async function confluentRequest(authInput: unknown, path: string, options: ConfluentRequestOptions = {}): Promise<unknown> {
  const auth = confluentAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const surface = options.surface ?? 'management'
  const username = surface === 'kafkaRest' ? auth.kafkaApiKey : auth.apiKey
  const password = surface === 'kafkaRest' ? auth.kafkaApiSecret : auth.apiSecret
  if (surface === 'kafkaRest' && (!username || !password)) {
    throw new Error('Kafka REST API key and secret are required for Confluent Kafka topic actions.')
  }
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(confluentUrl(auth, path, surface, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: basicAuth(username!, password!),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Confluent Cloud API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function pageQuery(pageSize?: number, pageToken?: string, extra: JsonObject = {}): JsonObject {
  return {
    ...extra,
    page_size: clampInteger(pageSize, 10, 1, 100),
    ...(pageToken ? { page_token: pageToken } : {}),
  }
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

function responseItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value)) {
    for (const key of ['data', 'items', 'clusters']) {
      const items = value[key]
      if (Array.isArray(items)) return items
    }
  }
  return []
}

function clusterStatusSignature(value: unknown): string {
  if (isRecord(value)) {
    const status = isRecord(value.status) ? value.status : {}
    const spec = isRecord(value.spec) ? value.spec : {}
    return JSON.stringify({
      id: value.id,
      phase: status.phase,
      cku: status.cku,
      availability: spec.availability,
      cloud: spec.cloud,
      region: spec.region,
    })
  }
  return JSON.stringify(value)
}

function connectorStatusSignature(value: unknown): string {
  if (isRecord(value)) {
    const connector = isRecord(value.connector) ? value.connector : {}
    const tasks = Array.isArray(value.tasks) ? value.tasks : []
    return JSON.stringify({
      name: value.name ?? connector.name,
      connectorState: connector.state,
      workerId: connector.worker_id,
      tasks: tasks.map(task => {
        if (!isRecord(task)) return task
        return {
          id: task.id,
          state: task.state,
          workerId: task.worker_id,
          trace: task.trace,
        }
      }),
    })
  }
  return JSON.stringify(value)
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

function requireExactConfirmation(actual: unknown, expected: string, label: string): void {
  if (String(actual ?? '').trim() !== expected) {
    throw new Error(`${label} must exactly match "${expected}".`)
  }
}

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List Confluent Cloud environments.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { pageSize, pageToken } = context.propsValue as { pageSize?: number; pageToken?: string }
    return confluentRequest(context.auth, '/org/v2/environments', { query: pageQuery(pageSize, pageToken) })
  },
})

const getEnvironmentAction = createAction({
  name: 'get_environment',
  displayName: 'Get Environment',
  description: 'Get a Confluent Cloud environment.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
  },
  async run(context) {
    const { environmentId } = context.propsValue as { environmentId: string }
    return confluentRequest(context.auth, `/org/v2/environments/${encodePathPart(environmentId, 'Environment ID')}`)
  },
})

const listKafkaClustersAction = createAction({
  name: 'list_kafka_clusters',
  displayName: 'List Kafka Clusters',
  description: 'List Kafka clusters in a Confluent Cloud environment.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { environmentId, pageSize, pageToken } = context.propsValue as { environmentId: string; pageSize?: number; pageToken?: string }
    return confluentRequest(context.auth, '/cmk/v2/clusters', {
      query: pageQuery(pageSize, pageToken, { environment: environmentId }),
    })
  },
})

const getKafkaClusterAction = createAction({
  name: 'get_kafka_cluster',
  displayName: 'Get Kafka Cluster',
  description: 'Get a Kafka cluster by ID and environment.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true }),
  },
  async run(context) {
    const { environmentId, clusterId } = context.propsValue as { environmentId: string; clusterId: string }
    return confluentRequest(context.auth, `/cmk/v2/clusters/${encodePathPart(clusterId, 'Cluster ID')}`, {
      query: { environment: environmentId },
    })
  },
})

const listTopicsAction = createAction({
  name: 'list_topics',
  displayName: 'List Topics',
  description: 'List Kafka topics for a Confluent Cloud cluster through its Kafka REST endpoint.',
  requireAuth: true,
  props: {
    clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { clusterId, pageSize, pageToken } = context.propsValue as { clusterId: string; pageSize?: number; pageToken?: string }
    return confluentRequest(context.auth, `/kafka/v3/clusters/${encodePathPart(clusterId, 'Cluster ID')}/topics`, {
      surface: 'kafkaRest',
      query: pageQuery(pageSize, pageToken),
    })
  },
})

const getTopicAction = createAction({
  name: 'get_topic',
  displayName: 'Get Topic',
  description: 'Get Kafka topic metadata from a Confluent Cloud cluster.',
  requireAuth: true,
  props: {
    clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true }),
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
  },
  async run(context) {
    const { clusterId, topicName } = context.propsValue as { clusterId: string; topicName: string }
    return confluentRequest(context.auth, `/kafka/v3/clusters/${encodePathPart(clusterId, 'Cluster ID')}/topics/${encodePathPart(topicName, 'Topic Name')}`, {
      surface: 'kafkaRest',
    })
  },
})

const createTopicAction = createAction({
  name: 'create_topic',
  displayName: 'Create Topic',
  description: 'Create a Kafka topic in a Confluent Cloud cluster. Requires explicit confirmation because it provisions a new cluster resource.',
  requireAuth: true,
  props: {
    clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true }),
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
    partitionsCount: Property.Number({ displayName: 'Partitions Count', required: false, defaultValue: 6 }),
    replicationFactor: Property.Number({ displayName: 'Replication Factor', required: false, defaultValue: 3 }),
    configs: Property.Json({
      displayName: 'Topic Configs',
      description: 'Optional JSON array of { name, value } topic configuration objects.',
      required: false,
    }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { clusterId, topicName, partitionsCount, replicationFactor, configs, confirmCreate } = context.propsValue as {
      clusterId: string
      topicName: string
      partitionsCount?: number
      replicationFactor?: number
      configs?: unknown
      confirmCreate?: boolean
    }
    requireConfirmation(confirmCreate, 'Confirm Create must be checked before creating a Confluent Kafka topic.')
    return confluentRequest(context.auth, `/kafka/v3/clusters/${encodePathPart(clusterId, 'Cluster ID')}/topics`, {
      method: 'POST',
      surface: 'kafkaRest',
      body: compact({
        topic_name: topicName,
        partitions_count: clampInteger(partitionsCount, 6, 1, 10000),
        replication_factor: clampInteger(replicationFactor, 3, 1, 1000),
        configs: parseJsonArray(configs, 'Topic Configs'),
      }),
    })
  },
})

const deleteTopicAction = createAction({
  name: 'delete_topic',
  displayName: 'Delete Topic',
  description: 'Delete a Kafka topic from a Confluent Cloud cluster. Requires exact topic-name confirmation.',
  requireAuth: true,
  props: {
    clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true }),
    topicName: Property.ShortText({ displayName: 'Topic Name', required: true }),
    confirmTopicName: Property.ShortText({ displayName: 'Confirm Topic Name', description: 'Must exactly match Topic Name.', required: true }),
  },
  async run(context) {
    const { clusterId, topicName, confirmTopicName } = context.propsValue as { clusterId: string; topicName: string; confirmTopicName?: string }
    requireExactConfirmation(confirmTopicName, topicName, 'Confirm Topic Name')
    return confluentRequest(context.auth, `/kafka/v3/clusters/${encodePathPart(clusterId, 'Cluster ID')}/topics/${encodePathPart(topicName, 'Topic Name')}`, {
      method: 'DELETE',
      surface: 'kafkaRest',
    })
  },
})

const listServiceAccountsAction = createAction({
  name: 'list_service_accounts',
  displayName: 'List Service Accounts',
  description: 'List Confluent Cloud service accounts.',
  requireAuth: true,
  props: {
    displayName: Property.ShortText({ displayName: 'Display Name Filter', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { displayName, pageSize, pageToken } = context.propsValue as { displayName?: string; pageSize?: number; pageToken?: string }
    return confluentRequest(context.auth, '/iam/v2/service-accounts', {
      query: pageQuery(pageSize, pageToken, displayName ? { display_name: displayName } : {}),
    })
  },
})

const getServiceAccountAction = createAction({
  name: 'get_service_account',
  displayName: 'Get Service Account',
  description: 'Get a Confluent Cloud service account.',
  requireAuth: true,
  props: {
    serviceAccountId: Property.ShortText({ displayName: 'Service Account ID', required: true }),
  },
  async run(context) {
    const { serviceAccountId } = context.propsValue as { serviceAccountId: string }
    return confluentRequest(context.auth, `/iam/v2/service-accounts/${encodePathPart(serviceAccountId, 'Service Account ID')}`)
  },
})

const listApiKeysAction = createAction({
  name: 'list_api_keys',
  displayName: 'List API Keys',
  description: 'List Confluent Cloud API keys, optionally filtered by owner or resource.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner Filter', description: 'Exact spec.owner filter such as a user or service account ID.', required: false }),
    resource: Property.ShortText({ displayName: 'Resource Filter', description: 'Exact spec.resource filter such as a cluster ID.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { owner, resource, pageSize, pageToken } = context.propsValue as {
      owner?: string
      resource?: string
      pageSize?: number
      pageToken?: string
    }
    return confluentRequest(context.auth, '/iam/v2/api-keys', {
      query: pageQuery(pageSize, pageToken, {
        ...(owner ? { 'spec.owner': owner } : {}),
        ...(resource ? { 'spec.resource': resource } : {}),
      }),
    })
  },
})

const getApiKeyAction = createAction({
  name: 'get_api_key',
  displayName: 'Get API Key',
  description: 'Get Confluent Cloud API key metadata.',
  requireAuth: true,
  props: {
    apiKeyId: Property.ShortText({ displayName: 'API Key ID', required: true }),
  },
  async run(context) {
    const { apiKeyId } = context.propsValue as { apiKeyId: string }
    return confluentRequest(context.auth, `/iam/v2/api-keys/${encodePathPart(apiKeyId, 'API Key ID')}`)
  },
})

const listMetricDescriptorsAction = createAction({
  name: 'list_metric_descriptors',
  displayName: 'List Metric Descriptors',
  description: 'List metric descriptors from the Confluent Metrics API.',
  requireAuth: true,
  props: {
    dataset: Property.StaticDropdown({
      displayName: 'Dataset',
      required: true,
      defaultValue: 'cloud',
      options: {
        options: [
          { label: 'Cloud', value: 'cloud' },
          { label: 'Cloud Custom', value: 'cloud-custom' },
          { label: 'USM', value: 'USM' },
        ],
      },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { dataset, pageSize, pageToken } = context.propsValue as { dataset: string; pageSize?: number; pageToken?: string }
    return confluentRequest(context.auth, `/v2/metrics/${encodePathPart(dataset, 'Dataset')}/descriptors/metrics`, {
      surface: 'metrics',
      query: {
        page_size: clampInteger(pageSize, 100, 1, 1000),
        ...(pageToken ? { page_token: pageToken } : {}),
      },
    })
  },
})

const queryMetricsAction = createAction({
  name: 'query_metrics',
  displayName: 'Query Metrics',
  description: 'Run a bounded Confluent Metrics API query JSON body.',
  requireAuth: true,
  props: {
    dataset: Property.StaticDropdown({
      displayName: 'Dataset',
      required: true,
      defaultValue: 'cloud',
      options: {
        options: [
          { label: 'Cloud', value: 'cloud' },
          { label: 'Cloud Custom', value: 'cloud-custom' },
          { label: 'USM', value: 'USM' },
        ],
      },
    }),
    query: Property.Json({
      displayName: 'Query Body',
      description: 'Metrics API query body, for example aggregations, filter, group_by, intervals, granularity, and limit.',
      required: true,
    }),
  },
  async run(context) {
    const { dataset, query } = context.propsValue as { dataset: string; query: unknown }
    const body = parseJsonObject(query, 'Query Body')
    return confluentRequest(context.auth, `/v2/metrics/${encodePathPart(dataset, 'Dataset')}/query`, {
      method: 'POST',
      surface: 'metrics',
      body,
    })
  },
})

const listConnectorsAction = createAction({
  name: 'list_connectors',
  displayName: 'List Connectors',
  description: 'List managed Kafka Connect connectors in a Confluent Cloud environment and connect cluster.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    expandInfo: Property.Checkbox({ displayName: 'Expand Info', required: false, defaultValue: false }),
    expandStatus: Property.Checkbox({ displayName: 'Expand Status', required: false, defaultValue: false }),
  },
  async run(context) {
    const { environmentId, connectClusterId, expandInfo, expandStatus } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      expandInfo?: boolean
      expandStatus?: boolean
    }
    return confluentRequest(context.auth, `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors`, {
      query: compact({
        expand: [
          expandInfo ? 'info' : undefined,
          expandStatus ? 'status' : undefined,
        ].filter(hasValue).join(','),
      }),
    })
  },
})

const getConnectorAction = createAction({
  name: 'get_connector',
  displayName: 'Get Connector',
  description: 'Get managed Kafka Connect connector configuration.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  async run(context) {
    const { environmentId, connectClusterId, connectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
    }
    return confluentRequest(
      context.auth,
      `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors/${encodePathPart(connectorName, 'Connector Name')}`,
    )
  },
})

const getConnectorStatusAction = createAction({
  name: 'get_connector_status',
  displayName: 'Get Connector Status',
  description: 'Get managed Kafka Connect connector and task status.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  async run(context) {
    const { environmentId, connectClusterId, connectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
    }
    return confluentRequest(
      context.auth,
      `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors/${encodePathPart(connectorName, 'Connector Name')}/status`,
    )
  },
})

const createConnectorAction = createAction({
  name: 'create_connector',
  displayName: 'Create Connector',
  description: 'Create a managed Kafka Connect connector. Requires explicit confirmation because it provisions a connector.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
    config: Property.Json({ displayName: 'Connector Config', description: 'Connector configuration JSON object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { environmentId, connectClusterId, connectorName, config, confirmCreate } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
      config: unknown
      confirmCreate?: boolean
    }
    requireConfirmation(confirmCreate, 'Confirm Create must be checked before creating a Confluent connector.')
    return confluentRequest(context.auth, `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors`, {
      method: 'POST',
      body: {
        name: connectorName,
        config: parseJsonObject(config, 'Connector Config'),
      },
    })
  },
})

const deleteConnectorAction = createAction({
  name: 'delete_connector',
  displayName: 'Delete Connector',
  description: 'Delete a managed Kafka Connect connector. Requires exact connector-name confirmation.',
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
    confirmConnectorName: Property.ShortText({ displayName: 'Confirm Connector Name', description: 'Must exactly match Connector Name.', required: true }),
  },
  async run(context) {
    const { environmentId, connectClusterId, connectorName, confirmConnectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
      confirmConnectorName?: string
    }
    requireExactConfirmation(confirmConnectorName, connectorName, 'Confirm Connector Name')
    return confluentRequest(
      context.auth,
      `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors/${encodePathPart(connectorName, 'Connector Name')}`,
      { method: 'DELETE' },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to the Confluent Cloud management, metrics, or Kafka REST API.',
  requireAuth: true,
  props: {
    surface: Property.StaticDropdown({
      displayName: 'API Surface',
      required: true,
      defaultValue: 'management',
      options: {
        options: [
          { label: 'Management API', value: 'management' },
          { label: 'Metrics API', value: 'metrics' },
          { label: 'Kafka REST API', value: 'kafkaRest' },
        ],
      },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the selected API origin, for example /org/v2/environments.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const { surface, method, path, query, body, confirmMutation } = context.propsValue as {
      surface: 'management' | 'metrics' | 'kafkaRest'
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmMutation?: boolean
    }
    const normalizedMethod = method.toUpperCase()
    if (normalizedMethod !== 'GET') {
      requireConfirmation(confirmMutation, 'Confirm Mutation must be checked for non-GET Confluent custom calls.')
    }
    return confluentRequest(context.auth, path, {
      surface,
      method: normalizedMethod,
      query: parseJsonObject(query, 'Query Parameters'),
      body: normalizedMethod === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const kafkaClusterStatusChangedTrigger = createTrigger({
  name: 'kafka_cluster_status_changed',
  displayName: 'Kafka Cluster Status Changed',
  description: 'Polls Kafka clusters in an environment and triggers when status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  sampleData: {
    id: 'lkc-00000',
    kind: 'Cluster',
    status: { phase: 'PROVISIONED' },
  },
  async onEnable(context) {
    const { environmentId, pageSize } = context.propsValue as { environmentId: string; pageSize?: number }
    const response = await confluentRequest(context.auth, '/cmk/v2/clusters', {
      query: pageQuery(pageSize, undefined, { environment: environmentId }),
    })
    const state = Object.fromEntries(responseItems(response).map(item => [isRecord(item) ? String(item.id ?? clusterStatusSignature(item)) : clusterStatusSignature(item), clusterStatusSignature(item)]))
    await context.store.put(`clusters:${environmentId}`, JSON.stringify(state))
  },
  async onDisable(context) {
    const { environmentId } = context.propsValue as { environmentId: string }
    await context.store.delete(`clusters:${environmentId}`)
  },
  async run(context) {
    const { environmentId, pageSize } = context.propsValue as { environmentId: string; pageSize?: number }
    const response = await confluentRequest(context.auth, '/cmk/v2/clusters', {
      query: pageQuery(pageSize, undefined, { environment: environmentId }),
    })
    const items = responseItems(response)
    const key = `clusters:${environmentId}`
    const previous = JSON.parse(((await context.store.get(key)) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: unknown[] = []
    for (const item of items) {
      const id = isRecord(item) ? String(item.id ?? clusterStatusSignature(item)) : clusterStatusSignature(item)
      const signature = clusterStatusSignature(item)
      next[id] = signature
      if (previous[id] && previous[id] !== signature) changed.push(item)
    }
    await context.store.put(key, JSON.stringify(next))
    return changed
  },
})

const connectorStatusChangedTrigger = createTrigger({
  name: 'connector_status_changed',
  displayName: 'Connector Status Changed',
  description: 'Polls a Confluent Cloud managed connector and triggers when connector or task status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    connectClusterId: Property.ShortText({ displayName: 'Connect Cluster ID', required: true }),
    connectorName: Property.ShortText({ displayName: 'Connector Name', required: true }),
  },
  sampleData: {
    name: 'orders-sink',
    connector: { state: 'RUNNING' },
    tasks: [{ id: 0, state: 'RUNNING' }],
  },
  async onEnable(context) {
    const { environmentId, connectClusterId, connectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
    }
    const status = await confluentRequest(
      context.auth,
      `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors/${encodePathPart(connectorName, 'Connector Name')}/status`,
    )
    await context.store.put(`connector:${environmentId}:${connectClusterId}:${connectorName}`, connectorStatusSignature(status))
  },
  async onDisable(context) {
    const { environmentId, connectClusterId, connectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
    }
    await context.store.delete(`connector:${environmentId}:${connectClusterId}:${connectorName}`)
  },
  async run(context) {
    const { environmentId, connectClusterId, connectorName } = context.propsValue as {
      environmentId: string
      connectClusterId: string
      connectorName: string
    }
    const status = await confluentRequest(
      context.auth,
      `/connect/v1/environments/${encodePathPart(environmentId, 'Environment ID')}/clusters/${encodePathPart(connectClusterId, 'Connect Cluster ID')}/connectors/${encodePathPart(connectorName, 'Connector Name')}/status`,
    )
    const key = `connector:${environmentId}:${connectClusterId}:${connectorName}`
    const previous = (await context.store.get(key)) as string | null
    const signature = connectorStatusSignature(status)
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [status]
    }
    return []
  },
})

export const confluentCloud = createPiece({
  displayName: 'Confluent Cloud',
  description: 'Manage Confluent Cloud environments, Kafka clusters, topics, connectors, service accounts, API keys, and metrics.',
  logoUrl: 'https://weavz.io/integrations/confluent-cloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Confluent Cloud API Key',
    description: 'Confluent Cloud API key ID and secret using HTTP Basic authentication.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'Cloud API Key ID', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'Cloud API Key Secret', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Management API Base URL', required: false, defaultValue: CONFLUENT_BASE_URL }),
      metricsBaseUrl: Property.ShortText({ displayName: 'Metrics API Base URL', required: false, defaultValue: CONFLUENT_METRICS_BASE_URL }),
      kafkaRestEndpoint: Property.ShortText({
        displayName: 'Kafka REST Endpoint',
        description: 'Optional per-cluster Kafka REST endpoint from Confluent Cloud, for example https://pkc-00000.us-central1.gcp.confluent.cloud.',
        required: false,
      }),
      kafkaApiKey: Property.ShortText({
        displayName: 'Kafka API Key ID',
        description: 'Optional resource-specific Kafka API key for topic actions.',
        required: false,
      }),
      kafkaApiSecret: PieceAuth.SecretText({
        displayName: 'Kafka API Key Secret',
        description: 'Optional resource-specific Kafka API secret for topic actions.',
        required: false,
      }),
    },
  }),
  actions: [
    listEnvironmentsAction,
    getEnvironmentAction,
    listKafkaClustersAction,
    getKafkaClusterAction,
    listTopicsAction,
    getTopicAction,
    createTopicAction,
    deleteTopicAction,
    listServiceAccountsAction,
    getServiceAccountAction,
    listApiKeysAction,
    getApiKeyAction,
    listMetricDescriptorsAction,
    queryMetricsAction,
    listConnectorsAction,
    getConnectorAction,
    getConnectorStatusAction,
    createConnectorAction,
    deleteConnectorAction,
    customApiCallAction,
  ],
  triggers: [kafkaClusterStatusChangedTrigger, connectorStatusChangedTrigger],
})
