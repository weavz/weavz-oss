import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type HeyGenMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const API_BASE_URL = 'https://api.heygen.com'
const MUTATION_METHODS = new Set<HeyGenMethod>(['POST', 'PATCH', 'PUT', 'DELETE'])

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

function recordFromPath(value: unknown, path: string[]): JsonRecord {
  let current = value
  for (const key of path) {
    if (!isRecord(current)) return {}
    current = current[key]
  }
  return isRecord(current) ? current : {}
}

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('HeyGen API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`HeyGen API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${cleanPath(path)}`)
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

async function heygenRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HeyGenMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'x-api-key': secretTextValue(auth, 'HeyGen API key'),
    Accept: 'application/json',
  }
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isForm && method !== 'GET') headers['Content-Type'] = 'application/json'

  const response = await fetch(appendQuery(path, options.query), {
    method,
    headers,
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  })
  const text = await response.text()
  const parsed = text ? parseJson(text) : undefined
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.message || parsed.error || parsed.detail || parsed : text || response.statusText
    throw new Error(`HeyGen API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function assetReference(
  props: JsonRecord,
  prefix: string,
  label: string,
  defaultFilename: string,
  defaultMimeType: string,
  required = true,
): Promise<JsonRecord | undefined> {
  const file = props[`${prefix}File`]
  const url = props[`${prefix}Url`]
  const assetId = props[`${prefix}AssetId`]
  if (file !== undefined && file !== null && file !== '') {
    const resolved = await resolveFileInput(file, { defaultFilename, defaultMimeType })
    return { type: 'base64', media_type: resolved.mimeType, data: resolved.base64 }
  }
  if (typeof assetId === 'string' && assetId.trim()) return { type: 'asset_id', asset_id: assetId.trim() }
  if (typeof url === 'string' && url.trim()) return { type: 'url', url: url.trim() }
  if (required) throw new Error(`Provide ${label} as a file, asset ID, or URL.`)
  return undefined
}

function commonVideoFields(props: JsonRecord): JsonRecord {
  return cleanObject({
    title: props.title,
    resolution: props.resolution,
    aspect_ratio: props.aspectRatio,
    fit: props.fit,
    background: Object.keys(jsonObject(props.background, 'Background')).length ? jsonObject(props.background, 'Background') : undefined,
    remove_background: props.removeBackground,
    callback_url: props.callbackUrl,
    callback_id: props.callbackId,
    caption: Object.keys(jsonObject(props.caption, 'Caption')).length ? jsonObject(props.caption, 'Caption') : undefined,
    output_format: props.outputFormat,
    script: props.script,
    voice_id: props.voiceId,
    audio_url: props.audioUrl,
    audio_asset_id: props.audioAssetId,
    voice_settings: Object.keys(jsonObject(props.voiceSettings, 'Voice Settings')).length ? jsonObject(props.voiceSettings, 'Voice Settings') : undefined,
    motion_prompt: props.motionPrompt,
    expressiveness: props.expressiveness,
  })
}

function paginationProps() {
  return {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  }
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official HeyGen API fields to merge into the request body.',
  required: false,
})

const advancedJsonProp = (displayName: string, description?: string) => Property.Json({ displayName, description, required: false })

const aspectRatioProp = Property.StaticDropdown({
  displayName: 'Aspect Ratio',
  required: false,
  defaultValue: '16:9',
  options: {
    options: [
      { label: '16:9', value: '16:9' },
      { label: '9:16', value: '9:16' },
      { label: '4:5', value: '4:5' },
      { label: '5:4', value: '5:4' },
      { label: '1:1', value: '1:1' },
      { label: 'Auto', value: 'auto' },
    ],
  },
})

const resolutionProp = Property.ShortText({ displayName: 'Resolution', description: 'HeyGen resolution such as 720p, 1080p, or 4k when supported.', required: false })
const callbackProps = {
  callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Optional HeyGen callback URL. Registered webhook endpoints provide signed deliveries; per-job callbacks may be unsigned.', required: false }),
  callbackId: Property.ShortText({ displayName: 'Callback ID', description: 'Optional caller-defined identifier echoed in callback payloads.', required: false }),
}
const assetUrlOrIdProps = (label: string, prefix: string) => ({
  [`${prefix}Url`]: Property.LongText({ displayName: `${label} URL`, required: false }),
  [`${prefix}AssetId`]: Property.ShortText({ displayName: `${label} Asset ID`, required: false }),
  [`${prefix}File`]: Property.File({ displayName: `${label} File`, required: false }),
})

const createVideoFromAvatar = createAction({
  name: 'create_video_from_avatar',
  displayName: 'Create Video From Avatar',
  description: 'Create a HeyGen avatar video with a script, voice, uploaded audio, or avatar engine settings.',
  requireAuth: true,
  props: {
    avatarId: Property.ShortText({ displayName: 'Avatar Or Look ID', required: true }),
    script: Property.LongText({ displayName: 'Script', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Use List Voices to discover current voice IDs.', required: false }),
    audioUrl: Property.LongText({ displayName: 'Audio URL', required: false }),
    audioAssetId: Property.ShortText({ displayName: 'Audio Asset ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    resolution: resolutionProp,
    aspectRatio: aspectRatioProp,
    fit: Property.ShortText({ displayName: 'Fit', description: 'HeyGen fit value such as cover or contain.', required: false }),
    outputFormat: Property.StaticDropdown({
      displayName: 'Output Format',
      required: false,
      defaultValue: 'mp4',
      options: { options: [{ label: 'MP4', value: 'mp4' }, { label: 'WebM', value: 'webm' }] },
    }),
    removeBackground: Property.Checkbox({ displayName: 'Remove Background', required: false, defaultValue: false }),
    motionPrompt: Property.LongText({ displayName: 'Motion Prompt', required: false }),
    expressiveness: Property.ShortText({ displayName: 'Expressiveness', required: false }),
    engine: advancedJsonProp('Engine', 'Optional engine config such as {"type":"avatar_v"}.'),
    background: advancedJsonProp('Background'),
    voiceSettings: advancedJsonProp('Voice Settings'),
    caption: advancedJsonProp('Caption'),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/videos', {
      method: 'POST',
      body: cleanObject({
        type: 'avatar',
        avatar_id: props.avatarId,
        ...commonVideoFields(props),
        engine: Object.keys(jsonObject(props.engine, 'Engine')).length ? jsonObject(props.engine, 'Engine') : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createVideoFromImage = createAction({
  name: 'create_video_from_image',
  displayName: 'Create Video From Image',
  description: 'Animate an image into a HeyGen video using text-to-speech or uploaded audio.',
  requireAuth: true,
  props: {
    ...assetUrlOrIdProps('Image', 'image'),
    script: Property.LongText({ displayName: 'Script', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Use List Voices to discover current voice IDs.', required: false }),
    audioUrl: Property.LongText({ displayName: 'Audio URL', required: false }),
    audioAssetId: Property.ShortText({ displayName: 'Audio Asset ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    resolution: resolutionProp,
    aspectRatio: aspectRatioProp,
    fit: Property.ShortText({ displayName: 'Fit', required: false }),
    outputFormat: Property.StaticDropdown({
      displayName: 'Output Format',
      required: false,
      defaultValue: 'mp4',
      options: { options: [{ label: 'MP4', value: 'mp4' }, { label: 'WebM', value: 'webm' }] },
    }),
    removeBackground: Property.Checkbox({ displayName: 'Remove Background', required: false, defaultValue: false }),
    motionPrompt: Property.LongText({ displayName: 'Motion Prompt', required: false }),
    expressiveness: Property.ShortText({ displayName: 'Expressiveness', required: false }),
    background: advancedJsonProp('Background'),
    voiceSettings: advancedJsonProp('Voice Settings'),
    caption: advancedJsonProp('Caption'),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/videos', {
      method: 'POST',
      body: cleanObject({
        type: 'image',
        image: await assetReference(props, 'image', 'image', 'heygen-image.png', 'image/png'),
        ...commonVideoFields(props),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createCinematicAvatarVideo = createAction({
  name: 'create_cinematic_avatar_video',
  displayName: 'Create Cinematic Avatar Video',
  description: 'Create a prompt-driven cinematic avatar video using one to three avatar look IDs and optional references.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    avatarIds: Property.LongText({ displayName: 'Avatar Look IDs', description: 'Comma-separated or JSON array of one to three avatar look IDs.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    references: Property.Json({ displayName: 'References', description: 'Optional array of reference assets as official HeyGen asset objects.', required: false }),
    aspectRatio: aspectRatioProp,
    resolution: Property.StaticDropdown({
      displayName: 'Resolution',
      required: false,
      defaultValue: '720p',
      options: { options: [{ label: '720p', value: '720p' }, { label: '1080p', value: '1080p' }] },
    }),
    duration: Property.Number({ displayName: 'Duration Seconds', description: '4 to 15 seconds. Leave empty when Auto Duration is enabled.', required: false }),
    autoDuration: Property.Checkbox({ displayName: 'Auto Duration', required: false, defaultValue: false }),
    enhancePrompt: Property.Checkbox({ displayName: 'Enhance Prompt', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/videos', {
      method: 'POST',
      body: cleanObject({
        type: 'cinematic_avatar',
        prompt: props.prompt,
        avatar_id: stringList(props.avatarIds),
        title: props.title,
        references: props.references,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        duration: props.duration,
        auto_duration: props.autoDuration,
        enhance_prompt: props.enhancePrompt,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

function legacyTemplateVariables(templateResponse: unknown): JsonRecord {
  const fromData = recordFromPath(templateResponse, ['data', 'variables'])
  if (Object.keys(fromData).length) return fromData
  const direct = recordFromPath(templateResponse, ['variables'])
  if (Object.keys(direct).length) return direct
  return {}
}

function legacyTemplateVariableType(definition: unknown, fallbackValue: unknown): string {
  if (isRecord(definition) && typeof definition.type === 'string') return definition.type
  if (isRecord(fallbackValue) && typeof fallbackValue.type === 'string') return fallbackValue.type
  return 'text'
}

function legacyTemplateVariableProperties(type: string, value: unknown, definition: unknown): JsonRecord {
  const definitionProps = isRecord(definition) && isRecord(definition.properties) ? definition.properties : {}
  if (isRecord(value) && isRecord(value.properties)) return value.properties
  if (type === 'text') return cleanObject({ ...definitionProps, content: isRecord(value) && 'content' in value ? value.content : value })
  if (type === 'character') return cleanObject({ ...definitionProps, character_id: isRecord(value) && 'character_id' in value ? value.character_id : value })
  if (type === 'voice') return cleanObject({ ...definitionProps, voice_id: isRecord(value) && 'voice_id' in value ? value.voice_id : value })
  if (type === 'image' || type === 'video' || type === 'audio') return cleanObject({ ...definitionProps, url: isRecord(value) && 'url' in value ? value.url : value })
  return cleanObject({ ...definitionProps, value })
}

function formatLegacyTemplateVariables(templateResponse: unknown, variablesInput: unknown): Array<JsonRecord> {
  const values = jsonObject(variablesInput, 'Variables')
  const definitions = legacyTemplateVariables(templateResponse)
  return Object.entries(values).map(([variableName, value]) => {
    if (isRecord(value) && typeof value.name === 'string' && typeof value.type === 'string' && isRecord(value.properties)) return value
    const definition = definitions[variableName]
    const type = legacyTemplateVariableType(definition, value)
    const name = isRecord(definition) && typeof definition.name === 'string' ? definition.name : variableName
    return cleanObject({
      name,
      type,
      properties: legacyTemplateVariableProperties(type, value, definition),
    })
  })
}

const legacyCreateVideoFromTemplate = createAction({
  name: 'create-video-from-template',
  displayName: 'Create Video From Template',
  description: 'Compatibility action for the previous HeyGen template/studio generation API.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    caption: Property.Checkbox({ displayName: 'Caption', required: false, defaultValue: false }),
    includeGif: Property.Checkbox({ displayName: 'Include GIF', required: false, defaultValue: false }),
    enableSharing: Property.Checkbox({ displayName: 'Enable Sharing', required: false, defaultValue: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    brandVoiceId: Property.ShortText({ displayName: 'Brand Voice ID', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    callbackId: Property.ShortText({ displayName: 'Callback ID', required: false }),
    dimensionWidth: Property.Number({ displayName: 'Dimension Width', required: false }),
    dimensionHeight: Property.Number({ displayName: 'Dimension Height', required: false }),
    variables: Property.Json({
      displayName: 'Variables',
      description: 'JSON object keyed by template variable name. Values may be plain text/URLs/IDs or full HeyGen variable objects.',
      required: false,
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const templateId = String(props.templateId)
    const template = await heygenRequest(context.auth, `/v2/template/${encodeURIComponent(templateId)}`)
    const variables = formatLegacyTemplateVariables(template, props.variables)
    return heygenRequest(context.auth, `/v2/template/${encodeURIComponent(templateId)}/generate`, {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        caption: props.caption,
        include_gif: props.includeGif,
        enable_sharing: props.enableSharing,
        folder_id: props.folderId,
        brand_voice_id: props.brandVoiceId,
        callback_url: props.callbackUrl,
        callback_id: props.callbackId,
        dimension: props.dimensionWidth || props.dimensionHeight ? cleanObject({ width: props.dimensionWidth, height: props.dimensionHeight }) : undefined,
        variables: variables.length ? variables : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listVideos = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List HeyGen videos with cursor pagination and optional folder/title filters.',
  requireAuth: true,
  props: {
    ...paginationProps(),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    title: Property.ShortText({ displayName: 'Title Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/videos', { query: cleanObject({ limit: props.limit, token: props.token, folder_id: props.folderId, title: props.title }) })
  },
})

const getVideo = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get a HeyGen video by ID.',
  requireAuth: true,
  props: { videoId: Property.ShortText({ displayName: 'Video ID', required: true }) },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return heygenRequest(context.auth, `/v3/videos/${encodeURIComponent(videoId)}`)
  },
})

const legacyRetrieveVideoStatus = createAction({
  name: 'retrieve_video_status',
  displayName: 'Retrieve Video Status',
  description: 'Compatibility action for the previous HeyGen avatar video status endpoint.',
  requireAuth: true,
  props: { videoId: Property.ShortText({ displayName: 'Video ID', required: true }) },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return heygenRequest(context.auth, '/v1/video_status.get', { query: { video_id: videoId } })
  },
})

const legacyRetrieveSharableVideoUrl = createAction({
  name: 'retrieve_sharable_video_url',
  displayName: 'Retrieve Sharable Video URL',
  description: 'Compatibility action for the previous HeyGen video-share endpoint.',
  requireAuth: true,
  props: { videoId: Property.ShortText({ displayName: 'Video ID', required: true }) },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return heygenRequest(context.auth, '/v1/video/share', { method: 'POST', body: { video_id: videoId } })
  },
})

const deleteVideo = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a HeyGen video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  async run(context) {
    const { videoId, confirmation } = context.propsValue as { videoId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${videoId}`)
    return heygenRequest(context.auth, `/v3/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' })
  },
})

const listVideoAgentStyles = createAction({
  name: 'list_video_agent_styles',
  displayName: 'List Video Agent Styles',
  description: 'List current HeyGen Video Agent style IDs for dynamic style selection.',
  requireAuth: true,
  props: {},
  async run(context) {
    return heygenRequest(context.auth, '/v3/video-agents/styles')
  },
})

const createVideoAgentSession = createAction({
  name: 'create_video_agent_session',
  displayName: 'Create Video Agent Session',
  description: 'Start a HeyGen Video Agent generation or chat session.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'generate',
      options: { options: [{ label: 'Generate', value: 'generate' }, { label: 'Chat', value: 'chat' }] },
    }),
    avatarId: Property.ShortText({ displayName: 'Avatar ID', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: false }),
    styleId: Property.ShortText({ displayName: 'Style ID', description: 'Use List Video Agent Styles to discover current IDs.', required: false }),
    brandKitId: Property.ShortText({ displayName: 'Brand Kit ID', required: false }),
    orientation: Property.ShortText({ displayName: 'Orientation', required: false }),
    files: Property.Json({ displayName: 'Files', description: 'Optional HeyGen file attachment objects, max 20.', required: false }),
    incognitoMode: Property.Checkbox({ displayName: 'Incognito Mode', required: false, defaultValue: false }),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/video-agents', {
      method: 'POST',
      body: cleanObject({
        prompt: props.prompt,
        mode: props.mode,
        avatar_id: props.avatarId,
        voice_id: props.voiceId,
        style_id: props.styleId,
        brand_kit_id: props.brandKitId,
        orientation: props.orientation,
        files: props.files,
        incognito_mode: props.incognitoMode,
        callback_url: props.callbackUrl,
        callback_id: props.callbackId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listVideoAgentSessions = createAction({
  name: 'list_video_agent_sessions',
  displayName: 'List Video Agent Sessions',
  description: 'List HeyGen Video Agent sessions.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/video-agents', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getVideoAgentSession = createAction({
  name: 'get_video_agent_session',
  displayName: 'Get Video Agent Session',
  description: 'Get a HeyGen Video Agent session by ID.',
  requireAuth: true,
  props: { sessionId: Property.ShortText({ displayName: 'Session ID', required: true }) },
  async run(context) {
    const { sessionId } = context.propsValue as { sessionId: string }
    return heygenRequest(context.auth, `/v3/video-agents/${encodeURIComponent(sessionId)}`)
  },
})

const sendVideoAgentMessage = createAction({
  name: 'send_video_agent_message',
  displayName: 'Send Video Agent Message',
  description: 'Send a follow-up message to a HeyGen Video Agent session.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    avatarId: Property.ShortText({ displayName: 'Avatar ID', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: false }),
    brandKitId: Property.ShortText({ displayName: 'Brand Kit ID', required: false }),
    files: Property.Json({ displayName: 'Files', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, `/v3/video-agents/${encodeURIComponent(String(props.sessionId))}`, {
      method: 'POST',
      body: cleanObject({
        message: props.message,
        avatar_id: props.avatarId,
        voice_id: props.voiceId,
        brand_kit_id: props.brandKitId,
        files: props.files,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const stopVideoAgentSession = createAction({
  name: 'stop_video_agent_session',
  displayName: 'Stop Video Agent Session',
  description: 'Stop a running HeyGen Video Agent session.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    confirmStop: Property.Checkbox({ displayName: 'Confirm Stop', required: true, defaultValue: false }),
  },
  async run(context) {
    const { sessionId, confirmStop } = context.propsValue as { sessionId: string; confirmStop?: boolean }
    if (confirmStop !== true) throw new Error('Confirm Stop must be checked to stop the Video Agent session.')
    return heygenRequest(context.auth, `/v3/video-agents/${encodeURIComponent(sessionId)}/stop`, { method: 'POST', body: {} })
  },
})

const listVideoAgentSessionVideos = createAction({
  name: 'list_video_agent_session_videos',
  displayName: 'List Video Agent Session Videos',
  description: 'List videos created by a HeyGen Video Agent session.',
  requireAuth: true,
  props: { sessionId: Property.ShortText({ displayName: 'Session ID', required: true }) },
  async run(context) {
    const { sessionId } = context.propsValue as { sessionId: string }
    return heygenRequest(context.auth, `/v3/video-agents/${encodeURIComponent(sessionId)}/videos`)
  },
})

const listBrandKits = createAction({
  name: 'list_brand_kits',
  displayName: 'List Brand Kits',
  description: 'List HeyGen brand kits for dynamic brand-kit IDs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/brand-kits', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const listBrandGlossaries = createAction({
  name: 'list_brand_glossaries',
  displayName: 'List Brand Glossaries',
  description: 'List HeyGen brand glossaries for translation/proofread jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/brand-glossaries', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const listAvatarGroups = createAction({
  name: 'list_avatar_groups',
  displayName: 'List Avatar Groups',
  description: 'List HeyGen avatar groups with cursor pagination.',
  requireAuth: true,
  props: {
    ownership: Property.ShortText({ displayName: 'Ownership', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/avatars', { query: cleanObject({ ownership: props.ownership, limit: props.limit, token: props.token }) })
  },
})

const getAvatarGroup = createAction({
  name: 'get_avatar_group',
  displayName: 'Get Avatar Group',
  description: 'Get a HeyGen avatar group by ID.',
  requireAuth: true,
  props: { groupId: Property.ShortText({ displayName: 'Group ID', required: true }) },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return heygenRequest(context.auth, `/v3/avatars/${encodeURIComponent(groupId)}`)
  },
})

const createAvatar = createAction({
  name: 'create_avatar',
  displayName: 'Create Avatar',
  description: 'Create a prompt, photo, or digital twin avatar. Use asset/file/URL props for photo or digital twin inputs.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'prompt',
      options: { options: [{ label: 'Prompt', value: 'prompt' }, { label: 'Photo', value: 'photo' }, { label: 'Digital Twin', value: 'digital_twin' }] },
    }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    ...assetUrlOrIdProps('Avatar Source', 'source'),
    referenceImages: Property.Json({ displayName: 'Reference Images', description: 'Optional prompt-avatar reference image asset objects.', required: false }),
    avatarGroupId: Property.ShortText({ displayName: 'Avatar Group ID', required: false }),
    avatarId: Property.ShortText({ displayName: 'Reference Avatar ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const type = String(props.type)
    const file = type === 'photo' || type === 'digital_twin'
      ? await assetReference(props, 'source', 'avatar source', 'heygen-avatar-source.mp4', type === 'photo' ? 'image/png' : 'video/mp4')
      : undefined
    return heygenRequest(context.auth, '/v3/avatars', {
      method: 'POST',
      body: cleanObject({
        type,
        name: props.name,
        prompt: props.prompt,
        file,
        reference_images: props.referenceImages,
        avatar_group_id: props.avatarGroupId,
        avatar_id: props.avatarId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deleteAvatarGroup = createAction({
  name: 'delete_avatar_group',
  displayName: 'Delete Avatar Group',
  description: 'Delete a HeyGen avatar group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the group ID.', required: true }),
  },
  async run(context) {
    const { groupId, confirmation } = context.propsValue as { groupId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${groupId}`)
    return heygenRequest(context.auth, `/v3/avatars/${encodeURIComponent(groupId)}`, { method: 'DELETE' })
  },
})

