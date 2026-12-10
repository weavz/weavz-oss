import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RedisCloudAuth = {
  accountKey?: string
  userKey?: string
  baseUrl?: string
}

type RedisCloudRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const REDIS_CLOUD_BASE_URL = 'https://api.redislabs.com/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeRedisCloudBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : REDIS_CLOUD_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('Redis Cloud API base URL must start with https://.')
    }
    if (url.hostname.toLowerCase() !== 'api.redislabs.com') {
      throw new Error('Redis Cloud API base URL must use api.redislabs.com.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Redis Cloud API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/v1') {
      throw new Error('Redis Cloud API base URL must end at /v1.')
    }
    return `${url.origin}/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Redis Cloud API base URL')) throw error
    throw new Error('Redis Cloud API base URL must be a valid URL, for example https://api.redislabs.com/v1.')
  }
}

function redisCloudAuth(authInput: unknown): { accountKey: string; userKey: string; baseUrl: string } {
  const auth = customAuthProps<RedisCloudAuth>(authInput, 'Redis Cloud authentication')
  if (typeof auth.accountKey !== 'string' || !auth.accountKey.trim()) {
    throw new Error('Redis Cloud Account Key is required.')
  }
  if (typeof auth.userKey !== 'string' || !auth.userKey.trim()) {
    throw new Error('Redis Cloud User Key is required.')
  }
  return {
    accountKey: auth.accountKey.trim(),
    userKey: auth.userKey.trim(),
    baseUrl: normalizeRedisCloudBaseUrl(auth.baseUrl),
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

function redisCloudUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!normalizedPath.startsWith('/')) {
    throw new Error('Redis Cloud API path must begin with /.')
  }
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Redis Cloud API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== 'https://api.redislabs.com' || !url.pathname.startsWith('/v1/')) {
    throw new Error('Redis Cloud API path escaped the /v1 boundary.')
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

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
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

async function redisCloudRequest(authInput: unknown, path: string, options: RedisCloudRequestOptions = {}): Promise<unknown> {
  const auth = redisCloudAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(redisCloudUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      'x-api-key': auth.accountKey,
      'x-api-secret-key': auth.userKey,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Redis Cloud API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function databasePath(kind: 'pro' | 'essentials', subscriptionId: string, databaseId?: string): string {
  const prefix = kind === 'pro' ? '/subscriptions' : '/fixed/subscriptions'
  const path = `${prefix}/${encodePathPart(subscriptionId, 'Subscription ID')}/databases`
  return databaseId ? `${path}/${encodePathPart(databaseId, 'Database ID')}` : path
}

function responseData(value: unknown): unknown {
  if (isRecord(value) && 'data' in value) return value.data
  return value
}

function statusSignature(value: unknown): string {
  const data = responseData(value)
  if (isRecord(data)) {
    const compact: JsonObject = {}
    for (const key of ['status', 'state', 'taskState', 'taskStatus', 'syncStatus', 'endpoint', 'publicEndpoint', 'privateEndpoint']) {
      if (hasValue(data[key])) compact[key] = data[key]
    }
    if (Object.keys(compact).length > 0) return JSON.stringify(compact)
  }
  return JSON.stringify(data)
}

const listProSubscriptionsAction = createAction({
  name: 'list_pro_subscriptions',
  displayName: 'List Pro Subscriptions',
  description: 'List Redis Cloud Pro subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return redisCloudRequest(context.auth, '/subscriptions')
  },
})

const getProSubscriptionAction = createAction({
  name: 'get_pro_subscription',
  displayName: 'Get Pro Subscription',
  description: 'Get a Redis Cloud Pro subscription.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as { subscriptionId: string }
    return redisCloudRequest(context.auth, `/subscriptions/${encodePathPart(subscriptionId, 'Subscription ID')}`)
  },
})

const listEssentialsSubscriptionsAction = createAction({
  name: 'list_essentials_subscriptions',
  displayName: 'List Essentials Subscriptions',
  description: 'List Redis Cloud Essentials subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return redisCloudRequest(context.auth, '/fixed/subscriptions')
  },
})

const getEssentialsSubscriptionAction = createAction({
  name: 'get_essentials_subscription',
  displayName: 'Get Essentials Subscription',
  description: 'Get a Redis Cloud Essentials subscription.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as { subscriptionId: string }
    return redisCloudRequest(context.auth, `/fixed/subscriptions/${encodePathPart(subscriptionId, 'Subscription ID')}`)
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List Redis Cloud databases for a Pro or Essentials subscription.',
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionKind, subscriptionId } = context.propsValue as { subscriptionKind: 'pro' | 'essentials'; subscriptionId: string }
    return redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId))
  },
})

const getDatabaseAction = createAction({
  name: 'get_database',
  displayName: 'Get Database',
  description: 'Get a Redis Cloud database.',
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
  },
  async run(context) {
    const { subscriptionKind, subscriptionId, databaseId } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      databaseId: string
    }
    return redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId, databaseId))
  },
})

const createDatabaseAction = createAction({
  name: 'create_database',
  displayName: 'Create Database',
  description: 'Create a Redis Cloud database and return the provisioning task.',
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    database: Property.Json({
      displayName: 'Database Payload',
      description: 'Redis Cloud database creation JSON body from the official API docs.',
      required: true,
    }),
    confirmCreate: Property.Checkbox({
      displayName: 'Confirm Create',
      description: 'Required because this can create billable Redis Cloud resources.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { subscriptionKind, subscriptionId, database, confirmCreate } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      database: unknown
      confirmCreate?: boolean
    }
    if (!confirmCreate) throw new Error('Enable "Confirm Create" to create the database.')
    return redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId), {
      method: 'POST',
      body: parseJsonObject(database, 'Database Payload'),
    })
  },
})

const updateDatabaseAction = createAction({
  name: 'update_database',
  displayName: 'Update Database',
  description: 'Update a Redis Cloud database.',
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
    database: Property.Json({
      displayName: 'Database Payload',
      description: 'Redis Cloud database update JSON body from the official API docs.',
      required: true,
    }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { subscriptionKind, subscriptionId, databaseId, database, confirmUpdate } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      databaseId: string
      database: unknown
      confirmUpdate?: boolean
    }
    if (!confirmUpdate) throw new Error('Enable "Confirm Update" to update the database.')
    return redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId, databaseId), {
      method: 'PUT',
      body: parseJsonObject(database, 'Database Payload'),
    })
  },
})

const deleteDatabaseAction = createAction({
  name: 'delete_database',
  displayName: 'Delete Database',
  description: 'Delete a Redis Cloud database.',
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { subscriptionKind, subscriptionId, databaseId, confirmDelete } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      databaseId: string
      confirmDelete?: boolean
    }
    if (!confirmDelete) throw new Error('Enable "Confirm Delete" to delete the database.')
    return redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId, databaseId), { method: 'DELETE' })
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a Redis Cloud async task by task ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return redisCloudRequest(context.auth, `/tasks/${encodePathPart(taskId, 'Task ID')}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Redis Cloud REST API endpoint under /v1.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Path relative to /v1, for example /subscriptions or /tasks/{taskId}.',
      required: true,
      defaultValue: '/subscriptions',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm DELETE',
      description: 'Required when Method is DELETE.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, query, body, confirmDelete } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmDelete?: boolean
    }
    if (method === 'DELETE' && !confirmDelete) {
      throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    }
    return redisCloudRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const taskStatusChangedTrigger = createTrigger({
  name: 'task_status_changed',
  displayName: 'Task Status Changed',
  description: 'Triggers when a Redis Cloud task response changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  sampleData: {
    taskId: 123456,
    status: 'processing-completed',
  },
  async onEnable(context) {
    const { taskId } = context.propsValue as { taskId: string }
    const task = await redisCloudRequest(context.auth, `/tasks/${encodePathPart(taskId, 'Task ID')}`)
    await context.store.put(`task:${taskId}`, statusSignature(task))
  },
  async onDisable() {},
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    const task = await redisCloudRequest(context.auth, `/tasks/${encodePathPart(taskId, 'Task ID')}`)
    const key = `task:${taskId}`
    const signature = statusSignature(task)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [task]
    }
    return []
  },
})

