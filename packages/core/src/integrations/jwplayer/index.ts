import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}
type JwpAuth = {
  apiSecret?: string
  defaultSiteId?: string
  webhookSecret?: string
  props?: {
    apiSecret?: string
    defaultSiteId?: string
    webhookSecret?: string
    secret_text?: string
  }
  secret_text?: string
}

const BASE_URL = 'https://api.jwplayer.com'
const DELIVERY_BASE_URL = 'https://cdn.jwplayer.com'
const V2_PREFIX = '/v2'
const MEDIA_EVENTS = ['media.created', 'media.updated', 'media.deleted', 'media.available', 'media.failed', 'media.ready']
const LIVE_EVENTS = ['live_stream.created', 'live_stream.started', 'live_stream.stopped', 'live_stream.destroyed', 'channel.event.published']

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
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

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) {
      const parsed = parseJson(text, label)
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array or comma-separated string.`)
      return parsed.map(item => String(item).trim()).filter(Boolean)
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function appendQuery(path: string, queryValues?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(queryValues ?? {}))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function authProps(auth: unknown): Required<Pick<JwpAuth, 'apiSecret'>> & Pick<JwpAuth, 'defaultSiteId' | 'webhookSecret'> {
  if (typeof auth === 'string' && auth.trim()) return { apiSecret: auth.trim() }
  const value = auth as JwpAuth | undefined
  const source = isObject(value?.props) ? value?.props : value
  const apiSecret = source?.apiSecret ?? source?.secret_text ?? value?.secret_text
  if (!apiSecret?.trim()) throw new Error('JW Player API secret is required.')
  return {
    apiSecret: apiSecret.trim(),
    defaultSiteId: source?.defaultSiteId?.trim(),
    webhookSecret: source?.webhookSecret?.trim(),
  }
}

function siteIdFrom(props: JsonObject, auth: unknown): string {
  const fromProps = typeof props.siteId === 'string' ? props.siteId.trim() : ''
  if (fromProps) return fromProps
  const fromAuth = authProps(auth).defaultSiteId
  if (fromAuth) return fromAuth
  throw new Error('Site ID is required. Provide it on the action or set Default Site ID in the connection.')
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const value = payload.message ?? payload.error ?? payload.detail ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function jwpRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('JW Player API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('JW Player API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_URL) throw new Error('JW Player API path escaped the api.jwplayer.com host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${authProps(auth).apiSecret}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`JW Player API error (${response.status}): ${errorText(payload)}`)
  return payload
}

function sitePath(auth: unknown, props: JsonObject, path: string): string {
  return `${V2_PREFIX}/sites/${encodeSegment(siteIdFrom(props, auth), 'Site ID')}${path}`
}

const siteIdProp = Property.ShortText({
  displayName: 'Site ID',
  description: 'JWP site/property ID. Leave blank to use the connection default.',
  required: false,
})
const limitProp = Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 })
const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const orderProp = Property.ShortText({ displayName: 'Order By', required: false })
const queryProp = Property.ShortText({ displayName: 'Search Query', required: false })
const payloadProp = Property.Json({ displayName: 'Payload', description: 'Provider JSON body for this documented JWP endpoint.', required: false })

function withPagination(props: JsonObject): JsonObject {
  return clean({
    page: props.page ?? 1,
    limit: props.limit ?? 100,
    page_length: props.pageLength,
    search: props.search,
    q: props.query,
    query: props.query,
    sort: props.sort,
    order: props.order,
    order_by: props.orderBy,
    tags: Array.isArray(props.tags) ? props.tags.join(',') : props.tags,
    status: props.status,
  })
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: InputPropertyMap = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      page: pageProp,
      limit: limitProp,
      query: queryProp,
      orderBy: orderProp,
      status: Property.ShortText({ displayName: 'Status', required: false }),
      tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return jwpRequest(context.auth, sitePath(context.auth, props, path), 'GET', { query: withPagination(props) })
    },
  })
}

function getAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string) => string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return jwpRequest(context.auth, sitePath(context.auth, props, path(encodeSegment(props[idKey], idLabel))))
    },
  })
}

function payloadAction(name: string, displayName: string, description: string, method: string, path: (props: JsonObject) => string, propsShape: InputPropertyMap, body: (props: JsonObject) => JsonObject = props => jsonObject(props.payload, 'Payload')) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: propsShape,
    async run(context) {
      const props = context.propsValue as JsonObject
      return jwpRequest(context.auth, sitePath(context.auth, props, path(props)), method, { body: body(props) })
    },
  })
}

function deleteAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string) => string, confirmationWord: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${confirmationWord} followed by the ${idLabel}.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { confirmation: string }
      if (props.confirmation !== `${confirmationWord} ${props[idKey]}`) throw new Error(`Confirmation must match ${confirmationWord} <${idKey}>.`)
      return jwpRequest(context.auth, sitePath(context.auth, props, path(encodeSegment(props[idKey], idLabel))), 'DELETE')
    },
  })
}

function transitionAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string) => string, bodyLabel = 'Payload') {
  return payloadAction(
    name,
    displayName,
    description,
    'POST',
    props => path(encodeSegment(props[idKey], idLabel)),
    {
      siteId: siteIdProp,
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      payload: Property.Json({ displayName: bodyLabel, required: false }),
    },
  )
}

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List JWP sites/properties available to the API secret.',
  requireAuth: true,
  props: {
    page: pageProp,
    limit: limitProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/sites/`, 'GET', { query: withPagination(props) })
  },
})

