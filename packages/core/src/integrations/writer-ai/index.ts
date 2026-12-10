import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://enterprise-api.writer.com/v1'

async function writerRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Writer API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const generateTextAction = createAction({
  name: 'generate_text',
  displayName: 'Generate Text',
  description: 'Generate text using Writer AI models',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', description: 'Text prompt for generation', required: true }),
    model: Property.ShortText({ displayName: 'Model', required: false, defaultValue: 'palmyra-x-004' }),
    max_tokens: Property.Number({ displayName: 'Max Tokens', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const { prompt, model, max_tokens } = context.propsValue as unknown as {
      prompt: string; model?: string; max_tokens?: number
    }
    return writerRequest(context.auth as unknown as string, '/completions', 'POST', {
      prompt,
      model: model ?? 'palmyra-x-004',
      max_tokens: max_tokens ?? 1000,
    })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List available content templates',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return writerRequest(context.auth as unknown as string, `/templates${params}`)
  },
})

const checkContentAction = createAction({
  name: 'check_content',
  displayName: 'Check Content',
  description: 'Check content for grammar, style, and brand compliance',
  requireAuth: true,
  props: {
    content: Property.LongText({ displayName: 'Content', description: 'Content to check', required: true }),
  },
  async run(context) {
    const { content } = context.propsValue as unknown as { content: string }
    return writerRequest(context.auth as unknown as string, '/content/check', 'POST', { content })
  },
})

const getSuggestionsAction = createAction({
  name: 'get_suggestions',
  displayName: 'Get Suggestions',
  description: 'Get writing suggestions and improvements for content',
  requireAuth: true,
  props: {
    content: Property.LongText({ displayName: 'Content', description: 'Content to get suggestions for', required: true }),
    tone: Property.ShortText({ displayName: 'Tone', description: 'Desired writing tone (e.g. professional, casual)', required: false }),
  },
  async run(context) {
    const { content, tone } = context.propsValue as unknown as { content: string; tone?: string }
    const body: Record<string, unknown> = { content }
    if (tone) body.tone = tone
    return writerRequest(context.auth as unknown as string, '/content/suggestions', 'POST', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Writer API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /completions)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return writerRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const writerAi = createPiece({
  displayName: 'Writer',
  description: 'AI writing platform for enterprise content generation',
  logoUrl: 'https://weavz.io/integrations/writer-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Writer API key',
    required: true,
  }),
  actions: [generateTextAction, listTemplatesAction, checkContentAction, getSuggestionsAction, customApiCallAction],
  triggers: [],
})
