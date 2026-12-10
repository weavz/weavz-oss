import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const RENDER_BASE_URL = 'https://api.creatomate.com/v2'
const TEMPLATE_BASE_URL = 'https://api.creatomate.com/v1'

type JsonRecord = Record<string, unknown>

function creatomateToken(auth: unknown): string {
  return secretTextValue(auth, 'Creatomate API key')
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed
  }
  if (!isRecord(value)) throw new Error(`${label} must be a JSON object.`)
  return value
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && item !== null && item !== '') cleaned[key] = item
  }
  return cleaned
}

function pathWithSlash(path: string): string {
  const clean = path.trim()
  if (!clean) throw new Error('Path is required.')
  return clean.startsWith('/') ? clean : `/${clean}`
}

async function creatomateRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${baseUrl}${pathWithSlash(path)}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${creatomateToken(auth)}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Creatomate API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra Creatomate request fields from the current API schema.',
  required: false,
})

const createRender = createAction({
  name: 'create_render',
  displayName: 'Create Render',
  description: 'Start a Creatomate render from a template, source JSON, or RenderScript payload.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: false }),
    source: Property.Json({
      displayName: 'Source',
      description: 'Optional Creatomate source object when rendering without a saved template.',
      required: false,
    }),
    modifications: Property.Json({
      displayName: 'Modifications',
      description: 'Optional template modifications object.',
      required: false,
    }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', description: 'Optional output format such as mp4, gif, jpg, or png.', required: false }),
    renderScale: Property.Number({ displayName: 'Render Scale', required: false }),
    maxWidth: Property.Number({ displayName: 'Max Width', required: false }),
    maxHeight: Property.Number({ displayName: 'Max Height', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'Creatomate callback URL for this render. Official docs do not document webhook signatures, so triggers use polling.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional metadata echoed in callbacks and render records.', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    const body = cleanObject({
      template_id: props.templateId,
      source: Object.keys(jsonObject(props.source, 'Source')).length ? jsonObject(props.source, 'Source') : undefined,
      modifications: Object.keys(jsonObject(props.modifications, 'Modifications')).length ? jsonObject(props.modifications, 'Modifications') : undefined,
      output_format: props.outputFormat,
      render_scale: props.renderScale,
      max_width: props.maxWidth,
      max_height: props.maxHeight,
      webhook_url: props.webhookUrl,
      metadata: Object.keys(jsonObject(props.metadata, 'Metadata')).length ? jsonObject(props.metadata, 'Metadata') : undefined,
      ...jsonObject(props.advancedFields, 'Advanced Fields'),
    })
    if (!body.template_id && !body.source) throw new Error('Provide either Template ID or Source.')
    return creatomateRequest(context.auth, RENDER_BASE_URL, '/renders', { method: 'POST', body })
  },
})

const getRender = createAction({
  name: 'get_render',
  displayName: 'Get Render',
  description: 'Get render status and output details by render ID.',
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
  },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    return creatomateRequest(context.auth, RENDER_BASE_URL, `/renders/${encodeURIComponent(renderId)}`)
  },
})

const listTemplates = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List templates in the Creatomate project connected to the API key.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as { limit?: number; page?: number }
    return creatomateRequest(context.auth, TEMPLATE_BASE_URL, '/templates', { query: { limit, page } })
  },
})

const getTemplate = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get a Creatomate template by ID, including its source payload.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: string }
    return creatomateRequest(context.auth, TEMPLATE_BASE_URL, `/templates/${encodeURIComponent(templateId)}`)
  },
})