const getSiteAction = createAction({
  name: 'get_site',
  displayName: 'Get Site',
  description: 'Get one JWP site/property by ID.',
  requireAuth: true,
  props: { siteId: Property.ShortText({ displayName: 'Site ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/sites/${encodeSegment(props.siteId, 'Site ID')}/`)
  },
})

const listMediaAction = listAction('list_media', 'List Media', 'List media items in a JWP site with pagination, search, tags, and status filters.', '/media/')
const getMediaAction = getAction('get_media', 'Get Media', 'Get one JWP media item by media ID.', 'mediaId', 'Media ID', id => `/media/${id}/`)

const createMediaAction = payloadAction(
  'create_media',
  'Create Media',
  'Create a JWP media record. Use Media Payload for the documented upload/register body.',
  'POST',
  () => '/media/',
  {
    siteId: siteIdProp,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    sourceUrl: Property.LongText({ displayName: 'Source URL', description: 'Optional remote media URL when your JWP account uses URL-based registration/import payloads.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    customParams: Property.Json({ displayName: 'Custom Parameters', required: false }),
    payload: payloadProp,
  },
  props => clean({
    title: props.title,
    description: props.description,
    source_url: props.sourceUrl,
    tags: stringList(props.tags, 'Tags'),
    custom_params: jsonObject(props.customParams, 'Custom Parameters'),
    ...jsonObject(props.payload, 'Payload'),
  }),
)

const updateMediaAction = payloadAction(
  'update_media',
  'Update Media',
  'Update a JWP media item, including metadata, tags, publish windows, or custom parameters.',
  'PATCH',
  props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/`,
  {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    customParams: Property.Json({ displayName: 'Custom Parameters', required: false }),
    payload: payloadProp,
  },
  props => clean({
    title: props.title,
    description: props.description,
    tags: stringList(props.tags, 'Tags'),
    custom_params: jsonObject(props.customParams, 'Custom Parameters'),
    ...jsonObject(props.payload, 'Payload'),
  }),
)

const deleteMediaAction = deleteAction('delete_media', 'Delete Media', 'Delete a JWP media item by ID.', 'mediaId', 'Media ID', id => `/media/${id}/`, 'DELETE')
const reuploadMediaAction = transitionAction('reupload_media', 'Reupload Media', 'Replace or update the uploaded content for a JWP media item.', 'mediaId', 'Media ID', id => `/media/${id}/reupload/`, 'Reupload Payload')
const createMediaClipAction = transitionAction('create_media_clip', 'Create Media Clip', 'Create a new clip from an existing JWP media item.', 'mediaId', 'Media ID', id => `/media/${id}/clip/`, 'Clip Payload')
function nestedListAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string) => string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      page: pageProp,
      limit: limitProp,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return jwpRequest(context.auth, sitePath(context.auth, props, path(encodeSegment(props[idKey], idLabel))), 'GET', { query: withPagination(props) })
    },
  })
}

const listMediaOriginalsAction = nestedListAction('list_media_originals', 'List Media Originals', 'List original uploads for a media item.', 'mediaId', 'Media ID', id => `/media/${id}/originals/`)
const getMediaOriginalAction = createAction({
  name: 'get_media_original',
  displayName: 'Get Media Original',
  description: 'Get one original upload for a media item.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    originalId: Property.ShortText({ displayName: 'Original ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, sitePath(context.auth, props, `/media/${encodeSegment(props.mediaId, 'Media ID')}/originals/${encodeSegment(props.originalId, 'Original ID')}/`))
  },
})
const listMediaRenditionsAction = nestedListAction('list_media_renditions', 'List Media Renditions', 'List media renditions for one JWP media item.', 'mediaId', 'Media ID', id => `/media/${id}/media_renditions/`)
const getMediaRenditionAction = createAction({
  name: 'get_media_rendition',
  displayName: 'Get Media Rendition',
  description: 'Get a specific media rendition.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    renditionId: Property.ShortText({ displayName: 'Rendition ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, sitePath(context.auth, props, `/media/${encodeSegment(props.mediaId, 'Media ID')}/media_renditions/${encodeSegment(props.renditionId, 'Rendition ID')}/`))
  },
})

const listTextRenditionsAction = nestedListAction('list_custom_text_renditions', 'List Custom Text Renditions', 'List custom text renditions, such as captions or subtitles, for a media item.', 'mediaId', 'Media ID', id => `/media/${id}/custom_text_renditions/`)
const createTextRenditionAction = payloadAction('create_custom_text_rendition', 'Create Custom Text Rendition', 'Add a caption/subtitle/text rendition to a media item.', 'POST', props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/custom_text_renditions/`, { siteId: siteIdProp, mediaId: Property.ShortText({ displayName: 'Media ID', required: true }), payload: Property.Json({ displayName: 'Text Rendition Payload', required: true }) })
const updateTextRenditionAction = payloadAction('update_custom_text_rendition', 'Update Custom Text Rendition', 'Update a caption/subtitle/text rendition.', 'PATCH', props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/custom_text_renditions/${encodeSegment(props.renditionId, 'Rendition ID')}/`, { siteId: siteIdProp, mediaId: Property.ShortText({ displayName: 'Media ID', required: true }), renditionId: Property.ShortText({ displayName: 'Rendition ID', required: true }), payload: Property.Json({ displayName: 'Text Rendition Payload', required: true }) })
const deleteTextRenditionAction = createAction({
  name: 'delete_custom_text_rendition',
  displayName: 'Delete Custom Text Rendition',
  description: 'Delete a caption/subtitle/text rendition from a media item.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    renditionId: Property.ShortText({ displayName: 'Rendition ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the rendition ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.renditionId}`) throw new Error('Confirmation must match DELETE <renditionId>.')
    return jwpRequest(context.auth, sitePath(context.auth, props, `/media/${encodeSegment(props.mediaId, 'Media ID')}/custom_text_renditions/${encodeSegment(props.renditionId, 'Rendition ID')}/`), 'DELETE')
  },
})

const listAudioRenditionsAction = nestedListAction('list_custom_audio_renditions', 'List Custom Audio Renditions', 'List alternate audio renditions for a media item.', 'mediaId', 'Media ID', id => `/media/${id}/custom_audio_renditions/`)
const createAudioRenditionAction = payloadAction('create_custom_audio_rendition', 'Create Custom Audio Rendition', 'Add an alternate audio rendition to a media item.', 'POST', props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/custom_audio_renditions/`, { siteId: siteIdProp, mediaId: Property.ShortText({ displayName: 'Media ID', required: true }), payload: Property.Json({ displayName: 'Audio Rendition Payload', required: true }) })
const deleteAudioRenditionAction = createAction({
  name: 'delete_custom_audio_rendition',
  displayName: 'Delete Custom Audio Rendition',
  description: 'Delete an alternate audio rendition from a media item.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    renditionId: Property.ShortText({ displayName: 'Rendition ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the rendition ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.renditionId}`) throw new Error('Confirmation must match DELETE <renditionId>.')
    return jwpRequest(context.auth, sitePath(context.auth, props, `/media/${encodeSegment(props.mediaId, 'Media ID')}/custom_audio_renditions/${encodeSegment(props.renditionId, 'Rendition ID')}/`), 'DELETE')
  },
})