const databaseStatusChangedTrigger = createTrigger({
  name: 'database_status_changed',
  displayName: 'Database Status Changed',
  description: 'Triggers when a Redis Cloud database status or endpoint metadata changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    subscriptionKind: Property.StaticDropdown({
      displayName: 'Subscription Kind',
      required: true,
      defaultValue: 'pro',
      options: {
        options: [
          { label: 'Pro', value: 'pro' },
          { label: 'Essentials', value: 'essentials' },
        ],
      },
    }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
  },
  sampleData: {
    databaseId: 12345,
    status: 'active',
    endpoint: 'redis-12345.c1.us-east-1-2.ec2.cloud.redislabs.com:12345',
  },
  async onEnable(context) {
    const { subscriptionKind, subscriptionId, databaseId } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      databaseId: string
    }
    const database = await redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId, databaseId))
    await context.store.put(`database:${subscriptionKind}:${subscriptionId}:${databaseId}`, statusSignature(database))
  },
  async onDisable() {},
  async run(context) {
    const { subscriptionKind, subscriptionId, databaseId } = context.propsValue as {
      subscriptionKind: 'pro' | 'essentials'
      subscriptionId: string
      databaseId: string
    }
    const database = await redisCloudRequest(context.auth, databasePath(subscriptionKind, subscriptionId, databaseId))
    const key = `database:${subscriptionKind}:${subscriptionId}:${databaseId}`
    const signature = statusSignature(database)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [database]
    }
    return []
  },
})

export const redisCloud = createPiece({
  displayName: 'Redis Cloud',
  description: 'Manage Redis Cloud subscriptions, databases, and provisioning tasks.',
  logoUrl: 'https://weavz.io/integrations/redis-cloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Redis Cloud API Keys',
    description: 'Redis Cloud REST API account key and user key.',
    required: true,
    props: {
      accountKey: PieceAuth.SecretText({ displayName: 'Account Key', required: true }),
      userKey: PieceAuth.SecretText({ displayName: 'User Key', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Redis Cloud API base URL.',
        required: false,
        defaultValue: REDIS_CLOUD_BASE_URL,
      }),
    },
  }),
  actions: [
    listProSubscriptionsAction,
    getProSubscriptionAction,
    listEssentialsSubscriptionsAction,
    getEssentialsSubscriptionAction,
    listDatabasesAction,
    getDatabaseAction,
    createDatabaseAction,
    updateDatabaseAction,
    deleteDatabaseAction,
    getTaskAction,
    customApiCallAction,
  ],
  triggers: [taskStatusChangedTrigger, databaseStatusChangedTrigger],
})
