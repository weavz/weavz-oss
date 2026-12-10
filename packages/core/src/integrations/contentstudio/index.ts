import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const API_BASE_URL = 'https://api.contentstudio.io'
const API_PREFIX = '/api/v1'

type ContentStudioMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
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
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function apiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const key = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof key === 'string' && key.trim()) return key.trim()
  }
  throw new Error('ContentStudio API key is required.')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('ContentStudio API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`ContentStudio API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (normalized.includes('://') || normalized.includes('..')) throw new Error('ContentStudio API path must be relative and cannot contain traversal.')
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    if (isRecord(value)) {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function contentstudioRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: ContentStudioMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'X-API-Key': apiKey(auth),
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers, redirect: 'manual' }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, options.query), init)
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`ContentStudio API error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)

  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function contentstudioMultipartRequest(auth: unknown, workspaceId: unknown, form: FormData): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${API_PREFIX}/workspaces/${encodeSegment(workspaceId, 'Workspace ID')}/media`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'X-API-Key': apiKey(auth),
      Accept: 'application/json',
    },
    body: form,
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`ContentStudio API error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)

  return parsed ?? { success: true, status: response.status }
}

function responseData(response: unknown): unknown {
  if (isRecord(response) && 'data' in response) return response.data
  return response
}

function extractItems(response: unknown): JsonRecord[] {
  const data = responseData(response)
  if (Array.isArray(data)) return data.filter(isRecord)
  if (!isRecord(data)) return []
  for (const key of ['items', 'results', 'posts', 'media', 'comments', 'accounts', 'workspaces', 'campaigns', 'labels', 'categories', 'team_members', 'members', 'data']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value)) {
      const nested = extractItems(value)
      if (nested.length > 0) return nested
    }
  }
  return []
}

function itemId(item: JsonRecord): string | undefined {
  for (const key of ['id', '_id', 'post_id', 'media_id', 'comment_id', 'account_id', 'workspace_id']) {
    const value = item[key]
    if (typeof value === 'string' || typeof value === 'number') return String(value)
  }
  return undefined
}

function itemStatus(item: JsonRecord): string {
  for (const key of ['status', 'state', 'publish_status', 'approval_status', 'comment_status']) {
    const value = item[key]
    if (typeof value === 'string' || typeof value === 'number') return String(value)
  }
  return ''
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function withExtraQuery(query: JsonRecord, props: JsonRecord): JsonRecord {
  return cleanObject({ ...query, ...jsonObject(props.additionalQuery, 'Additional Query Params') })
}

function withExtraBody(body: JsonRecord, props: JsonRecord): JsonRecord {
  return cleanObject({ ...body, ...jsonObject(props.additionalFields, 'Additional Fields') })
}

function workspacePath(workspaceId: unknown, suffix: string): string {
  return `${API_PREFIX}/workspaces/${encodeSegment(workspaceId, 'Workspace ID')}${suffix}`
}

const workspaceIdProp = Property.ShortText({ displayName: 'Workspace ID', required: true })
const postIdProp = Property.ShortText({ displayName: 'Post ID', required: true })
const platformIdProp = Property.ShortText({ displayName: 'Platform Account ID', required: true })
const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const perPageProp = Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 })
const searchProp = Property.ShortText({ displayName: 'Search', required: false })
const additionalQueryProp = Property.Json({ displayName: 'Additional Query Params', description: 'Optional extra query parameters from the current ContentStudio API.', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional extra fields from the current ContentStudio request body.', required: false })

const platformProp = Property.StaticDropdown({
  displayName: 'Platform',
  required: true,
  options: {
    options: [
      { label: 'Facebook', value: 'facebook' },
      { label: 'Instagram', value: 'instagram' },
      { label: 'LinkedIn', value: 'linkedin' },
      { label: 'X/Twitter', value: 'twitter' },
      { label: 'TikTok', value: 'tiktok' },
      { label: 'YouTube', value: 'youtube' },
      { label: 'Pinterest', value: 'pinterest' },
      { label: 'Google Business Profile', value: 'gmb' },
      { label: 'Bluesky', value: 'bluesky' },
    ],
  },
})

const publishTypeProp = Property.StaticDropdown({
  displayName: 'Publish Type',
  required: true,
  defaultValue: 'scheduled',
  options: {
    options: [
      { label: 'Scheduled', value: 'scheduled' },
      { label: 'Draft', value: 'draft' },
      { label: 'Queued', value: 'queued' },
      { label: 'Content Category', value: 'content_category' },
    ],
  },
})

const postTypeProp = Property.StaticDropdown({
  displayName: 'Post Type',
  required: false,
  options: {
    options: [
      { label: 'Feed', value: 'feed' },
      { label: 'Feed + Reel', value: 'feed+reel' },
      { label: 'Reel', value: 'reel' },
      { label: 'Carousel', value: 'carousel' },
      { label: 'Story', value: 'story' },
      { label: 'Feed + Story', value: 'feed+story' },
      { label: 'Feed + Reel + Story', value: 'feed+reel+story' },
      { label: 'Reel + Story', value: 'reel+story' },
      { label: 'Carousel + Story', value: 'carousel+story' },
      { label: 'Video', value: 'video' },
      { label: 'Shorts', value: 'shorts' },
    ],
  },
})

const analyticsBaseProps: PropertyMap = {
  workspaceId: workspaceIdProp,
  platformId: platformIdProp,
  startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
  endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
  dateRange: Property.ShortText({ displayName: 'Date Range Override', description: "Optional 'YYYY-MM-DD - YYYY-MM-DD' range. Overrides Start/End Date when ContentStudio supports it.", required: false }),
  timezone: Property.ShortText({ displayName: 'Timezone', description: 'IANA timezone name.', required: false, defaultValue: 'UTC' }),
  limit: Property.Number({ displayName: 'Limit', required: false }),
  offset: Property.Number({ displayName: 'Offset', required: false }),
  additionalQuery: additionalQueryProp,
}

function analyticsQuery(props: JsonRecord, extra: JsonRecord = {}): JsonRecord {
  return withExtraQuery({
    platform_id: props.platformId,
    start_date: props.startDate,
    end_date: props.endDate,
    date: props.dateRange,
    timezone: props.timezone,
    limit: props.limit,
    offset: props.offset,
    ...extra,
  }, props)
}

function listQuery(props: JsonRecord, extra: JsonRecord = {}): JsonRecord {
  return withExtraQuery({
    page: props.page,
    per_page: props.perPage,
    search: props.search,
    ...extra,
  }, props)
}

function createGetAction(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  props?: PropertyMap
  query?: (props: JsonRecord) => JsonRecord
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    props: {
      ...(config.props ?? {}),
      additionalQuery: additionalQueryProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return contentstudioRequest(context.auth, config.path(props), { query: config.query ? config.query(props) : withExtraQuery({}, props) })
    },
  })
}

function createAnalyticsAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: PropertyMap
  extraQuery?: (props: JsonRecord) => JsonRecord
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    props: {
      ...analyticsBaseProps,
      ...(config.props ?? {}),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return contentstudioRequest(context.auth, workspacePath(props.workspaceId, config.path), {
        query: analyticsQuery(props, config.extraQuery ? config.extraQuery(props) : {}),
      })
    },
  })
}

const healthCheck = createAction({
  name: 'health_check',
  displayName: 'Health Check',
  description: 'Verify the ContentStudio API key by fetching the authenticated user.',
  props: {},
  async run(context) {
    return contentstudioRequest(context.auth, `${API_PREFIX}/me`)
  },
})

const getMe = createGetAction({
  name: 'get_me',
  displayName: 'Get Me',
  description: 'Get authenticated ContentStudio user information.',
  path: () => `${API_PREFIX}/me`,
})

const listWorkspaces = createGetAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List ContentStudio workspaces accessible to the API key.',
  path: () => `${API_PREFIX}/workspaces`,
  props: { page: pageProp, perPage: perPageProp },
  query: props => listQuery(props),
})

const listAccounts = createGetAction({
  name: 'list_accounts',
  displayName: 'List Social Accounts',
  description: 'List social media accounts connected to a workspace.',
  path: props => workspacePath(props.workspaceId, '/accounts'),
  props: {
    workspaceId: workspaceIdProp,
    platform: Property.ShortText({ displayName: 'Platform', required: false }),
    search: searchProp,
    page: pageProp,
    perPage: perPageProp,
  },
  query: props => listQuery(props, { platform: props.platform }),
})

const listConnectPlatforms = createGetAction({
  name: 'list_connect_platforms',
  displayName: 'List Connect Platforms',
  description: 'List platforms available for ContentStudio account connection.',
  path: () => `${API_PREFIX}/platforms`,
})

const connectAccount = createAction({
  name: 'connect_account',
  displayName: 'Create Account Connect URL',
  description: 'Initiate an OAuth account connection or reconnection flow for a ContentStudio platform.',
  props: {
    workspaceId: workspaceIdProp,
    platform: platformProp,
    process: Property.StaticDropdown({
      displayName: 'Process',
      required: true,
      defaultValue: 'connect',
      options: { options: [{ label: 'Connect', value: 'connect' }, { label: 'Reconnect', value: 'reconnect' }] },
    }),
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Required for reconnect flows.', required: false }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/connect/${encodeSegment(props.platform, 'Platform')}`), {
      method: 'POST',
      query: withExtraQuery({ process: props.process, account_id: props.accountId }, props),
    })
  },
})

