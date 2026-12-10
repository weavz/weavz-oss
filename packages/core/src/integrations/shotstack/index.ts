import { legacyShotstack } from './legacy-main'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonRecord = Record<string, unknown>
type ShotstackService = 'edit' | 'serve' | 'ingest'

type ShotstackAuth = {
  apiKey?: unknown
  version?: unknown
}

function shotstackAuthProps(auth: unknown): { apiKey: string; version: string } {
  const props = customAuthPropsWithLegacySecret<ShotstackAuth>(
    auth,
    secret => ({ apiKey: secret, version: 'stage' }),
    'Shotstack authentication',
  )
  const apiKey = typeof props.apiKey === 'string' ? props.apiKey.trim() : ''
  if (!apiKey) throw new Error('Shotstack API key is required.')
  const version = props.version === 'v1' ? 'v1' : 'stage'
  return { apiKey, version }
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

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function apiBase(auth: unknown, service: ShotstackService): { baseUrl: string; apiKey: string } {
  const { apiKey, version } = shotstackAuthProps(auth)
  return { apiKey, baseUrl: `https://api.shotstack.io/${service}/${version}` }
}

async function shotstackRequest<T = unknown>(
  auth: unknown,
  service: ShotstackService,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const { baseUrl, apiKey } = apiBase(auth, service)
  if (path.split('/').some(segment => /^(?:\.|%2e){1,2}$/i.test(segment))) throw new Error('Invalid path segment.')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${baseUrl}${cleanPath}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    redirect: 'manual',
    headers: {
      'x-api-key': apiKey,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  }).catch(() => { throw new Error('Shotstack request outcome unknown; check provider before retrying.') })
  if (!response.ok) throw new Error(`Shotstack request failed (${response.status}); check provider before retrying.`)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Shotstack API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const shotstackAuth = PieceAuth.CustomAuth({
  description: 'Use a Shotstack API key and select the stage or production API version.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    version: Property.StaticDropdown({
      displayName: 'Environment',
      required: true,
      defaultValue: 'stage',
      options: {
        options: [
          { label: 'Stage', value: 'stage' },
          { label: 'Production v1', value: 'v1' },
        ],
      },
    }),
  },
})

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra Shotstack request fields from the current API schema.',
  required: false,
})

const renderEdit = createAction({
  name: 'render_edit',
  displayName: 'Render Edit',
  description: 'Queue a Shotstack Edit API render using a timeline and output definition.',
  requireAuth: true,
  props: {
    timeline: Property.Json({ displayName: 'Timeline', description: 'Shotstack timeline object.', required: true }),
    output: Property.Json({ displayName: 'Output', description: 'Shotstack output object.', required: true }),
    merge: Property.Json({ displayName: 'Merge Fields', required: false }),
    callback: Property.ShortText({ displayName: 'Callback URL', description: 'Optional completion callback. Shotstack does not currently sign callbacks; verify by fetching the render ID.', required: false }),
    disk: Property.ShortText({ displayName: 'Disk', description: 'Optional disk selection from the current Shotstack schema.', required: false }),
    instance: Property.ShortText({ displayName: 'Instance', description: 'Optional render instance type from the current Shotstack schema.', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return shotstackRequest(context.auth, 'edit', '/render', {
      method: 'POST',
      body: cleanObject({
        timeline: jsonObject(props.timeline, 'Timeline'),
        output: jsonObject(props.output, 'Output'),
        merge: Object.keys(jsonObject(props.merge, 'Merge Fields')).length ? jsonObject(props.merge, 'Merge Fields') : undefined,
        callback: props.callback,
        disk: props.disk,
        instance: props.instance,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const getRender = createAction({
  name: 'get_render',
  displayName: 'Get Render',
  description: 'Get render status and temporary asset details by render ID.',
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
  },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    return shotstackRequest(context.auth, 'edit', `/render/${encodeURIComponent(renderId)}`)
  },
})

const createTemplate = createAction({
  name: 'create_template',
  displayName: 'Create Template',
  description: 'Create a Shotstack template.',
  requireAuth: true,
  props: {
    template: Property.Json({ displayName: 'Template Body', required: true }),
  },
  async run(context) {
    const { template } = context.propsValue as { template: unknown }
    return shotstackRequest(context.auth, 'edit', '/templates', { method: 'POST', body: jsonObject(template, 'Template Body') })
  },
})

const updateTemplate = createAction({
  name: 'update_template',
  displayName: 'Update Template',
  description: 'Update a Shotstack template by ID.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    template: Property.Json({ displayName: 'Template Body', required: true }),
  },
  async run(context) {
    const { templateId, template } = context.propsValue as { templateId: string; template: unknown }
    return shotstackRequest(context.auth, 'edit', `/templates/${encodeURIComponent(templateId)}`, { method: 'PUT', body: jsonObject(template, 'Template Body') })
  },
})

const listTemplates = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Shotstack templates.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as { page?: number; limit?: number }
    return shotstackRequest(context.auth, 'edit', '/templates', { query: { page, limit } })
  },
})

const getTemplate = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get a Shotstack template by ID.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: string }
    return shotstackRequest(context.auth, 'edit', `/templates/${encodeURIComponent(templateId)}`)
  },
})

