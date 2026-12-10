import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const DEFAULT_BASE_URL = 'https://cloud.langfuse.com'

async function langfuseRequest(auth: { baseUrl: string; publicKey: string; secretKey: string }, path: string, method: string, body?: Record<string, unknown>) {
  const baseUrl = (auth.baseUrl || DEFAULT_BASE_URL).replace(/\/$/, '')
  const credentials = btoa(`${auth.publicKey}:${auth.secretKey}`)
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Langfuse API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listTracesAction = createAction({
  name: 'list_traces',
  displayName: 'List Traces',
  description: 'List traces from your Langfuse project',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Filter by user ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', description: 'Filter by trace name', required: false }),
  },
  async run(context) {
    const { page, limit, userId, name } = context.propsValue as unknown as {
      page?: number; limit?: number; userId?: string; name?: string
    }
    const auth = context.auth as unknown as { baseUrl: string; publicKey: string; secretKey: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 50))
    if (userId) params.set('userId', userId)
    if (name) params.set('name', name)
    return langfuseRequest(auth, `/api/public/traces?${params}`, 'GET')
  },
})

const getTraceAction = createAction({
  name: 'get_trace',
  displayName: 'Get Trace',
  description: 'Get a specific trace by ID',
  requireAuth: true,
  props: {
    traceId: Property.ShortText({ displayName: 'Trace ID', required: true }),
  },
  async run(context) {
    const { traceId } = context.propsValue as unknown as { traceId: string }
    const auth = context.auth as unknown as { baseUrl: string; publicKey: string; secretKey: string }
    return langfuseRequest(auth, `/api/public/traces/${traceId}`, 'GET')
  },
})

const listGenerationsAction = createAction({
  name: 'list_generations',
  displayName: 'List Generations',
  description: 'List generation observations from your Langfuse project',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    name: Property.ShortText({ displayName: 'Name', description: 'Filter by generation name', required: false }),
    traceId: Property.ShortText({ displayName: 'Trace ID', description: 'Filter by trace ID', required: false }),
  },
  async run(context) {
    const { page, limit, name, traceId } = context.propsValue as unknown as {
      page?: number; limit?: number; name?: string; traceId?: string
    }
    const auth = context.auth as unknown as { baseUrl: string; publicKey: string; secretKey: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 50))
    params.set('type', 'GENERATION')
    if (name) params.set('name', name)
    if (traceId) params.set('traceId', traceId)
    return langfuseRequest(auth, `/api/public/observations?${params}`, 'GET')
  },
})

const scoreTraceAction = createAction({
  name: 'score_trace',
  displayName: 'Score Trace',
  description: 'Create a score for a trace in Langfuse',
  requireAuth: true,
  props: {
    traceId: Property.ShortText({ displayName: 'Trace ID', required: true }),
    name: Property.ShortText({ displayName: 'Score Name', description: 'Name of the score (e.g., accuracy, relevance)', required: true }),
    value: Property.Number({ displayName: 'Value', description: 'Numeric score value', required: true }),
    comment: Property.LongText({ displayName: 'Comment', description: 'Optional comment for the score', required: false }),
  },
  async run(context) {
    const { traceId, name, value, comment } = context.propsValue as unknown as {
      traceId: string; name: string; value: number; comment?: string
    }
    const auth = context.auth as unknown as { baseUrl: string; publicKey: string; secretKey: string }
    return langfuseRequest(auth, '/api/public/scores', 'POST', {
      traceId,
      name,
      value,
      ...(comment && { comment }),
    })
  },
})

export const langfuse = createPiece({
  displayName: 'Langfuse',
  description: 'Open-source LLM engineering platform for observability, metrics, and evaluations',
  logoUrl: 'https://cdn.activepieces.com/pieces/langfuse.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Langfuse API credentials (Basic auth with public key and secret key)',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Langfuse instance URL (default: https://cloud.langfuse.com)', required: false }),
      publicKey: PieceAuth.SecretText({ displayName: 'Public Key', description: 'Your Langfuse public key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', description: 'Your Langfuse secret key', required: true }),
    },
  }),
  actions: [listTracesAction, getTraceAction, listGenerationsAction, scoreTraceAction],
  triggers: [],
})
