import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type Store = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const BASE_URL = 'https://developer.dacast.com'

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

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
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

async function dacastRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const apiKey = String(auth ?? '').trim()
  if (!apiKey) throw new Error('Dacast API key is required.')
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Dacast API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Dacast API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_URL) throw new Error('Dacast API path escaped the developer.dacast.com host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      'X-Api-Key': apiKey,
      'X-Format': 'default',
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Dacast API error (${response.status}): ${errorText(payload)}`)
  return payload
}

const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const perPageProp = Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 })
const payloadProp = Property.Json({ displayName: 'Payload', description: 'Provider JSON body for this documented Dacast endpoint.', required: false })

function listQuery(props: JsonObject): JsonObject {
  return clean({
    page: props.page ?? 1,
    per_page: props.perPage ?? props.per_page ?? 50,
    title: props.title,
    online: props.online,
    start_date: props.startDate,
    end_date: props.endDate,
    stream_id: props.streamId,
  })
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: InputPropertyMap = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      page: pageProp,
      perPage: perPageProp,
      ...extraProps,
    },
    async run(context) {
      return dacastRequest(context.auth, path, 'GET', { query: listQuery(context.propsValue as JsonObject) })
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
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return dacastRequest(context.auth, path(encodeSegment(props[idKey], idLabel)))
    },
  })
}

function payloadAction(name: string, displayName: string, description: string, method: string, path: (props: JsonObject) => string, props: InputPropertyMap, body: (props: JsonObject) => JsonObject = values => jsonObject(values.payload, 'Payload')) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return dacastRequest(context.auth, path(values), method, { body: body(values) })
    },
  })
}

function deleteAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string, props: JsonObject) => string, confirmationWord: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${confirmationWord} followed by the ${idLabel}.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { confirmation: string }
      if (props.confirmation !== `${confirmationWord} ${props[idKey]}`) throw new Error(`Confirmation must match ${confirmationWord} <${idKey}>.`)
      return dacastRequest(context.auth, path(encodeSegment(props[idKey], idLabel), props), 'DELETE')
    },
  })
}

const listOnlineStreamsAction = listAction('list_online_streams', 'List Online Streams', 'List Dacast live channels that are currently online.', '/v2/online-channels', {
  title: Property.ShortText({ displayName: 'Title Search', required: false }),
})

const createStreamAction = payloadAction(
  'create_stream',
  'Create Stream',
  'Create a Dacast live stream channel.',
  'POST',
  () => '/v2/channel',
  {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: false,
      options: { options: ['europe', 'north_america', 'asia_pacific'].map(value => ({ label: value, value })) },
    }),
    channelType: Property.StaticDropdown({
      displayName: 'Channel Type',
      required: false,
      defaultValue: 'transmux',
      options: { options: ['transmux', 'fhd-transcode', 'hd-transcode', 'sd-transcode', 'hls'].map(value => ({ label: value, value })) },
    }),
    renditionCount: Property.Number({ displayName: 'Rendition Count', required: false }),
    online: Property.Checkbox({ displayName: 'Online', required: false, defaultValue: true }),
    liveRecordingEnabled: Property.Checkbox({ displayName: 'Live Recording Enabled', required: false, defaultValue: false }),
    liveDvrEnabled: Property.Checkbox({ displayName: 'Live DVR Enabled', required: false, defaultValue: false }),
    payload: payloadProp,
  },
  props => clean({
    title: props.title,
    description: props.description,
    region: props.region,
    channel_type: props.channelType,
    rendition_count: props.renditionCount,
    online: props.online,
    live_recording_enabled: props.liveRecordingEnabled,
    live_dvr_enabled: props.liveDvrEnabled,
    ...jsonObject(props.payload, 'Payload'),
  }),
)

const lookupStreamAction = getAction('lookup_stream', 'Lookup Stream', 'Get one Dacast live stream channel.', 'streamId', 'Stream ID', id => `/v2/channel/${id}`)

const switchStreamIngestAction = payloadAction(
  'switch_stream_ingest',
  'Switch Stream Ingest',
  'Switch a supported Dacast stream between ingest versions.',
  'POST',
  props => `/v2/channel/${encodeSegment(props.streamId, 'Stream ID')}/switch-ingest`,
  {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    payload: payloadProp,
  },
)

const listSimulcastDestinationsAction = getAction('list_simulcast_destinations', 'List Simulcast Destinations', 'List simulcast destinations for a Dacast live stream.', 'streamId', 'Stream ID', id => `/v2/channel/${id}/simulcast-destinations`)
const addSimulcastDestinationAction = payloadAction(
  'add_simulcast_destination',
  'Add Simulcast Destination',
  'Add an RTMP simulcast destination to a Dacast live stream.',
  'POST',
  props => `/v2/channel/${encodeSegment(props.streamId, 'Stream ID')}/simulcast-destinations`,
  {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.LongText({ displayName: 'RTMP URL', required: false }),
    streamKey: Property.ShortText({ displayName: 'Stream Key', required: false }),
    payload: payloadProp,
  },
  props => clean({ name: props.name, url: props.url, stream_key: props.streamKey, ...jsonObject(props.payload, 'Payload') }),
)
const deleteSimulcastDestinationAction = createAction({
  name: 'delete_simulcast_destination',
  displayName: 'Delete Simulcast Destination',
  description: 'Delete a simulcast destination from a Dacast live stream.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    destinationId: Property.ShortText({ displayName: 'Destination ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the destination ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.destinationId}`) throw new Error('Confirmation must match DELETE <destinationId>.')
    return dacastRequest(context.auth, `/v2/channel/${encodeSegment(props.streamId, 'Stream ID')}/simulcast-destinations/${encodeSegment(props.destinationId, 'Destination ID')}`, 'DELETE')
  },
})