const addBlueskyAccount = createAction({
  name: 'add_bluesky_account',
  displayName: 'Add Bluesky Account',
  description: 'Connect a Bluesky account to a workspace with handle and app password.',
  props: {
    workspaceId: workspaceIdProp,
    handle: Property.ShortText({ displayName: 'Handle', description: 'Example: yourname.bsky.social.', required: true }),
    appPassword: Property.ShortText({ displayName: 'App Password', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/add/bluesky'), {
      method: 'POST',
      body: withExtraBody({ handle: props.handle, app_password: props.appPassword }, props),
    })
  },
})

const addFacebookGroupAccount = createAction({
  name: 'add_facebook_group_account',
  displayName: 'Add Facebook Group Account',
  description: 'Add a Facebook Group manually to a ContentStudio workspace.',
  props: {
    workspaceId: workspaceIdProp,
    name: Property.ShortText({ displayName: 'Group Name', required: true }),
    image: Property.ShortText({ displayName: 'Image URL', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/add/facebook-group'), {
      method: 'POST',
      body: withExtraBody({ name: props.name, image: props.image }, props),
    })
  },
})

const listCampaigns = createGetAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns for a ContentStudio workspace.',
  path: props => workspacePath(props.workspaceId, '/campaigns'),
  props: { workspaceId: workspaceIdProp, page: pageProp, perPage: perPageProp, search: searchProp },
  query: props => listQuery(props),
})

const listContentCategories = createGetAction({
  name: 'list_content_categories',
  displayName: 'List Content Categories',
  description: 'List content categories for a ContentStudio workspace.',
  path: props => workspacePath(props.workspaceId, '/content-categories'),
  props: { workspaceId: workspaceIdProp, page: pageProp, perPage: perPageProp, search: searchProp },
  query: props => listQuery(props),
})

const listLabels = createGetAction({
  name: 'list_labels',
  displayName: 'List Labels',
  description: 'List labels for a ContentStudio workspace.',
  path: props => workspacePath(props.workspaceId, '/labels'),
  props: { workspaceId: workspaceIdProp, page: pageProp, perPage: perPageProp, search: searchProp },
  query: props => listQuery(props),
})

const listTeamMembers = createGetAction({
  name: 'list_team_members',
  displayName: 'List Team Members',
  description: 'List ContentStudio workspace team members.',
  path: props => workspacePath(props.workspaceId, '/team-members'),
  props: { workspaceId: workspaceIdProp, page: pageProp, perPage: perPageProp, search: searchProp },
  query: props => listQuery(props),
})

