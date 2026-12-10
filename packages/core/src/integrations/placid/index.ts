import { legacyPlacid } from './legacy-main'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.placid.app/api/rest'

type JsonRecord = Record<string, unknown>
type PlacidMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type RenderResource = 'images' | 'pdfs' | 'videos'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(String).map(item => item.trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function placidToken(auth: unknown): string {
  return secretTextValue(auth, 'Placid project API token')
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Placid API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`Placid API path must be relative to ${BASE_URL}.`)
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const cleanPath = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.split('/').some(segment => /^(?:\.|%2e){1,2}$/i.test(segment))) throw new Error('Invalid path segment.')
  const url = new URL(`${BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

async function placidRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: PlacidMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${placidToken(auth)}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  }).catch(() => { throw new Error('Placid request outcome unknown; check provider before retrying.') })
  if (!response.ok) throw new Error(`Placid request failed (${response.status}); check provider before retrying.`)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`Placid API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return (response.status === 204 ? { success: true } : parsed) as T
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? value.state ?? '').toLowerCase() : ''
}

function arrayOf(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  for (const key of ['data', 'items', 'fonts', 'collections', 'templates']) {
    const nested = value[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  const id = value.id ?? value.uuid
  return id === undefined || id === null || id === '' ? [] : [value]
}

function stableId(value: JsonRecord): string {
  return String(value.uuid ?? value.id ?? value.title ?? JSON.stringify(value))
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string, defaultFilename = 'placid-upload'): Promise<void> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename || defaultFilename })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), filename || resolved.filename || defaultFilename)
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra Placid request fields from the current REST API schema.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional extra query parameters.',
  required: false,
})

const transferProp = Property.Json({
  displayName: 'Transfer',
  description: 'Optional Placid transfer object for external storage export. It may include storage credentials or tokens; supply only values you intend Placid to receive.',
  required: false,
})

const templateUuidProp = Property.ShortText({ displayName: 'Template UUID', required: true })
const collectionIdProp = Property.ShortText({ displayName: 'Collection ID', required: true })
const fontUuidProp = Property.ShortText({ displayName: 'Font UUID', required: true })
const renderIdProp = Property.ShortText({ displayName: 'Render ID', required: true })

function renderPath(resource: RenderResource, id: string | number): string {
  return `/${resource}/${encodeURIComponent(String(id))}`
}

function renderBody(props: JsonRecord, contentKey: 'layers' | 'pages' | 'clips'): JsonRecord {
  const content = contentKey === 'layers' ? jsonObject(props.layers, 'Layers') : jsonArray(props[contentKey], contentKey === 'pages' ? 'Pages' : 'Clips')
  const transfer = jsonObject(props.transfer, 'Transfer')
  const modifications = jsonObject(props.modifications, 'Modifications')
  return cleanObject({
    ...(contentKey === 'layers' ? { template_uuid: props.templateUuid, layers: content } : { [contentKey]: content }),
    webhook_success: props.webhookSuccess,
    create_now: props.createNow,
    passthrough: props.passthrough,
    transfer: Object.keys(transfer).length ? transfer : undefined,
    modifications: Object.keys(modifications).length ? modifications : undefined,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function deleteAction(name: string, displayName: string, description: string, path: (props: JsonRecord) => string, idProp: Record<string, unknown>, expected: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...idProp,
      confirmDelete: Property.ShortText({
        displayName: 'Confirm Delete',
        description: `Type ${expected} to confirm this destructive action.`,
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      requireConfirmation(props.confirmDelete, expected)
      return placidRequest(context.auth, path(props), { method: 'DELETE' })
    },
  })
}

const listTemplates = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Placid templates with optional collection, title, tag, sorting, and cursor filters.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    titleFilter: Property.ShortText({ displayName: 'Title Filter', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'Supports nested tags such as social/instagram.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', description: 'Format such as created_at-desc, updated_at-asc, or title-asc.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Placid returns 20 templates per page by default.', required: false }),
    additionalQueryParams: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/templates', {
      query: cleanObject({
        collection_id: props.collectionId,
        title_filter: props.titleFilter,
        tag: props.tag,
        order_by: props.orderBy,
        cursor: props.cursor,
        per_page: props.perPage,
        ...jsonObject(props.additionalQueryParams, 'Additional Query Params'),
      }),
    })
  },
})

