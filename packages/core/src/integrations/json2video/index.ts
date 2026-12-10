import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.json2video.com/v2'

type JsonRecord = Record<string, unknown>

function json2videoToken(auth: unknown): string {
  return secretTextValue(auth, 'JSON2Video API key')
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

async function json2videoRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      'x-api-key': json2videoToken(auth),
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`JSON2Video API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra JSON2Video request fields from the current API schema.',
  required: false,
})

const createMovie = createAction({
  name: 'create_movie',
  displayName: 'Create Movie',
  description: 'Submit a JSON2Video movie render from Movie JSON.',
  requireAuth: true,
  props: {
    movie: Property.Json({ displayName: 'Movie JSON', description: 'Full JSON2Video Movie payload.', required: true }),
    webhookUrl: Property.ShortText({
      displayName: 'Webhook URL',
      description: 'Optional webhook destination appended to exports. JSON2Video webhooks are unsigned; polling triggers verify by re-fetching.',
      required: false,
    }),
    webhookContentType: Property.StaticDropdown({
      displayName: 'Webhook Content Type',
      required: false,
      defaultValue: 'application/json',
      options: {
        options: [
          { label: 'JSON', value: 'application/json' },
          { label: 'Form URL Encoded', value: 'application/x-www-form-urlencoded' },
        ],
      },
    }),
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    const movie = {
      ...jsonObject(props.movie, 'Movie JSON'),
      ...jsonObject(props.advancedFields, 'Advanced Fields'),
    }
    if (props.webhookUrl) {
      const exportsValue = Array.isArray(movie.exports) ? movie.exports : [{}]
      movie.exports = exportsValue.map(item => {
        const exportObject = isRecord(item) ? item : {}
        const destinations = Array.isArray(exportObject.destinations) ? exportObject.destinations : []
        return {
          ...exportObject,
          destinations: [
            ...destinations,
            { type: 'webhook', endpoint: props.webhookUrl, 'content-type': props.webhookContentType || 'application/json' },
          ],
        }
      })
    }
    return json2videoRequest(context.auth, '/movies', { method: 'POST', body: movie })
  },
})

const getMovie = createAction({
  name: 'get_movie',
  displayName: 'Get Movie',
  description: 'Get a JSON2Video movie by project ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    simple: Property.Checkbox({ displayName: 'Simple Response', description: 'Remove original Movie JSON payload from response.', required: false, defaultValue: true }),
  },
  async run(context) {
    const { projectId, simple } = context.propsValue as { projectId: string; simple?: boolean }
    return json2videoRequest(context.auth, '/movies', { query: { project: projectId, format: simple === false ? undefined : 'simple' } })
  },
})

const listMovies = createAction({
  name: 'list_movies',
  displayName: 'List Movies',
  description: 'List JSON2Video projects with date range and cursor pagination.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'ISO-8601 start date. Defaults to the first day of the current month.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO-8601 end date. Maximum range is 93 days.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    simple: Property.Checkbox({ displayName: 'Simple Response', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as any
    return json2videoRequest(context.auth, '/movies', {
      query: {
        from: props.from,
        to: props.to,
        limit: props.limit,
        next_token: props.nextToken,
        format: props.simple === false ? undefined : 'simple',
      },
    })
  },
})

const listTemplates = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List JSON2Video templates.',
  requireAuth: true,
  props: {},
  async run(context) {
    return json2videoRequest(context.auth, '/templates')
  },
})

const createOrUpdateTemplate = createAction({
  name: 'create_or_update_template',
  displayName: 'Create or Update Template',
  description: 'Create or update a JSON2Video template.',
  requireAuth: true,
  props: {
    template: Property.Json({ displayName: 'Template Body', required: true }),
  },
  async run(context) {
    const { template } = context.propsValue as { template: unknown }
    return json2videoRequest(context.auth, '/templates', { method: 'POST', body: jsonObject(template, 'Template Body') })
  },
})

const deleteTemplate = createAction({
  name: 'delete_template',
  displayName: 'Delete Template',
  description: 'Delete a JSON2Video template.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID or Name', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the template ID or name.', required: true }),
  },
  async run(context) {
    const { templateId, confirmation } = context.propsValue as { templateId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${templateId}`)
    return json2videoRequest(context.auth, '/templates', { method: 'DELETE', body: { id: templateId } })
  },
})