const listFacebookTextBackgrounds = createGetAction({
  name: 'list_facebook_text_backgrounds',
  displayName: 'List Facebook Text Backgrounds',
  description: 'List Facebook text-post background presets available through ContentStudio.',
  path: () => `${API_PREFIX}/facebook/text-backgrounds`,
})

const listMedia = createGetAction({
  name: 'list_media',
  displayName: 'List Media',
  description: 'List media assets in a ContentStudio workspace.',
  path: props => workspacePath(props.workspaceId, '/media'),
  props: {
    workspaceId: workspaceIdProp,
    page: pageProp,
    perPage: perPageProp,
    type: Property.StaticDropdown({
      displayName: 'Media Type',
      required: false,
      options: { options: [{ label: 'Image', value: 'image' }, { label: 'Video', value: 'video' }, { label: 'GIF', value: 'gif' }, { label: 'Document', value: 'document' }] },
    }),
    search: searchProp,
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  query: props => listQuery(props, { type: props.type, sort: props.sort }),
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Upload a local file to the ContentStudio media library.',
  props: {
    workspaceId: workspaceIdProp,
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const file = await resolveFileInput(props.file, { defaultFilename: typeof props.filename === 'string' ? props.filename : 'contentstudio-media' })
    const form = new FormData()
    const filename = typeof props.filename === 'string' && props.filename.trim() ? props.filename.trim() : file.filename
    form.set('file', new Blob([file.bytes], { type: file.mimeType }), filename)
    if (typeof props.folderId === 'string' && props.folderId.trim()) form.set('folder_id', props.folderId.trim())
    return contentstudioMultipartRequest(context.auth, props.workspaceId, form)
  },
})

const importMediaFromUrl = createAction({
  name: 'import_media_from_url',
  displayName: 'Import Media From URL',
  description: 'Import a media asset into ContentStudio from a public URL.',
  props: {
    workspaceId: workspaceIdProp,
    url: Property.LongText({ displayName: 'Media URL', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    form.set('url', requiredString(props.url, 'Media URL'))
    if (typeof props.folderId === 'string' && props.folderId.trim()) form.set('folder_id', props.folderId.trim())
    return contentstudioMultipartRequest(context.auth, props.workspaceId, form)
  },
})

function postsQuery(props: JsonRecord, defaultStatus?: string): JsonRecord {
  return withExtraQuery({
    'status[]': stringList(props.statuses, 'Statuses') ?? (defaultStatus ? [defaultStatus] : undefined),
    date_from: props.dateFrom,
    date_to: props.dateTo,
    page: props.page,
    per_page: props.perPage,
    'approval_assigned_to[]': stringList(props.approvalAssignedTo, 'Approval Assigned To'),
    'approval_requested_by[]': stringList(props.approvalRequestedBy, 'Approval Requested By'),
    'labels[]': stringList(props.labels, 'Labels'),
    'campaigns[]': stringList(props.campaigns, 'Campaigns'),
    'content_category[]': stringList(props.contentCategories, 'Content Categories'),
    'created_by[]': stringList(props.createdBy, 'Created By'),
    comment_status: props.commentStatus,
  }, props)
}

const postListProps: PropertyMap = {
  workspaceId: workspaceIdProp,
  statuses: Property.ShortText({ displayName: 'Statuses', description: 'Optional comma-separated ContentStudio statuses.', required: false }),
  dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: false }),
  dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: false }),
  page: pageProp,
  perPage: perPageProp,
  approvalAssignedTo: Property.ShortText({ displayName: 'Approval Assigned To User IDs', required: false }),
  approvalRequestedBy: Property.ShortText({ displayName: 'Approval Requested By User IDs', required: false }),
  labels: Property.ShortText({ displayName: 'Label IDs', required: false }),
  campaigns: Property.ShortText({ displayName: 'Campaign IDs', required: false }),
  contentCategories: Property.ShortText({ displayName: 'Content Category IDs', required: false }),
  createdBy: Property.ShortText({ displayName: 'Creator User IDs', required: false }),
  commentStatus: Property.ShortText({ displayName: 'Comment Status', required: false }),
  additionalQuery: additionalQueryProp,
}

const listPosts = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'Fetch social media posts from a ContentStudio workspace.',
  props: postListProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/posts'), { query: postsQuery(props) })
  },
})