const listImagesAction = nestedListAction('list_media_images', 'List Media Images', 'List alternate images, posters, and thumbnails for a media item.', 'mediaId', 'Media ID', id => `/media/${id}/images/`)
const createImageAction = payloadAction('create_media_image', 'Create Media Image', 'Add an alternate image, poster, or thumbnail to a media item.', 'POST', props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/images/`, { siteId: siteIdProp, mediaId: Property.ShortText({ displayName: 'Media ID', required: true }), imageUrl: Property.LongText({ displayName: 'Image URL', required: false }), payload: payloadProp }, props => clean({ image_url: props.imageUrl, ...jsonObject(props.payload, 'Payload') }))
const updateImageAction = payloadAction('update_media_image', 'Update Media Image', 'Update a media image/poster/thumbnail record.', 'PATCH', props => `/media/${encodeSegment(props.mediaId, 'Media ID')}/images/${encodeSegment(props.imageId, 'Image ID')}/`, { siteId: siteIdProp, mediaId: Property.ShortText({ displayName: 'Media ID', required: true }), imageId: Property.ShortText({ displayName: 'Image ID', required: true }), payload: Property.Json({ displayName: 'Image Payload', required: true }) })
const deleteImageAction = createAction({
  name: 'delete_media_image',
  displayName: 'Delete Media Image',
  description: 'Delete a media image/poster/thumbnail record.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    imageId: Property.ShortText({ displayName: 'Image ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the image ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.imageId}`) throw new Error('Confirmation must match DELETE <imageId>.')
    return jwpRequest(context.auth, sitePath(context.auth, props, `/media/${encodeSegment(props.mediaId, 'Media ID')}/images/${encodeSegment(props.imageId, 'Image ID')}/`), 'DELETE')
  },
})

const listImportsAction = listAction('list_imports', 'List Imports', 'List MRSS/import feeds for a JWP site.', '/imports/')
const getImportAction = getAction('get_import', 'Get Import', 'Get one JWP import feed.', 'importId', 'Import ID', id => `/imports/${id}/`)
const createImportAction = payloadAction('create_import', 'Create Import', 'Create a JWP import feed for bulk media ingestion.', 'POST', () => '/imports/', { siteId: siteIdProp, feedUrl: Property.LongText({ displayName: 'Feed URL', required: false }), payload: payloadProp }, props => clean({ feed_url: props.feedUrl, ...jsonObject(props.payload, 'Payload') }))
const updateImportAction = payloadAction('update_import', 'Update Import', 'Update a JWP import feed.', 'PATCH', props => `/imports/${encodeSegment(props.importId, 'Import ID')}/`, { siteId: siteIdProp, importId: Property.ShortText({ displayName: 'Import ID', required: true }), payload: Property.Json({ displayName: 'Import Payload', required: true }) })
const deleteImportAction = deleteAction('delete_import', 'Delete Import', 'Delete a JWP import feed.', 'importId', 'Import ID', id => `/imports/${id}/`, 'DELETE')