const renderFromTemplate = createAction({
  name: 'render_from_template',
  displayName: 'Render From Template',
  description: 'Convenience action for rendering a saved template with modifications.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    modifications: Property.Json({ displayName: 'Modifications', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return creatomateRequest(context.auth, RENDER_BASE_URL, '/renders', {
      method: 'POST',
      body: cleanObject({
        template_id: props.templateId,
        modifications: Object.keys(jsonObject(props.modifications, 'Modifications')).length ? jsonObject(props.modifications, 'Modifications') : undefined,
        webhook_url: props.webhookUrl,
        metadata: Object.keys(jsonObject(props.metadata, 'Metadata')).length ? jsonObject(props.metadata, 'Metadata') : undefined,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Creatomate API call. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    apiVersion: Property.StaticDropdown({
      displayName: 'API Version',
      required: true,
      defaultValue: 'v2',
      options: {
        options: [
          { label: 'Render API v2', value: 'v2' },
          { label: 'Template API v1', value: 'v1' },
        ],
      },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the selected API version, for example /renders/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return creatomateRequest(
      context.auth,
      props.apiVersion === 'v1' ? TEMPLATE_BASE_URL : RENDER_BASE_URL,
      props.path,
      {
        method: props.method,
        query: jsonObject(props.query, 'Query Params'),
        body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
      },
    )
  },
})

function statusOf(render: JsonRecord): string {
  return String(render.status ?? render.state ?? '').toLowerCase()
}

function renderStatusTrigger(name: string, displayName: string, targetStatuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Creatomate render reaches ${targetStatuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
    },
    sampleData: {
      id: 'render-id',
      status: targetStatuses[0],
      url: 'https://example.com/video.mp4',
    },
    async onEnable(context) {
      const { renderId } = context.propsValue as { renderId: string }
      const render = await creatomateRequest<JsonRecord>(context.auth, RENDER_BASE_URL, `/renders/${encodeURIComponent(renderId)}`)
      await context.store.put(`${name}:${renderId}`, statusOf(render))
    },
    async onDisable(context) {
      const { renderId } = context.propsValue as { renderId: string }
      await context.store.delete(`${name}:${renderId}`)
    },
    async run(context) {
      const { renderId } = context.propsValue as { renderId: string }
      const render = await creatomateRequest<JsonRecord>(context.auth, RENDER_BASE_URL, `/renders/${encodeURIComponent(renderId)}`)
      const status = statusOf(render)
      const previous = await context.store.get(`${name}:${renderId}`) as string | null
      await context.store.put(`${name}:${renderId}`, status)
      return targetStatuses.includes(status) && previous !== status ? [render] : []
    },
  })
}

const renderStatusChanged = createTrigger({
  name: 'render_status_changed',
  displayName: 'Render Status Changed',
  description: 'Triggers when a Creatomate render status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
  },
  sampleData: {
    id: 'render-id',
    status: 'succeeded',
    url: 'https://example.com/video.mp4',
  },
  async onEnable(context) {
    const { renderId } = context.propsValue as { renderId: string }
    const render = await creatomateRequest<JsonRecord>(context.auth, RENDER_BASE_URL, `/renders/${encodeURIComponent(renderId)}`)
    await context.store.put(`render_status_changed:${renderId}`, statusOf(render))
  },
  async onDisable(context) {
    const { renderId } = context.propsValue as { renderId: string }
    await context.store.delete(`render_status_changed:${renderId}`)
  },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    const render = await creatomateRequest<JsonRecord>(context.auth, RENDER_BASE_URL, `/renders/${encodeURIComponent(renderId)}`)
    const status = statusOf(render)
    const previous = await context.store.get(`render_status_changed:${renderId}`) as string | null
    await context.store.put(`render_status_changed:${renderId}`, status)
    return previous && previous !== status ? [render] : []
  },
})

export const creatomate = createPiece({
  displayName: 'Creatomate',
  description: 'Render videos and images from Creatomate templates, source JSON, and render callbacks.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/creatomate.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Creatomate project API key.',
    required: true,
  }),
  actions: [
    createRender,
    renderFromTemplate,
    getRender,
    listTemplates,
    getTemplate,
    customApiCall,
  ],
  triggers: [
    renderStatusTrigger('render_completed', 'Render Completed', ['succeeded', 'completed', 'done']),
    renderStatusTrigger('render_failed', 'Render Failed', ['failed', 'error']),
    renderStatusChanged,
  ],
})