function createPostBody(props: JsonRecord): JsonRecord {
  const rawBody = jsonObject(props.body, 'Raw Body')
  if (Object.keys(rawBody).length > 0) return rawBody
  const media = cleanObject({
    images: stringList(props.imageUrls, 'Image URLs'),
    video: props.videoUrl,
    media_ids: stringList(props.mediaIds, 'Media IDs'),
  })
  const content = cleanObject({
    text: props.text,
    media,
  })
  const scheduling = cleanObject({
    publish_type: props.publishType,
    scheduled_at: props.scheduledAt,
  })
  return withExtraBody({
    content,
    accounts: stringList(props.accountIds, 'Account IDs'),
    content_category_id: props.contentCategoryId,
    post_type: props.postType,
    post_video_title: props.postVideoTitle,
    hide_client: props.hideClient,
    scheduling,
    first_comment: jsonObject(props.firstComment, 'First Comment'),
    gmb_options: jsonObject(props.gmbOptions, 'Google Business Profile Options'),
    youtube_options: jsonObject(props.youtubeOptions, 'YouTube Options'),
    tiktok_options: jsonObject(props.tiktokOptions, 'TikTok Options'),
    twitter_options: jsonObject(props.twitterOptions, 'X/Twitter Options'),
    threads_options: jsonObject(props.threadsOptions, 'Threads Options'),
    pinterest_options: jsonObject(props.pinterestOptions, 'Pinterest Options'),
    facebook_options: jsonObject(props.facebookOptions, 'Facebook Options'),
    labels: stringList(props.labels, 'Labels'),
    campaign_id: props.campaignId,
    approval: jsonObject(props.approval, 'Approval'),
  }, props)
}

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a draft, scheduled, queued, or content-category social post in ContentStudio.',
  props: {
    workspaceId: workspaceIdProp,
    text: Property.LongText({ displayName: 'Post Text', required: false }),
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Comma-separated account IDs. Optional if Content Category ID is provided.', required: false }),
    imageUrls: Property.LongText({ displayName: 'Image URLs', description: 'Comma-separated image URLs.', required: false }),
    videoUrl: Property.LongText({ displayName: 'Video URL', required: false }),
    mediaIds: Property.ShortText({ displayName: 'Media Library IDs', description: 'Comma-separated media IDs from List Media.', required: false }),
    contentCategoryId: Property.ShortText({ displayName: 'Content Category ID', required: false }),
    postType: postTypeProp,
    postVideoTitle: Property.ShortText({ displayName: 'Video Title', required: false }),
    hideClient: Property.Checkbox({ displayName: 'Hide Draft From Clients', required: false }),
    publishType: publishTypeProp,
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', description: 'Date-time accepted by ContentStudio, e.g. 2026-01-10 15:30:00.', required: false }),
    firstComment: Property.Json({ displayName: 'First Comment', description: 'Optional first comment object.', required: false }),
    gmbOptions: Property.Json({ displayName: 'Google Business Profile Options', required: false }),
    youtubeOptions: Property.Json({ displayName: 'YouTube Options', required: false }),
    tiktokOptions: Property.Json({ displayName: 'TikTok Options', required: false }),
    twitterOptions: Property.Json({ displayName: 'X/Twitter Options', required: false }),
    threadsOptions: Property.Json({ displayName: 'Threads Options', required: false }),
    pinterestOptions: Property.Json({ displayName: 'Pinterest Options', required: false }),
    facebookOptions: Property.Json({ displayName: 'Facebook Options', required: false }),
    labels: Property.ShortText({ displayName: 'Label IDs', required: false }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
    approval: Property.Json({ displayName: 'Approval Workflow', required: false }),
    body: Property.Json({ displayName: 'Raw Body', description: 'Optional full ContentStudio create-post body. When provided, this overrides the structured fields above.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/posts'), {
      method: 'POST',
      body: createPostBody(props),
    })
  },
})

const deletePost = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a ContentStudio post and optionally attempt deletion from social platforms.',
  props: {
    workspaceId: workspaceIdProp,
    postId: postIdProp,
    deleteFromSocial: Property.Checkbox({ displayName: 'Delete From Social Platforms', required: false, defaultValue: false }),
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Optional comma-separated platform account IDs to target.', required: false }),
    body: Property.Json({ displayName: 'Raw Body', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a ContentStudio post.')
    const rawBody = jsonObject(props.body, 'Raw Body')
    const body = Object.keys(rawBody).length > 0
      ? rawBody
      : cleanObject({ delete_from_social: props.deleteFromSocial, account_ids: stringList(props.accountIds, 'Account IDs') })
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}`), {
      method: 'DELETE',
      body,
    })
  },
})

const listPostComments = createGetAction({
  name: 'list_post_comments',
  displayName: 'List Post Comments',
  description: 'Fetch comments for a ContentStudio post.',
  path: props => workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`),
  props: { workspaceId: workspaceIdProp, postId: postIdProp, page: pageProp, perPage: perPageProp },
  query: props => listQuery(props),
})

const addPostComment = createAction({
  name: 'add_post_comment',
  displayName: 'Add Post Comment',
  description: 'Add an internal note or comment to a ContentStudio post.',
  props: {
    workspaceId: workspaceIdProp,
    postId: postIdProp,
    comment: Property.LongText({ displayName: 'Comment', required: true }),
    isNote: Property.Checkbox({ displayName: 'Internal Note', required: false, defaultValue: false }),
    mentionedUsers: Property.ShortText({ displayName: 'Mentioned User IDs', description: 'Comma-separated user IDs.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`), {
      method: 'POST',
      body: withExtraBody({
        comment: props.comment,
        is_note: props.isNote,
        mentioned_users: stringList(props.mentionedUsers, 'Mentioned User IDs'),
      }, props),
    })
  },
})