const listVideosAction = listAction('list_videos', 'List Videos', 'List Dacast VOD assets with search and date filters.', '/v2/vod', {
  title: Property.ShortText({ displayName: 'Title Search', required: false }),
  online: Property.Checkbox({ displayName: 'Online', required: false }),
  startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
  endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  streamId: Property.ShortText({ displayName: 'Stream ID', required: false }),
})
const lookupVideoAction = getAction('lookup_video', 'Lookup Video', 'Get one Dacast VOD asset.', 'videoId', 'Video ID', id => `/v2/videos/${id}`)

const createVideoAction = payloadAction(
  'create_video',
  'Create Video Upload',
  'Create a Dacast VOD upload and return the cURL or AJAX/S3 upload signature details.',
  'POST',
  () => '/v2/vod',
  {
    uploadType: Property.StaticDropdown({ displayName: 'Upload Type', required: true, defaultValue: 'curl', options: { options: ['curl', 'ajax'].map(value => ({ label: value, value })) } }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    source: Property.LongText({ displayName: 'Source', required: false }),
    callbackUrl: Property.LongText({ displayName: 'Callback URL', required: false }),
    autoEncoding: Property.Checkbox({ displayName: 'Auto Encoding', required: false, defaultValue: true }),
    payload: payloadProp,
  },
  props => clean({
    upload_type: props.uploadType,
    title: props.title,
    source: props.source,
    callback_url: props.callbackUrl,
    auto_encoding: props.autoEncoding,
    'auto-encoding': props.autoEncoding,
    ...jsonObject(props.payload, 'Payload'),
  }),
)

const initiateMultipartUploadAction = payloadAction(
  'initiate_multipart_upload',
  'Initiate Multipart Upload',
  'Start a Dacast multipart VOD upload.',
  'POST',
  () => '/v2/vod/upload/init-multipart',
  {
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: false }),
    payload: payloadProp,
  },
  props => clean({ filename: props.fileName, file_size: props.fileSize, ...jsonObject(props.payload, 'Payload') }),
)
const getMultipartPresignedUrlsAction = payloadAction('get_multipart_presigned_urls', 'Get Multipart Presigned URLs', 'Generate Dacast/S3 presigned URLs for multipart VOD upload parts.', 'POST', () => '/v2/vod/upload/signatures/multipart', {
  uploadId: Property.ShortText({ displayName: 'Upload ID', required: false }),
  videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
  partNumbers: Property.LongText({ displayName: 'Part Numbers JSON Array', required: false }),
  payload: payloadProp,
}, props => clean({ upload_id: props.uploadId, vod_id: props.videoId, part_numbers: jsonArray(props.partNumbers, 'Part Numbers'), ...jsonObject(props.payload, 'Payload') }))
const completeMultipartUploadAction = payloadAction('complete_multipart_upload', 'Complete Multipart Upload', 'Complete a Dacast multipart VOD upload after all parts have been uploaded to S3.', 'POST', () => '/v2/vod/upload/complete-multipart', {
  uploadId: Property.ShortText({ displayName: 'Upload ID', required: false }),
  videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
  parts: Property.LongText({ displayName: 'Parts JSON Array', description: 'Array of uploaded parts and ETags returned by S3.', required: false }),
  payload: payloadProp,
}, props => clean({ upload_id: props.uploadId, vod_id: props.videoId, parts: jsonArray(props.parts, 'Parts'), ...jsonObject(props.payload, 'Payload') }))

