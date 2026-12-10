import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.mux.com'
const STREAM_BASE_URL = 'https://stream.mux.com'
const IMAGE_BASE_URL = 'https://image.mux.com'
const CUSTOM_PREFIXES = [
  '/video/v1/assets',
  '/video/v1/uploads',
  '/video/v1/live-streams',
  '/video/v1/playback-restrictions',
  '/video/v1/signing-keys',
  '/video/v1/delivery-usage',
  '/data/v1',
  '/system/v1',
  '/robots/v0',
]

type MuxAuth = {
  tokenId: string
  tokenSecret: string
  signingKeyId?: string
  signingPrivateKey?: string
}
type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    body[key] = value
  }
  return body
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isObject(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim()).filter(Boolean)
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function mergeBody(base: JsonObject, payload: unknown, label = 'Additional Fields'): JsonObject {
  return cleanObject({ ...base, ...jsonObject(payload, label) })
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(cleanObject(queryParams ?? {}))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function normalizePath(path: string): string {
  const text = path.trim()
  if (!text) throw new Error('Mux API path is required.')
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) throw new Error('Mux API path must be relative.')
  const normalized = text.startsWith('/') ? text : `/${text}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('Mux API path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const error = payload.error
    if (isObject(error) && Array.isArray(error.messages)) return error.messages.map(String).join('; ')
    if (isObject(error) && typeof error.message === 'string') return error.message
    if (typeof payload.message === 'string') return payload.message
    if (typeof payload.body === 'string') return payload.body
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

function muxAuth(auth: unknown): MuxAuth {
  const value = isObject(auth) && isObject(auth.props) ? auth.props : auth
  if (!isObject(value)) throw new Error('Mux authentication is required.')
  const tokenId = String(value.tokenId ?? '').trim()
  const tokenSecret = String(value.tokenSecret ?? '').trim()
  if (!tokenId || !tokenSecret) throw new Error('Mux token ID and token secret are required.')
  return {
    tokenId,
    tokenSecret,
    signingKeyId: typeof value.signingKeyId === 'string' ? value.signingKeyId.trim() : undefined,
    signingPrivateKey: typeof value.signingPrivateKey === 'string' ? value.signingPrivateKey.trim() : undefined,
  }
}

async function muxRequest(auth: unknown, path: string, method = 'GET', body?: unknown, queryParams?: JsonObject) {
  const credentials = muxAuth(auth)
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, queryParams)}`)
  if (url.origin !== BASE_URL) throw new Error('Mux API path escaped the configured host.')
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${credentials.tokenId}:${credentials.tokenSecret}`)}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Mux API error (${response.status}): ${errorText(payload)}`)
  return payload
}

function playbackPolicyOptions() {
  return {
    options: [
      { label: 'Public', value: 'public' },
      { label: 'Signed', value: 'signed' },
    ],
  }
}

function base64Url(input: string | Uint8Array): string {
  let binary = ''
  if (typeof input === 'string') {
    binary = input
  } else {
    for (const byte of input) binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function pemToBytes(pem: string): Uint8Array {
  const base64 = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function createMuxJwt(auth: unknown, playbackId: string, tokenType: string, expiresInSeconds: number, extraClaims?: JsonObject): Promise<string> {
  const credentials = muxAuth(auth)
  if (!credentials.signingKeyId || !credentials.signingPrivateKey) throw new Error('Mux signing key ID and private key are required for signed playback URLs.')
  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: credentials.signingKeyId }))
  const payload = base64Url(JSON.stringify(cleanObject({
    sub: playbackId,
    aud: tokenType,
    exp: now + Math.max(60, expiresInSeconds || 3600),
    ...extraClaims,
  })))
  const signingInput = `${header}.${payload}`
  const privateKeyBytes = pemToBytes(credentials.signingPrivateKey)
  const privateKeyData = privateKeyBytes.buffer.slice(
    privateKeyBytes.byteOffset,
    privateKeyBytes.byteOffset + privateKeyBytes.byteLength,
  ) as ArrayBuffer
  const key = await crypto.subtle.importKey(
    'pkcs8',
    privateKeyData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)))
  return `${signingInput}.${base64Url(signature)}`
}

const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const bodyProp = Property.Json({ displayName: 'Additional Fields', required: false })
const limitProp = Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 })
const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const assetIdProp = Property.ShortText({ displayName: 'Asset ID', required: true })
const playbackIdProp = Property.ShortText({ displayName: 'Playback ID', required: true })
const uploadIdProp = Property.ShortText({ displayName: 'Upload ID', required: true })
const liveStreamIdProp = Property.ShortText({ displayName: 'Live Stream ID', required: true })
const trackIdProp = Property.ShortText({ displayName: 'Track ID', required: true })
const staticRenditionIdProp = Property.ShortText({ displayName: 'Static Rendition ID', required: true })
const simulcastTargetIdProp = Property.ShortText({ displayName: 'Simulcast Target ID', required: true })
const restrictionIdProp = Property.ShortText({ displayName: 'Playback Restriction ID', required: true })
const signingKeyIdProp = Property.ShortText({ displayName: 'Signing Key ID', required: true })

function listQuery(props: JsonObject): JsonObject {
  return cleanObject({ limit: props.limit ?? 25, page: props.page ?? 1, ...jsonObject(props.query, 'Query Parameters JSON') })
}

function dataQuery(props: JsonObject): JsonObject {
  return cleanObject({
    timeframe: props.timeframe,
    filters: props.filters,
    limit: props.limit,
    page: props.page,
    order_by: props.orderBy,
    group_by: props.groupBy,
    measurement: props.measurement,
    dimension: props.dimension,
    ...jsonObject(props.query, 'Query Parameters JSON'),
  })
}

function simpleAction(config: {
  name: string
  displayName: string
  description: string
  method?: string
  props?: InputPropertyMap
  path: (props: JsonObject) => string
  query?: (props: JsonObject) => JsonObject
  body?: (props: JsonObject) => unknown
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      return muxRequest(context.auth, config.path(props), config.method ?? 'GET', config.body?.(props), config.query?.(props))
    },
  })
}

const listAssetsAction = simpleAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List Mux video assets with pagination and optional filters.',
  props: { limit: limitProp, page: pageProp, query: queryProp },
  path: () => '/video/v1/assets',
  query: listQuery,
})

