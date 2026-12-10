import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type SynthesiaMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const API_BASE_URL = 'https://api.synthesia.io'
const UPLOAD_BASE_URL = 'https://upload.api.synthesia.io'
const MUTATION_METHODS = new Set<SynthesiaMethod>(['POST', 'PATCH', 'PUT', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function stringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const parsed = trimmed.startsWith('[') ? parseJson(trimmed) : undefined
    if (Array.isArray(parsed)) return parsed.map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  return undefined
}

function cleanPath(path: string, baseUrl = API_BASE_URL): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Synthesia API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(baseUrl)) {
    throw new Error(`Synthesia API path must be relative to ${baseUrl}.`)
  }
  const withoutBase = trimmed.startsWith(baseUrl) ? trimmed.slice(baseUrl.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function appendQuery(baseUrl: string, path: string, query?: JsonRecord): string {
  const url = new URL(`${baseUrl}${cleanPath(path, baseUrl)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) url.searchParams.set(key, value.map(String).join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

async function synthesiaRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: SynthesiaMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(appendQuery(API_BASE_URL, path, options.query), {
    method,
    headers: {
      Authorization: secretTextValue(auth, 'Synthesia API key'),
      Accept: 'application/json',
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    body: method === 'GET' || options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  const parsed = text ? parseJson(text) : undefined
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.message || parsed.error || parsed.detail || parsed : text || response.statusText
    throw new Error(`Synthesia API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Synthesia API fields to merge into the request body.',
  required: false,
})

function paginationProps() {
  return {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  }
}

function videoInput(props: JsonRecord): unknown[] {
  const input = jsonObject(props.input, 'Input')
  if (Array.isArray(props.input)) return props.input
  if (Object.keys(input).length) return [input]
  if (!props.scriptText) throw new Error('Provide Script Text or Input JSON.')
  if (!props.avatarId) throw new Error('Provide Avatar ID or Input JSON.')
  if (!props.background) throw new Error('Provide Background or Input JSON.')
  return [cleanObject({
    scriptText: props.scriptText,
    avatar: props.avatarId,
    background: props.background,
    avatarSettings: props.voiceId ? { voice: props.voiceId } : undefined,
    media: Object.keys(jsonObject(props.media, 'Media')).length ? jsonObject(props.media, 'Media') : undefined,
  })]
}

function videoStatus(value: unknown): string {
  if (!isRecord(value)) return ''
  const direct = value.status ?? value.state
  if (typeof direct === 'string' || typeof direct === 'number') return String(direct)
  return ''
}

function videoList(value: unknown): JsonRecord[] {
  if (!isRecord(value)) return []
  const candidates = [value.videos, value.items, value.data, value.results]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter(isRecord)
  }
  return []
}

function timestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1_000_000_000_000 ? value : value * 1000
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return timestampMs(numeric)
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

