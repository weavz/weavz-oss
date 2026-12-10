import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.d-id.com'

type JsonRecord = Record<string, unknown>

type DIdAuth = {
  apiKey?: unknown
  username?: unknown
  password?: unknown
}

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

function basicEncode(value: string): string {
  if (typeof btoa !== 'function') throw new Error('Basic auth encoder is unavailable in this runtime.')
  return btoa(value)
}

function didAuthorization(auth: unknown): string {
  const props = customAuthPropsWithLegacySecret<DIdAuth>(
    auth,
    secret => ({ apiKey: secret }),
    'D-ID authentication',
  )
  const apiKey = typeof props.apiKey === 'string' ? props.apiKey.trim() : ''
  if (apiKey) {
    if (/^(basic|bearer)\s+/i.test(apiKey)) return apiKey
    if (apiKey.includes(':')) return `Basic ${basicEncode(apiKey)}`
    return `Basic ${apiKey}`
  }

  const username = typeof props.username === 'string' ? props.username.trim() : ''
  const password = typeof props.password === 'string' ? props.password : ''
  if (username && password) return `Basic ${basicEncode(`${username}:${password}`)}`
  throw new Error('D-ID API key or username/password is required.')
}

async function didRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord | FormData; query?: JsonRecord } = {},
): Promise<T> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    redirect: 'manual',
    headers: {
      Authorization: didAuthorization(auth),
      Accept: 'application/json',
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`D-ID request redirected (${response.status}).`)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`D-ID API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const didAuth = PieceAuth.CustomAuth({
  description: 'Use a D-ID API key/basic token or username/password pair from the D-ID API key page.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key or Basic Token',
      description: 'D-ID API key, a username:password pair, or a prebuilt Authorization value beginning with Basic or Bearer.',
      required: false,
    }),
    username: Property.ShortText({ displayName: 'Username', description: 'Optional Basic auth username if API Key is not used.', required: false }),
    password: PieceAuth.SecretText({ displayName: 'Password', description: 'Optional Basic auth password if API Key is not used.', required: false }),
  },
})

const scriptProp = Property.Json({
  displayName: 'Script',
  description: 'D-ID script object, for example {"type":"text","input":"Hello","provider":{"type":"microsoft","voice_id":"en-US-JennyNeural"}}.',
  required: true,
})

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra D-ID request fields from the current API schema.',
  required: false,
})

const getCredits = createAction({
  name: 'get_credits',
  displayName: 'Get Credits',
  description: 'Get D-ID credit balances and expiration data.',
  requireAuth: true,
  props: {},
  async run(context) {
    return didRequest(context.auth, '/credits')
  },
})

const createTalk = createAction({
  name: 'create_talk',
  displayName: 'Create Talk',
  description: 'Create a D-ID talk from a source image URL and script.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source Image URL', required: true }),
    script: scriptProp,
    config: Property.Json({ displayName: 'Config', required: false }),
    userData: Property.Json({ displayName: 'User Data', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', description: 'Optional unsigned D-ID callback URL. Polling triggers re-fetch the resource.', required: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', description: 'Optional presigned URL for D-ID to upload the result.', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return didRequest(context.auth, '/talks', {
      method: 'POST',
      body: cleanObject({
        source_url: props.sourceUrl,
        script: jsonObject(props.script, 'Script'),
        config: Object.keys(jsonObject(props.config, 'Config')).length ? jsonObject(props.config, 'Config') : undefined,
        user_data: Object.keys(jsonObject(props.userData, 'User Data')).length ? jsonObject(props.userData, 'User Data') : undefined,
        name: props.name,
        webhook: props.webhook,
        result_url: props.resultUrl,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const listTalks = createAction({
  name: 'list_talks',
  displayName: 'List Talks',
  description: 'List D-ID talks with cursor pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { limit, token } = context.propsValue as { limit?: number; token?: string }
    return didRequest(context.auth, '/talks', { query: { limit, token } })
  },
})

const getTalk = createAction({
  name: 'get_talk',
  displayName: 'Get Talk',
  description: 'Get a D-ID talk by ID.',
  requireAuth: true,
  props: {
    talkId: Property.ShortText({ displayName: 'Talk ID', required: true }),
  },
  async run(context) {
    const { talkId } = context.propsValue as { talkId: string }
    return didRequest(context.auth, `/talks/${encodeURIComponent(talkId)}`)
  },
})

const deleteTalk = createAction({
  name: 'delete_talk',
  displayName: 'Delete Talk',
  description: 'Delete a D-ID talk.',
  requireAuth: true,
  props: {
    talkId: Property.ShortText({ displayName: 'Talk ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the talk ID.', required: true }),
  },
  async run(context) {
    const { talkId, confirmation } = context.propsValue as { talkId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${talkId}`)
    return didRequest(context.auth, `/talks/${encodeURIComponent(talkId)}`, { method: 'DELETE' })
  },
})