const requestAvatarConsent = createAction({
  name: 'request_avatar_consent',
  displayName: 'Request Avatar Consent',
  description: 'Create a HeyGen consent URL for an avatar group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    rerouteUrl: Property.ShortText({ displayName: 'Reroute URL', required: false }),
    consentText: Property.LongText({ displayName: 'Consent Text', description: 'Enterprise-only optional plain text supported by HeyGen.', required: false }),
  },
  async run(context) {
    const { groupId, rerouteUrl, consentText } = context.propsValue as { groupId: string; rerouteUrl?: string; consentText?: string }
    return heygenRequest(context.auth, `/v3/avatars/${encodeURIComponent(groupId)}/consent`, {
      method: 'POST',
      body: cleanObject({ reroute_url: rerouteUrl, consent_text: consentText }),
    })
  },
})

const listAvatarLooks = createAction({
  name: 'list_avatar_looks',
  displayName: 'List Avatar Looks',
  description: 'List current HeyGen avatar looks for dynamic avatar/look selection.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
    avatarType: Property.ShortText({ displayName: 'Avatar Type', required: false }),
    ownership: Property.ShortText({ displayName: 'Ownership', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/avatars/looks', { query: cleanObject({ group_id: props.groupId, avatar_type: props.avatarType, ownership: props.ownership, limit: props.limit, token: props.token }) })
  },
})

const getAvatarLook = createAction({
  name: 'get_avatar_look',
  displayName: 'Get Avatar Look',
  description: 'Get a HeyGen avatar look by ID.',
  requireAuth: true,
  props: { lookId: Property.ShortText({ displayName: 'Look ID', required: true }) },
  async run(context) {
    const { lookId } = context.propsValue as { lookId: string }
    return heygenRequest(context.auth, `/v3/avatars/looks/${encodeURIComponent(lookId)}`)
  },
})

const updateAvatarLook = createAction({
  name: 'update_avatar_look',
  displayName: 'Update Avatar Look',
  description: 'Update a HeyGen avatar look name.',
  requireAuth: true,
  props: {
    lookId: Property.ShortText({ displayName: 'Look ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const { lookId, name } = context.propsValue as { lookId: string; name: string }
    return heygenRequest(context.auth, `/v3/avatars/looks/${encodeURIComponent(lookId)}`, { method: 'PATCH', body: { name } })
  },
})

const deleteAvatarLook = createAction({
  name: 'delete_avatar_look',
  displayName: 'Delete Avatar Look',
  description: 'Delete a HeyGen avatar look.',
  requireAuth: true,
  props: {
    lookId: Property.ShortText({ displayName: 'Look ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the look ID.', required: true }),
  },
  async run(context) {
    const { lookId, confirmation } = context.propsValue as { lookId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${lookId}`)
    return heygenRequest(context.auth, `/v3/avatars/looks/${encodeURIComponent(lookId)}`, { method: 'DELETE' })
  },
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List current HeyGen voices with filters instead of hardcoded voice IDs.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Type', required: false }),
    engine: Property.ShortText({ displayName: 'Engine', description: 'For speech synthesis, use engine=starfish where required.', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    gender: Property.ShortText({ displayName: 'Gender', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/voices', { query: cleanObject({ type: props.type, engine: props.engine, language: props.language, gender: props.gender, limit: props.limit, token: props.token }) })
  },
})

const getVoice = createAction({
  name: 'get_voice',
  displayName: 'Get Voice',
  description: 'Get a HeyGen voice by ID.',
  requireAuth: true,
  props: { voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }) },
  async run(context) {
    const { voiceId } = context.propsValue as { voiceId: string }
    return heygenRequest(context.auth, `/v3/voices/${encodeURIComponent(voiceId)}`)
  },
})

const designVoice = createAction({
  name: 'design_voice',
  displayName: 'Design Voice',
  description: 'Ask HeyGen to design a voice from a natural-language description.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    gender: Property.ShortText({ displayName: 'Gender', required: false }),
    locale: Property.ShortText({ displayName: 'Locale', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/voices', { method: 'POST', body: cleanObject({ prompt: props.prompt, gender: props.gender, locale: props.locale, seed: props.seed }) })
  },
})

const createSpeech = createAction({
  name: 'create_speech',
  displayName: 'Create Speech',
  description: 'Generate speech audio from text using a HeyGen voice.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    inputType: Property.StaticDropdown({
      displayName: 'Input Type',
      required: false,
      defaultValue: 'text',
      options: { options: [{ label: 'Text', value: 'text' }, { label: 'SSML', value: 'ssml' }] },
    }),
    speed: Property.Number({ displayName: 'Speed', required: false, defaultValue: 1 }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    locale: Property.ShortText({ displayName: 'Locale', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/voices/speech', { method: 'POST', body: cleanObject({ text: props.text, voice_id: props.voiceId, input_type: props.inputType, speed: props.speed, language: props.language, locale: props.locale }) })
  },
})

const cloneVoice = createAction({
  name: 'clone_voice',
  displayName: 'Clone Voice',
  description: 'Clone a HeyGen voice from an audio URL, uploaded asset ID, or file.',
  requireAuth: true,
  props: {
    voiceName: Property.ShortText({ displayName: 'Voice Name', required: true }),
    ...assetUrlOrIdProps('Audio', 'audio'),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    removeBackgroundNoise: Property.Checkbox({ displayName: 'Remove Background Noise', required: false, defaultValue: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/voices/clone', {
      method: 'POST',
      body: cleanObject({
        audio: await assetReference(props, 'audio', 'audio', 'heygen-voice-audio.mp3', 'audio/mpeg'),
        voice_name: props.voiceName,
        language: props.language,
        remove_background_noise: props.removeBackgroundNoise,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deleteVoice = createAction({
  name: 'delete_voice',
  displayName: 'Delete Voice',
  description: 'Delete a HeyGen voice.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the voice ID.', required: true }),
  },
  async run(context) {
    const { voiceId, confirmation } = context.propsValue as { voiceId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${voiceId}`)
    return heygenRequest(context.auth, `/v3/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' })
  },
})

const listAudioSounds = createAction({
  name: 'list_audio_sounds',
  displayName: 'List Audio Sounds',
  description: 'Search HeyGen audio sounds.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    minScore: Property.Number({ displayName: 'Minimum Score', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/audio/sounds', { query: cleanObject({ query: props.query, type: props.type, min_score: props.minScore, limit: props.limit, token: props.token }) })
  },
})

function translationBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    video: props.video,
    title: props.title,
    output_languages: stringList(props.outputLanguages),
    audio: props.audio,
    input_language: props.inputLanguage,
    translate_audio_only: props.translateAudioOnly,
    speaker_num: props.speakerNum,
    mode: props.mode,
    callback_url: props.callbackUrl,
    callback_id: props.callbackId,
    enable_caption: props.enableCaption,
    keep_the_same_format: props.keepTheSameFormat,
    enable_dynamic_duration: props.enableDynamicDuration,
    disable_music_track: props.disableMusicTrack,
    enable_speech_enhancement: props.enableSpeechEnhancement,
    enable_watermark: props.enableWatermark,
    start_time: props.startTime,
    end_time: props.endTime,
    brand_glossary_id: props.brandGlossaryId,
    srt: props.srt,
    srt_role: props.srtRole,
    fps_mode: props.fpsMode,
    folder_id: props.folderId,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

const translationProps = {
  video: Property.Json({ displayName: 'Video', description: 'Official HeyGen asset object such as {"type":"url","url":"https://..."} or {"type":"asset_id","asset_id":"..."}.', required: true }),
  outputLanguages: Property.LongText({ displayName: 'Output Languages', description: 'Comma-separated or JSON array of valid HeyGen output language names.', required: true }),
  title: Property.ShortText({ displayName: 'Title', required: false }),
  audio: Property.Json({ displayName: 'Audio', description: 'Optional official HeyGen audio asset object.', required: false }),
  inputLanguage: Property.ShortText({ displayName: 'Input Language', required: false }),
  speakerNum: Property.Number({ displayName: 'Speaker Count', required: false }),
  mode: Property.StaticDropdown({
    displayName: 'Mode',
    required: false,
    defaultValue: 'speed',
    options: { options: [{ label: 'Speed', value: 'speed' }, { label: 'Precision', value: 'precision' }] },
  }),
  translateAudioOnly: Property.Checkbox({ displayName: 'Translate Audio Only', required: false, defaultValue: false }),
  enableCaption: Property.Checkbox({ displayName: 'Enable Caption', required: false, defaultValue: false }),
  keepTheSameFormat: Property.Checkbox({ displayName: 'Keep Same Format', required: false, defaultValue: false }),
  enableDynamicDuration: Property.Checkbox({ displayName: 'Enable Dynamic Duration', required: false, defaultValue: true }),
  disableMusicTrack: Property.Checkbox({ displayName: 'Disable Music Track', required: false, defaultValue: false }),
  enableSpeechEnhancement: Property.Checkbox({ displayName: 'Enable Speech Enhancement', required: false, defaultValue: false }),
  enableWatermark: Property.Checkbox({ displayName: 'Enable Watermark', required: false, defaultValue: false }),
  startTime: Property.Number({ displayName: 'Start Time Seconds', required: false }),
  endTime: Property.Number({ displayName: 'End Time Seconds', required: false }),
  brandGlossaryId: Property.ShortText({ displayName: 'Brand Glossary ID', required: false }),
  srt: Property.Json({ displayName: 'SRT', required: false }),
  srtRole: Property.ShortText({ displayName: 'SRT Role', required: false }),
  fpsMode: Property.ShortText({ displayName: 'FPS Mode', required: false }),
  folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  ...callbackProps,
  additionalFields: additionalFieldsProp,
}

const createVideoTranslation = createAction({
  name: 'create_video_translation',
  displayName: 'Create Video Translation',
  description: 'Create a HeyGen video translation or dubbing job.',
  requireAuth: true,
  props: translationProps,
  async run(context) {
    return heygenRequest(context.auth, '/v3/video-translations', { method: 'POST', body: translationBody(context.propsValue as JsonRecord) })
  },
})

const legacyTranslateVideo = createAction({
  name: 'translate_video',
  displayName: 'Translate Video',
  description: 'Compatibility action for the previous HeyGen v2 video-translation endpoint.',
  requireAuth: true,
  props: {
    videoUrl: Property.LongText({ displayName: 'Video URL', required: true }),
    outputLanguage: Property.ShortText({ displayName: 'Output Language', description: 'Use List Translation Languages to discover current supported names.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    translateAudioOnly: Property.Checkbox({ displayName: 'Translate Audio Only', required: false, defaultValue: false }),
    speakerNum: Property.Number({ displayName: 'Speaker Count', required: false }),
    callbackId: Property.ShortText({ displayName: 'Callback ID', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    brandVoiceId: Property.ShortText({ displayName: 'Brand Voice ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v2/video_translate', {
      method: 'POST',
      body: cleanObject({
        video_url: props.videoUrl,
        output_language: props.outputLanguage,
        title: props.title,
        translate_audio_only: props.translateAudioOnly,
        speaker_num: props.speakerNum,
        callback_id: props.callbackId,
        callback_url: props.callbackUrl,
        brand_voice_id: props.brandVoiceId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listVideoTranslations = createAction({
  name: 'list_video_translations',
  displayName: 'List Video Translations',
  description: 'List HeyGen video translation jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/video-translations', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getVideoTranslation = createAction({
  name: 'get_video_translation',
  displayName: 'Get Video Translation',
  description: 'Get a HeyGen video translation by ID.',
  requireAuth: true,
  props: { translationId: Property.ShortText({ displayName: 'Translation ID', required: true }) },
  async run(context) {
    const { translationId } = context.propsValue as { translationId: string }
    return heygenRequest(context.auth, `/v3/video-translations/${encodeURIComponent(translationId)}`)
  },
})

const legacyRetrieveTranslatedVideoStatus = createAction({
  name: 'retrieve-translated-video-status',
  displayName: 'Retrieve Translated Video Status',
  description: 'Compatibility action for the previous HeyGen v2 translated-video status endpoint.',
  requireAuth: true,
  props: { videoId: Property.ShortText({ displayName: 'Translated Video ID', required: true }) },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return heygenRequest(context.auth, `/v2/video_translate/${encodeURIComponent(videoId)}`)
  },
})

const updateVideoTranslation = createAction({
  name: 'update_video_translation',
  displayName: 'Update Video Translation',
  description: 'Update a HeyGen video translation title.',
  requireAuth: true,
  props: {
    translationId: Property.ShortText({ displayName: 'Translation ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const { translationId, title } = context.propsValue as { translationId: string; title: string }
    return heygenRequest(context.auth, `/v3/video-translations/${encodeURIComponent(translationId)}`, { method: 'PATCH', body: { title } })
  },
})

const deleteVideoTranslation = createAction({
  name: 'delete_video_translation',
  displayName: 'Delete Video Translation',
  description: 'Delete a HeyGen video translation.',
  requireAuth: true,
  props: {
    translationId: Property.ShortText({ displayName: 'Translation ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the translation ID.', required: true }),
  },
  async run(context) {
    const { translationId, confirmation } = context.propsValue as { translationId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${translationId}`)
    return heygenRequest(context.auth, `/v3/video-translations/${encodeURIComponent(translationId)}`, { method: 'DELETE' })
  },
})

const listTranslationLanguages = createAction({
  name: 'list_translation_languages',
  displayName: 'List Translation Languages',
  description: 'List current HeyGen translation output languages.',
  requireAuth: true,
  props: {},
  async run(context) {
    return heygenRequest(context.auth, '/v3/video-translations/languages')
  },
})

const createProofread = createAction({
  name: 'create_proofread',
  displayName: 'Create Proofread',
  description: 'Create a HeyGen video-translation proofread job before generating translated video.',
  requireAuth: true,
  props: {
    video: Property.Json({ displayName: 'Video', required: true }),
    outputLanguages: Property.LongText({ displayName: 'Output Languages', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    brandGlossaryId: Property.ShortText({ displayName: 'Brand Glossary ID', required: false }),
    speakerNum: Property.Number({ displayName: 'Speaker Count', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    enableVideoStretching: Property.Checkbox({ displayName: 'Enable Video Stretching', required: false, defaultValue: false }),
    disableMusicTrack: Property.Checkbox({ displayName: 'Disable Music Track', required: false, defaultValue: false }),
    enableSpeechEnhancement: Property.Checkbox({ displayName: 'Enable Speech Enhancement', required: false, defaultValue: false }),
    srt: Property.Json({ displayName: 'Initial SRT', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'speed',
      options: { options: [{ label: 'Speed', value: 'speed' }, { label: 'Precision', value: 'precision' }] },
    }),
    keepTheSameFormat: Property.Checkbox({ displayName: 'Keep Same Format', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/video-translations/proofreads', {
      method: 'POST',
      body: cleanObject({
        video: props.video,
        output_languages: stringList(props.outputLanguages),
        title: props.title,
        brand_glossary_id: props.brandGlossaryId,
        speaker_num: props.speakerNum,
        folder_id: props.folderId,
        enable_video_stretching: props.enableVideoStretching,
        disable_music_track: props.disableMusicTrack,
        enable_speech_enhancement: props.enableSpeechEnhancement,
        srt: props.srt,
        mode: props.mode,
        keep_the_same_format: props.keepTheSameFormat,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getProofread = createAction({
  name: 'get_proofread',
  displayName: 'Get Proofread',
  description: 'Get a HeyGen proofread job by ID.',
  requireAuth: true,
  props: { proofreadId: Property.ShortText({ displayName: 'Proofread ID', required: true }) },
  async run(context) {
    const { proofreadId } = context.propsValue as { proofreadId: string }
    return heygenRequest(context.auth, `/v3/video-translations/proofreads/${encodeURIComponent(proofreadId)}`)
  },
})

const downloadProofreadSrt = createAction({
  name: 'download_proofread_srt',
  displayName: 'Download Proofread SRT',
  description: 'Download the SRT asset for a HeyGen proofread job.',
  requireAuth: true,
  props: { proofreadId: Property.ShortText({ displayName: 'Proofread ID', required: true }) },
  async run(context) {
    const { proofreadId } = context.propsValue as { proofreadId: string }
    return heygenRequest(context.auth, `/v3/video-translations/proofreads/${encodeURIComponent(proofreadId)}/srt`)
  },
})

const uploadProofreadSrt = createAction({
  name: 'upload_proofread_srt',
  displayName: 'Upload Proofread SRT',
  description: 'Replace a HeyGen proofread SRT using an official URL or asset object.',
  requireAuth: true,
  props: {
    proofreadId: Property.ShortText({ displayName: 'Proofread ID', required: true }),
    srt: Property.Json({ displayName: 'SRT', description: 'Official HeyGen asset object such as {"type":"url","url":"https://..."} or {"type":"asset_id","asset_id":"..."}.', required: true }),
  },
  async run(context) {
    const { proofreadId, srt } = context.propsValue as { proofreadId: string; srt: JsonRecord }
    return heygenRequest(context.auth, `/v3/video-translations/proofreads/${encodeURIComponent(proofreadId)}/srt`, { method: 'PUT', body: { srt } })
  },
})

const generateVideoFromProofread = createAction({
  name: 'generate_video_from_proofread',
  displayName: 'Generate Video From Proofread',
  description: 'Generate translated video from an approved HeyGen proofread job.',
  requireAuth: true,
  props: {
    proofreadId: Property.ShortText({ displayName: 'Proofread ID', required: true }),
    captions: Property.Checkbox({ displayName: 'Captions', required: false, defaultValue: false }),
    translateAudioOnly: Property.Checkbox({ displayName: 'Translate Audio Only', required: false, defaultValue: false }),
    ...callbackProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, `/v3/video-translations/proofreads/${encodeURIComponent(String(props.proofreadId))}/generate`, {
      method: 'POST',
      body: cleanObject({ captions: props.captions, translate_audio_only: props.translateAudioOnly, callback_id: props.callbackId, callback_url: props.callbackUrl }),
    })
  },
})

function lipsyncBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    video: props.video,
    audio: props.audio,
    title: props.title,
    mode: props.mode,
    callback_url: props.callbackUrl,
    callback_id: props.callbackId,
    enable_caption: props.enableCaption,
    keep_the_same_format: props.keepTheSameFormat,
    enable_dynamic_duration: props.enableDynamicDuration,
    disable_music_track: props.disableMusicTrack,
    enable_speech_enhancement: props.enableSpeechEnhancement,
    enable_watermark: props.enableWatermark,
    start_time: props.startTime,
    end_time: props.endTime,
    fps_mode: props.fpsMode,
    folder_id: props.folderId,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

const createLipsync = createAction({
  name: 'create_lipsync',
  displayName: 'Create Lipsync',
  description: 'Create a HeyGen lipsync job from source video and replacement audio assets.',
  requireAuth: true,
  props: {
    video: Property.Json({ displayName: 'Video', required: true }),
    audio: Property.Json({ displayName: 'Audio', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'speed',
      options: { options: [{ label: 'Speed', value: 'speed' }, { label: 'Precision', value: 'precision' }] },
    }),
    enableCaption: Property.Checkbox({ displayName: 'Enable Caption', required: false, defaultValue: false }),
    keepTheSameFormat: Property.Checkbox({ displayName: 'Keep Same Format', required: false, defaultValue: false }),
    enableDynamicDuration: Property.Checkbox({ displayName: 'Enable Dynamic Duration', required: false, defaultValue: true }),
    disableMusicTrack: Property.Checkbox({ displayName: 'Disable Music Track', required: false, defaultValue: false }),
    enableSpeechEnhancement: Property.Checkbox({ displayName: 'Enable Speech Enhancement', required: false, defaultValue: false }),
    enableWatermark: Property.Checkbox({ displayName: 'Enable Watermark', required: false, defaultValue: false }),
    startTime: Property.Number({ displayName: 'Start Time Seconds', required: false }),
    endTime: Property.Number({ displayName: 'End Time Seconds', required: false }),
    fpsMode: Property.ShortText({ displayName: 'FPS Mode', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return heygenRequest(context.auth, '/v3/lipsyncs', { method: 'POST', body: lipsyncBody(context.propsValue as JsonRecord) })
  },
})

const listLipsyncs = createAction({
  name: 'list_lipsyncs',
  displayName: 'List Lipsyncs',
  description: 'List HeyGen lipsync jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/lipsyncs', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getLipsync = createAction({
  name: 'get_lipsync',
  displayName: 'Get Lipsync',
  description: 'Get a HeyGen lipsync job by ID.',
  requireAuth: true,
  props: { lipsyncId: Property.ShortText({ displayName: 'Lipsync ID', required: true }) },
  async run(context) {
    const { lipsyncId } = context.propsValue as { lipsyncId: string }
    return heygenRequest(context.auth, `/v3/lipsyncs/${encodeURIComponent(lipsyncId)}`)
  },
})

const updateLipsync = createAction({
  name: 'update_lipsync',
  displayName: 'Update Lipsync',
  description: 'Update a HeyGen lipsync title.',
  requireAuth: true,
  props: {
    lipsyncId: Property.ShortText({ displayName: 'Lipsync ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const { lipsyncId, title } = context.propsValue as { lipsyncId: string; title: string }
    return heygenRequest(context.auth, `/v3/lipsyncs/${encodeURIComponent(lipsyncId)}`, { method: 'PATCH', body: { title } })
  },
})

const deleteLipsync = createAction({
  name: 'delete_lipsync',
  displayName: 'Delete Lipsync',
  description: 'Delete a HeyGen lipsync job.',
  requireAuth: true,
  props: {
    lipsyncId: Property.ShortText({ displayName: 'Lipsync ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the lipsync ID.', required: true }),
  },
  async run(context) {
    const { lipsyncId, confirmation } = context.propsValue as { lipsyncId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${lipsyncId}`)
    return heygenRequest(context.auth, `/v3/lipsyncs/${encodeURIComponent(lipsyncId)}`, { method: 'DELETE' })
  },
})

const searchAssets = createAction({
  name: 'search_assets',
  displayName: 'Search Assets',
  description: 'Search HeyGen assets by query and type.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    type: Property.ShortText({ displayName: 'Type', required: true }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/assets/search', { query: cleanObject({ query: props.query, type: props.type, limit: props.limit, token: props.token }) })
  },
})

const uploadAsset = createAction({
  name: 'upload_asset',
  displayName: 'Upload Asset',
  description: 'Upload a HeyGen image, video, audio, or PDF asset up to the API multipart limit.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload an asset.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: typeof props.filename === 'string' ? props.filename : 'heygen-asset' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), typeof props.filename === 'string' && props.filename.trim() ? props.filename : resolved.filename)
    return heygenRequest(context.auth, '/v3/assets', { method: 'POST', body: form })
  },
})

const getAsset = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get a HeyGen asset by ID.',
  requireAuth: true,
  props: { assetId: Property.ShortText({ displayName: 'Asset ID', required: true }) },
  async run(context) {
    const { assetId } = context.propsValue as { assetId: string }
    return heygenRequest(context.auth, `/v3/assets/${encodeURIComponent(assetId)}`)
  },
})

const createDirectUpload = createAction({
  name: 'create_direct_upload',
  displayName: 'Create Direct Upload',
  description: 'Create a signed direct-upload slot for larger HeyGen asset uploads.',
  requireAuth: true,
  props: {
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: true }),
    sizeBytes: Property.Number({ displayName: 'Size Bytes', required: true }),
    checksumSha256: Property.ShortText({ displayName: 'Checksum SHA256', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/assets/direct-uploads', { method: 'POST', body: cleanObject({ filename: props.filename, content_type: props.contentType, size_bytes: props.sizeBytes, checksum_sha256: props.checksumSha256 }) })
  },
})

const completeAssetUpload = createAction({
  name: 'complete_asset_upload',
  displayName: 'Complete Asset Upload',
  description: 'Mark a direct HeyGen asset upload as complete.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    checksumSha256: Property.ShortText({ displayName: 'Checksum SHA256', required: false }),
  },
  async run(context) {
    const { assetId, checksumSha256 } = context.propsValue as { assetId: string; checksumSha256?: string }
    return heygenRequest(context.auth, `/v3/assets/${encodeURIComponent(assetId)}/complete`, { method: 'POST', body: cleanObject({ checksum_sha256: checksumSha256 }) })
  },
})

const deleteAsset = createAction({
  name: 'delete_asset',
  displayName: 'Delete Asset',
  description: 'Delete a HeyGen asset.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the asset ID.', required: true }),
  },
  async run(context) {
    const { assetId, confirmation } = context.propsValue as { assetId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${assetId}`)
    return heygenRequest(context.auth, `/v3/assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' })
  },
})

const listWebhookEventTypes = createAction({
  name: 'list_webhook_event_types',
  displayName: 'List Webhook Event Types',
  description: 'List HeyGen webhook event types for dynamic subscription setup.',
  requireAuth: true,
  props: {},
  async run(context) {
    return heygenRequest(context.auth, '/v3/webhooks/event-types')
  },
})

const listWebhookEndpoints = createAction({
  name: 'list_webhook_endpoints',
  displayName: 'List Webhook Endpoints',
  description: 'List registered HeyGen webhook endpoints.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/webhooks/endpoints', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const createWebhookEndpoint = createAction({
  name: 'create_webhook_endpoint',
  displayName: 'Create Webhook Endpoint',
  description: 'Register a HeyGen signed webhook endpoint. Store the returned secret securely; it is only returned on create/rotate.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    events: Property.LongText({ displayName: 'Events', description: 'Comma-separated or JSON array of event types. Leave empty for all events.', required: false }),
    entityId: Property.ShortText({ displayName: 'Entity ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/webhooks/endpoints', { method: 'POST', body: cleanObject({ url: props.url, events: stringList(props.events), entity_id: props.entityId }) })
  },
})

const updateWebhookEndpoint = createAction({
  name: 'update_webhook_endpoint',
  displayName: 'Update Webhook Endpoint',
  description: 'Update a registered HeyGen webhook endpoint URL or event subscriptions.',
  requireAuth: true,
  props: {
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: false }),
    events: Property.LongText({ displayName: 'Events', description: 'Comma-separated or JSON array of event types. Leave empty to leave unchanged.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked to update a webhook endpoint.')
    return heygenRequest(context.auth, `/v3/webhooks/endpoints/${encodeURIComponent(String(props.endpointId))}`, { method: 'PATCH', body: cleanObject({ url: props.url, events: stringList(props.events) }) })
  },
})

const rotateWebhookEndpointSecret = createAction({
  name: 'rotate_webhook_endpoint_secret',
  displayName: 'Rotate Webhook Endpoint Secret',
  description: 'Rotate the signing secret for a HeyGen webhook endpoint.',
  requireAuth: true,
  props: {
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    confirmRotate: Property.Checkbox({ displayName: 'Confirm Rotation', required: true, defaultValue: false }),
  },
  async run(context) {
    const { endpointId, confirmRotate } = context.propsValue as { endpointId: string; confirmRotate?: boolean }
    if (confirmRotate !== true) throw new Error('Confirm Rotation must be checked to rotate a webhook endpoint secret.')
    return heygenRequest(context.auth, `/v3/webhooks/endpoints/${encodeURIComponent(endpointId)}/rotate-secret`, { method: 'POST', body: {} })
  },
})

const deleteWebhookEndpoint = createAction({
  name: 'delete_webhook_endpoint',
  displayName: 'Delete Webhook Endpoint',
  description: 'Delete a registered HeyGen webhook endpoint.',
  requireAuth: true,
  props: {
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the endpoint ID.', required: true }),
  },
  async run(context) {
    const { endpointId, confirmation } = context.propsValue as { endpointId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${endpointId}`)
    return heygenRequest(context.auth, `/v3/webhooks/endpoints/${encodeURIComponent(endpointId)}`, { method: 'DELETE' })
  },
})

const listWebhookEvents = createAction({
  name: 'list_webhook_events',
  displayName: 'List Webhook Events',
  description: 'List delivered HeyGen webhook events for audit and polling workflows.',
  requireAuth: true,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', required: false }),
    entityId: Property.ShortText({ displayName: 'Entity ID', required: false }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/webhooks/events', { query: cleanObject({ event_type: props.eventType, entity_id: props.entityId, limit: props.limit, token: props.token }) })
  },
})

const createAiClipping = createAction({
  name: 'create_ai_clipping',
  displayName: 'Create AI Clipping',
  description: 'Create a HeyGen AI clipping job from a source video asset or URL.',
  requireAuth: true,
  props: {
    video: Property.Json({ displayName: 'Video', description: 'Source video URL or asset object accepted by HeyGen.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    inputLanguage: Property.ShortText({ displayName: 'Input Language', required: false }),
    outputSettings: Property.Json({ displayName: 'Output Settings', required: false }),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/ai-clipping', { method: 'POST', body: cleanObject({ video: props.video, title: props.title, input_language: props.inputLanguage, output_settings: props.outputSettings, callback_url: props.callbackUrl, callback_id: props.callbackId, ...jsonObject(props.additionalFields, 'Additional Fields') }) })
  },
})

const listAiClippingJobs = createAction({
  name: 'list_ai_clipping_jobs',
  displayName: 'List AI Clipping Jobs',
  description: 'List HeyGen AI clipping jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/ai-clipping', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getAiClippingJob = createAction({
  name: 'get_ai_clipping_job',
  displayName: 'Get AI Clipping Job',
  description: 'Get a HeyGen AI clipping job by ID.',
  requireAuth: true,
  props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) },
  async run(context) {
    const { jobId } = context.propsValue as { jobId: string }
    return heygenRequest(context.auth, `/v3/ai-clipping/${encodeURIComponent(jobId)}`)
  },
})

const deleteAiClippingJob = createAction({
  name: 'delete_ai_clipping_job',
  displayName: 'Delete AI Clipping Job',
  description: 'Delete a HeyGen AI clipping job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the job ID.', required: true }),
  },
  async run(context) {
    const { jobId, confirmation } = context.propsValue as { jobId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${jobId}`)
    return heygenRequest(context.auth, `/v3/ai-clipping/${encodeURIComponent(jobId)}`, { method: 'DELETE' })
  },
})

const createHyperframesRender = createAction({
  name: 'create_hyperframes_render',
  displayName: 'Create HyperFrames Render',
  description: 'Render a HeyGen HyperFrames composition from a project URL, asset ID, or uploaded ZIP file.',
  requireAuth: true,
  props: {
    ...assetUrlOrIdProps('Project ZIP', 'project'),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    fps: Property.Number({ displayName: 'FPS', required: false, defaultValue: 30 }),
    quality: Property.StaticDropdown({
      displayName: 'Quality',
      required: false,
      defaultValue: 'standard',
      options: { options: [{ label: 'Draft', value: 'draft' }, { label: 'Standard', value: 'standard' }, { label: 'High', value: 'high' }] },
    }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'mp4',
      options: { options: [{ label: 'MP4', value: 'mp4' }, { label: 'WebM', value: 'webm' }, { label: 'MOV', value: 'mov' }] },
    }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false, defaultValue: '1080p' }),
    aspectRatio: aspectRatioProp,
    composition: Property.ShortText({ displayName: 'Composition Path', required: false }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
    ...callbackProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/hyperframes/renders', {
      method: 'POST',
      body: cleanObject({
        project: await assetReference(props, 'project', 'project ZIP', 'heygen-hyperframes.zip', 'application/zip'),
        fps: props.fps,
        quality: props.quality,
        format: props.format,
        resolution: props.resolution,
        aspect_ratio: props.aspectRatio,
        composition: props.composition,
        variables: props.variables,
        title: props.title,
        callback_id: props.callbackId,
        callback_url: props.callbackUrl,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listHyperframesRenders = createAction({
  name: 'list_hyperframes_renders',
  displayName: 'List HyperFrames Renders',
  description: 'List HeyGen HyperFrames render jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/hyperframes/renders', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getHyperframesRender = createAction({
  name: 'get_hyperframes_render',
  displayName: 'Get HyperFrames Render',
  description: 'Get a HeyGen HyperFrames render by ID.',
  requireAuth: true,
  props: { renderId: Property.ShortText({ displayName: 'Render ID', required: true }) },
  async run(context) {
    const { renderId } = context.propsValue as { renderId: string }
    return heygenRequest(context.auth, `/v3/hyperframes/renders/${encodeURIComponent(renderId)}`)
  },
})

const deleteHyperframesRender = createAction({
  name: 'delete_hyperframes_render',
  displayName: 'Delete HyperFrames Render',
  description: 'Delete a HeyGen HyperFrames render.',
  requireAuth: true,
  props: {
    renderId: Property.ShortText({ displayName: 'Render ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the render ID.', required: true }),
  },
  async run(context) {
    const { renderId, confirmation } = context.propsValue as { renderId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${renderId}`)
    return heygenRequest(context.auth, `/v3/hyperframes/renders/${encodeURIComponent(renderId)}`, { method: 'DELETE' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a current HeyGen API endpoint under https://api.heygen.com.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /v3/videos, or a full https://api.heygen.com path.', required: true }),
    query: Property.Json({ displayName: 'Query', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    mutationConfirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'For POST/PATCH/PUT/DELETE, type RUN followed by the method and path, for example RUN POST /v3/videos.', required: false }),
  },
  async run(context) {
    const { method, path, query, body, mutationConfirmation } = context.propsValue as { method: HeyGenMethod; path: string; query?: JsonRecord; body?: JsonRecord; mutationConfirmation?: string }
    const cleanedPath = cleanPath(path)
    if (MUTATION_METHODS.has(method)) requireConfirmation(mutationConfirmation, `RUN ${method} ${cleanedPath}`)
    return heygenRequest(context.auth, cleanedPath, { method, query: jsonObject(query, 'Query'), body: method === 'GET' ? undefined : jsonObject(body, 'Body') })
  },
})

const getCurrentUser = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the current HeyGen user and workspace context for the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return heygenRequest(context.auth, '/v3/users/me')
  },
})

const createBackgroundRemoval = createAction({
  name: 'create_background_removal',
  displayName: 'Create Background Removal',
  description: 'Create a HeyGen background-removal job for a video URL, asset ID, or uploaded file.',
  requireAuth: true,
  props: {
    ...assetUrlOrIdProps('Video', 'video'),
    layers: Property.LongText({ displayName: 'Layers', description: 'Comma-separated or JSON array of layers such as foreground, mask, background. Leave empty for all layers.', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'Optional idempotency key. HeyGen returns the original job for duplicate request IDs.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/background-removals', {
      method: 'POST',
      body: cleanObject({
        video: await assetReference(props, 'video', 'video', 'heygen-background-video.mp4', 'video/mp4'),
        layers: stringList(props.layers),
        title: props.title,
        request_id: props.requestId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listBackgroundRemovals = createAction({
  name: 'list_background_removals',
  displayName: 'List Background Removals',
  description: 'List HeyGen background-removal jobs.',
  requireAuth: true,
  props: paginationProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return heygenRequest(context.auth, '/v3/background-removals', { query: cleanObject({ limit: props.limit, token: props.token }) })
  },
})

const getBackgroundRemoval = createAction({
  name: 'get_background_removal',
  displayName: 'Get Background Removal',
  description: 'Get a HeyGen background-removal job by ID.',
  requireAuth: true,
  props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) },
  async run(context) {
    const { jobId } = context.propsValue as { jobId: string }
    return heygenRequest(context.auth, `/v3/background-removals/${encodeURIComponent(jobId)}`)
  },
})

const deleteBackgroundRemoval = createAction({
  name: 'delete_background_removal',
  displayName: 'Delete Background Removal',
  description: 'Delete a HeyGen background-removal job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the job ID.', required: true }),
  },
  async run(context) {
    const { jobId, confirmation } = context.propsValue as { jobId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${jobId}`)
    return heygenRequest(context.auth, `/v3/background-removals/${encodeURIComponent(jobId)}`, { method: 'DELETE' })
  },
})

const createAvatarRealtimeSession = createAction({
  name: 'create_avatar_realtime_session',
  displayName: 'Create Avatar Realtime Session',
  description: 'Create a HeyGen Avatar Realtime session using TTS, audio, or streaming text mode.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'tts',
      options: { options: [{ label: 'Text To Speech', value: 'tts' }, { label: 'Audio', value: 'audio' }, { label: 'Text Stream', value: 'text_stream' }] },
    }),
    avatarId: Property.ShortText({ displayName: 'Avatar ID', required: true }),
    text: Property.LongText({ displayName: 'Text', description: 'Required for TTS and text_stream sessions.', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Required for TTS and text_stream sessions.', required: false }),
    ...assetUrlOrIdProps('Audio', 'audio'),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const type = String(props.type)
    const body: JsonRecord = {
      type,
      avatar_id: props.avatarId,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }
    if (type === 'audio') {
      body.audio = await assetReference(props, 'audio', 'audio', 'heygen-realtime-audio.mp3', 'audio/mpeg')
    } else {
      body.text = props.text
      body.voice_id = props.voiceId
    }
    return heygenRequest(context.auth, '/v3/avatar-realtime', { method: 'POST', body: cleanObject(body) })
  },
})

const getAvatarRealtimeSession = createAction({
  name: 'get_avatar_realtime_session',
  displayName: 'Get Avatar Realtime Session',
  description: 'Get a HeyGen Avatar Realtime session by stream ID.',
  requireAuth: true,
  props: { streamId: Property.ShortText({ displayName: 'Stream ID', required: true }) },
  async run(context) {
    const { streamId } = context.propsValue as { streamId: string }
    return heygenRequest(context.auth, `/v3/avatar-realtime/${encodeURIComponent(streamId)}`)
  },
})

const appendAvatarRealtimeText = createAction({
  name: 'append_avatar_realtime_text',
  displayName: 'Append Avatar Realtime Text',
  description: 'Append one text delta to a HeyGen Avatar Realtime text-stream session.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    delta: Property.LongText({ displayName: 'Delta', required: true }),
    final: Property.Checkbox({ displayName: 'Final Delta', required: false, defaultValue: false }),
  },
  async run(context) {
    const { streamId, delta, final } = context.propsValue as { streamId: string; delta: string; final?: boolean }
    return heygenRequest(context.auth, `/v3/avatar-realtime/${encodeURIComponent(streamId)}/text`, { method: 'POST', body: cleanObject({ delta, final }) })
  },
})

const cancelAvatarRealtimeSession = createAction({
  name: 'cancel_avatar_realtime_session',
  displayName: 'Cancel Avatar Realtime Session',
  description: 'Cancel a HeyGen Avatar Realtime session.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { streamId, confirmCancel } = context.propsValue as { streamId: string; confirmCancel?: boolean }
    if (confirmCancel !== true) throw new Error('Confirm Cancel must be checked to cancel an Avatar Realtime session.')
    return heygenRequest(context.auth, `/v3/avatar-realtime/${encodeURIComponent(streamId)}/cancel`, { method: 'POST', body: {} })
  },
})

function nestedStatus(value: unknown): string {
  if (!isRecord(value)) return ''
  const direct = value.status ?? value.state ?? value.phase
  if (typeof direct === 'string' || typeof direct === 'number') return String(direct)
  for (const key of ['data', 'video', 'job', 'render', 'session', 'translation', 'lipsync', 'result']) {
    const nested = value[key]
    if (isRecord(nested)) {
      const status = nestedStatus(nested)
      if (status) return status
    }
  }
  return ''
}

function matchesStatus(status: string, expected: 'completed' | 'failed'): boolean {
  const clean = status.toLowerCase()
  if (expected === 'completed') return ['completed', 'complete', 'success', 'succeeded', 'done', 'ready'].includes(clean)
  return ['failed', 'fail', 'error', 'errored', 'cancelled', 'canceled'].includes(clean)
}

function statusTrigger(
  name: string,
  displayName: string,
  description: string,
  idProp: string,
  idDisplayName: string,
  pathForId: (id: string) => string,
  filter?: 'completed' | 'failed',
) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [idProp]: Property.ShortText({ displayName: idDisplayName, required: true }),
    },
    sampleData: {
      id: 'resource_123',
      status: filter === 'failed' ? 'failed' : 'completed',
    },
    async onEnable(context) {
      const props = context.propsValue as Record<string, string>
      const id = props[idProp]
      const result = await heygenRequest<Record<string, unknown>>(context.auth, pathForId(id))
      await context.store.put(`${name}:${id}:status`, nestedStatus(result))
    },
    async onDisable(context) {
      const props = context.propsValue as Record<string, string>
      await context.store.delete(`${name}:${props[idProp]}:status`)
    },
    async run(context) {
      const props = context.propsValue as Record<string, string>
      const id = props[idProp]
      const result = await heygenRequest<Record<string, unknown>>(context.auth, pathForId(id))
      const status = nestedStatus(result)
      const key = `${name}:${id}:status`
      const previous = (await context.store.get(key)) as string | null
      await context.store.put(key, status)
      if (!previous || previous === status) return []
      if (filter && !matchesStatus(status, filter)) return []
      return [result]
    },
  })
}

const videoStatusChanged = statusTrigger('video_status_changed', 'Video Status Changed', 'Triggers when a specific HeyGen video status changes.', 'videoId', 'Video ID', id => `/v3/videos/${encodeURIComponent(id)}`)
const videoCompleted = statusTrigger('video_completed', 'Video Completed', 'Triggers when a specific HeyGen video reaches a completed status.', 'videoId', 'Video ID', id => `/v3/videos/${encodeURIComponent(id)}`, 'completed')
const videoFailed = statusTrigger('video_failed', 'Video Failed', 'Triggers when a specific HeyGen video reaches a failed status.', 'videoId', 'Video ID', id => `/v3/videos/${encodeURIComponent(id)}`, 'failed')
const legacyVideoGenerationCompleted = statusTrigger('video_generation_completed', 'New Avatar Video Event (Success)', 'Compatibility polling trigger for the previous HeyGen video-generation success trigger name.', 'videoId', 'Video ID', id => `/v3/videos/${encodeURIComponent(id)}`, 'completed')
const legacyVideoGenerationFailed = statusTrigger('video_generation_failed', 'New Avatar Video Event (Failed)', 'Compatibility polling trigger for the previous HeyGen video-generation failure trigger name.', 'videoId', 'Video ID', id => `/v3/videos/${encodeURIComponent(id)}`, 'failed')
const translationCompleted = statusTrigger('video_translation_completed', 'Video Translation Completed', 'Triggers when a HeyGen video translation completes.', 'translationId', 'Translation ID', id => `/v3/video-translations/${encodeURIComponent(id)}`, 'completed')
const translationFailed = statusTrigger('video_translation_failed', 'Video Translation Failed', 'Triggers when a HeyGen video translation fails.', 'translationId', 'Translation ID', id => `/v3/video-translations/${encodeURIComponent(id)}`, 'failed')
const lipsyncCompleted = statusTrigger('lipsync_completed', 'Lipsync Completed', 'Triggers when a HeyGen lipsync job completes.', 'lipsyncId', 'Lipsync ID', id => `/v3/lipsyncs/${encodeURIComponent(id)}`, 'completed')
const lipsyncFailed = statusTrigger('lipsync_failed', 'Lipsync Failed', 'Triggers when a HeyGen lipsync job fails.', 'lipsyncId', 'Lipsync ID', id => `/v3/lipsyncs/${encodeURIComponent(id)}`, 'failed')
const videoAgentSessionChanged = statusTrigger('video_agent_session_status_changed', 'Video Agent Session Status Changed', 'Triggers when a HeyGen Video Agent session status changes.', 'sessionId', 'Session ID', id => `/v3/video-agents/${encodeURIComponent(id)}`)
const aiClippingCompleted = statusTrigger('ai_clipping_completed', 'AI Clipping Completed', 'Triggers when a HeyGen AI clipping job completes.', 'jobId', 'Job ID', id => `/v3/ai-clipping/${encodeURIComponent(id)}`, 'completed')
const aiClippingFailed = statusTrigger('ai_clipping_failed', 'AI Clipping Failed', 'Triggers when a HeyGen AI clipping job fails.', 'jobId', 'Job ID', id => `/v3/ai-clipping/${encodeURIComponent(id)}`, 'failed')
const hyperframesRenderCompleted = statusTrigger('hyperframes_render_completed', 'HyperFrames Render Completed', 'Triggers when a HeyGen HyperFrames render completes.', 'renderId', 'Render ID', id => `/v3/hyperframes/renders/${encodeURIComponent(id)}`, 'completed')
const hyperframesRenderFailed = statusTrigger('hyperframes_render_failed', 'HyperFrames Render Failed', 'Triggers when a HeyGen HyperFrames render fails.', 'renderId', 'Render ID', id => `/v3/hyperframes/renders/${encodeURIComponent(id)}`, 'failed')
const backgroundRemovalCompleted = statusTrigger('background_removal_completed', 'Background Removal Completed', 'Triggers when a HeyGen background-removal job completes.', 'jobId', 'Job ID', id => `/v3/background-removals/${encodeURIComponent(id)}`, 'completed')
const backgroundRemovalFailed = statusTrigger('background_removal_failed', 'Background Removal Failed', 'Triggers when a HeyGen background-removal job fails.', 'jobId', 'Job ID', id => `/v3/background-removals/${encodeURIComponent(id)}`, 'failed')
const avatarRealtimeStatusChanged = statusTrigger('avatar_realtime_status_changed', 'Avatar Realtime Status Changed', 'Triggers when a HeyGen Avatar Realtime session status changes.', 'streamId', 'Stream ID', id => `/v3/avatar-realtime/${encodeURIComponent(id)}`)

export const heygen = createPiece({
  displayName: 'HeyGen',
  description: 'Generate and manage AI avatar videos, agents, translations, voices, assets, and content workflows with HeyGen.',
  logoUrl: 'https://weavz.io/integrations/heygen.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'HeyGen API key. The official API also supports OAuth bearer tokens, but API key auth preserves existing Weavz connections and covers the v3 server API.',
    required: true,
  }),
  actions: [
    getCurrentUser,
    createVideoFromAvatar,
    createVideoFromImage,
    createCinematicAvatarVideo,
    legacyCreateVideoFromTemplate,
    listVideos,
    getVideo,
    legacyRetrieveVideoStatus,
    legacyRetrieveSharableVideoUrl,
    deleteVideo,
    listVideoAgentStyles,
    createVideoAgentSession,
    listVideoAgentSessions,
    getVideoAgentSession,
    sendVideoAgentMessage,
    stopVideoAgentSession,
    listVideoAgentSessionVideos,
    listBrandKits,
    listBrandGlossaries,
    listAvatarGroups,
    getAvatarGroup,
    createAvatar,
    deleteAvatarGroup,
    requestAvatarConsent,
    listAvatarLooks,
    getAvatarLook,
    updateAvatarLook,
    deleteAvatarLook,
    listVoices,
    getVoice,
    designVoice,
    createSpeech,
    cloneVoice,
    deleteVoice,
    listAudioSounds,
    createVideoTranslation,
    legacyTranslateVideo,
    listVideoTranslations,
    getVideoTranslation,
    legacyRetrieveTranslatedVideoStatus,
    updateVideoTranslation,
    deleteVideoTranslation,
    listTranslationLanguages,
    createProofread,
    getProofread,
    downloadProofreadSrt,
    uploadProofreadSrt,
    generateVideoFromProofread,
    createLipsync,
    listLipsyncs,
    getLipsync,
    updateLipsync,
    deleteLipsync,
    searchAssets,
    uploadAsset,
    getAsset,
    createDirectUpload,
    completeAssetUpload,
    deleteAsset,
    listWebhookEventTypes,
    listWebhookEndpoints,
    createWebhookEndpoint,
    updateWebhookEndpoint,
    rotateWebhookEndpointSecret,
    deleteWebhookEndpoint,
    listWebhookEvents,
    createAiClipping,
    listAiClippingJobs,
    getAiClippingJob,
    deleteAiClippingJob,
    createBackgroundRemoval,
    listBackgroundRemovals,
    getBackgroundRemoval,
    deleteBackgroundRemoval,
    createHyperframesRender,
    listHyperframesRenders,
    getHyperframesRender,
    deleteHyperframesRender,
    createAvatarRealtimeSession,
    getAvatarRealtimeSession,
    appendAvatarRealtimeText,
    cancelAvatarRealtimeSession,
    customApiCall,
  ],
  triggers: [
    videoStatusChanged,
    videoCompleted,
    videoFailed,
    legacyVideoGenerationCompleted,
    legacyVideoGenerationFailed,
    translationCompleted,
    translationFailed,
    lipsyncCompleted,
    lipsyncFailed,
    videoAgentSessionChanged,
    aiClippingCompleted,
    aiClippingFailed,
    hyperframesRenderCompleted,
    hyperframesRenderFailed,
    backgroundRemovalCompleted,
    backgroundRemovalFailed,
    avatarRealtimeStatusChanged,
  ],
})