const listPlayersAction = listAction('list_players', 'List Players', 'List JWP players for a site.', '/players/')
const getPlayerAction = getAction('get_player', 'Get Player', 'Get one JWP player.', 'playerId', 'Player ID', id => `/players/${id}/`)
const createPlayerAction = payloadAction('create_player', 'Create Player', 'Create a JWP player configuration.', 'POST', () => '/players/', { siteId: siteIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), payload: payloadProp }, props => clean({ name: props.name, ...jsonObject(props.payload, 'Payload') }))
const updatePlayerAction = payloadAction('update_player', 'Update Player', 'Update a JWP player configuration.', 'PATCH', props => `/players/${encodeSegment(props.playerId, 'Player ID')}/`, { siteId: siteIdProp, playerId: Property.ShortText({ displayName: 'Player ID', required: true }), payload: Property.Json({ displayName: 'Player Payload', required: true }) })
const deletePlayerAction = deleteAction('delete_player', 'Delete Player', 'Delete a JWP player configuration.', 'playerId', 'Player ID', id => `/players/${id}/`, 'DELETE')
const listPlayerLogosAction = listAction('list_player_logos', 'List Player Logos', 'List uploaded player logos for a JWP site.', '/players/logo/')
const createPlayerLogoAction = payloadAction('create_player_logo', 'Create Player Logo', 'Create or register a player logo for a JWP site.', 'POST', () => '/players/logo/', { siteId: siteIdProp, logoUrl: Property.LongText({ displayName: 'Logo URL', required: false }), payload: payloadProp }, props => clean({ logo_url: props.logoUrl, ...jsonObject(props.payload, 'Payload') }))
const deletePlayerLogoAction = deleteAction('delete_player_logo', 'Delete Player Logo', 'Delete a player logo.', 'logoId', 'Logo ID', id => `/players/logo/${id}/`, 'DELETE')