const approveOrRejectPost = createAction({
  name: 'approve_or_reject_post',
  displayName: 'Approve Or Reject Post',
  description: 'Approve or reject a ContentStudio post.',
  props: {
    workspaceId: workspaceIdProp,
    postId: postIdProp,
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: true,
      options: { options: [{ label: 'Approve', value: 'approve' }, { label: 'Reject', value: 'reject' }] },
    }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}/approval`), {
      method: 'POST',
      body: withExtraBody({ action: props.action, comment: props.comment }, props),
    })
  },
})

const facebookAnalyticsSummary = createAnalyticsAction({ name: 'facebook_analytics_summary', displayName: 'Facebook Analytics Summary', description: 'Get Facebook summary KPIs for a ContentStudio account.', path: '/analytics/facebook/summary' })
const facebookAudienceGrowth = createAnalyticsAction({ name: 'facebook_audience_growth', displayName: 'Facebook Audience Growth', description: 'Get Facebook fan or follower growth over time.', path: '/analytics/facebook/audience-growth' })
const facebookPublishingBehaviour = createAnalyticsAction({
  name: 'facebook_publishing_behaviour',
  displayName: 'Facebook Publishing Behaviour',
  description: 'Get Facebook engagement by impression type over time.',
  path: '/analytics/facebook/publishing-behaviour',
  props: { mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ media_type: stringList(props.mediaType, 'Media Types') }),
})
const facebookTopPosts = createAnalyticsAction({
  name: 'facebook_top_posts',
  displayName: 'Facebook Top Posts',
  description: 'Get Facebook top posts from the overview widget.',
  path: '/analytics/facebook/top-posts',
  props: { orderBy: Property.ShortText({ displayName: 'Order By', required: false }), mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ order_by: props.orderBy, media_type: stringList(props.mediaType, 'Media Types') }),
})
const facebookTopPostsFiltered = createAnalyticsAction({
  name: 'facebook_top_posts_filtered',
  displayName: 'Facebook Top Posts Filtered',
  description: 'Get Facebook top posts with a media-type filter.',
  path: '/analytics/facebook/top-posts/filtered',
  props: { orderBy: Property.ShortText({ displayName: 'Order By', required: false }), mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ order_by: props.orderBy, media_type: stringList(props.mediaType, 'Media Types') }),
})
const facebookSinglePost = createAnalyticsAction({
  name: 'facebook_single_post',
  displayName: 'Facebook Single Post',
  description: 'Get a single Facebook post by ID.',
  path: '/analytics/facebook/post',
  props: { postId: postIdProp },
  extraQuery: props => ({ post_id: props.postId }),
})
const facebookActiveUsers = createAnalyticsAction({ name: 'facebook_active_users', displayName: 'Facebook Active Users', description: 'Get Facebook active users by hour and day of week.', path: '/analytics/facebook/active-users' })
const facebookImpressions = createAnalyticsAction({ name: 'facebook_impressions', displayName: 'Facebook Impressions', description: 'Get Facebook page impressions over time.', path: '/analytics/facebook/impressions' })
const facebookEngagement = createAnalyticsAction({ name: 'facebook_engagement', displayName: 'Facebook Engagement', description: 'Get Facebook page engagements over time.', path: '/analytics/facebook/engagement' })
const facebookReels = createAnalyticsAction({ name: 'facebook_reels', displayName: 'Facebook Reels', description: 'Get Facebook Reels performance over time.', path: '/analytics/facebook/reels' })
const facebookVideoInsights = createAnalyticsAction({ name: 'facebook_video_insights', displayName: 'Facebook Video Insights', description: 'Get Facebook video view time and plays over time.', path: '/analytics/facebook/video-insights' })
const facebookDemographics = createAnalyticsAction({ name: 'facebook_demographics', displayName: 'Facebook Demographics', description: 'Get Facebook audience age, gender, country, and city demographics.', path: '/analytics/facebook/demographics' })
const facebookDemographicsOverview = createAnalyticsAction({ name: 'facebook_demographics_overview', displayName: 'Facebook Demographics Overview', description: 'Get the Facebook demographics overview widget.', path: '/analytics/facebook/demographics/overview' })
const facebookAudienceLocation = createAnalyticsAction({ name: 'facebook_audience_location', displayName: 'Facebook Audience Location', description: 'Get Facebook audience country and city breakdown.', path: '/analytics/facebook/audience-location' })
const facebookAiInsights = createAnalyticsAction({
  name: 'facebook_ai_insights',
  displayName: 'Facebook AI Insights',
  description: 'Get ContentStudio AI-generated Facebook analytics insights.',
  path: '/analytics/facebook/ai-insights',
  props: { type: Property.ShortText({ displayName: 'Insight Type', required: false }), insightLimit: Property.Number({ displayName: 'Insight Limit', required: false }), language: Property.ShortText({ displayName: 'Language', required: false }) },
  extraQuery: props => ({ type: props.type, limit: props.insightLimit, language: props.language }),
})

const instagramAnalyticsSummary = createAnalyticsAction({ name: 'instagram_analytics_summary', displayName: 'Instagram Analytics Summary', description: 'Get Instagram summary KPIs for a ContentStudio account.', path: '/analytics/instagram/summary' })
const instagramAudienceGrowth = createAnalyticsAction({ name: 'instagram_audience_growth', displayName: 'Instagram Audience Growth', description: 'Get Instagram follower growth over time.', path: '/analytics/instagram/audience-growth' })
const instagramPublishingBehaviour = createAnalyticsAction({
  name: 'instagram_publishing_behaviour',
  displayName: 'Instagram Publishing Behaviour',
  description: 'Get Instagram post engagement by media type over time.',
  path: '/analytics/instagram/publishing-behaviour',
  props: { mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ media_type: stringList(props.mediaType, 'Media Types') }),
})
const instagramTopPosts = createAnalyticsAction({
  name: 'instagram_top_posts',
  displayName: 'Instagram Top Posts',
  description: 'Get Instagram top-performing posts.',
  path: '/analytics/instagram/top-posts',
  props: { orderBy: Property.ShortText({ displayName: 'Order By', required: false }), mediaType: Property.ShortText({ displayName: 'Media Types', required: false }), entityType: Property.ShortText({ displayName: 'Entity Types', required: false }) },
  extraQuery: props => ({ order_by: props.orderBy, media_type: stringList(props.mediaType, 'Media Types'), entity_type: stringList(props.entityType, 'Entity Types') }),
})
const instagramTopPostsFiltered = createAnalyticsAction({
  name: 'instagram_top_posts_filtered',
  displayName: 'Instagram Top Posts Filtered',
  description: 'Get Instagram top posts with hashtag and media filters.',
  path: '/analytics/instagram/top-posts/filtered',
  props: { orderBy: Property.ShortText({ displayName: 'Order By', required: false }), hashtags: Property.ShortText({ displayName: 'Hashtags', required: false }), mediaType: Property.ShortText({ displayName: 'Media Types', required: false }), entityType: Property.ShortText({ displayName: 'Entity Types', required: false }) },
  extraQuery: props => ({ order_by: props.orderBy, hashtags: stringList(props.hashtags, 'Hashtags'), media_type: stringList(props.mediaType, 'Media Types'), entity_type: stringList(props.entityType, 'Entity Types') }),
})
const instagramSinglePost = createAnalyticsAction({
  name: 'instagram_single_post',
  displayName: 'Instagram Single Post',
  description: 'Get a single Instagram post by ID.',
  path: '/analytics/instagram/post',
  props: { postId: postIdProp },
  extraQuery: props => ({ post_id: props.postId }),
})
const instagramActiveUsers = createAnalyticsAction({ name: 'instagram_active_users', displayName: 'Instagram Active Users', description: 'Get Instagram active users by hour and day of week.', path: '/analytics/instagram/active-users' })
const instagramImpressions = createAnalyticsAction({ name: 'instagram_impressions', displayName: 'Instagram Impressions', description: 'Get Instagram post impressions over time.', path: '/analytics/instagram/impressions' })
const instagramEngagement = createAnalyticsAction({ name: 'instagram_engagement', displayName: 'Instagram Engagement', description: 'Get Instagram post engagement over time.', path: '/analytics/instagram/engagement' })
const instagramHashtags = createAnalyticsAction({ name: 'instagram_hashtags', displayName: 'Instagram Hashtags', description: 'Get Instagram top hashtags by engagement.', path: '/analytics/instagram/hashtags' })
const instagramStoriesPerformance = createAnalyticsAction({ name: 'instagram_stories_performance', displayName: 'Instagram Stories Performance', description: 'Get Instagram stories impressions, reach, and interactions over time.', path: '/analytics/instagram/stories-performance' })
const instagramReelsPerformance = createAnalyticsAction({ name: 'instagram_reels_performance', displayName: 'Instagram Reels Performance', description: 'Get Instagram Reels engagement and watch time over time.', path: '/analytics/instagram/reels-performance' })
const instagramDemographicsAge = createAnalyticsAction({ name: 'instagram_demographics_age', displayName: 'Instagram Demographics Age', description: 'Get Instagram audience age and gender breakdown.', path: '/analytics/instagram/demographics-age' })
const instagramCountryCity = createAnalyticsAction({ name: 'instagram_country_city', displayName: 'Instagram Country City', description: 'Get Instagram audience country and city breakdown.', path: '/analytics/instagram/country-city' })
const instagramAiInsights = createAnalyticsAction({
  name: 'instagram_ai_insights',
  displayName: 'Instagram AI Insights',
  description: 'Get ContentStudio AI-generated Instagram analytics insights.',
  path: '/analytics/instagram/ai-insights',
  props: { type: Property.ShortText({ displayName: 'Insight Type', required: false }), insightLimit: Property.Number({ displayName: 'Insight Limit', required: false }), language: Property.ShortText({ displayName: 'Language', required: false }) },
  extraQuery: props => ({ type: props.type, limit: props.insightLimit, language: props.language }),
})

const youtubeAnalyticsSummary = createAnalyticsAction({ name: 'youtube_analytics_summary', displayName: 'YouTube Analytics Summary', description: 'Get YouTube summary KPIs for a ContentStudio account.', path: '/analytics/youtube/summary' })
const youtubeSubscriberTrend = createAnalyticsAction({ name: 'youtube_subscriber_trend', displayName: 'YouTube Subscriber Trend', description: 'Get YouTube cumulative subscriber trend over time.', path: '/analytics/youtube/subscriber-trend' })
const youtubeSubscriberTrendDaily = createAnalyticsAction({ name: 'youtube_subscriber_trend_daily', displayName: 'YouTube Subscriber Trend Daily', description: 'Get YouTube daily subscriber delta trend.', path: '/analytics/youtube/subscriber-trend-daily' })
const youtubeEngagementTrend = createAnalyticsAction({ name: 'youtube_engagement_trend', displayName: 'YouTube Engagement Trend', description: 'Get YouTube cumulative engagement trend over time.', path: '/analytics/youtube/engagement-trend' })
const youtubeEngagementTrendDaily = createAnalyticsAction({ name: 'youtube_engagement_trend_daily', displayName: 'YouTube Engagement Trend Daily', description: 'Get YouTube daily engagement delta trend.', path: '/analytics/youtube/engagement-trend-daily' })
const youtubeViewsTrend = createAnalyticsAction({ name: 'youtube_views_trend', displayName: 'YouTube Views Trend', description: 'Get YouTube cumulative views split by subscriber and non-subscriber.', path: '/analytics/youtube/views-trend' })
const youtubeViewsTrendDaily = createAnalyticsAction({ name: 'youtube_views_trend_daily', displayName: 'YouTube Views Trend Daily', description: 'Get YouTube daily views delta trend.', path: '/analytics/youtube/views-trend-daily' })
const youtubeWatchTimeTrend = createAnalyticsAction({ name: 'youtube_watch_time_trend', displayName: 'YouTube Watch Time Trend', description: 'Get YouTube cumulative watch time split by subscriber and non-subscriber.', path: '/analytics/youtube/watch-time-trend' })
const youtubeWatchTimeTrendDaily = createAnalyticsAction({ name: 'youtube_watch_time_trend_daily', displayName: 'YouTube Watch Time Trend Daily', description: 'Get YouTube daily watch-time delta trend.', path: '/analytics/youtube/watch-time-trend-daily' })
const youtubeFindVideo = createAnalyticsAction({ name: 'youtube_find_video', displayName: 'YouTube Find Video', description: 'Get YouTube traffic source breakdown for how viewers found videos.', path: '/analytics/youtube/find-video' })
const youtubeVideoSharing = createAnalyticsAction({ name: 'youtube_video_sharing', displayName: 'YouTube Video Sharing', description: 'Get YouTube sharing platform breakdown.', path: '/analytics/youtube/video-sharing' })
const youtubeTopPosts = createAnalyticsAction({
  name: 'youtube_top_posts',
  displayName: 'YouTube Top Posts',
  description: 'Get YouTube top videos ordered by views and engagement.',
  path: '/analytics/youtube/top-posts',
  props: { mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ media_type: stringList(props.mediaType, 'Media Types') }),
})
const youtubeLeastPosts = createAnalyticsAction({
  name: 'youtube_least_posts',
  displayName: 'YouTube Least Posts',
  description: 'Get YouTube least-performing videos ordered by views and engagement.',
  path: '/analytics/youtube/least-posts',
  props: { mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ media_type: stringList(props.mediaType, 'Media Types') }),
})
const youtubeSortedTopPosts = createAnalyticsAction({
  name: 'youtube_sorted_top_posts',
  displayName: 'YouTube Sorted Top Posts',
  description: 'Get YouTube videos sorted by a configurable metric.',
  path: '/analytics/youtube/sorted-top-posts',
  props: { orderBy: Property.ShortText({ displayName: 'Order By', required: false }), mediaType: Property.ShortText({ displayName: 'Media Types', required: false }) },
  extraQuery: props => ({ order_by: props.orderBy, media_type: stringList(props.mediaType, 'Media Types') }),
})
const youtubeSingleVideo = createAnalyticsAction({
  name: 'youtube_single_video',
  displayName: 'YouTube Single Video',
  description: 'Get a single YouTube video by ID.',
  path: '/analytics/youtube/video',
  props: { postId: postIdProp },
  extraQuery: props => ({ post_id: props.postId }),
})
const youtubePerformanceSchedule = createAnalyticsAction({ name: 'youtube_performance_schedule', displayName: 'YouTube Performance Schedule', description: 'Get YouTube video performance metrics grouped by publish date.', path: '/analytics/youtube/performance-schedule' })
const youtubeAiInsights = createAnalyticsAction({
  name: 'youtube_ai_insights',
  displayName: 'YouTube AI Insights',
  description: 'Get ContentStudio AI-generated YouTube analytics insights.',
  path: '/analytics/youtube/ai-insights',
  props: { type: Property.ShortText({ displayName: 'Insight Type', required: false }), insightLimit: Property.Number({ displayName: 'Insight Limit', required: false }), language: Property.ShortText({ displayName: 'Language', required: false }) },
  extraQuery: props => ({ type: props.type, limit: props.insightLimit, language: props.language }),
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any current ContentStudio API endpoint under https://api.contentstudio.io.',
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /api/v1/workspaces/{workspace_id}/posts.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return contentstudioRequest(context.auth, requiredString(props.path, 'Path'), {
      method: requiredString(props.method, 'Method') as ContentStudioMethod,
      query: jsonObject(props.query, 'Query Params'),
      body: jsonObject(props.body, 'Body'),
    })
  },
})

function recentPosts(auth: unknown, props: JsonRecord, defaultStatus?: string): Promise<unknown> {
  return contentstudioRequest(auth, workspacePath(props.workspaceId, '/posts'), {
    query: postsQuery({
      ...props,
      page: props.page ?? 1,
      perPage: props.perPage ?? 50,
    }, defaultStatus),
  })
}

function makePostTrigger(name: string, displayName: string, description: string, defaultStatus?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      workspaceId: workspaceIdProp,
      statuses: Property.ShortText({ displayName: 'Statuses', description: 'Optional comma-separated statuses. Defaults to the trigger status when omitted.', required: false }),
      dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
      dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
      perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
      additionalQuery: additionalQueryProp,
    },
    sampleData: { id: 'post_123', status: defaultStatus ?? 'scheduled', content: { text: 'Launch post' } },
    async onEnable(context) {
      const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord, defaultStatus))
      await context.store.put(`${name}:seen`, JSON.stringify(posts.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:seen`)
    },
    async run(context) {
      const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord, defaultStatus))
      const seen = new Set(JSON.parse(((await context.store.get(`${name}:seen`)) as string | null) ?? '[]') as string[])
      const fresh = posts.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const post of posts) {
        const id = itemId(post)
        if (id) seen.add(id)
      }
      await context.store.put(`${name}:seen`, JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

const newPost = makePostTrigger('new_post', 'New Post', 'Triggers when a new ContentStudio post appears in the selected workspace.', undefined)
const newScheduledPost = makePostTrigger('new_scheduled_post', 'New Scheduled Post', 'Triggers when a new scheduled ContentStudio post appears.', 'scheduled')
const newPublishedPost = makePostTrigger('new_published_post', 'New Published Post', 'Triggers when a new published ContentStudio post appears.', 'published')
const newFailedPost = makePostTrigger('new_failed_post', 'New Failed Post', 'Triggers when a new failed ContentStudio post appears.', 'failed')
const approvalNeededPost = makePostTrigger('approval_needed_post', 'Approval Needed Post', 'Triggers when a new ContentStudio post matching approval filters appears.', 'approval')

const postStatusChanged = createTrigger({
  name: 'post_status_changed',
  displayName: 'Post Status Changed',
  description: 'Triggers when a ContentStudio post status changes in the selected post list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    statuses: Property.ShortText({ displayName: 'Statuses', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    additionalQuery: additionalQueryProp,
  },
  sampleData: { id: 'post_123', previousStatus: 'draft', currentStatus: 'scheduled' },
  async onEnable(context) {
    const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord))
    const state: Record<string, string> = {}
    for (const post of posts) {
      const id = itemId(post)
      if (id) state[id] = itemStatus(post)
    }
    await context.store.put('contentstudioPostStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('contentstudioPostStatusMap')
  },
  async run(context) {
    const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord))
    const previous = JSON.parse(((await context.store.get('contentstudioPostStatusMap')) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: JsonRecord[] = []
    for (const post of posts) {
      const id = itemId(post)
      if (!id) continue
      const status = itemStatus(post)
      next[id] = status
      if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...post, previousStatus: previous[id], currentStatus: status })
    }
    await context.store.put('contentstudioPostStatusMap', JSON.stringify(next))
    return changed
  },
})