const deleteVideoSourceAction = deleteAction('delete_video_source', 'Delete Video Source', 'Delete the source file for a Dacast VOD while keeping renditions.', 'videoId', 'Video ID', id => `/v2/videos/${id}/source`, 'DELETE_SOURCE')
const deleteRenditionAction = createAction({
  name: 'delete_rendition',
  displayName: 'Delete Rendition',
  description: 'Delete one rendition from a Dacast VOD asset.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    renditionId: Property.ShortText({ displayName: 'Rendition ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the rendition ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.renditionId}`) throw new Error('Confirmation must match DELETE <renditionId>.')
    return dacastRequest(context.auth, `/v2/videos/${encodeSegment(props.videoId, 'Video ID')}/renditions/${encodeSegment(props.renditionId, 'Rendition ID')}`, 'DELETE')
  },
})

const createBulkUploadAction = payloadAction('create_bulk_upload', 'Create Bulk Upload', 'Create a Dacast bulk VOD upload job from an external source.', 'POST', () => '/v2/bulk-uploads', {
  sourceUrl: Property.LongText({ displayName: 'Source URL', required: false }),
  payload: payloadProp,
}, props => clean({ source_url: props.sourceUrl, ...jsonObject(props.payload, 'Payload') }))
const listBulkUploadsAction = listAction('list_bulk_uploads', 'List Bulk Uploads', 'List Dacast bulk upload jobs.', '/v2/bulk-uploads')
const lookupBulkUploadAction = getAction('lookup_bulk_upload', 'Lookup Bulk Upload', 'Get a Dacast bulk upload job.', 'jobId', 'Job ID', id => `/v2/bulk-uploads/${id}`)

const createPlaylistAction = payloadAction('create_playlist', 'Create Playlist', 'Create a Dacast playlist.', 'POST', () => '/v2/playlists', {
  title: Property.ShortText({ displayName: 'Title', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  online: Property.Checkbox({ displayName: 'Online', required: false }),
  payload: payloadProp,
}, props => clean({ title: props.title, description: props.description, online: props.online, ...jsonObject(props.payload, 'Payload') }))
const setPlaylistContentAction = payloadAction('set_playlist_content', 'Set Playlist Content', 'Set or reorder the VOD/channel content inside a Dacast playlist.', 'PUT', props => `/v2/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}/content`, {
  playlistId: Property.ShortText({ displayName: 'Playlist ID', required: true }),
  content: Property.LongText({ displayName: 'Content JSON Array', required: false }),
  positions: Property.LongText({ displayName: 'Positions JSON Array', required: false }),
  payload: payloadProp,
}, props => clean({ content: hasValue(props.content) ? JSON.stringify(jsonArray(props.content, 'Content')) : undefined, positions: hasValue(props.positions) ? JSON.stringify(jsonArray(props.positions, 'Positions')) : undefined, ...jsonObject(props.payload, 'Payload') }))

const listEncodingPresetsAction = createAction({
  name: 'list_encoding_presets',
  displayName: 'List Encoding Presets',
  description: 'List Dacast encoding presets.',
  requireAuth: true,
  props: {},
  async run(context) {
    return dacastRequest(context.auth, '/v2/settings/presets')
  },
})
const lookupRecipesAction = createAction({
  name: 'lookup_recipes',
  displayName: 'Lookup Recipes',
  description: 'List recipes available to the Dacast account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return dacastRequest(context.auth, '/v2/settings/recipes')
  },
})

const getEmbedCodeAction = createAction({
  name: 'get_embed_code',
  displayName: 'Get Embed Code',
  description: 'Get a Dacast JavaScript or iframe embed code for VOD, live channel, or playlist content.',
  requireAuth: true,
  props: {
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: true,
      options: { options: [
        { label: 'Video on demand', value: 'vod' },
        { label: 'Live channel', value: 'channel' },
        { label: 'Playlist', value: 'playlist' },
      ] },
    }),
    contentId: Property.ShortText({ displayName: 'Content ID', required: true }),
    embedType: Property.StaticDropdown({
      displayName: 'Embed Type',
      required: true,
      defaultValue: 'javascript',
      options: { options: ['javascript', 'iframe'].map(value => ({ label: value, value })) },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { contentType: string; embedType: string }
    const resource = props.contentType === 'playlist' ? 'playlist' : props.contentType
    return dacastRequest(context.auth, `/v2/${resource}/${encodeSegment(props.contentId, 'Content ID')}/embed/${encodeSegment(props.embedType, 'Embed Type')}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Dacast API call under documented v2 video, live, playlist, settings, and bulk upload families.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Dacast API path, for example /v2/vod.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { method: string; path: string }
    const normalized = props.path.startsWith('/') ? props.path : `/${props.path}`
    const allowed = ['/v2/channel', '/v2/online-channels', '/v2/vod', '/v2/videos', '/v2/bulk-uploads', '/v2/playlists', '/v2/playlist', '/v2/settings']
    if (!allowed.some(prefix => normalized.startsWith(prefix))) throw new Error(`Custom Dacast path must start with one of: ${allowed.join(', ')}.`)
    return dacastRequest(context.auth, normalized, props.method, {
      query: jsonObject(props.query, 'Query Parameters'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function itemList(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const candidate = payload.data ?? payload.items ?? payload.results ?? payload.videos ?? payload.channels ?? payload.bulk_uploads
  if (Array.isArray(candidate)) return candidate.filter(isObject)
  return []
}

function itemFingerprint(item: JsonObject): JsonObject {
  return {
    id: item.id ?? item.uuid ?? item.asset_id,
    title: item.title,
    online: item.online,
    status: item.status ?? item.state,
    updated: item.save_date ?? item.updated_at ?? item.updated,
    created: item.creation_date ?? item.created_at ?? item.created,
  }
}

async function listVideosForPolling(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  return itemList(await dacastRequest(auth, '/v2/vod', 'GET', { query: listQuery({ ...props, page: 1, perPage: props.limit ?? 50 }) }))
}

async function listOnlineStreamsForPolling(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  return itemList(await dacastRequest(auth, '/v2/online-channels', 'GET', { query: listQuery({ ...props, page: 1, perPage: props.limit ?? 50 }) }))
}

async function listBulkUploadsForPolling(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  return itemList(await dacastRequest(auth, '/v2/bulk-uploads', 'GET', { query: listQuery({ ...props, page: 1, perPage: props.limit ?? 50 }) }))
}

function pollingTrigger(name: string, displayName: string, description: string, storeKey: string, list: (auth: unknown, props: JsonObject) => Promise<JsonObject[]>, predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      title: Property.ShortText({ displayName: 'Title Search', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const items = await list(ctx.auth, ctx.propsValue)
      await ctx.store.put(`dacast:${storeKey}`, Object.fromEntries(items.map(item => [String(item.id ?? item.uuid ?? item.asset_id), itemFingerprint(item)])))
    },
    async onDisable(context) {
      const ctx = context as unknown as { store: Store }
      await ctx.store.delete(`dacast:${storeKey}`)
    },
    async run(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const previous = await ctx.store.get(`dacast:${storeKey}`) as Record<string, JsonObject> | undefined
      const items = await list(ctx.auth, ctx.propsValue)
      const next = Object.fromEntries(items.map(item => [String(item.id ?? item.uuid ?? item.asset_id), itemFingerprint(item)]))
      await ctx.store.put(`dacast:${storeKey}`, next)
      if (!previous) return []
      return items.filter(item => predicate(previous[String(item.id ?? item.uuid ?? item.asset_id)], item))
    },
  })
}

const uploadCallbackReceivedTrigger = createTrigger({
  name: 'upload_callback_received',
  displayName: 'Upload Callback Received',
  description: 'Receive a Dacast VOD upload callback when a create-video callback URL points to this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'video-id', title: 'Uploaded video', status: 'ready' },
  async onEnable(context) {
    await context.store.put('dacast:upload_callback_url', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('dacast:upload_callback_url')
  },
  async run(context) {
    const payload = isObject(context.payload) ? context.payload as JsonObject : {}
    return [isObject(payload.body) ? payload.body : payload]
  },
})

const videoCreatedOrUpdatedTrigger = pollingTrigger('video_created_or_updated', 'Video Created Or Updated', 'Poll Dacast VOD assets and emit new or changed videos after the initial baseline.', 'videos', listVideosForPolling, (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)), { id: 'video-id', title: 'Product demo' })
const streamCameOnlineTrigger = pollingTrigger('stream_came_online', 'Stream Came Online', 'Poll Dacast online channels and emit channels that newly appear online after the initial baseline.', 'online_streams', listOnlineStreamsForPolling, previous => !previous, { id: 'stream-id', title: 'Live launch', online: true })
const bulkUploadStatusChangedTrigger = pollingTrigger('bulk_upload_status_changed', 'Bulk Upload Status Changed', 'Poll Dacast bulk upload jobs and emit jobs whose status changes after the initial baseline.', 'bulk_uploads', listBulkUploadsForPolling, (previous, current) => previous?.status !== itemFingerprint(current).status, { id: 'job-id', status: 'completed' })

export const dacast = createPiece({
  displayName: 'Dacast',
  description: 'Dacast live streaming and VOD management for channels, video uploads, bulk imports, playlists, embeds, and polling automation.',
  logoUrl: 'https://weavz.io/integrations/dacast.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Dacast API key sent in the X-Api-Key header.',
    required: true,
  }),
  actions: [
    listOnlineStreamsAction,
    createStreamAction,
    lookupStreamAction,
    switchStreamIngestAction,
    listSimulcastDestinationsAction,
    addSimulcastDestinationAction,
    deleteSimulcastDestinationAction,
    listVideosAction,
    lookupVideoAction,
    createVideoAction,
    initiateMultipartUploadAction,
    getMultipartPresignedUrlsAction,
    completeMultipartUploadAction,
    deleteVideoSourceAction,
    deleteRenditionAction,
    createBulkUploadAction,
    listBulkUploadsAction,
    lookupBulkUploadAction,
    createPlaylistAction,
    setPlaylistContentAction,
    listEncodingPresetsAction,
    lookupRecipesAction,
    getEmbedCodeAction,
    customApiCallAction,
  ],
  triggers: [
    uploadCallbackReceivedTrigger,
    videoCreatedOrUpdatedTrigger,
    streamCameOnlineTrigger,
    bulkUploadStatusChangedTrigger,
  ],
})