const listPlaylistsAction = listAction('list_playlists', 'List Playlists', 'List JWP playlists for a site.', '/playlists/')
const getPlaylistAction = getAction('get_playlist', 'Get Playlist', 'Get one JWP playlist.', 'playlistId', 'Playlist ID', id => `/playlists/${id}/`)
const createPlaylistAction = payloadAction('create_playlist', 'Create Playlist', 'Create a dynamic/search/recommendations playlist.', 'POST', () => '/playlists/', { siteId: siteIdProp, title: Property.ShortText({ displayName: 'Title', required: false }), payload: payloadProp }, props => clean({ title: props.title, ...jsonObject(props.payload, 'Payload') }))
const createManualPlaylistAction = payloadAction('create_manual_playlist', 'Create Manual Playlist', 'Create a manual JWP playlist with explicit media IDs.', 'POST', () => '/playlists/manual_playlist/', { siteId: siteIdProp, title: Property.ShortText({ displayName: 'Title', required: false }), mediaIds: Property.ShortText({ displayName: 'Media IDs CSV or JSON Array', required: false }), payload: payloadProp }, props => clean({ title: props.title, media_ids: stringList(props.mediaIds, 'Media IDs'), ...jsonObject(props.payload, 'Payload') }))
const updatePlaylistAction = payloadAction('update_playlist', 'Update Playlist', 'Update a JWP playlist.', 'PATCH', props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}/`, { siteId: siteIdProp, playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }), payload: Property.Json({ displayName: 'Playlist Payload', required: true }) })
const deletePlaylistAction = deleteAction('delete_playlist', 'Delete Playlist', 'Delete a JWP playlist.', 'playlistId', 'Playlist ID', id => `/playlists/${id}/`, 'DELETE')

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List JWP account webhooks, optionally filtered to a site.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    page: pageProp,
    limit: limitProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/webhooks/`, 'GET', { query: clean({ site_id: props.siteId, page: props.page ?? 1, limit: props.limit ?? 100 }) })
  },
})
const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get one JWP account webhook.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}/`)
  },
})
const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a JWP webhook subscription. The returned secret is shown only once by JWP.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    targetUrl: Property.LongText({ displayName: 'Target URL', required: false }),
    events: Property.ShortText({ displayName: 'Events CSV or JSON Array', required: false }),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/webhooks/`, 'POST', {
      body: clean({
        site_id: props.siteId || authProps(context.auth).defaultSiteId,
        target_url: props.targetUrl,
        url: props.targetUrl,
        events: stringList(props.events, 'Events'),
        ...jsonObject(props.payload, 'Payload'),
      }),
    })
  },
})
const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a JWP account webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    payload: Property.Json({ displayName: 'Webhook Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jwpRequest(context.auth, `${V2_PREFIX}/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}/`, 'PATCH', { body: jsonObject(props.payload, 'Webhook Payload') })
  },
})
const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a JWP account webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.webhookId}`) throw new Error('Confirmation must match DELETE <webhookId>.')
    return jwpRequest(context.auth, `${V2_PREFIX}/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}/`, 'DELETE')
  },
})

const listAppConfigsAction = listAction('list_app_configs', 'List App Configs', 'List JWP app configurations.', '/app_configs/')
const getAppConfigAction = getAction('get_app_config', 'Get App Config', 'Get a JWP app configuration.', 'appConfigId', 'App Config ID', id => `/app_configs/${id}/`)
const createAppConfigAction = payloadAction('create_app_config', 'Create App Config', 'Create a JWP app configuration.', 'POST', () => '/app_configs/', { siteId: siteIdProp, payload: Property.Json({ displayName: 'App Config Payload', required: true }) })
const updateAppConfigAction = payloadAction('update_app_config', 'Update App Config', 'Update a JWP app configuration.', 'PATCH', props => `/app_configs/${encodeSegment(props.appConfigId, 'App Config ID')}/`, { siteId: siteIdProp, appConfigId: Property.ShortText({ displayName: 'App Config ID', required: true }), payload: Property.Json({ displayName: 'App Config Payload', required: true }) })
const deleteAppConfigAction = deleteAction('delete_app_config', 'Delete App Config', 'Delete a JWP app configuration.', 'appConfigId', 'App Config ID', id => `/app_configs/${id}/`, 'DELETE')

const listLiveStreamsAction = listAction('list_live_streams', 'List Live Streams', 'List JWP live broadcast streams.', '/live/broadcast/streams/')
const getLiveStreamAction = getAction('get_live_stream', 'Get Live Stream', 'Get one JWP live broadcast stream.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/`)
const createLiveStreamAction = payloadAction('create_live_stream', 'Create Live Stream', 'Create a JWP live broadcast stream.', 'POST', () => '/live/broadcast/streams/', { siteId: siteIdProp, title: Property.ShortText({ displayName: 'Title', required: false }), payload: payloadProp }, props => clean({ title: props.title, ...jsonObject(props.payload, 'Payload') }))
const updateLiveStreamAction = payloadAction('update_live_stream', 'Update Live Stream', 'Update a JWP live broadcast stream.', 'PATCH', props => `/live/broadcast/streams/${encodeSegment(props.streamId, 'Stream ID')}/`, { siteId: siteIdProp, streamId: Property.ShortText({ displayName: 'Stream ID', required: true }), payload: Property.Json({ displayName: 'Live Stream Payload', required: true }) })
const startLiveStreamAction = transitionAction('start_live_stream', 'Start Live Stream', 'Start a JWP live broadcast stream.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/start/`)
const goLiveStreamAction = transitionAction('go_live_stream', 'Go Live Stream', 'Move a JWP live broadcast stream to live state.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/go_live/`)
const stopLiveStreamAction = transitionAction('stop_live_stream', 'Stop Live Stream', 'Stop a JWP live broadcast stream.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/stop/`)
const destroyLiveStreamAction = createAction({
  name: 'destroy_live_stream',
  displayName: 'Destroy Live Stream',
  description: 'Destroy a JWP live broadcast stream.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DESTROY followed by the stream ID.', required: true }),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DESTROY ${props.streamId}`) throw new Error('Confirmation must match DESTROY <streamId>.')
    return jwpRequest(context.auth, sitePath(context.auth, props, `/live/broadcast/streams/${encodeSegment(props.streamId, 'Stream ID')}/destroy/`), 'POST', { body: jsonObject(props.payload, 'Payload') })
  },
})
const setLiveStreamIngestAction = transitionAction('set_live_stream_ingest', 'Set Live Stream Ingest', 'Assign an ingest endpoint to a JWP live broadcast stream.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/set_ingest/`, 'Ingest Payload')
const removeLiveStreamIngestAction = transitionAction('remove_live_stream_ingest', 'Remove Live Stream Ingest', 'Remove the ingest assignment from a JWP live broadcast stream.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/remove_ingest/`)
const clipLiveStreamAction = transitionAction('clip_live_stream', 'Clip Live Stream', 'Create a VOD clip from a JWP live broadcast stream or live media item.', 'streamId', 'Stream ID', id => `/live/broadcast/streams/${id}/clip/`, 'Clip Payload')

const listLiveIngestEndpointsAction = listAction('list_live_ingest_endpoints', 'List Live Ingest Endpoints', 'List JWP live broadcast ingest endpoints.', '/live/broadcast/ingest/')
const getLiveIngestEndpointAction = getAction('get_live_ingest_endpoint', 'Get Live Ingest Endpoint', 'Get a JWP live ingest endpoint.', 'ingestId', 'Ingest ID', id => `/live/broadcast/ingest/${id}/`)
const getLiveIngestAvailabilityAction = createAction({
  name: 'get_live_ingest_availability',
  displayName: 'Get Live Ingest Availability',
  description: 'Get live broadcast ingest availability for a JWP site.',
  requireAuth: true,
  props: { siteId: siteIdProp },
  async run(context) {
    return jwpRequest(context.auth, sitePath(context.auth, context.propsValue as JsonObject, '/live/broadcast/ingest/availability/'))
  },
})
const listLiveSecretsAction = listAction('list_live_secrets', 'List Live Secrets', 'List JWP live broadcast secrets.', '/live/broadcast/secrets/')
const createLiveSecretAction = payloadAction('create_live_secret', 'Create Live Secret', 'Create a JWP live broadcast secret.', 'POST', () => '/live/broadcast/secrets/', { siteId: siteIdProp, payload: Property.Json({ displayName: 'Secret Payload', required: true }) })
const deleteLiveSecretAction = deleteAction('delete_live_secret', 'Delete Live Secret', 'Delete a JWP live broadcast secret.', 'secretId', 'Secret ID', id => `/live/broadcast/secrets/${id}/`, 'DELETE')

const listChannelsAction = listAction('list_channels', 'List Channels', 'List JWP channels.', '/channels/')
const getChannelAction = getAction('get_channel', 'Get Channel', 'Get one JWP channel.', 'channelId', 'Channel ID', id => `/channels/${id}/`)
const createChannelAction = payloadAction('create_channel', 'Create Channel', 'Create a JWP channel.', 'POST', () => '/channels/', { siteId: siteIdProp, title: Property.ShortText({ displayName: 'Title', required: false }), payload: payloadProp }, props => clean({ title: props.title, ...jsonObject(props.payload, 'Payload') }))
const updateChannelAction = payloadAction('update_channel', 'Update Channel', 'Update a JWP channel.', 'PATCH', props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/`, { siteId: siteIdProp, channelId: Property.ShortText({ displayName: 'Channel ID', required: true }), payload: Property.Json({ displayName: 'Channel Payload', required: true }) })
const deleteChannelAction = deleteAction('delete_channel', 'Delete Channel', 'Delete a JWP channel.', 'channelId', 'Channel ID', id => `/channels/${id}/`, 'DELETE')
const enableChannelAction = transitionAction('enable_channel', 'Enable Channel', 'Enable a JWP channel.', 'channelId', 'Channel ID', id => `/channels/${id}/enable/`)
const disableChannelAction = transitionAction('disable_channel', 'Disable Channel', 'Disable a JWP channel.', 'channelId', 'Channel ID', id => `/channels/${id}/disable/`)
const listChannelEventsAction = nestedListAction('list_channel_events', 'List Channel Events', 'List events for a JWP channel.', 'channelId', 'Channel ID', id => `/channels/${id}/events/`)
const createChannelEventAction = payloadAction('create_channel_event', 'Create Channel Event', 'Create an event on a JWP channel.', 'POST', props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/events/`, { siteId: siteIdProp, channelId: Property.ShortText({ displayName: 'Channel ID', required: true }), payload: Property.Json({ displayName: 'Event Payload', required: true }) })
const updateChannelEventAction = payloadAction('update_channel_event', 'Update Channel Event', 'Update an event on a JWP channel.', 'PATCH', props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/events/${encodeSegment(props.eventId, 'Event ID')}/`, { siteId: siteIdProp, channelId: Property.ShortText({ displayName: 'Channel ID', required: true }), eventId: Property.ShortText({ displayName: 'Event ID', required: true }), payload: Property.Json({ displayName: 'Event Payload', required: true }) })
async function runChannelEventTransition(context: any, suffix: string) {
  const props = context.propsValue as JsonObject
  return jwpRequest(context.auth, sitePath(context.auth, props, `/channels/${encodeSegment(props.channelId, 'Channel ID')}/events/${encodeSegment(props.eventId, 'Event ID')}/${suffix}/`), 'POST', { body: jsonObject(props.payload, 'Payload') })
}

function channelEventTransitionAction(name: string, displayName: string, description: string, suffix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
      eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
      payload: payloadProp,
    },
    async run(context) {
      return runChannelEventTransition(context, suffix)
    },
  })
}

const publishChannelEventAction = channelEventTransitionAction('publish_channel_event', 'Publish Channel Event', 'Publish a JWP channel event.', 'publish')
const clipChannelEventAction = channelEventTransitionAction('clip_channel_event', 'Clip Channel Event', 'Create a VOD clip from a JWP channel event.', 'clip')

const listAdSchedulesAction = listAction('list_ad_schedules', 'List Ad Schedules', 'List JWP advertising schedules.', '/advertising/schedules/')
const createAdScheduleAction = payloadAction('create_ad_schedule', 'Create Ad Schedule', 'Create a JWP advertising schedule.', 'POST', () => '/advertising/schedules/', { siteId: siteIdProp, payload: Property.Json({ displayName: 'Ad Schedule Payload', required: true }) })
const updateAdScheduleAction = payloadAction('update_ad_schedule', 'Update Ad Schedule', 'Update a JWP advertising schedule.', 'PATCH', props => `/advertising/schedules/${encodeSegment(props.adScheduleId, 'Ad Schedule ID')}/`, { siteId: siteIdProp, adScheduleId: Property.ShortText({ displayName: 'Ad Schedule ID', required: true }), payload: Property.Json({ displayName: 'Ad Schedule Payload', required: true }) })
const deleteAdScheduleAction = deleteAction('delete_ad_schedule', 'Delete Ad Schedule', 'Delete a JWP advertising schedule.', 'adScheduleId', 'Ad Schedule ID', id => `/advertising/schedules/${id}/`, 'DELETE')
const listPlayerBiddingConfigsAction = listAction('list_player_bidding_configs', 'List Player Bidding Configs', 'List JWP advertising player bidding configs.', '/advertising/player_bidding_configs/')
const createPlayerBiddingConfigAction = payloadAction('create_player_bidding_config', 'Create Player Bidding Config', 'Create a JWP player bidding config.', 'POST', () => '/advertising/player_bidding_configs/', { siteId: siteIdProp, payload: Property.Json({ displayName: 'Bidding Config Payload', required: true }) })
const updatePlayerBiddingConfigAction = payloadAction('update_player_bidding_config', 'Update Player Bidding Config', 'Update a JWP player bidding config.', 'PATCH', props => `/advertising/player_bidding_configs/${encodeSegment(props.configId, 'Config ID')}/`, { siteId: siteIdProp, configId: Property.ShortText({ displayName: 'Config ID', required: true }), payload: Property.Json({ displayName: 'Bidding Config Payload', required: true }) })
const deletePlayerBiddingConfigAction = deleteAction('delete_player_bidding_config', 'Delete Player Bidding Config', 'Delete a JWP player bidding config.', 'configId', 'Config ID', id => `/advertising/player_bidding_configs/${id}/`, 'DELETE')

const buildDeliveryUrlsAction = createAction({
  name: 'build_delivery_urls',
  displayName: 'Build Delivery URLs',
  description: 'Build common JWP delivery, thumbnail, and embed URLs from a media ID and optional player ID.',
  requireAuth: false,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    playerId: Property.ShortText({ displayName: 'Player ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; playerId?: string }
    const mediaId = encodeSegment(props.mediaId, 'Media ID')
    return {
      mediaJsonUrl: `${DELIVERY_BASE_URL}/v2/media/${mediaId}`,
      thumbnailUrl: `${DELIVERY_BASE_URL}/v2/media/${mediaId}/poster.jpg`,
      playerEmbedUrl: props.playerId ? `${DELIVERY_BASE_URL}/players/${mediaId}-${encodeSegment(props.playerId, 'Player ID')}.js` : undefined,
      mediaId: props.mediaId,
      playerId: props.playerId,
    }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded JWP Management API v2 call under /v2/sites/{site_id}.',
  requireAuth: true,
  props: {
    siteId: siteIdProp,
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path after /v2/sites/{site_id}, for example /media/.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { method: string; path: string }
    const normalized = props.path.startsWith('/') ? props.path : `/${props.path}`
    const allowed = ['/media', '/imports', '/players', '/playlists', '/app_configs', '/live', '/channels', '/advertising', '/content_type_schemas', '/placements', '/media_protection_rules', '/drm_policies']
    if (!allowed.some(prefix => normalized.startsWith(prefix))) throw new Error(`Custom JWP path must start with one of: ${allowed.join(', ')}.`)
    return jwpRequest(context.auth, sitePath(context.auth, props, normalized), props.method, {
      query: jsonObject(props.query, 'Query Parameters'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  return isObject(payload.body) ? payload.body : payload
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

async function hmacJwtSignature(secret: string, signingInput: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput))
  return bytesToBase64Url(new Uint8Array(signature))
}

async function verifyJwpWebhookJwt(headers: Record<string, unknown> | undefined, secret?: string): Promise<{ verified?: boolean; claims?: JsonObject; header?: JsonObject; tokenPresent: boolean }> {
  const token = (headerValue(headers, 'Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return { tokenPresent: false }
  const parts = token.split('.')
  if (parts.length !== 3) return { tokenPresent: true, verified: false }
  let header: JsonObject = {}
  let claims: JsonObject = {}
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])))
    claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])))
  } catch {
    return { tokenPresent: true, verified: false }
  }
  const signingSecret = String(secret || '').trim()
  if (!signingSecret) return { tokenPresent: true, header, claims }
  if (String(header.alg ?? '') !== 'HS256') return { tokenPresent: true, header, claims, verified: false }
  const expected = await hmacJwtSignature(signingSecret, `${parts[0]}.${parts[1]}`)
  return { tokenPresent: true, header, claims, verified: expected === parts[2] }
}

async function filteredWebhookEvents(context: any, defaultEvents?: string[]) {
  const props = context.propsValue as JsonObject
  const body = webhookBody(context)
  const headers = isObject(context.payload?.headers) ? context.payload.headers as Record<string, unknown> : undefined
  const auth = authProps(context.auth)
  const jwt = await verifyJwpWebhookJwt(headers, String(props.webhookSecretOverride || auth.webhookSecret || '').trim())
  const hasClaims = isObject(jwt.claims) && Object.keys(jwt.claims).length > 0
  const payloadMatchesBody = hasClaims ? canonicalJson(jwt.claims) === canonicalJson(body) : undefined
  if (props.requireValidJwt === true && (jwt.verified !== true || payloadMatchesBody === false)) throw new Error('JWP webhook JWT verification failed or the decoded JWT payload did not match the webhook body.')
  const eventType = String(body.event ?? body.event_type ?? body.type ?? jwt.claims?.event ?? jwt.claims?.event_type ?? '')
  const allowed = stringList(props.eventTypes, 'Event Types')
  const filters = allowed.length ? allowed : defaultEvents
  if (filters?.length && eventType && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType || undefined,
    _jwt_present: jwt.tokenPresent,
    ...(jwt.verified !== undefined ? { _jwt_verified: jwt.verified } : {}),
    ...(payloadMatchesBody !== undefined ? { _jwt_payload_matches_body: payloadMatchesBody } : {}),
    ...(hasClaims ? { _jwt_claims: jwt.claims } : {}),
  }]
}

function webhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', required: false }),
      requireValidJwt: Property.Checkbox({ displayName: 'Require Valid JWT', description: 'Requires the JWP Authorization bearer JWT and the webhook secret from the connection or override.', required: false, defaultValue: false }),
      webhookSecretOverride: Property.ShortText({ displayName: 'Webhook Secret Override', required: false }),
    },
    sampleData: { event: eventTypes?.[0] ?? 'media.ready', media_id: 'abc123', _jwt_verified: true },
    async onEnable(context) {
      await context.store.put(`${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`${name}:webhookUrl`)
    },
    async run(context) {
      return filteredWebhookEvents(context, eventTypes)
    },
  })
}