const newMediaItem = createTrigger({
  name: 'new_media_item',
  displayName: 'New Media Item',
  description: 'Triggers when a new media item appears in a ContentStudio workspace.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    type: Property.ShortText({ displayName: 'Media Type', required: false }),
    search: searchProp,
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    additionalQuery: additionalQueryProp,
  },
  sampleData: { id: 'media_123', type: 'image', url: 'https://example.com/image.png' },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const items = extractItems(await contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/media'), {
      query: withExtraQuery({ page: 1, per_page: props.perPage, type: props.type, search: props.search, sort: props.sort }, props),
    }))
    await context.store.put('contentstudioMediaIds', JSON.stringify(items.map(itemId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('contentstudioMediaIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const items = extractItems(await contentstudioRequest(context.auth, workspacePath(props.workspaceId, '/media'), {
      query: withExtraQuery({ page: 1, per_page: props.perPage, type: props.type, search: props.search, sort: props.sort }, props),
    }))
    const seen = new Set(JSON.parse(((await context.store.get('contentstudioMediaIds')) as string | null) ?? '[]') as string[])
    const fresh = items.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
    for (const item of items) {
      const id = itemId(item)
      if (id) seen.add(id)
    }
    await context.store.put('contentstudioMediaIds', JSON.stringify([...seen].slice(-1000)))
    return fresh
  },
})