const deleteTemplate = createAction({
  name: 'delete_template',
  displayName: 'Delete Template',
  description: 'Delete a Shotstack template.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the template ID.', required: true }),
  },
  async run(context) {
    const { templateId, confirmation } = context.propsValue as { templateId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${templateId}`)
    return shotstackRequest(context.auth, 'edit', `/templates/${encodeURIComponent(templateId)}`, { method: 'DELETE' })
  },
})

const renderTemplate = createAction({
  name: 'render_template',
  displayName: 'Render Template',
  description: 'Render a Shotstack template with merge data.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    merge: Property.Json({ displayName: 'Merge Fields', required: false }),
    callback: Property.ShortText({ displayName: 'Callback URL', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return shotstackRequest(context.auth, 'edit', '/templates/render', {
      method: 'POST',
      body: cleanObject({
        id: props.templateId,
        merge: Object.keys(jsonObject(props.merge, 'Merge Fields')).length ? jsonObject(props.merge, 'Merge Fields') : undefined,
        callback: props.callback,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const getAsset = createAction({
  name: 'get_asset',
  displayName: 'Get Hosted Asset',
  description: 'Get a hosted asset from Shotstack Serve by asset ID.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
  },
  async run(context) {
    const { assetId } = context.propsValue as { assetId: string }
    return shotstackRequest(context.auth, 'serve', `/assets/${encodeURIComponent(assetId)}`)
  },
})

const getAssetsByRender = createAction({
  name: 'get_assets_by_render',
  displayName: 'Get Assets by Render',
  description: 'List Serve assets created from a render ID.',
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
  },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    return shotstackRequest(context.auth, 'serve', `/assets/render/${encodeURIComponent(renderId)}`)
  },
})

const transferAsset = createAction({
  name: 'transfer_asset',
  displayName: 'Transfer Asset',
  description: 'Ask Shotstack Serve to transfer a public URL into hosted assets.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Source URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return shotstackRequest(context.auth, 'serve', '/assets', {
      method: 'POST',
      body: cleanObject({ url: props.url, filename: props.filename, ...jsonObject(props.advancedFields, 'Advanced Fields') }),
    })
  },
})

const deleteAsset = createAction({
  name: 'delete_asset',
  displayName: 'Delete Hosted Asset',
  description: 'Delete a Shotstack Serve asset.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the asset ID.', required: true }),
  },
  async run(context) {
    const { assetId, confirmation } = context.propsValue as { assetId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${assetId}`)
    return shotstackRequest(context.auth, 'serve', `/assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' })
  },
})

const createSource = createAction({
  name: 'create_source',
  displayName: 'Create Ingest Source',
  description: 'Create an Ingest source from a media URL.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Source URL', required: true }),
    callback: Property.ShortText({ displayName: 'Callback URL', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return shotstackRequest(context.auth, 'ingest', '/sources', {
      method: 'POST',
      body: cleanObject({
        url: props.url,
        callback: props.callback,
        metadata: Object.keys(jsonObject(props.metadata, 'Metadata')).length ? jsonObject(props.metadata, 'Metadata') : undefined,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const listSources = createAction({
  name: 'list_sources',
  displayName: 'List Ingest Sources',
  description: 'List Shotstack Ingest sources.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as { page?: number; limit?: number }
    return shotstackRequest(context.auth, 'ingest', '/sources', { query: { page, limit } })
  },
})

const getSource = createAction({
  name: 'get_source',
  displayName: 'Get Ingest Source',
  description: 'Get a Shotstack Ingest source by ID.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
  },
  async run(context) {
    const { sourceId } = context.propsValue as { sourceId: string }
    return shotstackRequest(context.auth, 'ingest', `/sources/${encodeURIComponent(sourceId)}`)
  },
})

const deleteSource = createAction({
  name: 'delete_source',
  displayName: 'Delete Ingest Source',
  description: 'Delete a Shotstack Ingest source.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the source ID.', required: true }),
  },
  async run(context) {
    const { sourceId, confirmation } = context.propsValue as { sourceId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${sourceId}`)
    return shotstackRequest(context.auth, 'ingest', `/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Shotstack Edit, Serve, or Ingest API call. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    service: Property.StaticDropdown({
      displayName: 'Service',
      required: true,
      defaultValue: 'edit',
      options: {
        options: [
          { label: 'Edit', value: 'edit' },
          { label: 'Serve', value: 'serve' },
          { label: 'Ingest', value: 'ingest' },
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the selected service, for example /render/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return shotstackRequest(context.auth, props.service as ShotstackService, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function resultObject(value: unknown): JsonRecord {
  if (isRecord(value) && isRecord(value.response)) return value.response
  if (isRecord(value)) return value
  return {}
}

function statusOf(value: unknown): string {
  const record = resultObject(value)
  return String(record.status ?? record.state ?? '').toLowerCase()
}

function renderStatusTrigger(name: string, displayName: string, targetStatuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Shotstack render reaches ${targetStatuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
    },
    sampleData: {
      response: {
        id: 'render-id',
        status: targetStatuses[0],
        url: 'https://example.com/video.mp4',
      },
    },
    async onEnable(context) {
      const { renderId } = context.propsValue as { renderId: string }
      const render = await shotstackRequest(context.auth, 'edit', `/render/${encodeURIComponent(renderId)}`)
      await context.store.put(`${name}:${renderId}`, statusOf(render))
    },
    async onDisable(context) {
      const { renderId } = context.propsValue as { renderId: string }
      await context.store.delete(`${name}:${renderId}`)
    },
    async run(context) {
      const { renderId } = context.propsValue as { renderId: string }
      const render = await shotstackRequest(context.auth, 'edit', `/render/${encodeURIComponent(renderId)}`)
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
  description: 'Triggers when a Shotstack render status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
  },
  sampleData: {
    response: {
      id: 'render-id',
      status: 'done',
      url: 'https://example.com/video.mp4',
    },
  },
  async onEnable(context) {
    const { renderId } = context.propsValue as { renderId: string }
    const render = await shotstackRequest(context.auth, 'edit', `/render/${encodeURIComponent(renderId)}`)
    await context.store.put(`render_status_changed:${renderId}`, statusOf(render))
  },
  async onDisable(context) {
    const { renderId } = context.propsValue as { renderId: string }
    await context.store.delete(`render_status_changed:${renderId}`)
  },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    const render = await shotstackRequest(context.auth, 'edit', `/render/${encodeURIComponent(renderId)}`)
    const status = statusOf(render)
    const previous = await context.store.get(`render_status_changed:${renderId}`) as string | null
    await context.store.put(`render_status_changed:${renderId}`, status)
    return previous && previous !== status ? [render] : []
  },
})

const legacyRender = legacyShotstack.getAction('render_edit')!
const legacyStatus = legacyShotstack.getAction('get_render')!
const mergedRender = createAction({
  name: 'render_edit', displayName: 'Render Edit', description: 'Queue an edit; rendering may incur charges.', requireAuth: true,
  props: { ...renderEdit.props, timeline: { ...renderEdit.props.timeline, required: false }, output: { ...renderEdit.props.output, required: false }, edit: { ...legacyRender.props.edit, required: false }, environment: { ...legacyRender.props.environment, required: false } } as any,
  async run(context) { const p = context.propsValue as any; if (p.edit !== undefined) { if (p.timeline !== undefined || p.output !== undefined) throw new Error('Provide either edit or timeline and output.'); const auth = { type: 'SECRET_TEXT', secret_text: shotstackAuthProps(context.auth).apiKey }; return legacyRender.run({ ...context, auth } as never) } if (!p.timeline || !p.output) throw new Error('Timeline and output are required.'); return renderEdit.run(context as never) },
})
const mergedStatus = createAction({
  name: 'get_render', displayName: 'Get Render Status', description: 'Get render status and temporary asset details.', requireAuth: true,
  props: { renderId: { ...getRender.props.renderId, required: false }, render_id: { ...legacyStatus.props.render_id, required: false }, environment: { ...legacyStatus.props.environment, required: false } } as any,
  async run(context) { const p = context.propsValue as any; if (p.render_id && p.renderId) throw new Error('Provide one render ID.'); if (p.render_id) { const auth = { type: 'SECRET_TEXT', secret_text: shotstackAuthProps(context.auth).apiKey }; return legacyStatus.run({ ...context, auth } as never) } if (!p.renderId) throw new Error('Render ID is required.'); return getRender.run(context as never) },
})
export const shotstack = createPiece({
  displayName: 'Shotstack',
  description: 'Render videos, manage templates, host assets, and ingest media with Shotstack.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/shotstack.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: shotstackAuth,
  actions: [
    mergedRender,
    mergedStatus,
    createTemplate,
    updateTemplate,
    listTemplates,
    getTemplate,
    deleteTemplate,
    renderTemplate,
    getAsset,
    getAssetsByRender,
    transferAsset,
    deleteAsset,
    createSource,
    listSources,
    getSource,
    deleteSource,
    customApiCall,
  ],
  triggers: [
    renderStatusTrigger('render_completed', 'Render Completed', ['done', 'completed', 'succeeded']),
    renderStatusTrigger('render_failed', 'Render Failed', ['failed', 'error']),
    renderStatusChanged,
  ],
})
