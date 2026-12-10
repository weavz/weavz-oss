import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ConvexAuth = {
  deploymentUrl?: string
  accessToken?: string
}

const FUNCTION_TYPES = ['query', 'mutation', 'action'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function normalizeConvexUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Convex deployment URL is required.')
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') throw new Error('Convex deployment URL must start with https://.')
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Convex deployment URL must not include credentials, query parameters, or fragments.')
    }
    const hostname = url.hostname.toLowerCase()
    if (!hostname.endsWith('.convex.cloud')) {
      throw new Error('Convex Functions API URL must use a convex.cloud deployment host.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Convex')) throw error
    throw new Error('Convex deployment URL must be a valid URL, for example https://acoustic-panther-728.convex.cloud.')
  }
}

function convexAuth(authInput: unknown): { deploymentUrl: string; headers: Record<string, string> } {
  const auth = customAuthProps<ConvexAuth>(authInput, 'Convex authentication')
  const deploymentUrl = normalizeConvexUrl(auth.deploymentUrl)
  const accessToken = typeof auth.accessToken === 'string' ? auth.accessToken.trim() : ''
  return {
    deploymentUrl,
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  }
}

function encodeFunctionIdentifier(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error('Function path is required.')
  if (/^\/|\/$|\.\.|[?#\\\0]/.test(trimmed)) {
    throw new Error('Function path must not include leading slash, trailing slash, dot segments, query, fragment, or backslash.')
  }
  return trimmed
    .replace(/:/g, '/')
    .split('/')
    .map(segment => {
      if (!segment || segment === '.' || segment === '..') throw new Error('Function path contains an invalid segment.')
      return encodeURIComponent(segment)
    })
    .join('/')
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function convexRequest(authInput: unknown, path: string, body: JsonObject): Promise<unknown> {
  const auth = convexAuth(authInput)
  const response = await fetch(`${auth.deploymentUrl}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...auth.headers,
    },
    body: JSON.stringify({ format: 'json', ...body }),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Convex API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  if (isRecord(payload) && payload.status === 'error') {
    throw new Error(`Convex function error: ${String(payload.errorMessage ?? JSON.stringify(payload))}`)
  }
  return payload
}

function functionCallProps() {
  return {
    functionPath: Property.ShortText({
      displayName: 'Function Path',
      description: 'Convex function path such as messages:list or messages/list.',
      required: true,
    }),
    args: Property.Json({
      displayName: 'Args',
      description: 'Named argument object passed to the Convex function.',
      required: false,
    }),
  }
}

const runQueryAction = createAction({
  name: 'run_query',
  displayName: 'Run Query',
  description: 'Call a public Convex query through the Functions API.',
  requireAuth: true,
  props: functionCallProps(),
  async run(context) {
    const props = context.propsValue as { functionPath: string; args?: unknown }
    return convexRequest(context.auth, '/api/query', {
      path: props.functionPath,
      args: parseJsonObject(props.args, 'Args'),
    })
  },
})

const runMutationAction = createAction({
  name: 'run_mutation',
  displayName: 'Run Mutation',
  description: 'Call a Convex mutation. Enable confirmation because mutations can write application data.',
  requireAuth: true,
  props: {
    ...functionCallProps(),
    confirmMutation: Property.Checkbox({
      displayName: 'Confirm Mutation',
      description: 'Required before calling a write-capable Convex mutation.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as { functionPath: string; args?: unknown; confirmMutation?: boolean }
    if (!props.confirmMutation) throw new Error('Enable "Confirm Mutation" before calling a Convex mutation.')
    return convexRequest(context.auth, '/api/mutation', {
      path: props.functionPath,
      args: parseJsonObject(props.args, 'Args'),
    })
  },
})

const runActionAction = createAction({
  name: 'run_action',
  displayName: 'Run Action',
  description: 'Call a Convex action through the Functions API.',
  requireAuth: true,
  props: functionCallProps(),
  async run(context) {
    const props = context.propsValue as { functionPath: string; args?: unknown }
    return convexRequest(context.auth, '/api/action', {
      path: props.functionPath,
      args: parseJsonObject(props.args, 'Args'),
    })
  },
})

const runFunctionAction = createAction({
  name: 'run_function',
  displayName: 'Run Function',
  description: 'Call a Convex function by URL identifier via /api/run/{functionIdentifier}.',
  requireAuth: true,
  props: {
    functionIdentifier: Property.ShortText({
      displayName: 'Function Identifier',
      description: 'Function identifier such as messages:list or messages/list.',
      required: true,
    }),
    args: Property.Json({ displayName: 'Args', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { functionIdentifier: string; args?: unknown }
    return convexRequest(context.auth, `/api/run/${encodeFunctionIdentifier(props.functionIdentifier)}`, {
      args: parseJsonObject(props.args, 'Args'),
    })
  },
})

const callTypedFunctionAction = createAction({
  name: 'call_typed_function',
  displayName: 'Call Typed Function',
  description: 'Call a Convex query, mutation, or action by selecting the function type explicitly.',
  requireAuth: true,
  props: {
    functionType: Property.StaticDropdown({
      displayName: 'Function Type',
      required: true,
      defaultValue: 'query',
      options: { options: FUNCTION_TYPES.map(value => ({ label: value, value })) },
    }),
    ...functionCallProps(),
    confirmWrite: Property.Checkbox({
      displayName: 'Confirm Write-Capable Call',
      description: 'Required for mutation calls.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      functionType: typeof FUNCTION_TYPES[number]
      functionPath: string
      args?: unknown
      confirmWrite?: boolean
    }
    if (props.functionType === 'mutation' && !props.confirmWrite) {
      throw new Error('Enable "Confirm Write-Capable Call" before calling a mutation.')
    }
    return convexRequest(context.auth, `/api/${props.functionType}`, {
      path: props.functionPath,
      args: parseJsonObject(props.args, 'Args'),
    })
  },
})

export const convex = createPiece({
  displayName: 'Convex',
  description: 'Call Convex backend queries, mutations, and actions through the official Functions HTTP API.',
  logoUrl: 'https://weavz.io/integrations/convex.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Convex Authentication',
    description: 'Convex deployment URL with an optional Bearer user auth token for protected Functions API calls.',
    required: true,
    props: {
      deploymentUrl: Property.ShortText({
        displayName: 'Deployment URL',
        description: 'Convex deployment URL from the dashboard, for example https://acoustic-panther-728.convex.cloud.',
        required: true,
      }),
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'Optional Bearer user auth token for protected Convex functions.',
        required: false,
      }),
    },
  }),
  actions: [runQueryAction, runMutationAction, runActionAction, runFunctionAction, callTypedFunctionAction],
  triggers: [],
})
