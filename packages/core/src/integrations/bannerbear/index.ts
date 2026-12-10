import { mainCompatActions } from './main-compat'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.bannerbear.com/v5'
const SYNC_BASE_URL = 'https://sync.api.bannerbear.com/v5'

type BannerbearAuth = string | { secret_text?: string; apiKey?: string; props?: BannerbearAuth }
type JsonObject = Record<string, unknown>

function apiKey(auth: unknown): string {
  const value = ((auth as { props?: BannerbearAuth } | undefined)?.props ?? auth) as BannerbearAuth | undefined
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (!value || typeof value !== 'object') throw new Error('A Bannerbear V5 API key is required.')
  const key = value?.secret_text ?? value?.apiKey
  if (!key) throw new Error('A Bannerbear V5 API key is required.')
  return key
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function addQuery(path: string, query: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `${path}?${serialized}` : path
}

function parseObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      // handled below
    }
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseArray(value: unknown, label: string): unknown[] {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // handled below
    }
  }
  throw new Error(`${label} must be a JSON array.`)
}

function csv(value?: string): string[] | undefined {
  const values = value?.split(',').map((item) => item.trim()).filter(Boolean)
  return values?.length ? values : undefined
}

function assertConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

async function bannerbearRequest(auth: unknown, path: string, options: {
  method?: string
  body?: JsonObject
  sync?: boolean
} = {}): Promise<any> {
  const response = await fetch(`${options.sync ? SYNC_BASE_URL : BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${apiKey(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok || (response.status >= 300 && response.status < 400)) throw new Error(`Bannerbear API error (${response.status})`)
  const text = await response.text()
  return text ? safeJson(text) : {}
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const pageProp = Property.Number({
  displayName: 'Page',
  description: 'Bannerbear list endpoints return 25 items per page.',
  required: false,
  defaultValue: 1,
})

const templateIdProp = Property.ShortText({ displayName: 'Image Template UID', required: true })

const modificationsProp = Property.Json({
  displayName: 'Modifications',
  description: 'Bannerbear V5 modifications object with optional template and objects keys.',
  required: true,
})

const outputFormatsProp = Property.ShortText({
  displayName: 'Output Formats',
  description: 'Comma-separated formats such as jpg,png,webp,pdf.',
  required: false,
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get Bannerbear account and project usage details for the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bannerbearRequest(context.auth, '/account')
  },
})

const listImageTemplatesAction = createAction({
  name: 'list_image_templates',
  displayName: 'List Image Templates',
  description: 'List Bannerbear V5 image templates.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const props = context.propsValue as { page?: number }
    return bannerbearRequest(context.auth, addQuery('/image_templates', { page: props.page ?? 1 }))
  },
})

function compatibleUid(modern: unknown, legacy: unknown): string {
  const m = typeof modern === 'string' ? modern.trim() : ''
  const l = typeof legacy === 'string' ? legacy.trim() : ''
  if (!m && !l) throw new Error('Resource ID is required.')
  if (m && l && m !== l) throw new Error('Resource IDs must match.')
  return m || l
}

const getImageTemplateAction = createAction({
  name: 'get_image_template', displayName: 'Get Image Template',
  description: 'Get a Bannerbear V5 image template including object layer metadata.', requireAuth: true,
  props: { templateId: Property.ShortText({ displayName: 'Image Template UID', required: false }), uid: Property.ShortText({ displayName: 'ID (legacy)', required: false }) },
  async run(context) { const p = context.propsValue; return bannerbearRequest(context.auth, `/image_templates/${encodeSegment(compatibleUid(p.templateId, p.uid))}`) },
})

const updateImageTemplateAction = createAction({
  name: 'update_image_template', displayName: 'Update Image Template',
  description: 'Update image template name, description, dimensions or tags.', requireAuth: true,
  props: { templateId: Property.ShortText({ displayName: 'Image Template UID', required: false }), uid: Property.ShortText({ displayName: 'ID (legacy)', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }), width: Property.Number({ displayName: 'Width', required: false }), height: Property.Number({ displayName: 'Height', required: false }) },
  async run(context) { const p = context.propsValue; return bannerbearRequest(context.auth, `/image_templates/${encodeSegment(compatibleUid(p.templateId, p.uid))}`, { method: 'PATCH', body: { ...(p.name && { name: p.name }), ...(p.description !== undefined && { description: p.description }), ...(p.tags && { tags: csv(p.tags) }), ...(p.width !== undefined && { width: p.width }), ...(p.height !== undefined && { height: p.height }) } }) },
})

function imageBody(props: {
  templateId: string
  modifications: unknown
  outputFormats?: string
  scale?: number
  dpi?: number
  quality?: number
  proxy?: boolean
  metadata?: string
  templateVersion?: number
}): JsonObject {
  return {
    template: props.templateId,
    modifications: parseObject(props.modifications, 'Modifications'),
    ...(props.outputFormats && { formats: csv(props.outputFormats) }),
    ...(props.scale !== undefined && { scale: props.scale }),
    ...(props.dpi !== undefined && { dpi: props.dpi }),
    ...(props.quality !== undefined && { quality: props.quality }),
    ...(props.proxy !== undefined && { proxy: props.proxy }),
    ...(props.metadata && { metadata: props.metadata }),
    ...(props.templateVersion !== undefined && { version: props.templateVersion }),
  }
}

const imageCreateProps = {
  templateId: templateIdProp,
  modifications: modificationsProp,
  outputFormats: outputFormatsProp,
  scale: Property.StaticDropdown({
    displayName: 'Scale',
    required: false,
    options: { options: [
      { label: '1x', value: 1 },
      { label: '2x', value: 2 },
      { label: '3x', value: 3 },
      { label: '4x', value: 4 },
    ] },
  }),
  dpi: Property.Number({ displayName: 'DPI', description: 'Optional output DPI between 72 and 600.', required: false }),
  quality: Property.Number({ displayName: 'Quality', description: 'Optional JPG/WebP compression quality from 1 to 100.', required: false }),
  proxy: Property.Checkbox({ displayName: 'Proxy External Images', required: false, defaultValue: false }),
  metadata: Property.ShortText({ displayName: 'Metadata', description: 'Optional metadata string stored with the image.', required: false }),
  templateVersion: Property.Number({ displayName: 'Template Version', required: false }),
}

const createImageAction = createAction({
  name: 'create_image',
  displayName: 'Create Image',
  description: 'Create an async Bannerbear image from a V5 image template.',
  requireAuth: true,
  props: { ...imageCreateProps, templateId: Property.ShortText({ displayName: 'Image Template UID', required: false }), modifications: Property.Json({ displayName: 'Modifications', required: false }), template: Property.ShortText({ displayName: 'Template ID (legacy)', required: false }), objects: Property.Array({ displayName: 'Layer Modifications (legacy)', required: false }) },
  async run(context) {
    const p = context.propsValue
    const templateId = compatibleUid(p.templateId, p.template)
    if (p.modifications === undefined && !Array.isArray(p.objects)) throw new Error('Modifications or legacy layer objects are required.')
    if (p.modifications !== undefined && p.objects !== undefined) throw new Error('Use modifications or legacy layer objects, not both.')
    return bannerbearRequest(context.auth, '/images', {
      method: 'POST',
      body: imageBody({ ...p, templateId, modifications: p.modifications ?? { objects: p.objects } } as any),
    })
  },
})

const createImageSyncAction = createAction({
  name: 'create_image_sync',
  displayName: 'Create Image Sync',
  description: 'Create a Bannerbear image through the synchronous V5 endpoint. Bannerbear times out long renders around 10 seconds.',
  requireAuth: true,
  props: imageCreateProps,
  async run(context) {
    return bannerbearRequest(context.auth, '/images', {
      method: 'POST',
      sync: true,
      body: imageBody(context.propsValue as any),
    })
  },
})

const getImageAction = createAction({
  name: 'get_image',
  displayName: 'Get Image',
  description: 'Get one Bannerbear image render job by UID.',
  requireAuth: true,
  props: { imageId: Property.ShortText({ displayName: 'Image UID', required: false }), uid: Property.ShortText({ displayName: 'ID (legacy)', required: false }) },
  async run(context) {
    const p = context.propsValue
    return bannerbearRequest(context.auth, `/images/${encodeSegment(compatibleUid(p.imageId, p.uid))}`)
  },
})

const listImagesAction = createAction({
  name: 'list_images',
  displayName: 'List Images',
  description: 'List Bannerbear image render jobs.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const props = context.propsValue as { page?: number }
    return bannerbearRequest(context.auth, addQuery('/images', { page: props.page ?? 1 }))
  },
})

const createBatchAction = createAction({
  name: 'create_batch',
  displayName: 'Create Batch',
  description: 'Create an async Bannerbear image batch. Bannerbear supports up to 100 image payloads per batch.',
  requireAuth: true,
  props: {
    items: Property.Json({
      displayName: 'Items',
      description: 'Array of image payloads, each with template and modifications. Maximum 100.',
      required: true,
    }),
  },
  async run(context) {
    const { items } = context.propsValue as { items: unknown }
    const parsedItems = parseArray(items, 'Items')
    if (parsedItems.length > 100) throw new Error('Bannerbear batches support at most 100 image payloads.')
    return bannerbearRequest(context.auth, '/batches', { method: 'POST', body: { type: 'images', items: parsedItems } })
  },
})

const getBatchAction = createAction({
  name: 'get_batch',
  displayName: 'Get Batch',
  description: 'Get a Bannerbear batch by UID.',
  requireAuth: true,
  props: { batchId: Property.ShortText({ displayName: 'Batch UID', required: true }) },
  async run(context) {
    const { batchId } = context.propsValue as { batchId: string }
    return bannerbearRequest(context.auth, `/batches/${encodeSegment(batchId)}`)
  },
})

const listBatchesAction = createAction({
  name: 'list_batches',
  displayName: 'List Batches',
  description: 'List Bannerbear batches.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const props = context.propsValue as { page?: number }
    return bannerbearRequest(context.auth, addQuery('/batches', { page: props.page ?? 1 }))
  },
})

function instantUrlBody(props: {
  name?: string
  templateId?: string
  mode?: string
  security?: string
  status?: string
  scale?: number
  rateLimit?: boolean
  templateVersion?: number
  maxRenders?: number
  expiresAt?: string
}): JsonObject {
  return {
    ...(props.name && { name: props.name }),
    ...(props.templateId && { template: props.templateId }),
    ...(props.mode && { mode: props.mode }),
    ...(props.security && { security: props.security }),
    ...(props.status && { status: props.status }),
    ...(props.scale !== undefined && { scale: props.scale }),
    ...(props.rateLimit !== undefined && { rate_limit: props.rateLimit }),
    ...(props.templateVersion !== undefined && { template_version: props.templateVersion }),
    ...(props.maxRenders !== undefined && { max_renders: props.maxRenders }),
    ...(props.expiresAt !== undefined && { expires_at: props.expiresAt || null }),
  }
}

const instantUrlProps = {
  name: Property.ShortText({ displayName: 'Name', required: true }),
  templateId: templateIdProp,
  mode: Property.StaticDropdown({
    displayName: 'Mode',
    required: false,
    defaultValue: 'encoded',
    options: { options: [{ label: 'Encoded', value: 'encoded' }, { label: 'Named Params', value: 'named_params' }] },
  }),
  security: Property.StaticDropdown({
    displayName: 'Security',
    required: false,
    defaultValue: 'signed',
    options: { options: [{ label: 'Signed', value: 'signed' }, { label: 'Open', value: 'open' }] },
  }),
  status: Property.StaticDropdown({
    displayName: 'Status',
    required: false,
    defaultValue: 'active',
    options: { options: [{ label: 'Active', value: 'active' }, { label: 'Disabled', value: 'disabled' }] },
  }),
  scale: Property.StaticDropdown({
    displayName: 'Scale',
    required: false,
    options: { options: [
      { label: '1x', value: 1 },
      { label: '2x', value: 2 },
      { label: '3x', value: 3 },
      { label: '4x', value: 4 },
    ] },
  }),
  rateLimit: Property.Checkbox({ displayName: 'Rate Limit', required: false }),
  templateVersion: Property.Number({ displayName: 'Template Version', required: false }),
  maxRenders: Property.Number({ displayName: 'Max Renders', required: false }),
  expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'Optional ISO 8601 timestamp, or blank to clear on update.', required: false }),
}

const createInstantUrlAction = createAction({
  name: 'create_instant_url',
  displayName: 'Create Instant URL',
  description: 'Create a Bannerbear Instant URL for on-demand image rendering.',
  requireAuth: true,
  props: instantUrlProps,
  async run(context) {
    return bannerbearRequest(context.auth, '/instant_urls', {
      method: 'POST',
      body: instantUrlBody(context.propsValue as any),
    })
  },
})

const getInstantUrlAction = createAction({
  name: 'get_instant_url',
  displayName: 'Get Instant URL',
  description: 'Get one Bannerbear Instant URL by UID.',
  requireAuth: true,
  props: { instantUrlId: Property.ShortText({ displayName: 'Instant URL UID', required: true }) },
  async run(context) {
    const { instantUrlId } = context.propsValue as { instantUrlId: string }
    return bannerbearRequest(context.auth, `/instant_urls/${encodeSegment(instantUrlId)}`)
  },
})

const listInstantUrlsAction = createAction({
  name: 'list_instant_urls',
  displayName: 'List Instant URLs',
  description: 'List Bannerbear Instant URLs.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const props = context.propsValue as { page?: number }
    return bannerbearRequest(context.auth, addQuery('/instant_urls', { page: props.page ?? 1 }))
  },
})

const updateInstantUrlAction = createAction({
  name: 'update_instant_url',
  displayName: 'Update Instant URL',
  description: 'Update a Bannerbear Instant URL.',
  requireAuth: true,
  props: {
    instantUrlId: Property.ShortText({ displayName: 'Instant URL UID', required: true }),
    ...instantUrlProps,
  },
  async run(context) {
    const props = context.propsValue as { instantUrlId: string } & Parameters<typeof instantUrlBody>[0]
    return bannerbearRequest(context.auth, `/instant_urls/${encodeSegment(props.instantUrlId)}`, {
      method: 'PATCH',
      body: instantUrlBody(props),
    })
  },
})

const deleteInstantUrlAction = createAction({
  name: 'delete_instant_url',
  displayName: 'Delete Instant URL',
  description: 'Delete a Bannerbear Instant URL.',
  requireAuth: true,
  props: {
    instantUrlId: Property.ShortText({ displayName: 'Instant URL UID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the Instant URL UID.', required: true }),
  },
  async run(context) {
    const { instantUrlId, confirmation } = context.propsValue as { instantUrlId: string; confirmation: string }
    assertConfirmation(confirmation, `DELETE ${instantUrlId}`)
    return bannerbearRequest(context.auth, `/instant_urls/${encodeSegment(instantUrlId)}`, { method: 'DELETE' })
  },
})

function webhookBody(props: {
  name?: string
  url?: string
  resource?: string
  event?: string
  status?: string
  scope?: string
  templates?: string
}): JsonObject {
  return {
    ...(props.name && { name: props.name }),
    ...(props.url && { url: props.url }),
    ...(props.resource && { resource: props.resource }),
    ...(props.event && { event: props.event }),
    ...(props.status && { status: props.status }),
    ...(props.scope && { scope: props.scope }),
    ...(props.templates && { templates: csv(props.templates) }),
  }
}

const webhookProps = {
  name: Property.ShortText({ displayName: 'Name', required: true }),
  url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
  resource: Property.StaticDropdown({
    displayName: 'Resource',
    required: true,
    defaultValue: 'image',
    options: { options: [{ label: 'Image', value: 'image' }, { label: 'Batch', value: 'batch' }] },
  }),
  event: Property.StaticDropdown({
    displayName: 'Event',
    required: true,
    defaultValue: 'completed',
    options: { options: [
      { label: 'All Events', value: 'all_events' },
      { label: 'Completed', value: 'completed' },
      { label: 'Failed', value: 'failed' },
    ] },
  }),
  status: Property.StaticDropdown({
    displayName: 'Status',
    required: false,
    defaultValue: 'active',
    options: { options: [{ label: 'Active', value: 'active' }, { label: 'Disabled', value: 'disabled' }] },
  }),
  scope: Property.StaticDropdown({
    displayName: 'Scope',
    required: false,
    defaultValue: 'all_templates',
    options: { options: [{ label: 'All Templates', value: 'all_templates' }, { label: 'Specific Templates', value: 'specific_templates' }] },
  }),
  templates: Property.ShortText({ displayName: 'Template UIDs', description: 'Comma-separated template UIDs when scope is Specific Templates.', required: false }),
}

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Bannerbear V5 webhooks.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const props = context.propsValue as { page?: number }
    return bannerbearRequest(context.auth, addQuery('/webhooks', { page: props.page ?? 1 }))
  },
})

const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get one Bannerbear webhook by UID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook UID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return bannerbearRequest(context.auth, `/webhooks/${encodeSegment(webhookId)}`)
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Bannerbear V5 webhook. The signing key is returned only once by Bannerbear.',
  requireAuth: true,
  props: webhookProps,
  async run(context) {
    return bannerbearRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: webhookBody(context.propsValue as any),
    })
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Bannerbear V5 webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook UID', required: true }),
    ...webhookProps,
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string } & Parameters<typeof webhookBody>[0]
    return bannerbearRequest(context.auth, `/webhooks/${encodeSegment(props.webhookId)}`, {
      method: 'PATCH',
      body: webhookBody(props),
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Bannerbear V5 webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook UID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook UID.', required: true }),
  },
  async run(context) {
    const { webhookId, confirmation } = context.propsValue as { webhookId: string; confirmation: string }
    assertConfirmation(confirmation, `DELETE ${webhookId}`)
    return bannerbearRequest(context.auth, `/webhooks/${encodeSegment(webhookId)}`, { method: 'DELETE' })
  },
})

function bannerbearWebhookTrigger(name: string, displayName: string, resource: 'image' | 'batch', event: 'completed' | 'failed') {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Bannerbear ${resource} ${event} webhook is delivered.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      templateUids: Property.ShortText({
        displayName: 'Template UIDs',
        description: 'Optional comma-separated template UIDs. Leave blank for all templates.',
        required: false,
      }),
    },
    sampleData: {
      uid: 'abc123',
      resource,
      event,
      status: event,
      created_at: '2026-06-29T10:00:00.000Z',
    },
    async onEnable(context) {
      const props = context.propsValue as { templateUids?: string }
      const scope = props.templateUids ? 'specific_templates' : 'all_templates'
      const result = await bannerbearRequest(context.auth, '/webhooks', {
        method: 'POST',
        body: {
          name: `Weavz ${displayName}`,
          url: context.webhookUrl,
          resource,
          event,
          status: 'active',
          scope,
          ...(props.templateUids && { templates: csv(props.templateUids) }),
        },
      }) as { uid?: string; signing_key?: string }
      if (result.uid) await context.store.put(`${name}:webhookUid`, result.uid)
      if (result.signing_key) await context.store.put(`${name}:signingKey`, result.signing_key)
    },
    async onDisable(context) {
      const webhookUid = (await context.store.get(`${name}:webhookUid`)) as string | null
      if (webhookUid) {
        try {
          await bannerbearRequest(context.auth, `/webhooks/${encodeSegment(webhookUid)}`, { method: 'DELETE' })
        } catch {
          // Best-effort cleanup only.
        }
      }
      await context.store.delete(`${name}:webhookUid`)
      await context.store.delete(`${name}:signingKey`)
    },
    async run(context) {
      return [(context.payload as { body?: unknown })?.body ?? context.payload]
    },
  })
}

const imageCompletedTrigger = bannerbearWebhookTrigger('image_completed', 'Image Completed', 'image', 'completed')
const imageFailedTrigger = bannerbearWebhookTrigger('image_failed', 'Image Failed', 'image', 'failed')
const batchCompletedTrigger = bannerbearWebhookTrigger('batch_completed', 'Batch Completed', 'batch', 'completed')
const batchFailedTrigger = bannerbearWebhookTrigger('batch_failed', 'Batch Failed', 'batch', 'failed')

export const bannerbear = createPiece({
  displayName: 'Bannerbear',
  description: 'Generate branded images and template-based creative assets with Bannerbear V5',
  logoUrl: 'https://weavz.io/integrations/bannerbear.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Bannerbear API Key',
    description: 'Use a V5 API key for V5 actions and a V2 project API key for actions marked V2. Keys are not interchangeable.',
    required: true,
  }),
  actions: [
    ...mainCompatActions,
    getAccountAction,
    listImageTemplatesAction,
    getImageTemplateAction,
    updateImageTemplateAction,
    createImageAction,
    createImageSyncAction,
    getImageAction,
    listImagesAction,
    createBatchAction,
    getBatchAction,
    listBatchesAction,
    createInstantUrlAction,
    getInstantUrlAction,
    listInstantUrlsAction,
    updateInstantUrlAction,
    deleteInstantUrlAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [imageCompletedTrigger, imageFailedTrigger, batchCompletedTrigger, batchFailedTrigger],
})