async function listMediaForPolling(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  const result = await jwpRequest(auth, sitePath(auth, props, '/media/'), 'GET', { query: withPagination({ ...props, limit: props.limit ?? 100, page: 1 }) }) as JsonObject
  const items = result.items ?? result.media ?? result.data ?? result.results
  return Array.isArray(items) ? items as JsonObject[] : []
}

function mediaFingerprint(media: JsonObject): JsonObject {
  return {
    id: media.id ?? media.media_id ?? media.key,
    title: media.title,
    status: media.status,
    updated: media.updated ?? media.updated_at ?? media.last_modified,
    created: media.created ?? media.created_at,
  }
}

function pollingMediaTrigger(name: string, displayName: string, description: string, predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      siteId: siteIdProp,
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      query: queryProp,
      status: Property.ShortText({ displayName: 'Status', required: false }),
      tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: PollingStore }
      const media = await listMediaForPolling(ctx.auth, ctx.propsValue)
      await ctx.store.put(`jwplayer:${name}:${siteIdFrom(ctx.propsValue, ctx.auth)}`, Object.fromEntries(media.map(item => [String(item.id ?? item.media_id ?? item.key), mediaFingerprint(item)])))
    },
    async onDisable(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: PollingStore }
      await ctx.store.delete(`jwplayer:${name}:${siteIdFrom(ctx.propsValue, ctx.auth)}`)
    },
    async run(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: PollingStore }
      const key = `jwplayer:${name}:${siteIdFrom(ctx.propsValue, ctx.auth)}`
      const previous = await ctx.store.get(key) as Record<string, JsonObject> | undefined
      const media = await listMediaForPolling(ctx.auth, ctx.propsValue)
      const next = Object.fromEntries(media.map(item => [String(item.id ?? item.media_id ?? item.key), mediaFingerprint(item)]))
      await ctx.store.put(key, next)
      if (!previous) return []
      return media.filter(item => predicate(previous[String(item.id ?? item.media_id ?? item.key)], item))
    },
  })
}

