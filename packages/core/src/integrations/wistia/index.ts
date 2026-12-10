import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE_URL = 'https://api.wistia.com/v1'
const UPLOAD_BASE_URL = 'https://upload.wistia.com'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function wistiaRequest(token: string, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(body)) {
      if (hasValue(value)) params.set(key, String(value))
    }
    requestBody = params
  }
  const response = await fetch(`${API_BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Wistia API error (${response.status}): ${payload?.error ?? payload?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

async function wistiaUpload(token: string, path: string, body: JsonObject, queryParams?: JsonObject) {
  const form = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    if (hasValue(value)) form.set(key, String(value))
  }
  const response = await fetch(`${UPLOAD_BASE_URL}${appendQuery(path, queryParams)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Wistia Upload API error (${response.status}): ${payload?.error ?? payload?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Wistia projects/folders with pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', description: 'name, mediaCount, created, or updated.', required: false }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [
        { label: 'Ascending', value: '1' },
        { label: 'Descending', value: '0' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; perPage?: number; sortBy?: string; sortDirection?: string }
    return wistiaRequest(context.auth as unknown as string, '/projects.json', 'GET', undefined, {
      page: props.page ?? 1,
      per_page: props.perPage ?? 25,
      sort_by: props.sortBy,
      sort_direction: props.sortDirection,
    })
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get one Wistia project/folder and the media it contains.',
  requireAuth: true,
  props: {
    projectHashedId: Property.ShortText({ displayName: 'Project Hashed ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectHashedId: string }
    return wistiaRequest(context.auth as unknown as string, `/projects/${encodeSegment(props.projectHashedId)}.json`)
  },
})

const listMediasAction = createAction({
  name: 'list_medias',
  displayName: 'List Media',
  description: 'List Wistia media. Response can include thumbnails and status; use project filtering to keep results narrow.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    projectId: Property.ShortText({ displayName: 'Project Hashed ID', required: false }),
    type: Property.ShortText({ displayName: 'Media Type', description: 'Example: Video.', required: false }),
    name: Property.ShortText({ displayName: 'Name Filter', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [
        { label: 'Ascending', value: '1' },
        { label: 'Descending', value: '0' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; perPage?: number; projectId?: string; type?: string; name?: string; sortBy?: string; sortDirection?: string }
    return wistiaRequest(context.auth as unknown as string, '/medias.json', 'GET', undefined, {
      page: props.page ?? 1,
      per_page: props.perPage ?? 25,
      project_id: props.projectId,
      type: props.type,
      name: props.name,
      sort_by: props.sortBy,
      sort_direction: props.sortDirection,
    })
  },
})

const getMediaAction = createAction({
  name: 'get_media',
  displayName: 'Get Media',
  description: 'Get details for one Wistia media item.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string }
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}.json`)
  },
})

const uploadMediaFromUrlAction = createAction({
  name: 'upload_media_from_url',
  displayName: 'Upload Media From URL',
  description: 'Import a web-hosted video into Wistia by URL. Use only approved URLs for sensitive media; Wistia fetches the URL asynchronously.',
  requireAuth: true,
  props: {
    url: Property.LongText({ displayName: 'Media URL', required: true }),
    projectId: Property.ShortText({ displayName: 'Project Hashed ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    contactId: Property.Number({ displayName: 'Contact ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { url: string; projectId?: string; name?: string; description?: string; contactId?: number }
    return wistiaUpload(context.auth as unknown as string, '/', cleanObject({
      url: props.url,
      project_id: props.projectId,
      name: props.name,
      description: props.description,
      contact_id: props.contactId,
    }))
  },
})

const updateMediaMetadataAction = createAction({
  name: 'update_media_metadata',
  displayName: 'Update Media Metadata',
  description: 'Update Wistia media title, description, or project placement.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    projectId: Property.ShortText({ displayName: 'Project Hashed ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string; name?: string; description?: string; projectId?: string }
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}.json`, 'PUT', cleanObject({
      name: props.name,
      description: props.description,
      project_id: props.projectId,
    }))
  },
})

const getMediaStatsAction = createAction({
  name: 'get_media_stats',
  displayName: 'Get Media Stats',
  description: 'Get aggregated stats for one Wistia media item.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string }
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}/stats.json`)
  },
})

const listCaptionsAction = createAction({
  name: 'list_captions',
  displayName: 'List Captions',
  description: 'List captions for one Wistia video.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string }
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}/captions.json`)
  },
})