const createVideo = createAction({
  name: 'create_video',
  displayName: 'Create Video',
  description: 'Create a Synthesia video from script text, avatar/media settings, or a full official input object.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    scriptText: Property.LongText({ displayName: 'Script Text', description: 'Used when Input JSON is not provided.', required: false }),
    input: Property.Json({ displayName: 'Input', description: 'Optional official Synthesia input object. Use for advanced scenes, elements, and media.', required: false }),
    avatarId: Property.ShortText({ displayName: 'Avatar ID', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Optional voice ID placed under avatarSettings for simple input mode.', required: false }),
    background: Property.ShortText({ displayName: 'Background', description: 'Background ID, color, or supported background value for simple input mode.', required: false }),
    media: Property.Json({ displayName: 'Media', description: 'Optional media object for simple input mode.', required: false }),
    test: Property.Checkbox({ displayName: 'Test Video', required: false, defaultValue: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
    callbackId: Property.ShortText({ displayName: 'Callback ID', description: 'Optional caller-defined ID echoed in webhook events.', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    aspectRatio: Property.StaticDropdown({
      displayName: 'Aspect Ratio',
      required: false,
      options: { options: [{ label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }, { label: '1:1', value: '1:1' }] },
    }),
    ctaSettings: Property.Json({ displayName: 'CTA Settings', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/videos', {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        description: props.description,
        input: videoInput(props),
        test: props.test,
        visibility: props.visibility,
        callbackId: props.callbackId,
        folderId: props.folderId,
        aspectRatio: props.aspectRatio,
        ctaSettings: Object.keys(jsonObject(props.ctaSettings, 'CTA Settings')).length ? jsonObject(props.ctaSettings, 'CTA Settings') : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createVideoFromTemplate = createAction({
  name: 'create_video_from_template',
  displayName: 'Create Video From Template',
  description: 'Create a Synthesia video from a Studio template and variable values.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    templateData: Property.Json({ displayName: 'Template Data', description: 'Template variable values keyed by variable name.', required: false }),
    variables: Property.Json({ displayName: 'Variables', description: 'Compatibility alias for Template Data.', required: false }),
    test: Property.Checkbox({ displayName: 'Test Video', required: false, defaultValue: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
    callbackId: Property.ShortText({ displayName: 'Callback ID', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    brandKitId: Property.ShortText({ displayName: 'Brand Kit ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/videos/fromTemplate', {
      method: 'POST',
      body: cleanObject({
        templateId: props.templateId,
        title: props.title,
        description: props.description,
        templateData: Object.keys(jsonObject(props.templateData, 'Template Data')).length ? jsonObject(props.templateData, 'Template Data') : jsonObject(props.variables, 'Variables'),
        test: props.test,
        visibility: props.visibility,
        callbackId: props.callbackId,
        folderId: props.folderId,
        brandKitId: props.brandKitId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getVideo = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get the status, metadata, and result URLs for a Synthesia video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return synthesiaRequest(context.auth, `/v2/videos/${encodeURIComponent(videoId)}`)
  },
})

const listVideos = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List Synthesia videos created through API or Studio.',
  requireAuth: true,
  props: {
    ...paginationProps(),
    source: Property.LongText({ displayName: 'Source Filters', description: 'Comma-separated sources when supported by the API.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/videos', {
      query: cleanObject({ limit: props.limit, offset: props.offset, source: stringList(props.source) }),
    })
  },
})

const updateVideo = createAction({
  name: 'update_video',
  displayName: 'Update Video',
  description: 'Update a Synthesia video title, description, or public/share visibility.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    ctaSettings: Property.Json({ displayName: 'CTA Settings', required: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked to update a Synthesia video.')
    return synthesiaRequest(context.auth, `/v2/videos/${encodeURIComponent(String(props.videoId))}`, {
      method: 'PATCH',
      body: cleanObject({
        title: props.title,
        description: props.description,
        visibility: props.visibility,
        ctaSettings: Object.keys(jsonObject(props.ctaSettings, 'CTA Settings')).length ? jsonObject(props.ctaSettings, 'CTA Settings') : undefined,
      }),
    })
  },
})

const deleteVideo = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a Synthesia video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  async run(context) {
    const { videoId, confirmation } = context.propsValue as { videoId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${videoId}`)
    return synthesiaRequest(context.auth, `/v2/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' })
  },
})

const retrieveThumbnail = createAction({
  name: 'retrieve_thumbnail',
  displayName: 'Retrieve Thumbnail',
  description: 'Retrieve a Synthesia JPG or GIF thumbnail for a video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jpg',
      options: { options: [{ label: 'JPG', value: 'jpg' }, { label: 'GIF', value: 'gif' }, { label: 'Auto', value: 'auto' }] },
    }),
  },
  async run(context) {
    const { videoId, format } = context.propsValue as { videoId: string; format?: string }
    const suffix = format === 'gif' ? '/thumbnail.gif' : format === 'auto' ? '/thumbnail' : '/thumbnail.jpg'
    return synthesiaRequest(context.auth, `/${encodeURIComponent(videoId)}${suffix}`)
  },
})

const listTemplates = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Synthesia Studio templates and their available variables.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/templates', { query: cleanObject({ limit: props.limit, offset: props.offset }) })
  },
})

const getTemplate = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Retrieve a Synthesia template and its customisation variables.',
  requireAuth: true,
  props: { templateId: Property.ShortText({ displayName: 'Template ID', required: true }) },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: string }
    return synthesiaRequest(context.auth, `/v2/templates/${encodeURIComponent(templateId)}`)
  },
})

const listAvatars = createAction({
  name: 'list_avatars',
  displayName: 'List Avatars',
  description: 'Return the official Synthesia stock-avatar reference URL. Synthesia publishes avatar IDs as a static reference, not a list endpoint.',
  requireAuth: true,
  props: {},
  async run() {
    return {
      documentationUrl: 'https://docs.synthesia.io/reference/avatars',
      note: 'Synthesia publishes supported avatar IDs as a static API reference page; no documented /v2 avatars listing endpoint was found.',
    }
  },
})

const getSupportedTranslationLanguages = createAction({
  name: 'get_supported_translation_languages',
  displayName: 'Get Supported Translation Languages',
  description: 'List languages supported by Synthesia video translation.',
  requireAuth: true,
  props: {},
  async run(context) {
    return synthesiaRequest(context.auth, '/v2/translate/languages')
  },
})

const startOrUpdateVideoTranslation = createAction({
  name: 'start_or_update_video_translation',
  displayName: 'Start Or Update Video Translation',
  description: 'Start or update translation workflows for a Synthesia video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    targetLocales: Property.LongText({ displayName: 'Target Locales', description: 'Comma-separated or JSON array of locale codes.', required: true }),
    translateScriptOnly: Property.Checkbox({ displayName: 'Translate Script Only', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, `/v2/translations/${encodeURIComponent(String(props.videoId))}`, {
      method: 'PUT',
      body: cleanObject({
        targetLanguages: stringList(props.targetLocales),
        translateScriptOnly: props.translateScriptOnly,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const exportXliff = createAction({
  name: 'export_xliff',
  displayName: 'Export XLIFF',
  description: 'Retrieve XLIFF content for a Synthesia video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    videoVersion: Property.Number({ displayName: 'Video Version', required: false }),
    xliffVersion: Property.ShortText({ displayName: 'XLIFF Version', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, `/v2/videos/${encodeURIComponent(String(props.videoId))}/xliff`, {
      query: cleanObject({ videoVersion: props.videoVersion, xliffVersion: props.xliffVersion }),
    })
  },
})

const importXliff = createAction({
  name: 'import_xliff',
  displayName: 'Import XLIFF And Generate',
  description: 'Translate and generate a Synthesia video from XLIFF content.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    xliff: Property.LongText({ displayName: 'XLIFF Content', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/translate/manual', {
      method: 'POST',
      body: cleanObject({ videoId: props.videoId, xliff: props.xliff, ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})

const createAsset = createAction({
  name: 'create_asset',
  displayName: 'Create Asset',
  description: 'Upload a Synthesia image or video canvas asset through the upload API.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: false,
      options: {
        options: [
          { label: 'JPEG Image', value: 'image/jpeg' },
          { label: 'PNG Image', value: 'image/png' },
          { label: 'SVG Image', value: 'image/svg+xml' },
          { label: 'MP4 Video', value: 'video/mp4' },
          { label: 'WebM Video', value: 'video/webm' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const resolved = await resolveFileInput(props.file, { defaultFilename: typeof props.title === 'string' && props.title.trim() ? props.title : 'synthesia-asset' })
    const response = await fetch(`${UPLOAD_BASE_URL}/v2/assets`, {
      method: 'POST',
      headers: {
        Authorization: secretTextValue(context.auth, 'Synthesia API key'),
        'Content-Type': props.contentType && typeof props.contentType === 'string' ? props.contentType : resolved.mimeType,
      },
      body: new Blob([resolved.bytes], { type: props.contentType && typeof props.contentType === 'string' ? props.contentType : resolved.mimeType }),
    })
    const text = await response.text()
    const parsed = text ? parseJson(text) : undefined
    if (!response.ok) throw new Error(`Synthesia upload API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed ?? text)}`)
    return parsed ?? { success: true, status: response.status }
  },
})

const createMediaAsset = createAction({
  name: 'create_media_asset',
  displayName: 'Create Media Asset',
  description: 'Create a Synthesia dubbing media asset and return multipart upload credentials.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: false }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: true,
      defaultValue: 'video/mp4',
      options: {
        options: [
          { label: 'MP4 Video', value: 'video/mp4' },
          { label: 'WebM Video', value: 'video/webm' },
          { label: 'QuickTime Video', value: 'video/quicktime' },
        ],
      },
    }),
    detectLanguage: Property.Checkbox({ displayName: 'Detect Language', required: false, defaultValue: true }),
    contentLength: Property.Number({ displayName: 'Content Length', required: false }),
    contentMd5: Property.ShortText({ displayName: 'Content MD5', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/assets', {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        contentType: props.contentType,
        contentLength: props.contentLength,
        contentMD5: props.contentMd5,
        configuration: { name: 'dubbing', detectLanguage: props.detectLanguage ?? true },
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getUserMediaAsset = createAction({
  name: 'get_user_media_asset',
  displayName: 'Get User Media Asset',
  description: 'Retrieve a Synthesia user media asset by ID.',
  requireAuth: true,
  props: { assetId: Property.ShortText({ displayName: 'Asset ID', required: true }) },
  async run(context) {
    const { assetId } = context.propsValue as { assetId: string }
    return synthesiaRequest(context.auth, `/v2/assets/${encodeURIComponent(assetId)}`)
  },
})

const createDubbingProject = createAction({
  name: 'create_dubbing_project',
  displayName: 'Create Dubbing Project',
  description: 'Create a Synthesia dubbing project from an uploaded video asset.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Video Asset ID', required: false }),
    sourceVideoUrl: Property.LongText({ displayName: 'Source Video URL', description: 'Only S3 signed URLs are supported by Synthesia when using URL input.', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    targetLocales: Property.LongText({ displayName: 'Target Locales', description: 'Comma-separated or JSON array of target locales.', required: false }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language', required: false }),
    lipsyncEnabled: Property.Checkbox({ displayName: 'Lipsync Enabled', required: false, defaultValue: true }),
    videoDuration: Property.Number({ displayName: 'Video Duration Seconds', required: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.assetId && !props.sourceVideoUrl) throw new Error('Provide Video Asset ID or Source Video URL.')
    return synthesiaRequest(context.auth, '/v2/dubbing', {
      method: 'POST',
      body: cleanObject({
        sourceAssetId: props.assetId,
        sourceVideoUrl: props.sourceVideoUrl,
        title: props.title,
        targetLanguages: stringList(props.targetLocales),
        sourceLanguage: props.sourceLanguage,
        lipsyncEnabled: props.lipsyncEnabled,
        videoDuration: props.videoDuration,
        visibility: props.visibility,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getDubbingProject = createAction({
  name: 'get_dubbing_project',
  displayName: 'Get Dubbing Project',
  description: 'Get the status and dubbed videos for a Synthesia dubbing project.',
  requireAuth: true,
  props: { projectId: Property.ShortText({ displayName: 'Project ID', required: true }) },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return synthesiaRequest(context.auth, `/v2/dubbing/${encodeURIComponent(projectId)}`)
  },
})

const addDubbingProjectLocales = createAction({
  name: 'add_dubbing_project_locales',
  displayName: 'Add Dubbing Project Locales',
  description: 'Add target locales to a Synthesia dubbing project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    targetLocales: Property.LongText({ displayName: 'Target Locales', description: 'Comma-separated or JSON array of target locales.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, `/v2/dubbing/${encodeURIComponent(String(props.projectId))}`, {
      method: 'PUT',
      body: { targetLanguages: stringList(props.targetLocales) },
    })
  },
})

const listWebhooks = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List configured Synthesia webhook subscriptions.',
  requireAuth: true,
  props: {
    ...paginationProps(),
    deleted: Property.Checkbox({ displayName: 'Deleted', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/webhooks', { query: cleanObject({ limit: props.limit, offset: props.offset, deleted: props.deleted }) })
  },
})

const createWebhook = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Synthesia webhook subscription. Store the returned secret for signature verification outside workflow props.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    events: Property.StaticMultiSelectDropdown({
      displayName: 'Events',
      required: true,
      options: { options: [{ label: 'Video Completed', value: 'video.completed' }, { label: 'Video Failed', value: 'video.failed' }] },
    }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return synthesiaRequest(context.auth, '/v2/webhooks', {
      method: 'POST',
      body: cleanObject({
        url: props.url,
        events: Array.isArray(props.events) ? props.events : stringList(props.events),
        description: props.description,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getWebhook = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Retrieve a Synthesia webhook subscription.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return synthesiaRequest(context.auth, `/v2/webhooks/${encodeURIComponent(webhookId)}`)
  },
})

const deleteWebhook = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Synthesia webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook ID.', required: true }),
  },
  async run(context) {
    const { webhookId, confirmation } = context.propsValue as { webhookId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${webhookId}`)
    return synthesiaRequest(context.auth, `/v2/webhooks/${encodeURIComponent(webhookId)}`, { method: 'DELETE' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Synthesia API endpoint under https://api.synthesia.io. Mutations require explicit confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /v2/videos.', required: true }),
    query: Property.Json({ displayName: 'Query', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    mutationConfirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'For POST/PATCH/PUT/DELETE, type RUN followed by the method and path, for example RUN POST /v2/videos.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as SynthesiaMethod
    const path = cleanPath(String(props.path))
    if (MUTATION_METHODS.has(method)) requireConfirmation(props.mutationConfirmation, `RUN ${method} ${path}`)
    return synthesiaRequest(context.auth, path, {
      method,
      query: jsonObject(props.query, 'Query'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function videoTrigger(name: string, displayName: string, description: string, filter: 'complete' | 'failed') {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: {
      id: 'video_123',
      status: filter === 'complete' ? 'complete' : 'failed',
      title: 'Synthesia video',
      download: 'https://example.com/video.mp4',
      createdAt: '2026-06-30T00:00:00Z',
    },
    async onEnable(context) {
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${name}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${name}:lastPoll`)) as string | null
      const result = await synthesiaRequest(context.auth, '/v2/videos', { query: { limit: 100, offset: 0 } })
      const previous = lastPoll ? Date.parse(lastPoll) : 0
      const events = videoList(result).filter(video => {
        const eventTime = timestampMs(video.lastUpdatedAt ?? video.updatedAt ?? video.createdAt ?? video.created_at)
        if (previous && eventTime && eventTime <= previous) return false
        const status = videoStatus(video).toLowerCase()
        if (filter === 'complete') return status === 'complete' || status === 'completed' || status === 'ready'
        return status === 'failed' || status === 'error' || status === 'rejected'
      })
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
      return events
    },
  })
}

const videoReady = videoTrigger('video_ready', 'Video Ready', 'Triggers when a Synthesia video has finished rendering.', 'complete')
const videoFailed = videoTrigger('video_failed', 'Video Failed', 'Triggers when a Synthesia video fails or is rejected.', 'failed')

export const synthesia = createPiece({
  displayName: 'Synthesia',
  description: 'Create, manage, translate, dub, and monitor AI avatar videos with Synthesia.',
  logoUrl: 'https://weavz.io/integrations/synthesia.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Synthesia API key from account settings. The API expects the key in the Authorization header.',
    required: true,
  }),
  actions: [
    createVideo,
    createVideoFromTemplate,
    getVideo,
    listVideos,
    updateVideo,
    deleteVideo,
    retrieveThumbnail,
    listTemplates,
    getTemplate,
    listAvatars,
    getSupportedTranslationLanguages,
    startOrUpdateVideoTranslation,
    exportXliff,
    importXliff,
    createAsset,
    createMediaAsset,
    getUserMediaAsset,
    createDubbingProject,
    getDubbingProject,
    addDubbingProjectLocales,
    listWebhooks,
    createWebhook,
    getWebhook,
    deleteWebhook,
    customApiCall,
  ],
  triggers: [
    videoReady,
    videoFailed,
  ],
})