const getStorageInfo = createAction({
  name: 'get_storage_info',
  displayName: 'Get Storage Info',
  description: 'Get JSON2Video media storage usage and billing state.',
  requireAuth: true,
  props: {},
  async run(context) {
    return json2videoRequest(context.auth, '/media')
  },
})

const getMediaFile = createAction({
  name: 'get_media_file',
  displayName: 'Get Media File',
  description: 'Get metadata for a JSON2Video media file.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'File Path', description: 'Path such as videos/clip.mp4.', required: true }),
  },
  async run(context) {
    const { path } = context.propsValue as { path: string }
    return json2videoRequest(context.auth, '/media/file', { query: { path } })
  },
})

const listMediaFolder = createAction({
  name: 'list_media_folder',
  displayName: 'List Media Folder',
  description: 'List folder contents or a folder tree from JSON2Video media storage.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder', required: false }),
    tree: Property.Checkbox({ displayName: 'Tree', required: false, defaultValue: false }),
    type: Property.StaticDropdown({
      displayName: 'Media Type',
      required: false,
      options: {
        options: [
          { label: 'Image', value: 'image' },
          { label: 'Video', value: 'video' },
          { label: 'Audio', value: 'audio' },
          { label: 'Other', value: 'other' },
        ],
      },
    }),
    query: Property.ShortText({ displayName: 'Filename Search', required: false }),
    page: Property.Number({ displayName: 'Page', description: 'Zero-based page index.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    return json2videoRequest(context.auth, '/media/folder', {
      query: {
        folder: props.folder,
        path: props.folder,
        tree: props.tree ? 'true' : undefined,
        type: props.type,
        q: props.query,
        page: props.page,
        page_size: props.pageSize,
      },
    })
  },
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Request a JSON2Video presigned upload URL, PUT the file bytes, and return the media URL.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URI, base64 payload, Blob, or inline file object.', required: true }),
    name: Property.ShortText({ displayName: 'Filename', description: 'Filename to register in JSON2Video media storage.', required: false }),
    folder: Property.ShortText({ displayName: 'Folder', description: 'Target folder. Use temp for temporary media.', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media to JSON2Video storage.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload media.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.name || 'json2video-upload' })
    const name = props.name || resolved.filename
    const contentType = props.contentType || resolved.mimeType
    const upload = await json2videoRequest<JsonRecord>(context.auth, '/media/file', {
      method: 'POST',
      body: cleanObject({
        name,
        contentType,
        size: resolved.bytes.byteLength,
        folder: props.folder,
      }),
    })
    const uploadUrl = typeof upload.uploadUrl === 'string' ? upload.uploadUrl : ''
    if (!uploadUrl) throw new Error(`JSON2Video did not return an uploadUrl: ${JSON.stringify(upload)}`)
    const response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: new Blob([resolved.bytes], { type: contentType }),
    })
    const text = await response.text().catch(() => '')
    if (!response.ok) throw new Error(`JSON2Video presigned upload error (${response.status}): ${text || response.statusText}`)
    return {
      ...upload,
      uploaded: true,
      name,
      folder: props.folder || '',
      contentType,
      size: resolved.bytes.byteLength,
    }
  },
})

const createMediaFolder = createAction({
  name: 'create_media_folder',
  displayName: 'Create Media Folder',
  description: 'Create a JSON2Video media folder marker.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder', required: true }),
  },
  async run(context) {
    const { folder } = context.propsValue as { folder: string }
    return json2videoRequest(context.auth, '/media/folder', { method: 'POST', body: { folder } })
  },
})

const moveMediaFile = createAction({
  name: 'move_media_file',
  displayName: 'Move Media File',
  description: 'Move a JSON2Video media file between folders.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Filename', required: true }),
    folder: Property.ShortText({ displayName: 'Source Folder', required: false }),
    destination: Property.ShortText({ displayName: 'Destination Folder', description: 'Empty means root; temp marks the file temporary.', required: true }),
  },
  async run(context) {
    const { name, folder, destination } = context.propsValue as { name: string; folder?: string; destination: string }
    return json2videoRequest(context.auth, '/media/file', { method: 'PUT', body: { name, folder: folder || '', destination } })
  },
})