const createClip = createAction({
  name: 'create_clip',
  displayName: 'Create Clip',
  description: 'Create a D-ID clip from a presenter, driver, and script.',
  requireAuth: true,
  props: {
    presenterId: Property.ShortText({ displayName: 'Presenter ID', required: true }),
    driverId: Property.ShortText({ displayName: 'Driver ID', required: false }),
    script: scriptProp,
    config: Property.Json({ displayName: 'Config', required: false }),
    presenterConfig: Property.Json({ displayName: 'Presenter Config', required: false }),
    background: Property.Json({ displayName: 'Background', required: false }),
    userData: Property.Json({ displayName: 'User Data', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return didRequest(context.auth, '/clips', {
      method: 'POST',
      body: cleanObject({
        presenter_id: props.presenterId,
        driver_id: props.driverId,
        script: jsonObject(props.script, 'Script'),
        config: Object.keys(jsonObject(props.config, 'Config')).length ? jsonObject(props.config, 'Config') : undefined,
        presenter_config: Object.keys(jsonObject(props.presenterConfig, 'Presenter Config')).length ? jsonObject(props.presenterConfig, 'Presenter Config') : undefined,
        background: Object.keys(jsonObject(props.background, 'Background')).length ? jsonObject(props.background, 'Background') : undefined,
        user_data: Object.keys(jsonObject(props.userData, 'User Data')).length ? jsonObject(props.userData, 'User Data') : undefined,
        name: props.name,
        webhook: props.webhook,
        result_url: props.resultUrl,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const listClips = createAction({
  name: 'list_clips',
  displayName: 'List Clips',
  description: 'List D-ID clips with cursor pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { limit, token } = context.propsValue as { limit?: number; token?: string }
    return didRequest(context.auth, '/clips', { query: { limit, token } })
  },
})

const getClip = createAction({
  name: 'get_clip',
  displayName: 'Get Clip',
  description: 'Get a D-ID clip by ID.',
  requireAuth: true,
  props: {
    clipId: Property.ShortText({ displayName: 'Clip ID', required: true }),
  },
  async run(context) {
    const { clipId } = context.propsValue as { clipId: string }
    return didRequest(context.auth, `/clips/${encodeURIComponent(clipId)}`)
  },
})

const deleteClip = createAction({
  name: 'delete_clip',
  displayName: 'Delete Clip',
  description: 'Delete a D-ID clip.',
  requireAuth: true,
  props: {
    clipId: Property.ShortText({ displayName: 'Clip ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the clip ID.', required: true }),
  },
  async run(context) {
    const { clipId, confirmation } = context.propsValue as { clipId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${clipId}`)
    return didRequest(context.auth, `/clips/${encodeURIComponent(clipId)}`, { method: 'DELETE' })
  },
})

const listPresenters = createAction({
  name: 'list_presenters',
  displayName: 'List Presenters',
  description: 'List D-ID V3 Pro Avatar presenters for clip creation.',
  requireAuth: true,
  props: {},
  async run(context) {
    return didRequest(context.auth, '/clips/presenters')
  },
})

const getPresenter = createAction({
  name: 'get_presenter',
  displayName: 'Get Presenter',
  description: 'Get a D-ID presenter by ID.',
  requireAuth: true,
  props: {
    presenterId: Property.ShortText({ displayName: 'Presenter ID', required: true }),
  },
  async run(context) {
    const { presenterId } = context.propsValue as { presenterId: string }
    return didRequest(context.auth, `/clips/presenters/${encodeURIComponent(presenterId)}`)
  },
})

const createExpressiveVideo = createAction({
  name: 'create_expressive_video',
  displayName: 'Create Expressive Video',
  description: 'Create a D-ID V4 expressive video.',
  requireAuth: true,
  props: {
    avatarId: Property.ShortText({ displayName: 'Avatar ID', required: true }),
    script: scriptProp,
    sentimentId: Property.ShortText({ displayName: 'Sentiment ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    config: Property.Json({ displayName: 'Config', required: false }),
    background: Property.Json({ displayName: 'Background', required: false }),
    userData: Property.Json({ displayName: 'User Data', required: false }),
    persist: Property.Checkbox({ displayName: 'Persist', required: false, defaultValue: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: false }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return didRequest(context.auth, '/expressives', {
      method: 'POST',
      body: cleanObject({
        avatar_id: props.avatarId,
        script: jsonObject(props.script, 'Script'),
        sentiment_id: props.sentimentId,
        name: props.name,
        config: Object.keys(jsonObject(props.config, 'Config')).length ? jsonObject(props.config, 'Config') : undefined,
        background: Object.keys(jsonObject(props.background, 'Background')).length ? jsonObject(props.background, 'Background') : undefined,
        user_data: Object.keys(jsonObject(props.userData, 'User Data')).length ? jsonObject(props.userData, 'User Data') : undefined,
        persist: props.persist,
        result_url: props.resultUrl,
        webhook: props.webhook,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const listExpressiveVideos = createAction({
  name: 'list_expressive_videos',
  displayName: 'List Expressive Videos',
  description: 'List D-ID V4 expressive videos.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { limit, token } = context.propsValue as { limit?: number; token?: string }
    return didRequest(context.auth, '/expressives', { query: { limit, token } })
  },
})

const getExpressiveVideo = createAction({
  name: 'get_expressive_video',
  displayName: 'Get Expressive Video',
  description: 'Get a D-ID V4 expressive video by ID.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return didRequest(context.auth, `/expressives/${encodeURIComponent(videoId)}`)
  },
})

const deleteExpressiveVideo = createAction({
  name: 'delete_expressive_video',
  displayName: 'Delete Expressive Video',
  description: 'Delete a D-ID V4 expressive video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  async run(context) {
    const { videoId, confirmation } = context.propsValue as { videoId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${videoId}`)
    return didRequest(context.auth, `/expressives/${encodeURIComponent(videoId)}`, { method: 'DELETE' })
  },
})

const listExpressiveAvatars = createAction({
  name: 'list_expressive_avatars',
  displayName: 'List Expressive Avatars',
  description: 'List D-ID V4 expressive avatars.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 200 }),
    token: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const { limit, token } = context.propsValue as { limit?: number; token?: string }
    return didRequest(context.auth, '/expressives/avatars', { query: { limit, token } })
  },
})

async function uploadMultipart(
  auth: unknown,
  path: string,
  fieldName: string,
  file: unknown,
  props: { filename?: string; sourceUrl?: string; resultUrl?: string; persist?: boolean; detectFaces?: boolean; metadata?: unknown },
): Promise<unknown> {
  const form = new FormData()
  if (file !== undefined && file !== null && file !== '') {
    const resolved = await resolveFileInput(file, { defaultFilename: props.filename || `${fieldName}-upload` })
    form.append(fieldName, new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename || resolved.filename)
  }
  if (props.sourceUrl) form.append('source_url', props.sourceUrl)
  if (props.resultUrl) form.append('result_url', props.resultUrl)
  if (props.persist !== undefined) form.append('persist', String(props.persist))
  if (props.detectFaces !== undefined) form.append('detect_faces', String(props.detectFaces))
  const metadata = jsonObject(props.metadata, 'Metadata')
  if (Object.keys(metadata).length > 0) form.append('metadata', JSON.stringify(metadata))
  return didRequest(auth, path, { method: 'POST', body: form })
}

const uploadImage = createAction({
  name: 'upload_image',
  displayName: 'Upload Image',
  description: 'Upload an image to D-ID temporary storage for talks or animations.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image File', required: false }),
    sourceUrl: Property.ShortText({ displayName: 'Source URL', description: 'Alternative source_url when not uploading file bytes.', required: false }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    detectFaces: Property.Checkbox({ displayName: 'Detect Faces', required: false, defaultValue: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload an image.')
    if (!props.image && !props.sourceUrl) throw new Error('Provide Image File or Source URL.')
    return uploadMultipart(context.auth, '/images', 'image', props.image, props)
  },
})

const uploadAudio = createAction({
  name: 'upload_audio',
  displayName: 'Upload Audio',
  description: 'Upload audio or video to D-ID temporary storage for animations.',
  requireAuth: true,
  props: {
    audio: Property.File({ displayName: 'Audio or Video File', required: false }),
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: false }),
    persist: Property.Checkbox({ displayName: 'Persist', required: false, defaultValue: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload audio.')
    if (!props.audio && !props.sourceUrl) throw new Error('Provide Audio or Video File or Source URL.')
    return uploadMultipart(context.auth, '/audios', 'audio', props.audio, props)
  },
})

const deleteImage = createAction({
  name: 'delete_image',
  displayName: 'Delete Image',
  description: 'Delete an uploaded temporary D-ID image.',
  requireAuth: true,
  props: {
    imageId: Property.ShortText({ displayName: 'Image ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the image ID.', required: true }),
  },
  async run(context) {
    const { imageId, confirmation } = context.propsValue as { imageId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${imageId}`)
    return didRequest(context.auth, `/images/${encodeURIComponent(imageId)}`, { method: 'DELETE' })
  },
})

const deleteAudio = createAction({
  name: 'delete_audio',
  displayName: 'Delete Audio',
  description: 'Delete an uploaded temporary D-ID audio file.',
  requireAuth: true,
  props: {
    audioId: Property.ShortText({ displayName: 'Audio ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the audio ID.', required: true }),
  },
  async run(context) {
    const { audioId, confirmation } = context.propsValue as { audioId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${audioId}`)
    return didRequest(context.auth, `/audios/${encodeURIComponent(audioId)}`, { method: 'DELETE' })
  },
})

const getVoices = createAction({
  name: 'get_voices',
  displayName: 'Get Voices',
  description: 'List D-ID text-to-speech voices.',
  requireAuth: true,
  props: {
    provider: Property.ShortText({ displayName: 'Provider', description: 'Optional provider filter such as microsoft or elevenlabs.', required: false }),
    id: Property.ShortText({ displayName: 'Voice ID', required: false }),
  },
  async run(context) {
    const { provider, id } = context.propsValue as { provider?: string; id?: string }
    return didRequest(context.auth, '/tts/voices', { query: { provider, id } })
  },
})

const cloneVoice = createAction({
  name: 'clone_voice',
  displayName: 'Clone Voice',
  description: 'Clone a voice from uploaded audio or video using D-ID voice cloning.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Audio or Video File', required: true }),
    name: Property.ShortText({ displayName: 'Voice Name', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked to clone a voice.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename || 'voice-sample' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename || resolved.filename)
    form.append('name', props.name)
    return didRequest(context.auth, '/tts/voices', { method: 'POST', body: form })
  },
})

const deleteVoice = createAction({
  name: 'delete_voice',
  displayName: 'Delete Voice',
  description: 'Delete a cloned D-ID voice.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the voice ID.', required: true }),
  },
  async run(context) {
    const { voiceId, confirmation } = context.propsValue as { voiceId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${voiceId}`)
    return didRequest(context.auth, `/tts/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom D-ID API call. Non-GET calls require confirmation.',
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
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://api.d-id.com, for example /talks/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return didRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? '').toLowerCase() : ''
}

function statusTrigger(
  name: string,
  displayName: string,
  resourceName: string,
  idProp: string,
  pathForId: (id: string) => string,
  targetStatuses: string[],
) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a D-ID ${resourceName} reaches ${targetStatuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [idProp]: Property.ShortText({ displayName: `${resourceName} ID`, required: true }),
    },
    sampleData: {
      id: `${resourceName.toLowerCase()}-id`,
      status: targetStatuses[0],
      result_url: 'https://example.com/result.mp4',
    },
    async onEnable(context) {
      const id = String((context.propsValue as any)[idProp])
      const item = await didRequest<JsonRecord>(context.auth, pathForId(id))
      await context.store.put(`${name}:${id}`, statusOf(item))
    },
    async onDisable(context) {
      const id = String((context.propsValue as any)[idProp])
      await context.store.delete(`${name}:${id}`)
    },
    async run(context) {
      const id = String((context.propsValue as any)[idProp])
      const item = await didRequest<JsonRecord>(context.auth, pathForId(id))
      const status = statusOf(item)
      const previous = await context.store.get(`${name}:${id}`) as string | null
      await context.store.put(`${name}:${id}`, status)
      return targetStatuses.includes(status) && previous !== status ? [item] : []
    },
  })
}

const statusChangedTrigger = (name: string, displayName: string, resourceName: string, idProp: string, pathForId: (id: string) => string) => createTrigger({
  name,
  displayName,
  description: `Triggers when a D-ID ${resourceName} status changes.`,
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    [idProp]: Property.ShortText({ displayName: `${resourceName} ID`, required: true }),
  },
  sampleData: {
    id: `${resourceName.toLowerCase()}-id`,
    status: 'started',
  },
  async onEnable(context) {
    const id = String((context.propsValue as any)[idProp])
    const item = await didRequest<JsonRecord>(context.auth, pathForId(id))
    await context.store.put(`${name}:${id}`, statusOf(item))
  },
  async onDisable(context) {
    const id = String((context.propsValue as any)[idProp])
    await context.store.delete(`${name}:${id}`)
  },
  async run(context) {
    const id = String((context.propsValue as any)[idProp])
    const item = await didRequest<JsonRecord>(context.auth, pathForId(id))
    const status = statusOf(item)
    const previous = await context.store.get(`${name}:${id}`) as string | null
    await context.store.put(`${name}:${id}`, status)
    return previous && previous !== status ? [item] : []
  },
})

export const dId = createPiece({
  displayName: 'D-ID',
  description: 'Create talking avatars, clips, expressive videos, uploads, voices, and avatar workflows with D-ID.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/d-id.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: didAuth,
  actions: [
    getCredits,
    createTalk,
    listTalks,
    getTalk,
    deleteTalk,
    createClip,
    listClips,
    getClip,
    deleteClip,
    listPresenters,
    getPresenter,
    createExpressiveVideo,
    listExpressiveVideos,
    getExpressiveVideo,
    deleteExpressiveVideo,
    listExpressiveAvatars,
    uploadImage,
    uploadAudio,
    deleteImage,
    deleteAudio,
    getVoices,
    cloneVoice,
    deleteVoice,
    customApiCall,
  ],
  triggers: [
    statusTrigger('talk_completed', 'Talk Completed', 'Talk', 'talkId', id => `/talks/${encodeURIComponent(id)}`, ['done']),
    statusTrigger('clip_completed', 'Clip Completed', 'Clip', 'clipId', id => `/clips/${encodeURIComponent(id)}`, ['done']),
    statusTrigger('expressive_video_completed', 'Expressive Video Completed', 'Expressive Video', 'videoId', id => `/expressives/${encodeURIComponent(id)}`, ['done']),
    statusChangedTrigger('talk_status_changed', 'Talk Status Changed', 'Talk', 'talkId', id => `/talks/${encodeURIComponent(id)}`),
    statusChangedTrigger('clip_status_changed', 'Clip Status Changed', 'Clip', 'clipId', id => `/clips/${encodeURIComponent(id)}`),
    statusChangedTrigger('expressive_video_status_changed', 'Expressive Video Status Changed', 'Expressive Video', 'videoId', id => `/expressives/${encodeURIComponent(id)}`),
  ],
})