const createTemplate = createAction({
  name: 'create_template',
  displayName: 'Create Template',
  description: 'Create a Placid template from dimensions or duplicate an existing template.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    customData: Property.Json({ displayName: 'Custom Data', required: false }),
    fromTemplate: Property.ShortText({ displayName: 'From Template UUID', description: 'Optional source template UUID to duplicate.', required: false }),
    addToCollections: Property.Array({ displayName: 'Add To Collection UUIDs', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/templates', {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        width: props.width,
        height: props.height,
        tags: stringList(props.tags, 'Tags'),
        custom_data: jsonValue(props.customData, 'Custom Data'),
        from_template: props.fromTemplate,
        add_to_collections: stringList(props.addToCollections, 'Add To Collection UUIDs'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getTemplate = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get a Placid template with dynamic layer metadata.',
  requireAuth: true,
  props: { templateUuid: templateUuidProp },
  async run(context) {
    const { templateUuid } = context.propsValue as { templateUuid: string }
    return placidRequest(context.auth, `/templates/${encodeURIComponent(templateUuid)}`)
  },
})

const updateTemplate = createAction({
  name: 'update_template',
  displayName: 'Update Template',
  description: 'Update a Placid template title, tags, or custom data.',
  requireAuth: true,
  props: {
    templateUuid: templateUuidProp,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    customData: Property.Json({ displayName: 'Custom Data', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, `/templates/${encodeURIComponent(String(props.templateUuid))}`, {
      method: 'PATCH',
      body: cleanObject({
        title: props.title,
        tags: stringList(props.tags, 'Tags'),
        custom_data: jsonValue(props.customData, 'Custom Data'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deleteTemplate = deleteAction(
  'delete_template',
  'Delete Template',
  'Permanently delete a Placid template by UUID.',
  props => `/templates/${encodeURIComponent(String(props.templateUuid))}`,
  { templateUuid: templateUuidProp },
  'delete template',
)

const listCollections = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Placid template collections, optionally using cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100 when used.', required: false }),
    additionalQueryParams: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/collections', {
      query: cleanObject({ cursor: props.cursor, per_page: props.perPage, ...jsonObject(props.additionalQueryParams, 'Additional Query Params') }),
    })
  },
})

const createCollection = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Placid template collection with optional template UUIDs.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    customData: Property.Json({ displayName: 'Custom Data', required: false }),
    templateUuids: Property.Array({ displayName: 'Template UUIDs', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/collections', {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        custom_data: jsonValue(props.customData, 'Custom Data'),
        template_uuids: stringList(props.templateUuids, 'Template UUIDs'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getCollection = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get a Placid template collection by ID.',
  requireAuth: true,
  props: { collectionId: collectionIdProp },
  async run(context) {
    const { collectionId } = context.propsValue as { collectionId: string }
    return placidRequest(context.auth, `/collections/${encodeURIComponent(collectionId)}`)
  },
})

const updateCollection = createAction({
  name: 'update_collection',
  displayName: 'Update Collection',
  description: 'Update a Placid collection and optionally replace, add, or remove template UUIDs.',
  requireAuth: true,
  props: {
    collectionId: collectionIdProp,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    customData: Property.Json({ displayName: 'Custom Data', required: false }),
    templateUuids: Property.Array({ displayName: 'Template UUIDs', description: 'If provided, replaces the collection template list.', required: false }),
    addTemplateUuids: Property.Array({ displayName: 'Add Template UUIDs', required: false }),
    removeTemplateUuids: Property.Array({ displayName: 'Remove Template UUIDs', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, `/collections/${encodeURIComponent(String(props.collectionId))}`, {
      method: 'PATCH',
      body: cleanObject({
        title: props.title,
        custom_data: jsonValue(props.customData, 'Custom Data'),
        template_uuids: stringList(props.templateUuids, 'Template UUIDs'),
        add_template_uuids: stringList(props.addTemplateUuids, 'Add Template UUIDs'),
        remove_template_uuids: stringList(props.removeTemplateUuids, 'Remove Template UUIDs'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deleteCollection = deleteAction(
  'delete_collection',
  'Delete Collection',
  'Delete a Placid template collection by ID.',
  props => `/collections/${encodeURIComponent(String(props.collectionId))}`,
  { collectionId: collectionIdProp },
  'delete collection',
)

const createImage = createAction({
  name: 'create_image',
  displayName: 'Create Image',
  description: 'Create a Placid image render from one template and dynamic layer data.',
  requireAuth: true,
  props: {
    templateUuid: templateUuidProp,
    layers: Property.Json({ displayName: 'Layers', description: 'Object mapping dynamic layer names to Placid layer values.', required: true }),
    webhookSuccess: Property.ShortText({ displayName: 'Webhook Success URL', description: 'Optional Placid callback URL. Polling triggers are used because docs do not publish a signature model.', required: false }),
    createNow: Property.Checkbox({ displayName: 'Create Now', description: 'Use Placid synchronous creation mode. Placid documents stricter concurrent limits for this option.', required: false, defaultValue: false }),
    passthrough: Property.LongText({ displayName: 'Passthrough', description: 'Optional string echoed in later status/webhook responses. Max 1024 characters per Placid docs.', required: false }),
    transfer: transferProp,
    modifications: Property.Json({ displayName: 'Modifications', description: 'Optional image width, height, filename, and format overrides.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return placidRequest(context.auth, '/images', { method: 'POST', body: renderBody(context.propsValue as JsonRecord, 'layers') })
  },
})

const getImage = createAction({
  name: 'get_image',
  displayName: 'Get Image',
  description: 'Get a Placid image render by ID, including status, URL, and polling URL.',
  requireAuth: true,
  props: { imageId: renderIdProp },
  async run(context) {
    const { imageId } = context.propsValue as { imageId: string }
    return placidRequest(context.auth, renderPath('images', imageId))
  },
})

const deleteImage = deleteAction(
  'delete_image',
  'Delete Image',
  'Permanently delete a Placid image render by ID.',
  props => renderPath('images', String(props.imageId)),
  { imageId: renderIdProp },
  'delete image',
)

const createPdf = createAction({
  name: 'create_pdf',
  displayName: 'Create PDF',
  description: 'Create a Placid PDF from one or more template pages and layer data.',
  requireAuth: true,
  props: {
    pages: Property.Json({ displayName: 'Pages', description: 'Array of Placid page objects with template_uuid and layers.', required: true }),
    webhookSuccess: Property.ShortText({ displayName: 'Webhook Success URL', description: 'Optional Placid callback URL. Polling triggers are used because docs do not publish a signature model.', required: false }),
    passthrough: Property.LongText({ displayName: 'Passthrough', required: false }),
    transfer: transferProp,
    modifications: Property.Json({ displayName: 'Modifications', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return placidRequest(context.auth, '/pdfs', { method: 'POST', body: renderBody(context.propsValue as JsonRecord, 'pages') })
  },
})

const mergePdfs = createAction({
  name: 'merge_pdfs',
  displayName: 'Merge PDFs',
  description: 'Merge 2-10 existing PDF URLs into one Placid PDF job.',
  requireAuth: true,
  props: {
    urls: Property.Json({ displayName: 'PDF URLs', description: 'Array of 2-10 PDF URLs to merge.', required: true }),
    webhookSuccess: Property.ShortText({ displayName: 'Webhook Success URL', required: false }),
    passthrough: Property.LongText({ displayName: 'Passthrough', required: false }),
    transfer: transferProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/pdfs/merge', {
      method: 'POST',
      body: cleanObject({
        urls: jsonArray(props.urls, 'PDF URLs'),
        webhook_success: props.webhookSuccess,
        passthrough: props.passthrough,
        transfer: jsonObject(props.transfer, 'Transfer'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getPdf = createAction({
  name: 'get_pdf',
  displayName: 'Get PDF',
  description: 'Get a Placid PDF render by ID, including status, URL, and polling URL.',
  requireAuth: true,
  props: { pdfId: renderIdProp },
  async run(context) {
    const { pdfId } = context.propsValue as { pdfId: string }
    return placidRequest(context.auth, renderPath('pdfs', pdfId))
  },
})

const deletePdf = deleteAction(
  'delete_pdf',
  'Delete PDF',
  'Permanently delete a Placid PDF render by ID.',
  props => renderPath('pdfs', String(props.pdfId)),
  { pdfId: renderIdProp },
  'delete pdf',
)

const createVideo = createAction({
  name: 'create_video',
  displayName: 'Create Video',
  description: 'Create a Placid video from one or more template clips and layer data.',
  requireAuth: true,
  props: {
    clips: Property.Json({ displayName: 'Clips', description: 'Array of Placid clip objects with template_uuid, layers, and optional audio settings.', required: true }),
    webhookSuccess: Property.ShortText({ displayName: 'Webhook Success URL', description: 'Optional Placid callback URL. Polling triggers are used because docs do not publish a signature model.', required: false }),
    passthrough: Property.LongText({ displayName: 'Passthrough', required: false }),
    transfer: transferProp,
    modifications: Property.Json({ displayName: 'Modifications', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return placidRequest(context.auth, '/videos', { method: 'POST', body: renderBody(context.propsValue as JsonRecord, 'clips') })
  },
})

const getVideo = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get a Placid video render by ID, including status, URL, and polling URL.',
  requireAuth: true,
  props: { videoId: renderIdProp },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return placidRequest(context.auth, renderPath('videos', videoId))
  },
})

const deleteVideo = deleteAction(
  'delete_video',
  'Delete Video',
  'Permanently delete a Placid video render by ID.',
  props => renderPath('videos', String(props.videoId)),
  { videoId: renderIdProp },
  'delete video',
)

const uploadMedia = createAction({
  name: 'upload_media',
  displayName: 'Upload Media',
  description: 'Upload up to five temporary media files to Placid storage for use in picture/video layers.',
  requireAuth: true,
  props: {
    file1: Property.File({ displayName: 'File 1', required: true }),
    fileKey1: Property.ShortText({ displayName: 'File Key 1', description: 'Multipart field name returned as file_key.', required: false, defaultValue: 'file' }),
    fileName1: Property.ShortText({ displayName: 'Filename 1', required: false }),
    file2: Property.File({ displayName: 'File 2', required: false }),
    fileKey2: Property.ShortText({ displayName: 'File Key 2', required: false, defaultValue: 'file2' }),
    fileName2: Property.ShortText({ displayName: 'Filename 2', required: false }),
    file3: Property.File({ displayName: 'File 3', required: false }),
    fileKey3: Property.ShortText({ displayName: 'File Key 3', required: false, defaultValue: 'file3' }),
    fileName3: Property.ShortText({ displayName: 'Filename 3', required: false }),
    file4: Property.File({ displayName: 'File 4', required: false }),
    fileKey4: Property.ShortText({ displayName: 'File Key 4', required: false, defaultValue: 'file4' }),
    fileName4: Property.ShortText({ displayName: 'Filename 4', required: false }),
    file5: Property.File({ displayName: 'File 5', required: false }),
    fileKey5: Property.ShortText({ displayName: 'File Key 5', required: false, defaultValue: 'file5' }),
    fileName5: Property.ShortText({ displayName: 'Filename 5', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    for (const index of [1, 2, 3, 4, 5]) {
      const file = props[`file${index}`]
      if (file === undefined || file === null || file === '') continue
      const key = typeof props[`fileKey${index}`] === 'string' && String(props[`fileKey${index}`]).trim() ? String(props[`fileKey${index}`]).trim() : `file${index === 1 ? '' : index}`
      const filename = typeof props[`fileName${index}`] === 'string' && String(props[`fileName${index}`]).trim() ? String(props[`fileName${index}`]).trim() : undefined
      await appendFile(form, key, file, filename, `placid-media-${index}`)
    }
    return placidRequest(context.auth, '/media', { method: 'POST', body: form })
  },
})

const listFonts = createAction({
  name: 'list_fonts',
  displayName: 'List Fonts',
  description: 'List custom project fonts, optionally including legacy account-wide fonts.',
  requireAuth: true,
  props: {
    includeLegacy: Property.Checkbox({ displayName: 'Include Legacy Fonts', required: false, defaultValue: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
    additionalQueryParams: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return placidRequest(context.auth, '/fonts', {
      query: cleanObject({
        include_legacy: props.includeLegacy ? 1 : undefined,
        cursor: props.cursor,
        per_page: props.perPage,
        ...jsonObject(props.additionalQueryParams, 'Additional Query Params'),
      }),
    })
  },
})

const getFont = createAction({
  name: 'get_font',
  displayName: 'Get Font',
  description: 'Get one Placid custom font by UUID.',
  requireAuth: true,
  props: {
    fontUuid: fontUuidProp,
    includeLegacy: Property.Checkbox({ displayName: 'Include Legacy Fonts', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { fontUuid: string; includeLegacy?: boolean }
    return placidRequest(context.auth, `/fonts/${encodeURIComponent(props.fontUuid)}`, { query: { include_legacy: props.includeLegacy ? 1 : undefined } })
  },
})

const uploadFont = createAction({
  name: 'upload_font',
  displayName: 'Upload Font',
  description: 'Upload a project-scoped font file. Requires confirming that you own or can use the font.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Font File', description: 'TTF, OTF, WOFF, or WOFF2 file.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    termsAccepted: Property.Checkbox({ displayName: 'Terms Accepted', description: 'Confirms that you own the font or have the right to use it.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { file: unknown; title?: string; termsAccepted?: boolean }
    if (!props.termsAccepted) throw new Error('Font upload requires Terms Accepted to be checked.')
    const form = new FormData()
    await appendFile(form, 'file', props.file, props.title, 'placid-font')
    if (props.title) form.append('title', props.title)
    form.append('terms_accepted', 'true')
    return placidRequest(context.auth, '/fonts', { method: 'POST', body: form })
  },
})

const updateFont = createAction({
  name: 'update_font',
  displayName: 'Update Font',
  description: 'Update the display title for a Placid custom font.',
  requireAuth: true,
  props: {
    fontUuid: fontUuidProp,
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { fontUuid: string; title: string }
    return placidRequest(context.auth, `/fonts/${encodeURIComponent(props.fontUuid)}`, { method: 'PATCH', body: { title: props.title } })
  },
})

const deleteFont = createAction({
  name: 'delete_font',
  displayName: 'Delete Font',
  description: 'Delete a Placid custom font. Optional force deletes fonts still referenced by templates.',
  requireAuth: true,
  props: {
    fontUuid: fontUuidProp,
    force: Property.Checkbox({ displayName: 'Force Delete', description: 'Delete even if templates still reference this font.', required: false, defaultValue: false }),
    confirmDelete: Property.ShortText({ displayName: 'Confirm Delete', description: 'Type delete font to confirm.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { fontUuid: string; force?: boolean; confirmDelete: string }
    requireConfirmation(props.confirmDelete, 'delete font')
    return placidRequest(context.auth, `/fonts/${encodeURIComponent(props.fontUuid)}`, { method: 'DELETE', query: { force: props.force ? 1 : undefined } })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Placid REST API call under https://api.placid.app/api/rest. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /templates or /images/123.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.ShortText({ displayName: 'Confirm Mutation', description: 'Required for POST, PATCH, and DELETE. Type confirm.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: PlacidMethod; path: string; query?: unknown; body?: unknown; confirmMutation?: string }
    if (props.method !== 'GET') requireConfirmation(props.confirmMutation, 'confirm')
    return placidRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function renderStatusTrigger(resource: RenderResource, idPropName: string, name: string, displayName: string, statuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Placid ${resource.slice(0, -1)} render reaches ${statuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [idPropName]: renderIdProp,
    },
    sampleData: {
      id: 1,
      status: statuses[0],
      polling_url: `${BASE_URL}/${resource}/1`,
    },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const item = await placidRequest<JsonRecord>(context.auth, renderPath(resource, String(props[idPropName])))
      await context.store.put(`${name}:${String(props[idPropName])}`, statusOf(item))
    },
    async onDisable(context) {
      const props = context.propsValue as JsonRecord
      await context.store.delete(`${name}:${String(props[idPropName])}`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const item = await placidRequest<JsonRecord>(context.auth, renderPath(resource, String(props[idPropName])))
      const status = statusOf(item)
      const key = `${name}:${String(props[idPropName])}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      return statuses.includes(status) && previous !== status ? [item] : []
    },
  })
}

function renderChangedTrigger(resource: RenderResource, idPropName: string, name: string, displayName: string) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Placid ${resource.slice(0, -1)} render status changes.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [idPropName]: renderIdProp,
    },
    sampleData: {
      id: 1,
      status: 'finished',
      polling_url: `${BASE_URL}/${resource}/1`,
    },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const item = await placidRequest<JsonRecord>(context.auth, renderPath(resource, String(props[idPropName])))
      await context.store.put(`${name}:${String(props[idPropName])}`, statusOf(item))
    },
    async onDisable(context) {
      const props = context.propsValue as JsonRecord
      await context.store.delete(`${name}:${String(props[idPropName])}`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const item = await placidRequest<JsonRecord>(context.auth, renderPath(resource, String(props[idPropName])))
      const status = statusOf(item)
      const key = `${name}:${String(props[idPropName])}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      return previous && previous !== status ? [item] : []
    },
  })
}

function newResourceTrigger(name: string, displayName: string, description: string, path: string, query: JsonRecord = {}) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: {
      id: 'resource-id',
      title: 'Resource title',
    },
    async onEnable(context) {
      const items = arrayOf(await placidRequest(context.auth, path, { query }))
      await context.store.put(name, items.map(stableId))
    },
    async onDisable(context) {
      await context.store.delete(name)
    },
    async run(context) {
      const items = arrayOf(await placidRequest(context.auth, path, { query }))
      const previous = new Set((await context.store.get(name) as string[] | null) ?? [])
      const current = items.map(stableId)
      await context.store.put(name, current)
      return items.filter(item => !previous.has(stableId(item)))
    },
  })
}

const legacyCreateImage = legacyPlacid.getAction('create_image')!
const mergedCreateImage = createAction({
  name: 'create_image', displayName: 'Create Image', description: 'Queue an image from a template; rendering may incur charges.', requireAuth: true,
  props: { ...createImage.props, templateUuid: { ...createImage.props.templateUuid, required: false }, layers: { ...createImage.props.layers, required: false }, templateId: { ...legacyCreateImage.props.templateId, required: false } } as any,
  async run(context) { const p = context.propsValue as any; if (p.templateId && p.templateUuid) throw new Error('Provide one template identifier.'); if (p.templateId) return legacyCreateImage.run(context as never); if (!p.templateUuid || p.layers === undefined) throw new Error('Template UUID and layers are required.'); return createImage.run(context as never) },
})
export const placid = createPiece({
  displayName: 'Placid',
  description: 'Generate branded images, PDFs, and videos from Placid templates, manage templates, collections, fonts, media uploads, and render status polling.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/placid.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Project API Token',
    description: 'Placid project-specific REST API token. Sent as Authorization: Bearer <token>.',
    required: true,
  }),
  actions: [
    listTemplates,
    createTemplate,
    getTemplate,
    updateTemplate,
    deleteTemplate,
    listCollections,
    createCollection,
    getCollection,
    updateCollection,
    deleteCollection,
    mergedCreateImage,
    getImage,
    deleteImage,
    createPdf,
    mergePdfs,
    getPdf,
    deletePdf,
    createVideo,
    getVideo,
    deleteVideo,
    uploadMedia,
    listFonts,
    getFont,
    uploadFont,
    updateFont,
    deleteFont,
    customApiCall,
  ],
  triggers: [
    renderChangedTrigger('images', 'imageId', 'image_status_changed', 'Image Status Changed'),
    renderStatusTrigger('images', 'imageId', 'image_finished', 'Image Finished', ['finished']),
    renderStatusTrigger('images', 'imageId', 'image_failed', 'Image Failed', ['error']),
    renderChangedTrigger('pdfs', 'pdfId', 'pdf_status_changed', 'PDF Status Changed'),
    renderStatusTrigger('pdfs', 'pdfId', 'pdf_finished', 'PDF Finished', ['finished']),
    renderStatusTrigger('pdfs', 'pdfId', 'pdf_failed', 'PDF Failed', ['error']),
    renderChangedTrigger('videos', 'videoId', 'video_status_changed', 'Video Status Changed'),
    renderStatusTrigger('videos', 'videoId', 'video_finished', 'Video Finished', ['finished']),
    renderStatusTrigger('videos', 'videoId', 'video_failed', 'Video Failed', ['error']),
    newResourceTrigger('new_template', 'New Template', 'Triggers when a new Placid template appears in the project.', '/templates', { order_by: 'created_at-desc' }),
    newResourceTrigger('new_collection', 'New Collection', 'Triggers when a new Placid template collection appears in the project.', '/collections', { per_page: 100 }),
    newResourceTrigger('new_font', 'New Font', 'Triggers when a new Placid custom font appears in the project.', '/fonts'),
  ],
})