const newPostComment = createTrigger({
  name: 'new_post_comment',
  displayName: 'New Post Comment',
  description: 'Triggers when a new comment appears on a specific ContentStudio post.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    postId: postIdProp,
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    additionalQuery: additionalQueryProp,
  },
  sampleData: { id: 'comment_123', comment: 'Ready to publish' },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const comments = extractItems(await contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`), {
      query: withExtraQuery({ page: 1, per_page: props.perPage }, props),
    }))
    await context.store.put('contentstudioCommentIds', JSON.stringify(comments.map(itemId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('contentstudioCommentIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const comments = extractItems(await contentstudioRequest(context.auth, workspacePath(props.workspaceId, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`), {
      query: withExtraQuery({ page: 1, per_page: props.perPage }, props),
    }))
    const seen = new Set(JSON.parse(((await context.store.get('contentstudioCommentIds')) as string | null) ?? '[]') as string[])
    const fresh = comments.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
    for (const comment of comments) {
      const id = itemId(comment)
      if (id) seen.add(id)
    }
    await context.store.put('contentstudioCommentIds', JSON.stringify([...seen].slice(-1000)))
    return fresh
  },
})

function makeAnalyticsSnapshotTrigger(name: string, displayName: string, description: string, path: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: analyticsBaseProps,
    sampleData: { platform_id: 'account_123', summary: { followers: 1000, engagement: 42 } },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const current = await contentstudioRequest(context.auth, workspacePath(props.workspaceId, path), { query: analyticsQuery(props) })
      await context.store.put(`${name}:snapshot`, JSON.stringify(current))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:snapshot`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const current = await contentstudioRequest(context.auth, workspacePath(props.workspaceId, path), { query: analyticsQuery(props) })
      const previous = ((await context.store.get(`${name}:snapshot`)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(`${name}:snapshot`, next)
      return previous && previous !== next ? [current] : []
    },
  })
}

const facebookSummaryChanged = makeAnalyticsSnapshotTrigger('facebook_summary_changed', 'Facebook Summary Changed', 'Triggers when a Facebook analytics summary snapshot changes.', '/analytics/facebook/summary')
const instagramSummaryChanged = makeAnalyticsSnapshotTrigger('instagram_summary_changed', 'Instagram Summary Changed', 'Triggers when an Instagram analytics summary snapshot changes.', '/analytics/instagram/summary')
const youtubeSummaryChanged = makeAnalyticsSnapshotTrigger('youtube_summary_changed', 'YouTube Summary Changed', 'Triggers when a YouTube analytics summary snapshot changes.', '/analytics/youtube/summary')

export const contentstudio = createPiece({
  displayName: 'ContentStudio',
  description: 'Manage ContentStudio workspaces, social posts, media, approvals, comments, account connections, and analytics.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://contentstudio.io/images/new-home-assets/contentstudio-logo-light.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'ContentStudio API key sent with the X-API-Key header.',
    required: true,
  }),
  actions: [
    healthCheck,
    getMe,
    listWorkspaces,
    listAccounts,
    listConnectPlatforms,
    connectAccount,
    addBlueskyAccount,
    addFacebookGroupAccount,
    listCampaigns,
    listContentCategories,
    listLabels,
    listTeamMembers,
    listFacebookTextBackgrounds,
    listMedia,
    uploadMediaFile,
    importMediaFromUrl,
    listPosts,
    createPost,
    deletePost,
    listPostComments,
    addPostComment,
    approveOrRejectPost,
    facebookAnalyticsSummary,
    facebookAudienceGrowth,
    facebookPublishingBehaviour,
    facebookTopPosts,
    facebookTopPostsFiltered,
    facebookSinglePost,
    facebookActiveUsers,
    facebookImpressions,
    facebookEngagement,
    facebookReels,
    facebookVideoInsights,
    facebookDemographics,
    facebookDemographicsOverview,
    facebookAudienceLocation,
    facebookAiInsights,
    instagramAnalyticsSummary,
    instagramAudienceGrowth,
    instagramPublishingBehaviour,
    instagramTopPosts,
    instagramTopPostsFiltered,
    instagramSinglePost,
    instagramActiveUsers,
    instagramImpressions,
    instagramEngagement,
    instagramHashtags,
    instagramStoriesPerformance,
    instagramReelsPerformance,
    instagramDemographicsAge,
    instagramCountryCity,
    instagramAiInsights,
    youtubeAnalyticsSummary,
    youtubeSubscriberTrend,
    youtubeSubscriberTrendDaily,
    youtubeEngagementTrend,
    youtubeEngagementTrendDaily,
    youtubeViewsTrend,
    youtubeViewsTrendDaily,
    youtubeWatchTimeTrend,
    youtubeWatchTimeTrendDaily,
    youtubeFindVideo,
    youtubeVideoSharing,
    youtubeTopPosts,
    youtubeLeastPosts,
    youtubeSortedTopPosts,
    youtubeSingleVideo,
    youtubePerformanceSchedule,
    youtubeAiInsights,
    customApiCall,
  ],
  triggers: [
    newPost,
    newScheduledPost,
    newPublishedPost,
    newFailedPost,
    approvalNeededPost,
    postStatusChanged,
    newMediaItem,
    newPostComment,
    facebookSummaryChanged,
    instagramSummaryChanged,
    youtubeSummaryChanged,
  ],
})