const getCaptionAction = createAction({
  name: 'get_caption',
  displayName: 'Get Caption',
  description: 'Get one Wistia caption track by language code.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
    language: Property.ShortText({ displayName: 'Language Code', description: 'Three-letter ISO-639-2 language code such as eng.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string; language: string }
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}/captions/${encodeSegment(props.language)}.json`)
  },
})

const createOrUpdateCaptionAction = createAction({
  name: 'create_or_update_caption',
  displayName: 'Create Or Update Caption',
  description: 'Create or replace a Wistia SRT caption track.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
    language: Property.ShortText({ displayName: 'Language Code', description: 'Three-letter ISO-639-2 language code such as eng.', required: false }),
    captionFile: Property.LongText({ displayName: 'SRT Caption Text', required: true }),
    replaceExisting: Property.Checkbox({ displayName: 'Replace Existing Caption', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string; language?: string; captionFile: string; replaceExisting?: boolean }
    if (props.replaceExisting && !props.language) throw new Error('Language Code is required when replacing an existing caption.')
    const path = props.replaceExisting
      ? `/medias/${encodeSegment(props.mediaHashedId)}/captions/${encodeSegment(props.language ?? '')}.json`
      : `/medias/${encodeSegment(props.mediaHashedId)}/captions.json`
    return wistiaRequest(context.auth as unknown as string, path, props.replaceExisting ? 'PUT' : 'POST', cleanObject({
      language: props.language,
      caption_file: props.captionFile,
    }))
  },
})

const updateThumbnailFromUrlAction = createAction({
  name: 'update_thumbnail_from_url',
  displayName: 'Update Thumbnail From URL',
  description: 'Update a Wistia media thumbnail from a remote image URL.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
    imageUrl: Property.LongText({ displayName: 'Image URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string; imageUrl: string }
    return wistiaUpload(context.auth as unknown as string, '/thumbnail', { url: props.imageUrl }, { media_id: props.mediaHashedId })
  },
})

const deleteMediaAction = createAction({
  name: 'delete_media',
  displayName: 'Delete Media',
  description: 'Delete one Wistia media item by exact hashed ID. Requires a matching confirmation value.',
  requireAuth: true,
  props: {
    mediaHashedId: Property.ShortText({ displayName: 'Media Hashed ID', required: true }),
    confirmMediaHashedId: Property.ShortText({ displayName: 'Confirm Media Hashed ID', description: 'Must exactly match Media Hashed ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaHashedId: string; confirmMediaHashedId: string }
    if (props.mediaHashedId !== props.confirmMediaHashedId) throw new Error('Confirm Media Hashed ID must exactly match Media Hashed ID.')
    return wistiaRequest(context.auth as unknown as string, `/medias/${encodeSegment(props.mediaHashedId)}.json`, 'DELETE')
  },
})

const mediaChangedTrigger = createTrigger({
  name: 'media_changed',
  displayName: 'Media Changed',
  description: 'Polls Wistia media and emits media created or updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project Hashed ID', required: false }),
  },
  sampleData: {
    hashed_id: 'abc123defg',
    name: 'Launch video',
    status: 'ready',
    updated: '2026-06-21T12:00:00+00:00',
    _dedupe_key: 'abc123defg:2026-06-21T12:00:00+00:00',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { projectId?: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    const now = new Date().toISOString()
    const medias = await wistiaRequest(context.auth as unknown as string, '/medias.json', 'GET', undefined, {
      project_id: props.projectId,
      page: 1,
      per_page: 100,
      sort_by: 'updated',
      sort_direction: '0',
    }) as JsonObject[]
    await context.store.put('lastPoll', now)
    const cutoff = new Date(lastPoll)
    return medias
      .filter((media) => new Date(String(media.updated ?? media.created ?? 0)) > cutoff)
      .map((media) => ({ ...media, _dedupe_key: `${media.hashed_id ?? media.hashedId ?? media.id}:${media.updated ?? media.created ?? now}` }))
  },
})

const webhookInstructions = `## Setup Instructions

In Wistia account settings, open Webhooks, set the POST URL below, configure your Secret Key in Wistia, and select the video events to send. This trigger returns the parsed payload body; signature verification is not performed because this runtime does not expose raw request bodies to integration triggers.

Webhook URL: \`{{webhookUrl}}\`
`

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receives Wistia webhook events for video and viewer activity.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    event: 'media.updated',
    media: { hashed_id: 'abc123defg', name: 'Launch video' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const wistia = createPiece({
  displayName: 'Wistia',
  description: 'Video hosting, marketing analytics, captions, thumbnails, and webhooks',
  logoUrl: 'https://weavz.io/integrations/wistia.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Wistia API token with the required Data API and Upload API permissions.',
    required: true,
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listMediasAction,
    getMediaAction,
    uploadMediaFromUrlAction,
    updateMediaMetadataAction,
    getMediaStatsAction,
    listCaptionsAction,
    getCaptionAction,
    createOrUpdateCaptionAction,
    updateThumbnailFromUrlAction,
    deleteMediaAction,
  ],
  triggers: [mediaChangedTrigger, webhookEventReceivedTrigger],
})
