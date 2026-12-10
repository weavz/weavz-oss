import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type PipedreamAuth = {
  apiKey?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.pipedream.com/v1'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Pipedream user API key for the Platform REST API. Pipedream Connect OAuth client-credentials setup is tracked as an auth abstraction gap.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'User API Key', required: true }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await pipedreamRequest(auth, 'GET', '/users/me')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Pipedream credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<PipedreamAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: PipedreamAuth }).props : value as PipedreamAuth | undefined
  if (!props?.apiKey) throw new Error('Pipedream user API key is required.')
  return {
    apiKey: props.apiKey,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Pipedream API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => hasValue(item) && params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function pipedreamRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject) {
  if (/^https?:\/\//i.test(path)) throw new Error('Pipedream API path must be relative.')
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Pipedream API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const getCurrentUser = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the Pipedream user associated with the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pipedreamRequest(context.auth, 'GET', '/users/me')
  },
})

function listAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, unknown> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      after: Property.ShortText({ displayName: 'After Cursor', required: false }),
      before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
      ...extraProps,
    },
    async run(context) {
      return pipedreamRequest(context.auth, 'GET', path, cleanObject(context.propsValue as JsonObject))
    },
  })
}

const getWorkflow = createAction({
  name: 'get_workflow',
  displayName: 'Get Workflow',
  description: 'Get a Pipedream workflow by ID.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
  },
  async run(context) {
    const { workflowId } = context.propsValue as { workflowId: string }
    return pipedreamRequest(context.auth, 'GET', `/workflows/${encodeURIComponent(workflowId)}`)
  },
})

function workflowLifecycle(name: string, displayName: string, suffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    },
    async run(context) {
      const { workflowId } = context.propsValue as { workflowId: string }
      return pipedreamRequest(context.auth, 'POST', `/workflows/${encodeURIComponent(workflowId)}/${suffix}`)
    },
  })
}

const getSource = createAction({
  name: 'get_source',
  displayName: 'Get Source',
  description: 'Get a Pipedream event source by ID.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
  },
  async run(context) {
    const { sourceId } = context.propsValue as { sourceId: string }
    return pipedreamRequest(context.auth, 'GET', `/sources/${encodeURIComponent(sourceId)}`)
  },
})

function sourceLifecycle(name: string, displayName: string, suffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    },
    async run(context) {
      const { sourceId } = context.propsValue as { sourceId: string }
      return pipedreamRequest(context.auth, 'POST', `/sources/${encodeURIComponent(sourceId)}/${suffix}`)
    },
  })
}

const createEvent = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Emit an event to a Pipedream source or workflow event endpoint.',
  requireAuth: true,
  props: {
    endpointPath: Property.ShortText({ displayName: 'Endpoint Path', description: 'Relative Pipedream API path that accepts events, for example /sources/{id}/events.', required: true }),
    event: Property.Json({ displayName: 'Event Payload', required: true }),
  },
  async run(context) {
    const { endpointPath, event } = context.propsValue as { endpointPath: string; event: unknown }
    return pipedreamRequest(context.auth, 'POST', `/${endpointPath.replace(/^\/+/, '')}`, undefined, jsonObject(event, 'Event Payload'))
  },
})

const invokeWorkflow = createAction({
  name: 'invoke_workflow',
  displayName: 'Invoke Workflow Endpoint',
  description: 'Invoke a documented Pipedream workflow REST endpoint with a JSON payload.',
  requireAuth: true,
  props: {
    endpointPath: Property.ShortText({ displayName: 'Endpoint Path', description: 'Relative API path for the workflow endpoint.', required: true }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
  },
  async run(context) {
    const { endpointPath, body } = context.propsValue as { endpointPath: string; body?: unknown }
    return pipedreamRequest(context.auth, 'POST', `/${endpointPath.replace(/^\/+/, '')}`, undefined, jsonObject(body, 'Request Body'))
  },
})

export const pipedream = createPiece({
  displayName: 'Pipedream',
  description: 'Manage Pipedream workflows, sources, and events through the Platform REST API.',
  logoUrl: 'https://weavz.io/integrations/pipedream.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    getCurrentUser,
    listAction('list_workflows', 'List Workflows', '/workflows', 'List Pipedream workflows.'),
    getWorkflow,
    workflowLifecycle('activate_workflow', 'Activate Workflow', 'activate', 'Activate a Pipedream workflow.'),
    workflowLifecycle('deactivate_workflow', 'Deactivate Workflow', 'deactivate', 'Deactivate a Pipedream workflow.'),
    listAction('list_sources', 'List Sources', '/sources', 'List Pipedream event sources.'),
    getSource,
    sourceLifecycle('activate_source', 'Activate Source', 'activate', 'Activate a Pipedream event source.'),
    sourceLifecycle('deactivate_source', 'Deactivate Source', 'deactivate', 'Deactivate a Pipedream event source.'),
    createEvent,
    invokeWorkflow,
  ],
  triggers: [],
})