const webhookEventReceivedTrigger = webhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually or API-configured JWP webhook event and verify the JWP bearer JWT when configured.')
const mediaWebhookEventTrigger = webhookTrigger('media_webhook_event', 'Media Webhook Event', 'Receive JWP media webhook events.', MEDIA_EVENTS)
const liveWebhookEventTrigger = webhookTrigger('live_webhook_event', 'Live Webhook Event', 'Receive JWP live/channel webhook events.', LIVE_EVENTS)
const mediaCreatedOrUpdatedTrigger = pollingMediaTrigger('media_created_or_updated', 'Media Created Or Updated', 'Poll JWP media and emit new or changed records after the initial baseline.', (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(mediaFingerprint(current)), { id: 'abc123', title: 'Launch video', status: 'ready' })
const mediaReadyTrigger = pollingMediaTrigger('media_ready', 'Media Ready', 'Poll JWP media and emit records that newly reach a ready/available status.', (previous, current) => previous?.status !== current.status && ['ready', 'available', 'published'].includes(String(current.status ?? '').toLowerCase()), { id: 'abc123', status: 'ready' })
const mediaFailedTrigger = pollingMediaTrigger('media_failed', 'Media Failed', 'Poll JWP media and emit records that newly reach a failed/error status.', (previous, current) => previous?.status !== current.status && ['failed', 'error'].includes(String(current.status ?? '').toLowerCase()), { id: 'abc123', status: 'failed' })

export const jwplayer = createPiece({
  displayName: 'JW Player',
  description: 'JWP/JW Player video platform management for sites, media, uploads, renditions, players, playlists, live streams, channels, advertising, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/jwplayer.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    description: 'JWP Management API v2 bearer API secret. Optionally set a default site ID and webhook secret.',
    required: true,
    props: {
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', description: 'JWP Management API secret sent as Authorization: Bearer <secret>.', required: true }),
      defaultSiteId: Property.ShortText({ displayName: 'Default Site ID', description: 'Optional JWP site/property ID used when an action leaves Site ID blank.', required: false }),
      webhookSecret: PieceAuth.SecretText({ displayName: 'Webhook Secret', description: 'Optional JWP webhook secret for verifying Authorization bearer JWT deliveries.', required: false }),
    },
  }),
  actions: [
    listSitesAction,
    getSiteAction,
    listMediaAction,
    getMediaAction,
    createMediaAction,
    updateMediaAction,
    deleteMediaAction,
    reuploadMediaAction,
    createMediaClipAction,
    listMediaOriginalsAction,
    getMediaOriginalAction,
    listMediaRenditionsAction,
    getMediaRenditionAction,
    listTextRenditionsAction,
    createTextRenditionAction,
    updateTextRenditionAction,
    deleteTextRenditionAction,
    listAudioRenditionsAction,
    createAudioRenditionAction,
    deleteAudioRenditionAction,
    listImagesAction,
    createImageAction,
    updateImageAction,
    deleteImageAction,
    listImportsAction,
    getImportAction,
    createImportAction,
    updateImportAction,
    deleteImportAction,
    listPlayersAction,
    getPlayerAction,
    createPlayerAction,
    updatePlayerAction,
    deletePlayerAction,
    listPlayerLogosAction,
    createPlayerLogoAction,
    deletePlayerLogoAction,
    listPlaylistsAction,
    getPlaylistAction,
    createPlaylistAction,
    createManualPlaylistAction,
    updatePlaylistAction,
    deletePlaylistAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    listAppConfigsAction,
    getAppConfigAction,
    createAppConfigAction,
    updateAppConfigAction,
    deleteAppConfigAction,
    listLiveStreamsAction,
    getLiveStreamAction,
    createLiveStreamAction,
    updateLiveStreamAction,
    startLiveStreamAction,
    goLiveStreamAction,
    stopLiveStreamAction,
    destroyLiveStreamAction,
    setLiveStreamIngestAction,
    removeLiveStreamIngestAction,
    clipLiveStreamAction,
    listLiveIngestEndpointsAction,
    getLiveIngestEndpointAction,
    getLiveIngestAvailabilityAction,
    listLiveSecretsAction,
    createLiveSecretAction,
    deleteLiveSecretAction,
    listChannelsAction,
    getChannelAction,
    createChannelAction,
    updateChannelAction,
    deleteChannelAction,
    enableChannelAction,
    disableChannelAction,
    listChannelEventsAction,
    createChannelEventAction,
    updateChannelEventAction,
    publishChannelEventAction,
    clipChannelEventAction,
    listAdSchedulesAction,
    createAdScheduleAction,
    updateAdScheduleAction,
    deleteAdScheduleAction,
    listPlayerBiddingConfigsAction,
    createPlayerBiddingConfigAction,
    updatePlayerBiddingConfigAction,
    deletePlayerBiddingConfigAction,
    buildDeliveryUrlsAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    mediaWebhookEventTrigger,
    liveWebhookEventTrigger,
    mediaCreatedOrUpdatedTrigger,
    mediaReadyTrigger,
    mediaFailedTrigger,
  ],
})