const getAssetAction = simpleAction({ name: 'get_asset', displayName: 'Get Asset', description: 'Get a specific Mux asset by ID.', props: { assetId: assetIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}` })

const createAssetAction = createAction({
  name: 'create_asset',
  displayName: 'Create Asset',
  description: 'Create a Mux video asset from a remote media URL.',
  requireAuth: true,
  props: {
    inputUrl: Property.LongText({ displayName: 'Input URL', description: 'URL of the video file to import.', required: true }),
    playbackPolicy: Property.StaticDropdown({ displayName: 'Playback Policy', required: false, defaultValue: 'public', options: playbackPolicyOptions() }),
    mp4Support: Property.StaticDropdown({ displayName: 'MP4 Support', required: false, options: { options: [{ label: 'None', value: 'none' }, { label: 'Standard', value: 'standard' }] } }),
    normalizeAudio: Property.Checkbox({ displayName: 'Normalize Audio', required: false, defaultValue: false }),
    generateSubtitles: Property.Checkbox({ displayName: 'Generate English Subtitles', required: false, defaultValue: false }),
    passthrough: Property.ShortText({ displayName: 'Passthrough', required: false }),
    metadata: Property.Json({ displayName: 'Metadata JSON', description: 'Optional Mux meta object for asset tracking.', required: false }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const input: JsonObject = { url: props.inputUrl }
    if (props.generateSubtitles) input.generated_subtitles = [{ language_code: 'en', name: 'English' }]
    return muxRequest(context.auth, '/video/v1/assets', 'POST', mergeBody(cleanObject({
      input: [input],
      playback_policy: [props.playbackPolicy ?? 'public'],
      mp4_support: props.mp4Support,
      normalize_audio: props.normalizeAudio ? true : undefined,
      passthrough: props.passthrough,
      meta: jsonObject(props.metadata, 'Metadata JSON'),
    }), props.body))
  },
})

const createAssetFromInputsAction = simpleAction({
  name: 'create_asset_from_inputs',
  displayName: 'Create Asset From Inputs',
  description: 'Create a Mux asset from a full inputs array for multi-input, clipping, captions, or generated subtitle workflows.',
  method: 'POST',
  props: {
    inputs: Property.Json({ displayName: 'Inputs JSON Array', required: true }),
    playbackPolicy: Property.StaticDropdown({ displayName: 'Playback Policy', required: false, defaultValue: 'public', options: playbackPolicyOptions() }),
    body: bodyProp,
  },
  path: () => '/video/v1/assets',
  body: props => mergeBody(cleanObject({ input: jsonArray(props.inputs, 'Inputs JSON Array'), playback_policy: [props.playbackPolicy ?? 'public'] }), props.body),
})

const updateAssetAction = simpleAction({ name: 'update_asset', displayName: 'Update Asset', description: 'Patch mutable Mux asset fields such as passthrough or metadata.', method: 'PATCH', props: { assetId: assetIdProp, body: Property.Json({ displayName: 'Asset Fields JSON', required: true }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}`, body: props => jsonObject(props.body, 'Asset Fields JSON') })
const deleteAssetAction = simpleAction({ name: 'delete_asset', displayName: 'Delete Asset', description: 'Delete one Mux asset by exact asset ID. Requires a matching confirmation value.', method: 'DELETE', props: { assetId: assetIdProp, confirmAssetId: Property.ShortText({ displayName: 'Confirm Asset ID', description: 'Must exactly match Asset ID.', required: true }) }, path: props => { if (props.assetId !== props.confirmAssetId) throw new Error('Confirm Asset ID must exactly match Asset ID.'); return `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}` } })
const getAssetInputInfoAction = simpleAction({ name: 'get_asset_input_info', displayName: 'Get Asset Input Info', description: 'Get input file and track information for a Mux asset.', props: { assetId: assetIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/input-info` })
const createPlaybackIdAction = simpleAction({ name: 'create_playback_id', displayName: 'Create Playback ID', description: 'Create a public or signed playback ID for an existing Mux asset.', method: 'POST', props: { assetId: assetIdProp, policy: Property.StaticDropdown({ displayName: 'Policy', required: true, defaultValue: 'public', options: playbackPolicyOptions() }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/playback-ids`, body: props => ({ policy: props.policy }) })
const getPlaybackIdAction = simpleAction({ name: 'get_playback_id', displayName: 'Get Playback ID', description: 'Get a playback ID attached to a Mux asset.', props: { assetId: assetIdProp, playbackId: playbackIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/playback-ids/${encodeSegment(props.playbackId, 'Playback ID')}` })
const deletePlaybackIdAction = simpleAction({ name: 'delete_playback_id', displayName: 'Delete Playback ID', description: 'Delete a playback ID from an asset.', method: 'DELETE', props: { assetId: assetIdProp, playbackId: playbackIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/playback-ids/${encodeSegment(props.playbackId, 'Playback ID')}` })
const enableMp4SupportAction = simpleAction({ name: 'enable_mp4_support', displayName: 'Enable MP4 Support', description: 'Enable static MP4 support for an asset.', method: 'PUT', props: { assetId: assetIdProp, mp4Support: Property.StaticDropdown({ displayName: 'MP4 Support', required: true, defaultValue: 'standard', options: { options: [{ label: 'Standard', value: 'standard' }, { label: 'Audio Only', value: 'audio-only' }] } }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/mp4-support`, body: props => ({ mp4_support: props.mp4Support }) })
const enableMasterAccessAction = simpleAction({ name: 'enable_master_access', displayName: 'Enable Master Access', description: 'Enable master file access for an asset.', method: 'PUT', props: { assetId: assetIdProp, masterAccess: Property.StaticDropdown({ displayName: 'Master Access', required: true, defaultValue: 'temporary', options: { options: [{ label: 'Temporary', value: 'temporary' }, { label: 'None', value: 'none' }] } }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/master-access`, body: props => ({ master_access: props.masterAccess }) })
const createStaticRenditionAction = simpleAction({ name: 'create_static_rendition', displayName: 'Create Static Rendition', description: 'Request a static rendition for an asset.', method: 'POST', props: { assetId: assetIdProp, resolution: Property.ShortText({ displayName: 'Resolution', required: true, defaultValue: 'highest' }), body: bodyProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/static-renditions`, body: props => mergeBody({ resolution: props.resolution }, props.body) })
const deleteStaticRenditionAction = simpleAction({ name: 'delete_static_rendition', displayName: 'Delete Static Rendition', description: 'Delete one static rendition from an asset.', method: 'DELETE', props: { assetId: assetIdProp, staticRenditionId: staticRenditionIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/static-renditions/${encodeSegment(props.staticRenditionId, 'Static Rendition ID')}` })

const addCaptionTrackAction = simpleAction({
  name: 'add_caption_track',
  displayName: 'Add Caption Track',
  description: 'Add a subtitle or caption text track to a Mux asset from a WebVTT or SRT URL.',
  method: 'POST',
  props: {
    assetId: assetIdProp,
    url: Property.LongText({ displayName: 'Caption File URL', required: true }),
    languageCode: Property.ShortText({ displayName: 'Language Code', description: 'BCP 47 language code such as en or es-419.', required: true }),
    name: Property.ShortText({ displayName: 'Track Name', required: false }),
    closedCaptions: Property.Checkbox({ displayName: 'Closed Captions', required: false, defaultValue: true }),
    passthrough: Property.ShortText({ displayName: 'Passthrough', required: false }),
    body: bodyProp,
  },
  path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/tracks`,
  body: props => mergeBody(cleanObject({ url: props.url, type: 'text', text_type: props.closedCaptions === false ? 'subtitles' : 'closed_captions', language_code: props.languageCode, name: props.name, closed_captions: props.closedCaptions !== false, passthrough: props.passthrough }), props.body),
})

const updateTrackAction = simpleAction({ name: 'update_track', displayName: 'Update Track', description: 'Patch a Mux asset track.', method: 'PATCH', props: { assetId: assetIdProp, trackId: trackIdProp, body: Property.Json({ displayName: 'Track Fields JSON', required: true }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/tracks/${encodeSegment(props.trackId, 'Track ID')}`, body: props => jsonObject(props.body, 'Track Fields JSON') })
const deleteTrackAction = simpleAction({ name: 'delete_track', displayName: 'Delete Track', description: 'Delete a Mux asset track.', method: 'DELETE', props: { assetId: assetIdProp, trackId: trackIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/tracks/${encodeSegment(props.trackId, 'Track ID')}` })
const generateTrackSubtitlesAction = simpleAction({ name: 'generate_track_subtitles', displayName: 'Generate Track Subtitles', description: 'Generate subtitles from an audio track on a Mux asset.', method: 'POST', props: { assetId: assetIdProp, trackId: trackIdProp, generatedSubtitles: Property.Json({ displayName: 'Generated Subtitles JSON Array', required: true }) }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/tracks/${encodeSegment(props.trackId, 'Track ID')}/generate-subtitles`, body: props => ({ generated_subtitles: jsonArray(props.generatedSubtitles, 'Generated Subtitles JSON Array') }) })
const listAssetShotsAction = simpleAction({ name: 'list_asset_shots', displayName: 'List Asset Shots', description: 'List shot boundary data for a Mux asset.', props: { assetId: assetIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/shots` })
const createAssetShotsAction = simpleAction({ name: 'create_asset_shots', displayName: 'Create Asset Shots', description: 'Create shot boundary data for a Mux asset.', method: 'POST', props: { assetId: assetIdProp, body: bodyProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/shots`, body: props => jsonObject(props.body, 'Additional Fields') })
const deleteAssetShotsAction = simpleAction({ name: 'delete_asset_shots', displayName: 'Delete Asset Shots', description: 'Delete generated shot boundary data for a Mux asset.', method: 'DELETE', props: { assetId: assetIdProp }, path: props => `/video/v1/assets/${encodeSegment(props.assetId, 'Asset ID')}/shots` })

const getPlaybackUrlsAction = createAction({
  name: 'get_playback_urls',
  displayName: 'Get Playback URLs',
  description: 'Build Mux stream, thumbnail, storyboard, MP4, and static rendition URLs for a playback ID.',
  requireAuth: true,
  props: {
    playbackId: playbackIdProp,
    token: Property.LongText({ displayName: 'Signed Playback Token', description: 'Optional JWT for signed playback IDs.', required: false }),
    thumbnailTime: Property.Number({ displayName: 'Thumbnail Time Seconds', required: false }),
    animatedGifStart: Property.Number({ displayName: 'Animated GIF Start Seconds', required: false }),
    animatedGifEnd: Property.Number({ displayName: 'Animated GIF End Seconds', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const tokenQuery = props.token ? `?token=${encodeURIComponent(String(props.token))}` : ''
    const thumbnailParams = new URLSearchParams()
    if (hasValue(props.thumbnailTime)) thumbnailParams.set('time', String(props.thumbnailTime))
    if (props.token) thumbnailParams.set('token', String(props.token))
    const thumbnailQuery = thumbnailParams.toString() ? `?${thumbnailParams}` : ''
    const gifParams = new URLSearchParams()
    if (hasValue(props.animatedGifStart)) gifParams.set('start', String(props.animatedGifStart))
    if (hasValue(props.animatedGifEnd)) gifParams.set('end', String(props.animatedGifEnd))
    if (props.token) gifParams.set('token', String(props.token))
    const gifQuery = gifParams.toString() ? `?${gifParams}` : ''
    const playbackId = encodeSegment(props.playbackId, 'Playback ID')
    return {
      hls: `${STREAM_BASE_URL}/${playbackId}.m3u8${tokenQuery}`,
      thumbnail: `${IMAGE_BASE_URL}/${playbackId}/thumbnail.jpg${thumbnailQuery}`,
      animatedGif: `${IMAGE_BASE_URL}/${playbackId}/animated.gif${gifQuery}`,
      storyboard: `${IMAGE_BASE_URL}/${playbackId}/storyboard.vtt${tokenQuery}`,
      mp4High: `${STREAM_BASE_URL}/${playbackId}/high.mp4${tokenQuery}`,
      mp4Medium: `${STREAM_BASE_URL}/${playbackId}/medium.mp4${tokenQuery}`,
      mp4Low: `${STREAM_BASE_URL}/${playbackId}/low.mp4${tokenQuery}`,
    }
  },
})

const generateSignedPlaybackUrlAction = createAction({
  name: 'generate_signed_playback_url',
  displayName: 'Generate Signed Playback URL',
  description: 'Generate an expiring signed Mux playback JWT and URL. Requires signing key fields in the connection.',
  requireAuth: true,
  props: {
    playbackId: playbackIdProp,
    tokenType: Property.StaticDropdown({ displayName: 'Token Type', required: true, defaultValue: 'v', options: { options: [{ label: 'Video', value: 'v' }, { label: 'Thumbnail', value: 't' }, { label: 'GIF', value: 'g' }, { label: 'Storyboard', value: 's' }] } }),
    expiresInSeconds: Property.Number({ displayName: 'Expires In Seconds', required: false, defaultValue: 3600 }),
    extraClaims: Property.Json({ displayName: 'Extra JWT Claims', description: 'Optional additional claims such as playback restrictions.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const tokenType = String(props.tokenType || 'v')
    const token = await createMuxJwt(context.auth, String(props.playbackId), tokenType, Number(props.expiresInSeconds ?? 3600), jsonObject(props.extraClaims, 'Extra JWT Claims'))
    const extension = tokenType === 't' ? 'thumbnail.jpg' : tokenType === 'g' ? 'animated.gif' : tokenType === 's' ? 'storyboard.vtt' : 'm3u8'
    const base = tokenType === 'v' ? STREAM_BASE_URL : IMAGE_BASE_URL
    const playbackId = encodeSegment(props.playbackId, 'Playback ID')
    const path = tokenType === 'v' ? `${playbackId}.${extension}` : `${playbackId}/${extension}`
    return { token, url: `${base}/${path}?token=${encodeURIComponent(token)}`, expiresAt: new Date(Date.now() + Math.max(60, Number(props.expiresInSeconds ?? 3600)) * 1000).toISOString() }
  },
})

const listDirectUploadsAction = simpleAction({ name: 'list_direct_uploads', displayName: 'List Direct Uploads', description: 'List Mux direct uploads.', props: { limit: limitProp, page: pageProp, query: queryProp }, path: () => '/video/v1/uploads', query: listQuery })
const getDirectUploadAction = simpleAction({ name: 'get_direct_upload', displayName: 'Get Direct Upload', description: 'Get a Mux direct upload by ID.', props: { uploadId: uploadIdProp }, path: props => `/video/v1/uploads/${encodeSegment(props.uploadId, 'Upload ID')}` })
const createDirectUploadAction = simpleAction({ name: 'create_direct_upload', displayName: 'Create Direct Upload', description: 'Create a Mux direct upload URL for browser or server-side upload workflows.', method: 'POST', props: { corsOrigin: Property.ShortText({ displayName: 'CORS Origin', description: 'Origin allowed to upload, or * for controlled server-side use.', required: true }), newAssetSettings: Property.Json({ displayName: 'New Asset Settings', required: false }), timeoutSeconds: Property.Number({ displayName: 'Timeout Seconds', required: false, defaultValue: 3600 }), body: bodyProp }, path: () => '/video/v1/uploads', body: props => mergeBody(cleanObject({ cors_origin: props.corsOrigin, timeout: props.timeoutSeconds ?? 3600, new_asset_settings: jsonObject(props.newAssetSettings, 'New Asset Settings') }), props.body) })
const cancelDirectUploadAction = simpleAction({ name: 'cancel_direct_upload', displayName: 'Cancel Direct Upload', description: 'Cancel an in-progress Mux direct upload.', method: 'PUT', props: { uploadId: uploadIdProp }, path: props => `/video/v1/uploads/${encodeSegment(props.uploadId, 'Upload ID')}/cancel`, body: () => ({}) })

const listLiveStreamsAction = simpleAction({ name: 'list_live_streams', displayName: 'List Live Streams', description: 'List Mux live streams.', props: { limit: limitProp, page: pageProp, query: queryProp }, path: () => '/video/v1/live-streams', query: listQuery })
const getLiveStreamAction = simpleAction({ name: 'get_live_stream', displayName: 'Get Live Stream', description: 'Get a Mux live stream.', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}` })
const createLiveStreamAction = simpleAction({ name: 'create_live_stream', displayName: 'Create Live Stream', description: 'Create a Mux live stream.', method: 'POST', props: { playbackPolicy: Property.StaticDropdown({ displayName: 'Playback Policy', required: false, defaultValue: 'public', options: playbackPolicyOptions() }), reconnectWindow: Property.Number({ displayName: 'Reconnect Window Seconds', required: false }), latencyMode: Property.ShortText({ displayName: 'Latency Mode', required: false }), newAssetSettings: Property.Json({ displayName: 'New Asset Settings JSON', required: false }), body: bodyProp }, path: () => '/video/v1/live-streams', body: props => mergeBody(cleanObject({ playback_policy: [props.playbackPolicy ?? 'public'], reconnect_window: props.reconnectWindow, latency_mode: props.latencyMode, new_asset_settings: jsonObject(props.newAssetSettings, 'New Asset Settings JSON') }), props.body) })
const updateLiveStreamAction = simpleAction({ name: 'update_live_stream', displayName: 'Update Live Stream', description: 'Patch mutable Mux live stream settings.', method: 'PATCH', props: { liveStreamId: liveStreamIdProp, body: Property.Json({ displayName: 'Live Stream Fields JSON', required: true }) }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}`, body: props => jsonObject(props.body, 'Live Stream Fields JSON') })
const deleteLiveStreamAction = simpleAction({ name: 'delete_live_stream', displayName: 'Delete Live Stream', description: 'Delete a Mux live stream. Requires matching confirmation.', method: 'DELETE', props: { liveStreamId: liveStreamIdProp, confirmLiveStreamId: Property.ShortText({ displayName: 'Confirm Live Stream ID', required: true }) }, path: props => { if (props.liveStreamId !== props.confirmLiveStreamId) throw new Error('Confirm Live Stream ID must exactly match Live Stream ID.'); return `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}` } })
const createLiveStreamPlaybackIdAction = simpleAction({ name: 'create_live_stream_playback_id', displayName: 'Create Live Stream Playback ID', description: 'Create a playback ID for a live stream.', method: 'POST', props: { liveStreamId: liveStreamIdProp, policy: Property.StaticDropdown({ displayName: 'Policy', required: true, defaultValue: 'public', options: playbackPolicyOptions() }) }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/playback-ids`, body: props => ({ policy: props.policy }) })
const getLiveStreamPlaybackIdAction = simpleAction({ name: 'get_live_stream_playback_id', displayName: 'Get Live Stream Playback ID', description: 'Get a playback ID for a live stream.', props: { liveStreamId: liveStreamIdProp, playbackId: playbackIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/playback-ids/${encodeSegment(props.playbackId, 'Playback ID')}` })
const deleteLiveStreamPlaybackIdAction = simpleAction({ name: 'delete_live_stream_playback_id', displayName: 'Delete Live Stream Playback ID', description: 'Delete a playback ID from a live stream.', method: 'DELETE', props: { liveStreamId: liveStreamIdProp, playbackId: playbackIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/playback-ids/${encodeSegment(props.playbackId, 'Playback ID')}` })
const resetLiveStreamKeyAction = simpleAction({ name: 'reset_live_stream_key', displayName: 'Reset Live Stream Key', description: 'Reset the stream key for a Mux live stream.', method: 'POST', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/reset-stream-key`, body: () => ({}) })
const completeLiveStreamAction = simpleAction({ name: 'complete_live_stream', displayName: 'Complete Live Stream', description: 'Complete a live stream and create the final on-demand asset when applicable.', method: 'PUT', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/complete`, body: () => ({}) })
const enableLiveStreamAction = simpleAction({ name: 'enable_live_stream', displayName: 'Enable Live Stream', description: 'Enable a disabled Mux live stream.', method: 'PUT', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/enable`, body: () => ({}) })
const disableLiveStreamAction = simpleAction({ name: 'disable_live_stream', displayName: 'Disable Live Stream', description: 'Disable a Mux live stream.', method: 'PUT', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/disable`, body: () => ({}) })
const enableEmbeddedSubtitlesAction = simpleAction({ name: 'enable_embedded_subtitles', displayName: 'Enable Embedded Subtitles', description: 'Configure embedded subtitle handling on a live stream.', method: 'PUT', props: { liveStreamId: liveStreamIdProp, body: Property.Json({ displayName: 'Embedded Subtitles JSON', required: true }) }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/embedded-subtitles`, body: props => jsonObject(props.body, 'Embedded Subtitles JSON') })
const enableGeneratedSubtitlesAction = simpleAction({ name: 'enable_generated_subtitles', displayName: 'Enable Generated Subtitles', description: 'Configure generated subtitles on a live stream.', method: 'PUT', props: { liveStreamId: liveStreamIdProp, body: Property.Json({ displayName: 'Generated Subtitles JSON', required: true }) }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/generated-subtitles`, body: props => jsonObject(props.body, 'Generated Subtitles JSON') })
const createSimulcastTargetAction = simpleAction({ name: 'create_simulcast_target', displayName: 'Create Simulcast Target', description: 'Create a simulcast target for a Mux live stream.', method: 'POST', props: { liveStreamId: liveStreamIdProp, url: Property.LongText({ displayName: 'RTMP URL', required: true }), streamKey: Property.ShortText({ displayName: 'Stream Key', required: false }), passthrough: Property.ShortText({ displayName: 'Passthrough', required: false }), body: bodyProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/simulcast-targets`, body: props => mergeBody(cleanObject({ url: props.url, stream_key: props.streamKey, passthrough: props.passthrough }), props.body) })
const getSimulcastTargetAction = simpleAction({ name: 'get_simulcast_target', displayName: 'Get Simulcast Target', description: 'Get a simulcast target for a Mux live stream.', props: { liveStreamId: liveStreamIdProp, simulcastTargetId: simulcastTargetIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/simulcast-targets/${encodeSegment(props.simulcastTargetId, 'Simulcast Target ID')}` })
const deleteSimulcastTargetAction = simpleAction({ name: 'delete_simulcast_target', displayName: 'Delete Simulcast Target', description: 'Delete a live stream simulcast target.', method: 'DELETE', props: { liveStreamId: liveStreamIdProp, simulcastTargetId: simulcastTargetIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/simulcast-targets/${encodeSegment(props.simulcastTargetId, 'Simulcast Target ID')}` })
const enableLiveStaticRenditionsAction = simpleAction({ name: 'enable_live_static_renditions', displayName: 'Enable Live Static Renditions', description: 'Enable static renditions for live stream new asset settings.', method: 'PUT', props: { liveStreamId: liveStreamIdProp, body: bodyProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/new-asset-settings/static-renditions`, body: props => jsonObject(props.body, 'Additional Fields') })
const disableLiveStaticRenditionsAction = simpleAction({ name: 'disable_live_static_renditions', displayName: 'Disable Live Static Renditions', description: 'Disable static renditions for live stream new asset settings.', method: 'DELETE', props: { liveStreamId: liveStreamIdProp }, path: props => `/video/v1/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/new-asset-settings/static-renditions` })

const listPlaybackRestrictionsAction = simpleAction({ name: 'list_playback_restrictions', displayName: 'List Playback Restrictions', description: 'List Mux playback restrictions.', props: { limit: limitProp, page: pageProp, query: queryProp }, path: () => '/video/v1/playback-restrictions', query: listQuery })
const getPlaybackRestrictionAction = simpleAction({ name: 'get_playback_restriction', displayName: 'Get Playback Restriction', description: 'Get a Mux playback restriction.', props: { restrictionId: restrictionIdProp }, path: props => `/video/v1/playback-restrictions/${encodeSegment(props.restrictionId, 'Playback Restriction ID')}` })
const createPlaybackRestrictionAction = simpleAction({ name: 'create_playback_restriction', displayName: 'Create Playback Restriction', description: 'Create a Mux playback restriction.', method: 'POST', props: { body: Property.Json({ displayName: 'Playback Restriction JSON', required: true }) }, path: () => '/video/v1/playback-restrictions', body: props => jsonObject(props.body, 'Playback Restriction JSON') })
const updatePlaybackRestrictionReferrerAction = simpleAction({ name: 'update_playback_restriction_referrer', displayName: 'Update Restriction Referrer', description: 'Update referrer rules for a playback restriction.', method: 'PUT', props: { restrictionId: restrictionIdProp, body: Property.Json({ displayName: 'Referrer Rules JSON', required: true }) }, path: props => `/video/v1/playback-restrictions/${encodeSegment(props.restrictionId, 'Playback Restriction ID')}/referrer`, body: props => jsonObject(props.body, 'Referrer Rules JSON') })
const updatePlaybackRestrictionUserAgentAction = simpleAction({ name: 'update_playback_restriction_user_agent', displayName: 'Update Restriction User Agent', description: 'Update user-agent rules for a playback restriction.', method: 'PUT', props: { restrictionId: restrictionIdProp, body: Property.Json({ displayName: 'User Agent Rules JSON', required: true }) }, path: props => `/video/v1/playback-restrictions/${encodeSegment(props.restrictionId, 'Playback Restriction ID')}/user_agent`, body: props => jsonObject(props.body, 'User Agent Rules JSON') })
const deletePlaybackRestrictionAction = simpleAction({ name: 'delete_playback_restriction', displayName: 'Delete Playback Restriction', description: 'Delete a Mux playback restriction.', method: 'DELETE', props: { restrictionId: restrictionIdProp }, path: props => `/video/v1/playback-restrictions/${encodeSegment(props.restrictionId, 'Playback Restriction ID')}` })
const listSigningKeysAction = simpleAction({ name: 'list_signing_keys', displayName: 'List Signing Keys', description: 'List Mux Video signing keys.', props: { limit: limitProp, page: pageProp, query: queryProp }, path: () => '/video/v1/signing-keys', query: listQuery })
const getSigningKeyAction = simpleAction({ name: 'get_signing_key', displayName: 'Get Signing Key', description: 'Get a Mux Video signing key.', props: { signingKeyId: signingKeyIdProp }, path: props => `/video/v1/signing-keys/${encodeSegment(props.signingKeyId, 'Signing Key ID')}` })
const createSigningKeyAction = simpleAction({ name: 'create_signing_key', displayName: 'Create Signing Key', description: 'Create a new Mux Video signing key.', method: 'POST', props: { body: bodyProp }, path: () => '/video/v1/signing-keys', body: props => jsonObject(props.body, 'Additional Fields') })
const deleteSigningKeyAction = simpleAction({ name: 'delete_signing_key', displayName: 'Delete Signing Key', description: 'Delete a Mux Video signing key.', method: 'DELETE', props: { signingKeyId: signingKeyIdProp }, path: props => `/video/v1/signing-keys/${encodeSegment(props.signingKeyId, 'Signing Key ID')}` })
const getDeliveryUsageAction = simpleAction({ name: 'get_delivery_usage', displayName: 'Get Delivery Usage', description: 'Get Mux delivery usage data.', props: { query: queryProp }, path: () => '/video/v1/delivery-usage', query: props => jsonObject(props.query, 'Query Parameters JSON') })

const dataBaseProps: InputPropertyMap = { timeframe: Property.ShortText({ displayName: 'Timeframe', required: false }), filters: Property.ShortText({ displayName: 'Filters', required: false }), limit: limitProp, page: pageProp, query: queryProp }
const listVideoViewsAction = simpleAction({ name: 'list_video_views', displayName: 'List Video Views', description: 'List Mux Data video views.', props: dataBaseProps, path: () => '/data/v1/video-views', query: dataQuery })
const getVideoViewAction = simpleAction({ name: 'get_video_view', displayName: 'Get Video View', description: 'Get one Mux Data video view.', props: { videoViewId: Property.ShortText({ displayName: 'Video View ID', required: true }) }, path: props => `/data/v1/video-views/${encodeSegment(props.videoViewId, 'Video View ID')}` })
const listErrorsAction = simpleAction({ name: 'list_errors', displayName: 'List Errors', description: 'List Mux Data errors.', props: dataBaseProps, path: () => '/data/v1/errors', query: dataQuery })
const listFiltersAction = simpleAction({ name: 'list_filters', displayName: 'List Filters', description: 'List Mux Data filters.', props: { query: queryProp }, path: () => '/data/v1/filters', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getFilterAction = simpleAction({ name: 'get_filter', displayName: 'Get Filter', description: 'Get a Mux Data filter.', props: { filterId: Property.ShortText({ displayName: 'Filter ID', required: true }) }, path: props => `/data/v1/filters/${encodeSegment(props.filterId, 'Filter ID')}` })
const listDimensionsAction = simpleAction({ name: 'list_dimensions', displayName: 'List Dimensions', description: 'List Mux Data dimensions.', props: { query: queryProp }, path: () => '/data/v1/dimensions', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getDimensionAction = simpleAction({ name: 'get_dimension', displayName: 'Get Dimension', description: 'Get a Mux Data dimension.', props: { dimensionId: Property.ShortText({ displayName: 'Dimension ID', required: true }) }, path: props => `/data/v1/dimensions/${encodeSegment(props.dimensionId, 'Dimension ID')}` })
const listDimensionElementsAction = simpleAction({ name: 'list_dimension_elements', displayName: 'List Dimension Elements', description: 'List Mux Data dimension elements.', props: { dimensionId: Property.ShortText({ displayName: 'Dimension ID', required: true }), query: queryProp }, path: props => `/data/v1/dimensions/${encodeSegment(props.dimensionId, 'Dimension ID')}/elements`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listExportsAction = simpleAction({ name: 'list_exports', displayName: 'List Exports', description: 'List Mux Data exports.', props: { query: queryProp }, path: () => '/data/v1/exports', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listViewsExportsAction = simpleAction({ name: 'list_views_exports', displayName: 'List Views Exports', description: 'List Mux Data video view exports.', props: { query: queryProp }, path: () => '/data/v1/exports/views', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const metricIdProp = Property.ShortText({ displayName: 'Metric ID', required: true })
const metricProps: InputPropertyMap = { metricId: metricIdProp, timeframe: Property.ShortText({ displayName: 'Timeframe', required: false }), filters: Property.ShortText({ displayName: 'Filters', required: false }), groupBy: Property.ShortText({ displayName: 'Group By', required: false }), measurement: Property.ShortText({ displayName: 'Measurement', required: false }), limit: limitProp, page: pageProp, query: queryProp }
const getMetricBreakdownAction = simpleAction({ name: 'get_metric_breakdown', displayName: 'Get Metric Breakdown', description: 'Get a Mux Data metric breakdown.', props: metricProps, path: props => `/data/v1/metrics/${encodeSegment(props.metricId, 'Metric ID')}/breakdown`, query: dataQuery })
const getMetricOverallAction = simpleAction({ name: 'get_metric_overall', displayName: 'Get Metric Overall', description: 'Get Mux Data overall values for a metric.', props: metricProps, path: props => `/data/v1/metrics/${encodeSegment(props.metricId, 'Metric ID')}/overall`, query: dataQuery })
const getMetricInsightsAction = simpleAction({ name: 'get_metric_insights', displayName: 'Get Metric Insights', description: 'Get Mux Data insights for a metric.', props: metricProps, path: props => `/data/v1/metrics/${encodeSegment(props.metricId, 'Metric ID')}/insights`, query: dataQuery })
const getMetricTimeseriesAction = simpleAction({ name: 'get_metric_timeseries', displayName: 'Get Metric Timeseries', description: 'Get Mux Data timeseries values for a metric.', props: metricProps, path: props => `/data/v1/metrics/${encodeSegment(props.metricId, 'Metric ID')}/timeseries`, query: dataQuery })
const getMetricsComparisonAction = simpleAction({ name: 'get_metrics_comparison', displayName: 'Get Metrics Comparison', description: 'Compare Mux Data metrics.', props: { timeframe: Property.ShortText({ displayName: 'Timeframe', required: false }), filters: Property.ShortText({ displayName: 'Filters', required: false }), query: queryProp }, path: () => '/data/v1/metrics/comparison', query: dataQuery })

const engagementTargetProps: InputPropertyMap = { targetType: Property.StaticDropdown({ displayName: 'Target Type', required: true, defaultValue: 'assets', options: { options: [{ label: 'Asset', value: 'assets' }, { label: 'Video', value: 'videos' }, { label: 'Playback ID', value: 'playback-ids' }] } }), targetId: Property.ShortText({ displayName: 'Target ID', required: true }), query: queryProp }
function engagementPath(props: JsonObject, suffix: 'heatmap' | 'hotspots') {
  const targetType = String(props.targetType || 'assets')
  if (!['assets', 'videos', 'playback-ids'].includes(targetType)) throw new Error('Unsupported engagement target type.')
  return `/data/v1/engagement/${targetType}/${encodeSegment(props.targetId, 'Target ID')}/${suffix}`
}
const getEngagementHeatmapAction = simpleAction({ name: 'get_engagement_heatmap', displayName: 'Get Engagement Heatmap', description: 'Get Mux engagement heatmap data by asset, video, or playback ID.', props: engagementTargetProps, path: props => engagementPath(props, 'heatmap'), query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getEngagementHotspotsAction = simpleAction({ name: 'get_engagement_hotspots', displayName: 'Get Engagement Hotspots', description: 'Get Mux engagement hotspot data by asset, video, or playback ID.', props: engagementTargetProps, path: props => engagementPath(props, 'hotspots'), query: props => jsonObject(props.query, 'Query Parameters JSON') })

const listMonitoringDimensionsAction = simpleAction({ name: 'list_monitoring_dimensions', displayName: 'List Monitoring Dimensions', description: 'List Mux Data monitoring dimensions.', props: { query: queryProp }, path: () => '/data/v1/monitoring/dimensions', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listMonitoringMetricsAction = simpleAction({ name: 'list_monitoring_metrics', displayName: 'List Monitoring Metrics', description: 'List Mux Data monitoring metrics.', props: { query: queryProp }, path: () => '/data/v1/monitoring/metrics', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const monitoringMetricIdProp = Property.ShortText({ displayName: 'Monitoring Metric ID', required: true })
const getMonitoringMetricBreakdownAction = simpleAction({ name: 'get_monitoring_metric_breakdown', displayName: 'Get Monitoring Metric Breakdown', description: 'Get a Mux monitoring metric breakdown.', props: { monitoringMetricId: monitoringMetricIdProp, query: queryProp }, path: props => `/data/v1/monitoring/metrics/${encodeSegment(props.monitoringMetricId, 'Monitoring Metric ID')}/breakdown`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getMonitoringMetricTimeseriesAction = simpleAction({ name: 'get_monitoring_metric_timeseries', displayName: 'Get Monitoring Metric Timeseries', description: 'Get a Mux monitoring metric timeseries.', props: { monitoringMetricId: monitoringMetricIdProp, query: queryProp }, path: props => `/data/v1/monitoring/metrics/${encodeSegment(props.monitoringMetricId, 'Monitoring Metric ID')}/timeseries`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listRealtimeDimensionsAction = simpleAction({ name: 'list_realtime_dimensions', displayName: 'List Realtime Dimensions', description: 'List Mux Data real-time dimensions.', props: { query: queryProp }, path: () => '/data/v1/realtime/dimensions', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listRealtimeMetricsAction = simpleAction({ name: 'list_realtime_metrics', displayName: 'List Realtime Metrics', description: 'List Mux Data real-time metrics.', props: { query: queryProp }, path: () => '/data/v1/realtime/metrics', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const realtimeMetricIdProp = Property.ShortText({ displayName: 'Realtime Metric ID', required: true })
const getRealtimeMetricBreakdownAction = simpleAction({ name: 'get_realtime_metric_breakdown', displayName: 'Get Realtime Metric Breakdown', description: 'Get a Mux real-time metric breakdown.', props: { realtimeMetricId: realtimeMetricIdProp, query: queryProp }, path: props => `/data/v1/realtime/metrics/${encodeSegment(props.realtimeMetricId, 'Realtime Metric ID')}/breakdown`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getRealtimeMetricTimeseriesAction = simpleAction({ name: 'get_realtime_metric_timeseries', displayName: 'Get Realtime Metric Timeseries', description: 'Get a Mux real-time metric timeseries.', props: { realtimeMetricId: realtimeMetricIdProp, query: queryProp }, path: props => `/data/v1/realtime/metrics/${encodeSegment(props.realtimeMetricId, 'Realtime Metric ID')}/timeseries`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const listIncidentsAction = simpleAction({ name: 'list_incidents', displayName: 'List Incidents', description: 'List Mux Data incidents.', props: { query: queryProp }, path: () => '/data/v1/incidents', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getIncidentAction = simpleAction({ name: 'get_incident', displayName: 'Get Incident', description: 'Get a Mux Data incident.', props: { incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }) }, path: props => `/data/v1/incidents/${encodeSegment(props.incidentId, 'Incident ID')}` })
const getIncidentRelatedAction = simpleAction({ name: 'get_incident_related', displayName: 'Get Incident Related', description: 'Get related data for a Mux incident.', props: { incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }) }, path: props => `/data/v1/incidents/${encodeSegment(props.incidentId, 'Incident ID')}/related` })
const listAnnotationsAction = simpleAction({ name: 'list_annotations', displayName: 'List Annotations', description: 'List Mux Data annotations.', props: { query: queryProp }, path: () => '/data/v1/annotations', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const createAnnotationAction = simpleAction({ name: 'create_annotation', displayName: 'Create Annotation', description: 'Create a Mux Data annotation.', method: 'POST', props: { body: Property.Json({ displayName: 'Annotation JSON', required: true }) }, path: () => '/data/v1/annotations', body: props => jsonObject(props.body, 'Annotation JSON') })
const getAnnotationAction = simpleAction({ name: 'get_annotation', displayName: 'Get Annotation', description: 'Get a Mux Data annotation.', props: { annotationId: Property.ShortText({ displayName: 'Annotation ID', required: true }) }, path: props => `/data/v1/annotations/${encodeSegment(props.annotationId, 'Annotation ID')}` })
const updateAnnotationAction = simpleAction({ name: 'update_annotation', displayName: 'Update Annotation', description: 'Patch a Mux Data annotation.', method: 'PATCH', props: { annotationId: Property.ShortText({ displayName: 'Annotation ID', required: true }), body: Property.Json({ displayName: 'Annotation Fields JSON', required: true }) }, path: props => `/data/v1/annotations/${encodeSegment(props.annotationId, 'Annotation ID')}`, body: props => jsonObject(props.body, 'Annotation Fields JSON') })
const deleteAnnotationAction = simpleAction({ name: 'delete_annotation', displayName: 'Delete Annotation', description: 'Delete a Mux Data annotation.', method: 'DELETE', props: { annotationId: Property.ShortText({ displayName: 'Annotation ID', required: true }) }, path: props => `/data/v1/annotations/${encodeSegment(props.annotationId, 'Annotation ID')}` })
const whoamiAction = simpleAction({ name: 'whoami', displayName: 'Whoami', description: 'Inspect the Mux account associated with the current token.', path: () => '/system/v1/whoami' })
const listUsageExportsAction = simpleAction({ name: 'list_usage_exports', displayName: 'List Usage Exports', description: 'List Mux system usage exports.', props: { query: queryProp }, path: () => '/system/v1/usage/exports', query: props => jsonObject(props.query, 'Query Parameters JSON') })

const robotJobIdProp = Property.ShortText({ displayName: 'Robots Job ID', required: true })
const listRobotJobsAction = simpleAction({ name: 'list_robot_jobs', displayName: 'List Robots Jobs', description: 'List Mux Robots jobs.', props: { limit: limitProp, page: pageProp, query: queryProp }, path: () => '/robots/v0/jobs', query: listQuery })
const cancelRobotJobAction = simpleAction({ name: 'cancel_robot_job', displayName: 'Cancel Robots Job', description: 'Cancel a Mux Robots job.', method: 'POST', props: { jobId: robotJobIdProp }, path: props => `/robots/v0/jobs/${encodeSegment(props.jobId, 'Robots Job ID')}/cancel`, body: () => ({}) })

function robotCreateAction(name: string, displayName: string, path: string) {
  return simpleAction({
    name,
    displayName,
    description: `Create a Mux Robots ${displayName.toLowerCase().replace(/^create robots /, '')} job.`,
    method: 'POST',
    props: { body: Property.Json({ displayName: 'Job Request JSON', required: true }) },
    path: () => path,
    body: props => jsonObject(props.body, 'Job Request JSON'),
  })
}

function robotGetAction(name: string, displayName: string, path: string) {
  return simpleAction({
    name,
    displayName,
    description: `Get a Mux Robots ${displayName.toLowerCase().replace(/^get robots /, '')} job.`,
    props: { jobId: robotJobIdProp },
    path: props => `${path}/${encodeSegment(props.jobId, 'Robots Job ID')}`,
  })
}

const createRobotSummarizeJobAction = robotCreateAction('create_robot_summarize_job', 'Create Robots Summarize Job', '/robots/v0/jobs/summarize')
const getRobotSummarizeJobAction = robotGetAction('get_robot_summarize_job', 'Get Robots Summarize Job', '/robots/v0/jobs/summarize')
const createRobotModerateJobAction = robotCreateAction('create_robot_moderate_job', 'Create Robots Moderate Job', '/robots/v0/jobs/moderate')
const getRobotModerateJobAction = robotGetAction('get_robot_moderate_job', 'Get Robots Moderate Job', '/robots/v0/jobs/moderate')
const createRobotChaptersJobAction = robotCreateAction('create_robot_chapters_job', 'Create Robots Chapters Job', '/robots/v0/jobs/generate-chapters')
const getRobotChaptersJobAction = robotGetAction('get_robot_chapters_job', 'Get Robots Chapters Job', '/robots/v0/jobs/generate-chapters')
const createRobotScenesJobAction = robotCreateAction('create_robot_scenes_job', 'Create Robots Scenes Job', '/robots/v0/jobs/find-scenes')
const getRobotScenesJobAction = robotGetAction('get_robot_scenes_job', 'Get Robots Scenes Job', '/robots/v0/jobs/find-scenes')
const createRobotKeyMomentsJobAction = robotCreateAction('create_robot_key_moments_job', 'Create Robots Key Moments Job', '/robots/v0/jobs/find-key-moments')
const getRobotKeyMomentsJobAction = robotGetAction('get_robot_key_moments_job', 'Get Robots Key Moments Job', '/robots/v0/jobs/find-key-moments')
const createRobotEngagementInsightsJobAction = robotCreateAction('create_robot_engagement_insights_job', 'Create Robots Engagement Insights Job', '/robots/v0/jobs/generate-engagement-insights')
const getRobotEngagementInsightsJobAction = robotGetAction('get_robot_engagement_insights_job', 'Get Robots Engagement Insights Job', '/robots/v0/jobs/generate-engagement-insights')
const createRobotPremiumCaptionsJobAction = robotCreateAction('create_robot_premium_captions_job', 'Create Robots Premium Captions Job', '/robots/v0/jobs/generate-premium-captions')
const getRobotPremiumCaptionsJobAction = robotGetAction('get_robot_premium_captions_job', 'Get Robots Premium Captions Job', '/robots/v0/jobs/generate-premium-captions')
const createRobotBestThumbnailsJobAction = robotCreateAction('create_robot_best_thumbnails_job', 'Create Robots Best Thumbnails Job', '/robots/v0/jobs/find-best-thumbnails')
const getRobotBestThumbnailsJobAction = robotGetAction('get_robot_best_thumbnails_job', 'Get Robots Best Thumbnails Job', '/robots/v0/jobs/find-best-thumbnails')
const createRobotAskQuestionsJobAction = robotCreateAction('create_robot_ask_questions_job', 'Create Robots Ask Questions Job', '/robots/v0/jobs/ask-questions')
const getRobotAskQuestionsJobAction = robotGetAction('get_robot_ask_questions_job', 'Get Robots Ask Questions Job', '/robots/v0/jobs/ask-questions')
const createRobotTranslateAudioJobAction = robotCreateAction('create_robot_translate_audio_job', 'Create Robots Translate Audio Job', '/robots/v0/jobs/translate-audio')
const getRobotTranslateAudioJobAction = robotGetAction('get_robot_translate_audio_job', 'Get Robots Translate Audio Job', '/robots/v0/jobs/translate-audio')
const createRobotTranslateCaptionsJobAction = robotCreateAction('create_robot_translate_captions_job', 'Create Robots Translate Captions Job', '/robots/v0/jobs/translate-captions')
const getRobotTranslateCaptionsJobAction = robotGetAction('get_robot_translate_captions_job', 'Get Robots Translate Captions Job', '/robots/v0/jobs/translate-captions')
const createRobotEditCaptionsJobAction = robotCreateAction('create_robot_edit_captions_job', 'Create Robots Edit Captions Job', '/robots/v0/jobs/edit-captions')
const getRobotEditCaptionsJobAction = robotGetAction('get_robot_edit_captions_job', 'Get Robots Edit Captions Job', '/robots/v0/jobs/edit-captions')

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a documented Mux API path from supported Video, Data, or System path families.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Mux API path, for example /video/v1/assets or /data/v1/video-views.', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!CUSTOM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`))) {
      throw new Error(`Mux custom path must start with one of: ${CUSTOM_PREFIXES.join(', ')}.`)
    }
    return muxRequest(context.auth, path, String(props.method || 'GET'), parseJson(props.body, 'JSON Body'), jsonObject(props.query, 'Query Parameters JSON'))
  },
})

function arrayItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const value = payload.data ?? payload.items ?? payload.results
  return Array.isArray(value) ? value.filter(isObject) : []
}

function itemKey(item: JsonObject): string {
  return String(item.id ?? item.asset_id ?? item.live_stream_id ?? item.video_view_id ?? item.type ?? JSON.stringify(item)).trim()
}

function fingerprint(item: JsonObject): JsonObject {
  return cleanObject({
    id: item.id,
    status: item.status,
    updatedAt: item.updated_at ?? item.updatedAt,
    createdAt: item.created_at ?? item.createdAt,
    active: item.active,
    state: item.state,
    type: item.type,
  })
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: InputPropertyMap
  query?: (props: JsonObject) => JsonObject
  predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props ?? {},
    sampleData: config.sampleData,
    async onEnable() {},
    async onDisable(context) {
      await (context.store as PollingStore).delete(`mux:${config.name}`)
    },
    async test(context) {
      const props = context.propsValue as JsonObject
      return arrayItems(await muxRequest(context.auth, config.path, 'GET', undefined, config.query?.(props)))
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const key = `mux:${config.name}:${JSON.stringify(cleanObject(props))}`
      const store = context.store as PollingStore
      const previous = await store.get(key) as Record<string, JsonObject> | undefined
      const items = arrayItems(await muxRequest(context.auth, config.path, 'GET', undefined, config.query?.(props)))
      const next = Object.fromEntries(items.map(item => [itemKey(item), fingerprint(item)]))
      await store.put(key, next)
      if (!previous) return []
      return items.filter(item => config.predicate(previous[itemKey(item)], item))
    },
  })
}

const pollingListProps: InputPropertyMap = { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }), page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }), query: queryProp }
const pollingListQuery = (props: JsonObject) => cleanObject({ limit: props.limit ?? 100, page: props.page ?? 1, ...jsonObject(props.query, 'Query Parameters JSON') })
const assetReadyTrigger = pollingTrigger({ name: 'asset_ready', displayName: 'Asset Ready', description: 'Poll Mux assets and emit assets that became ready after the initial baseline.', path: '/video/v1/assets', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => previous?.status !== 'ready' && current.status === 'ready', sampleData: { id: 'asset_123', status: 'ready', playback_ids: [{ id: 'playback_123', policy: 'public' }] } })
const assetCreatedOrUpdatedTrigger = pollingTrigger({ name: 'asset_created_or_updated', displayName: 'Asset Created Or Updated', description: 'Poll Mux assets and emit new or changed assets after the initial baseline.', path: '/video/v1/assets', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(fingerprint(current)), sampleData: { id: 'asset_123', status: 'ready' } })
const assetErroredTrigger = pollingTrigger({ name: 'asset_errored', displayName: 'Asset Errored', description: 'Poll Mux assets and emit assets that newly enter errored status.', path: '/video/v1/assets', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => previous?.status !== 'errored' && current.status === 'errored', sampleData: { id: 'asset_123', status: 'errored' } })
const directUploadChangedTrigger = pollingTrigger({ name: 'direct_upload_changed', displayName: 'Direct Upload Changed', description: 'Poll Mux direct uploads and emit new or changed uploads.', path: '/video/v1/uploads', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(fingerprint(current)), sampleData: { id: 'upload_123', status: 'asset_created' } })
const liveStreamChangedTrigger = pollingTrigger({ name: 'live_stream_changed', displayName: 'Live Stream Changed', description: 'Poll Mux live streams and emit new or changed live streams.', path: '/video/v1/live-streams', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(fingerprint(current)), sampleData: { id: 'stream_123', status: 'idle' } })
const liveStreamActiveTrigger = pollingTrigger({ name: 'live_stream_active', displayName: 'Live Stream Active', description: 'Poll Mux live streams and emit streams that newly become active.', path: '/video/v1/live-streams', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => previous?.status !== 'active' && current.status === 'active', sampleData: { id: 'stream_123', status: 'active' } })
const incidentChangedTrigger = pollingTrigger({ name: 'incident_changed', displayName: 'Incident Changed', description: 'Poll Mux Data incidents and emit new or changed incidents.', path: '/data/v1/incidents', props: { query: queryProp }, query: props => jsonObject(props.query, 'Query Parameters JSON'), predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(fingerprint(current)), sampleData: { id: 'incident_123', status: 'open' } })
const annotationChangedTrigger = pollingTrigger({ name: 'annotation_created_or_updated', displayName: 'Annotation Created Or Updated', description: 'Poll Mux Data annotations and emit new or changed annotations.', path: '/data/v1/annotations', props: { query: queryProp }, query: props => jsonObject(props.query, 'Query Parameters JSON'), predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(fingerprint(current)), sampleData: { id: 'annotation_123', type: 'deployment' } })
const robotJobCompletedTrigger = pollingTrigger({ name: 'robot_job_completed', displayName: 'Robots Job Completed', description: 'Poll Mux Robots jobs and emit jobs that newly complete or succeed.', path: '/robots/v0/jobs', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => !['completed', 'succeeded', 'success'].includes(String(previous?.status ?? '')) && ['completed', 'succeeded', 'success'].includes(String(current.status ?? '')), sampleData: { id: 'job_123', status: 'completed' } })
const robotJobFailedTrigger = pollingTrigger({ name: 'robot_job_failed', displayName: 'Robots Job Failed', description: 'Poll Mux Robots jobs and emit jobs that newly fail.', path: '/robots/v0/jobs', props: pollingListProps, query: pollingListQuery, predicate: (previous, current) => !['failed', 'errored', 'error'].includes(String(previous?.status ?? '')) && ['failed', 'errored', 'error'].includes(String(current.status ?? '')), sampleData: { id: 'job_123', status: 'failed' } })

const webhookInstructions = `## Setup Instructions

Create a Mux webhook in the Mux dashboard and set the destination URL below. This trigger returns the parsed payload body. Mux signs webhook deliveries, but verified signature handling requires raw request body and headers before trigger dispatch.

Webhook URL: \`{{webhookUrl}}\`
`

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  return isObject(payload.body) ? payload.body : payload
}

function webhookTrigger(name: string, displayName: string, description: string, defaultPrefixes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      instructions: Property.MarkDown({ value: webhookInstructions }),
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Optional exact event type filters such as video.asset.ready.', required: false }),
    },
    sampleData: { type: defaultPrefixes?.[0] ? `${defaultPrefixes[0]}.ready` : 'video.asset.ready', object: { type: 'asset', id: 'asset_123' }, data: { id: 'asset_123', status: 'ready' } },
    async onEnable(context) {
      await context.store.put(`mux:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`mux:${name}:webhookUrl`)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = webhookBody(context)
      const type = String(body.type ?? '')
      const exactTypes = stringList(props.eventTypes, 'Event Types')
      if (exactTypes.length && !exactTypes.includes(type)) return []
      if (defaultPrefixes?.length && !defaultPrefixes.some(prefix => type.startsWith(prefix))) return []
      return [body]
    },
  })
}

const webhookEventReceivedTrigger = webhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive parsed Mux webhook events from a dashboard-configured webhook.')
const videoAssetWebhookEventTrigger = webhookTrigger('video_asset_webhook_event', 'Video Asset Webhook Event', 'Receive parsed Mux video asset webhook events.', ['video.asset'])
const liveStreamWebhookEventTrigger = webhookTrigger('live_stream_webhook_event', 'Live Stream Webhook Event', 'Receive parsed Mux live stream webhook events.', ['video.live_stream'])
const uploadWebhookEventTrigger = webhookTrigger('upload_webhook_event', 'Upload Webhook Event', 'Receive parsed Mux direct upload webhook events.', ['video.upload'])

export const mux = createPiece({
  displayName: 'Mux',
  description: 'Manage Mux video assets, direct uploads, live streams, playback security, analytics, monitoring, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/mux.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Mux API token credentials. Optional signing fields enable signed playback URL generation.',
    required: true,
    props: {
      tokenId: Property.ShortText({ displayName: 'Token ID', required: true }),
      tokenSecret: PieceAuth.SecretText({ displayName: 'Token Secret', description: 'Your Mux API token secret.', required: true }),
      signingKeyId: Property.ShortText({ displayName: 'Signing Key ID', description: 'Optional Mux signing key ID for signed playback URLs.', required: false }),
      signingPrivateKey: PieceAuth.SecretText({ displayName: 'Signing Private Key', description: 'Optional PEM private key for signed playback URLs.', required: false }),
    },
  }),
  actions: [
    listAssetsAction,
    getAssetAction,
    createAssetAction,
    createAssetFromInputsAction,
    updateAssetAction,
    deleteAssetAction,
    getAssetInputInfoAction,
    createPlaybackIdAction,
    getPlaybackIdAction,
    deletePlaybackIdAction,
    enableMp4SupportAction,
    enableMasterAccessAction,
    createStaticRenditionAction,
    deleteStaticRenditionAction,
    addCaptionTrackAction,
    updateTrackAction,
    deleteTrackAction,
    generateTrackSubtitlesAction,
    listAssetShotsAction,
    createAssetShotsAction,
    deleteAssetShotsAction,
    getPlaybackUrlsAction,
    generateSignedPlaybackUrlAction,
    listDirectUploadsAction,
    getDirectUploadAction,
    createDirectUploadAction,
    cancelDirectUploadAction,
    listLiveStreamsAction,
    getLiveStreamAction,
    createLiveStreamAction,
    updateLiveStreamAction,
    deleteLiveStreamAction,
    createLiveStreamPlaybackIdAction,
    getLiveStreamPlaybackIdAction,
    deleteLiveStreamPlaybackIdAction,
    resetLiveStreamKeyAction,
    completeLiveStreamAction,
    enableLiveStreamAction,
    disableLiveStreamAction,
    enableEmbeddedSubtitlesAction,
    enableGeneratedSubtitlesAction,
    createSimulcastTargetAction,
    getSimulcastTargetAction,
    deleteSimulcastTargetAction,
    enableLiveStaticRenditionsAction,
    disableLiveStaticRenditionsAction,
    listPlaybackRestrictionsAction,
    getPlaybackRestrictionAction,
    createPlaybackRestrictionAction,
    updatePlaybackRestrictionReferrerAction,
    updatePlaybackRestrictionUserAgentAction,
    deletePlaybackRestrictionAction,
    listSigningKeysAction,
    getSigningKeyAction,
    createSigningKeyAction,
    deleteSigningKeyAction,
    getDeliveryUsageAction,
    listVideoViewsAction,
    getVideoViewAction,
    listErrorsAction,
    listFiltersAction,
    getFilterAction,
    listDimensionsAction,
    getDimensionAction,
    listDimensionElementsAction,
    listExportsAction,
    listViewsExportsAction,
    getMetricBreakdownAction,
    getMetricOverallAction,
    getMetricInsightsAction,
    getMetricTimeseriesAction,
    getMetricsComparisonAction,
    getEngagementHeatmapAction,
    getEngagementHotspotsAction,
    listMonitoringDimensionsAction,
    listMonitoringMetricsAction,
    getMonitoringMetricBreakdownAction,
    getMonitoringMetricTimeseriesAction,
    listRealtimeDimensionsAction,
    listRealtimeMetricsAction,
    getRealtimeMetricBreakdownAction,
    getRealtimeMetricTimeseriesAction,
    listIncidentsAction,
    getIncidentAction,
    getIncidentRelatedAction,
    listAnnotationsAction,
    createAnnotationAction,
    getAnnotationAction,
    updateAnnotationAction,
    deleteAnnotationAction,
    whoamiAction,
    listUsageExportsAction,
    listRobotJobsAction,
    createRobotSummarizeJobAction,
    getRobotSummarizeJobAction,
    createRobotModerateJobAction,
    getRobotModerateJobAction,
    createRobotChaptersJobAction,
    getRobotChaptersJobAction,
    createRobotScenesJobAction,
    getRobotScenesJobAction,
    createRobotKeyMomentsJobAction,
    getRobotKeyMomentsJobAction,
    createRobotEngagementInsightsJobAction,
    getRobotEngagementInsightsJobAction,
    createRobotPremiumCaptionsJobAction,
    getRobotPremiumCaptionsJobAction,
    createRobotBestThumbnailsJobAction,
    getRobotBestThumbnailsJobAction,
    createRobotAskQuestionsJobAction,
    getRobotAskQuestionsJobAction,
    createRobotTranslateAudioJobAction,
    getRobotTranslateAudioJobAction,
    createRobotTranslateCaptionsJobAction,
    getRobotTranslateCaptionsJobAction,
    createRobotEditCaptionsJobAction,
    getRobotEditCaptionsJobAction,
    cancelRobotJobAction,
    customApiCallAction,
  ],
  triggers: [
    assetReadyTrigger,
    assetCreatedOrUpdatedTrigger,
    assetErroredTrigger,
    directUploadChangedTrigger,
    liveStreamChangedTrigger,
    liveStreamActiveTrigger,
    incidentChangedTrigger,
    annotationChangedTrigger,
    robotJobCompletedTrigger,
    robotJobFailedTrigger,
    webhookEventReceivedTrigger,
    videoAssetWebhookEventTrigger,
    liveStreamWebhookEventTrigger,
    uploadWebhookEventTrigger,
  ],
})