const deleteMediaFile = createAction({
  name: 'delete_media_file',
  displayName: 'Delete Media File',
  description: 'Delete a JSON2Video media file.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Filename', required: true }),
    folder: Property.ShortText({ displayName: 'Folder', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by folder/name. For root, type DELETE filename.', required: true }),
  },
  async run(context) {
    const { name, folder, confirmation } = context.propsValue as { name: string; folder?: string; confirmation?: string }
    const path = folder ? `${folder}/${name}` : name
    requireConfirmation(confirmation, `DELETE ${path}`)
    return json2videoRequest(context.auth, '/media/file', { method: 'DELETE', body: { name, folder: folder || '' } })
  },
})

const deleteMediaFolder = createAction({
  name: 'delete_media_folder',
  displayName: 'Delete Media Folder',
  description: 'Delete an empty JSON2Video media folder marker.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the folder path.', required: true }),
  },
  async run(context) {
    const { folder, confirmation } = context.propsValue as { folder: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${folder}`)
    return json2videoRequest(context.auth, '/media/folder', { method: 'DELETE', body: { folder } })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom JSON2Video API call. Non-GET calls require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /v2, for example /movies.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return json2videoRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function movieRecord(value: unknown): JsonRecord {
  if (isRecord(value) && isRecord(value.movie)) return value.movie
  if (isRecord(value)) return value
  return {}
}

function movieStatus(value: unknown): string {
  return String(movieRecord(value).status ?? '').toLowerCase()
}

function movieStatusTrigger(name: string, displayName: string, targetStatuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a JSON2Video movie reaches ${targetStatuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    },
    sampleData: {
      success: true,
      movie: {
        status: targetStatuses[0],
        project: 'JkGxEoPRF9EgRb32',
        url: 'https://assets.json2video.com/clients/example/renders/movie.mp4',
      },
    },
    async onEnable(context) {
      const { projectId } = context.propsValue as { projectId: string }
      const movie = await json2videoRequest(context.auth, '/movies', { query: { project: projectId, format: 'simple' } })
      await context.store.put(`${name}:${projectId}`, movieStatus(movie))
    },
    async onDisable(context) {
      const { projectId } = context.propsValue as { projectId: string }
      await context.store.delete(`${name}:${projectId}`)
    },
    async run(context) {
      const { projectId } = context.propsValue as { projectId: string }
      const movie = await json2videoRequest(context.auth, '/movies', { query: { project: projectId, format: 'simple' } })
      const status = movieStatus(movie)
      const previous = await context.store.get(`${name}:${projectId}`) as string | null
      await context.store.put(`${name}:${projectId}`, status)
      return targetStatuses.includes(status) && previous !== status ? [movie] : []
    },
  })
}

const movieStatusChanged = createTrigger({
  name: 'movie_status_changed',
  displayName: 'Movie Status Changed',
  description: 'Triggers when a JSON2Video movie status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: {
    success: true,
    movie: {
      status: 'running',
      project: 'JkGxEoPRF9EgRb32',
    },
  },
  async onEnable(context) {
    const { projectId } = context.propsValue as { projectId: string }
    const movie = await json2videoRequest(context.auth, '/movies', { query: { project: projectId, format: 'simple' } })
    await context.store.put(`movie_status_changed:${projectId}`, movieStatus(movie))
  },
  async onDisable(context) {
    const { projectId } = context.propsValue as { projectId: string }
    await context.store.delete(`movie_status_changed:${projectId}`)
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    const movie = await json2videoRequest(context.auth, '/movies', { query: { project: projectId, format: 'simple' } })
    const status = movieStatus(movie)
    const previous = await context.store.get(`movie_status_changed:${projectId}`) as string | null
    await context.store.put(`movie_status_changed:${projectId}`, status)
    return previous && previous !== status ? [movie] : []
  },
})

export const json2video = createPiece({
  displayName: 'JSON2Video',
  description: 'Render videos from JSON, manage templates, and upload media assets with JSON2Video.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/json2video.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'JSON2Video API key.',
    required: true,
  }),
  actions: [
    createMovie,
    getMovie,
    listMovies,
    listTemplates,
    createOrUpdateTemplate,
    deleteTemplate,
    getStorageInfo,
    getMediaFile,
    listMediaFolder,
    uploadMediaFile,
    createMediaFolder,
    moveMediaFile,
    deleteMediaFile,
    deleteMediaFolder,
    customApiCall,
  ],
  triggers: [
    movieStatusTrigger('movie_completed', 'Movie Completed', ['done']),
    movieStatusTrigger('movie_failed', 'Movie Failed', ['error', 'timeout']),
    movieStatusChanged,
  ],
})
