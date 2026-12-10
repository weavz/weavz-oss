import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const API_BASE_URL = 'https://app.publer.com/api/v1'

type JsonRecord = Record<string, unknown>
type PublerMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
type PublerAuth = {
  apiKey?: string
  workspaceId?: string
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function safeJsonParse(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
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

function cleanObject(input: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function listValue(value: unknown, label: string): string[] | undefined {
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

function booleanList(value: unknown, label: string): boolean[] | undefined {
  const values = listValue(value, label)
  if (!values) return undefined
  return values.map(item => {
    const normalized = item.toLowerCase()
    if (normalized === 'true') return true
    if (normalized === 'false') return false
    throw new Error(`${label} values must be true or false.`)
  })
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value).trim())
}

function authValue(auth: unknown): PublerAuth {
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (typeof candidate === 'string') return { apiKey: candidate }
  if (isRecord(candidate)) {
    return {
      apiKey: typeof candidate.apiKey === 'string' ? candidate.apiKey : typeof candidate.secret_text === 'string' ? candidate.secret_text : undefined,
      workspaceId: typeof candidate.workspaceId === 'string' ? candidate.workspaceId : undefined,
    }
  }
  return {}
}

function apiKey(auth: unknown): string {
  const key = authValue(auth).apiKey?.trim()
  if (!key) throw new Error('Publer API key is required.')
  return key
}

function workspaceId(auth: unknown, override?: unknown): string {
  const value = typeof override === 'string' && override.trim()
    ? override.trim()
    : authValue(auth).workspaceId?.trim()
  if (!value) throw new Error('Publer workspace ID is required. Set it on the connection or pass Workspace ID Override.')
  return value
}

function appendQuery(path: string, query?: JsonRecord): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${API_BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function publerRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: PublerMethod
    query?: JsonRecord
    body?: JsonRecord
    workspaceIdOverride?: unknown
    workspaceRequired?: boolean
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer-API ${apiKey(auth)}`,
    Accept: 'application/json',
  }
  if (options.workspaceRequired !== false) headers['Publer-Workspace-Id'] = workspaceId(auth, options.workspaceIdOverride)

  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(appendQuery(path, options.query), init)
  const text = await response.text()
  const parsed = safeJsonParse(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.errors ?? parsed.error ?? parsed.message ?? parsed : text || response.statusText
    throw new Error(`Publer API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function publerMultipartRequest(
  auth: unknown,
  path: string,
  form: FormData,
  workspaceIdOverride?: unknown,
): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer-API ${apiKey(auth)}`,
      'Publer-Workspace-Id': workspaceId(auth, workspaceIdOverride),
      Accept: 'application/json',
    },
    body: form,
  })
  const text = await response.text()
  const parsed = safeJsonParse(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.errors ?? parsed.error ?? parsed.message ?? parsed : text || response.statusText
    throw new Error(`Publer API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  return parsed ?? { success: true, status: response.status }
}

function requireConfirm(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function workspaceProps() {
  return {
    workspaceIdOverride: Property.ShortText({
      displayName: 'Workspace ID Override',
      description: 'Optional Publer workspace ID for this call. If omitted, the connection default workspace ID is used.',
      required: false,
    }),
  }
}

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional extra query parameters from the current Publer API.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Publer API request body.',
  required: false,
})

const pageProp = Property.Number({ displayName: 'Page', description: 'Zero-based page number.', required: false, defaultValue: 0 })
const accountIdProp = Property.ShortText({ displayName: 'Account ID', required: false })
const requiredAccountIdProp = Property.ShortText({ displayName: 'Account ID', required: true })
const fromDateProp = Property.ShortText({ displayName: 'From Date', description: 'Date in YYYY-MM-DD format.', required: true })
const toDateProp = Property.ShortText({ displayName: 'To Date', description: 'Date in YYYY-MM-DD format.', required: true })

const postStateProp = Property.StaticDropdown({
  displayName: 'Post State',
  required: false,
  options: {
    options: [
      { label: 'All', value: 'all' },
      { label: 'Scheduled', value: 'scheduled' },
      { label: 'Scheduled Approved', value: 'scheduled_approved' },
      { label: 'Scheduled Pending', value: 'scheduled_pending' },
      { label: 'Scheduled Declined', value: 'scheduled_declined' },
      { label: 'Scheduled Reauth', value: 'scheduled_reauth' },
      { label: 'Scheduled Locked', value: 'scheduled_locked' },
      { label: 'Published', value: 'published' },
      { label: 'Published Posted', value: 'published_posted' },
      { label: 'Published Deleted', value: 'published_deleted' },
      { label: 'Published Hidden', value: 'published_hidden' },
      { label: 'Draft', value: 'draft' },
      { label: 'Draft Dated', value: 'draft_dated' },
      { label: 'Draft Undated', value: 'draft_undated' },
      { label: 'Draft Private', value: 'draft_private' },
      { label: 'Draft Public', value: 'draft_public' },
      { label: 'Failed', value: 'failed' },
      { label: 'Recycling', value: 'recycling' },
      { label: 'Recycling Active', value: 'recycling_active' },
      { label: 'Recycling Paused', value: 'recycling_paused' },
      { label: 'Recycling Expired', value: 'recycling_expired' },
      { label: 'Recurring', value: 'recurring' },
    ],
  },
})

const postTypeProp = Property.StaticDropdown({
  displayName: 'Post Type',
  required: false,
  options: {
    options: [
      { label: 'Status', value: 'status' },
      { label: 'Link', value: 'link' },
      { label: 'Photo', value: 'photo' },
      { label: 'GIF', value: 'gif' },
      { label: 'Video', value: 'video' },
      { label: 'Reel', value: 'reel' },
      { label: 'Story', value: 'story' },
      { label: 'Short', value: 'short' },
      { label: 'Poll', value: 'poll' },
      { label: 'Document', value: 'document' },
      { label: 'Carousel', value: 'carousel' },
      { label: 'Article', value: 'article' },
    ],
  },
})

const getCurrentUser = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the Publer user tied to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return publerRequest(context.auth, '/users/me', { workspaceRequired: false })
  },
})

const listWorkspaces = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Publer workspaces available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return publerRequest(context.auth, '/workspaces', { workspaceRequired: false })
  },
})

const listAccounts = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List social accounts connected to a Publer workspace.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/accounts', { workspaceIdOverride: props.workspaceIdOverride })
  },
})

const listPosts = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List and filter Publer posts across scheduled, draft, published, failed, recycling, and recurring states.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    state: postStateProp,
    states: Property.ShortText({ displayName: 'States', description: 'Optional comma-separated states. Uses repeated state query parameters.', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO date or datetime.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO date or datetime.', required: false }),
    page: pageProp,
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Optional comma-separated account IDs.', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    postType: postTypeProp,
    memberId: Property.ShortText({ displayName: 'Member ID', required: false }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/posts', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        state: listValue(props.states, 'States') ?? props.state,
        from: props.from,
        to: props.to,
        page: props.page,
        account_ids: listValue(props.accountIds, 'Account IDs'),
        query: props.query,
        postType: props.postType,
        member_id: props.memberId,
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      }),
    })
  },
})

function bulkBody(props: JsonRecord, defaultState?: string): JsonRecord {
  const posts = jsonArray(props.posts, 'Posts')
  return {
    bulk: cleanObject({
      state: props.state || defaultState,
      posts,
      recycling: jsonObject(props.recycling, 'Recycling'),
      recurring: jsonObject(props.recurring, 'Recurring'),
      range: jsonObject(props.range, 'Range'),
      auto: props.autoSchedule,
      share_next: props.shareNext,
      ...jsonObject(props.additionalBulkFields, 'Additional Bulk Fields'),
    }),
  }
}

const schedulePosts = createAction({
  name: 'schedule_posts',
  displayName: 'Schedule Or Draft Posts',
  description: 'Create scheduled posts, drafts, recycling posts, recurring posts, or auto-scheduled posts through Publer bulk scheduling.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: true,
      defaultValue: 'scheduled',
      options: {
        options: [
          { label: 'Scheduled', value: 'scheduled' },
          { label: 'Draft', value: 'draft' },
          { label: 'Private Draft', value: 'draft_private' },
          { label: 'Public Draft', value: 'draft_public' },
          { label: 'Idea', value: 'idea' },
        ],
      },
    }),
    posts: Property.Json({ displayName: 'Posts', description: 'Publer posts array. Each item includes networks and accounts objects per Publer docs.', required: true }),
    recycling: Property.Json({ displayName: 'Recycling', description: 'Optional Publer recycling object.', required: false }),
    recurring: Property.Json({ displayName: 'Recurring', description: 'Optional Publer recurring object.', required: false }),
    range: Property.Json({ displayName: 'Auto Schedule Range', description: 'Optional range object for auto scheduling.', required: false }),
    autoSchedule: Property.Checkbox({ displayName: 'Auto Schedule', required: false, defaultValue: false }),
    shareNext: Property.Checkbox({ displayName: 'Share Next', required: false, defaultValue: false }),
    additionalBulkFields: Property.Json({ displayName: 'Additional Bulk Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/posts/schedule', {
      method: 'POST',
      workspaceIdOverride: props.workspaceIdOverride,
      body: bulkBody(props, 'scheduled'),
    })
  },
})

const publishPostsNow = createAction({
  name: 'publish_posts_now',
  displayName: 'Publish Posts Now',
  description: 'Immediately publish Publer posts asynchronously and return a job ID.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    posts: Property.Json({ displayName: 'Posts', description: 'Publer posts array. Each item includes networks and accounts objects per Publer docs.', required: true }),
    additionalBulkFields: Property.Json({ displayName: 'Additional Bulk Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/posts/schedule/publish', {
      method: 'POST',
      workspaceIdOverride: props.workspaceIdOverride,
      body: bulkBody({ ...props, state: 'scheduled' }, 'scheduled'),
    })
  },
})

const getJobStatus = createAction({
  name: 'get_job_status',
  displayName: 'Get Job Status',
  description: 'Poll a Publer asynchronous job from post or media creation.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, `/job_status/${encodeSegment(props.jobId as string)}`, { workspaceIdOverride: props.workspaceIdOverride })
  },
})

const updatePost = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update an existing Publer post. Published posts support only network-specific editable fields.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    post: Property.Json({ displayName: 'Post Object', description: 'Optional full Publer post object. If set, it is sent under the post key.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const post = jsonObject(props.post, 'Post Object')
    const body = cleanObject({
      post: cleanObject({
        text: props.text,
        title: props.title,
        ...post,
      }),
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    })
    return publerRequest(context.auth, `/posts/${encodeSegment(props.postId as string)}`, {
      method: 'PUT',
      workspaceIdOverride: props.workspaceIdOverride,
      body,
    })
  },
})

const deletePosts = createAction({
  name: 'delete_posts',
  displayName: 'Delete Posts',
  description: 'Delete one or more Publer posts by ID.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    postIds: Property.ShortText({ displayName: 'Post IDs', description: 'Comma-separated Publer post IDs or JSON array.', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirm(props.confirmDelete, 'Confirm Delete must be checked to delete Publer posts.')
    return publerRequest(context.auth, '/posts', {
      method: 'DELETE',
      workspaceIdOverride: props.workspaceIdOverride,
      query: { post_ids: listValue(props.postIds, 'Post IDs') },
    })
  },
})

const listMedia = createAction({
  name: 'list_media',
  displayName: 'List Media',
  description: 'List media library items by ID, type, used status, source, search term, and page.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    ids: Property.ShortText({ displayName: 'Media IDs', description: 'Optional comma-separated media IDs or JSON array.', required: false }),
    page: pageProp,
    types: Property.ShortText({ displayName: 'Types', description: 'Comma-separated types: photo,video,gif.', required: false }),
    used: Property.ShortText({ displayName: 'Used Values', description: 'Optional comma-separated booleans: true,false.', required: false }),
    source: Property.ShortText({ displayName: 'Sources', description: 'Optional comma-separated sources such as upload,openai,canva,favorites.', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/media', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        ids: listValue(props.ids, 'Media IDs'),
        page: props.page,
        types: listValue(props.types, 'Types'),
        used: booleanList(props.used, 'Used Values'),
        source: listValue(props.source, 'Sources'),
        search: props.search,
      }),
    })
  },
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Upload a file to Publer media, optionally saving it to the workspace media library.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    file: Property.Json({ displayName: 'File', description: 'Inline file object, data URL, base64, or HTTP(S) URL.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    directUpload: Property.Checkbox({ displayName: 'Direct Upload', required: false, defaultValue: false }),
    inLibrary: Property.Checkbox({ displayName: 'Save In Media Library', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const file = await resolveFileInput(props.file, { defaultFilename: typeof props.filename === 'string' ? props.filename : 'publer-media' })
    const form = new FormData()
    const uploadFilename = typeof props.filename === 'string' && props.filename.trim() ? props.filename.trim() : file.filename
    form.set('file', new Blob([file.bytes], { type: file.mimeType }), uploadFilename)
    form.set('direct_upload', String(props.directUpload === true))
    form.set('in_library', String(props.inLibrary === true))
    return publerMultipartRequest(context.auth, '/media', form, props.workspaceIdOverride)
  },
})

const uploadMediaFromUrl = createAction({
  name: 'upload_media_from_url',
  displayName: 'Upload Media From URL',
  description: 'Ask Publer to import one or more media URLs, optionally saving them to the media library.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    media: Property.Json({ displayName: 'Media Items', description: 'Array of media objects, for example [{ "url": "https://example.com/image.jpg", "name": "image.jpg" }].', required: true }),
    directUpload: Property.Checkbox({ displayName: 'Direct Upload', required: false, defaultValue: false }),
    inLibrary: Property.Checkbox({ displayName: 'Save In Media Library', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/media/from-url', {
      method: 'POST',
      workspaceIdOverride: props.workspaceIdOverride,
      body: cleanObject({
        media: jsonArray(props.media, 'Media Items'),
        direct_upload: props.directUpload,
        in_library: props.inLibrary,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listAnalyticsCharts = createAction({
  name: 'list_analytics_charts',
  displayName: 'List Analytics Charts',
  description: 'List Publer analytics chart definitions for an account type.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountType: Property.ShortText({ displayName: 'Account Type', description: 'Optional account type such as ig_business, fb_page, twitter, linkedin, youtube, tiktok, threads, mastodon, or bluesky.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/analytics/charts', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({ account_type: props.accountType }),
    })
  },
})

const getAnalyticsChartData = createAction({
  name: 'get_analytics_chart_data',
  displayName: 'Get Analytics Chart Data',
  description: 'Get Publer analytics data for one or more chart IDs.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    chartIds: Property.ShortText({ displayName: 'Chart IDs', description: 'Comma-separated chart IDs or JSON array.', required: true }),
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Optional comma-separated account IDs or JSON array.', required: false }),
    from: fromDateProp,
    to: toDateProp,
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/analytics/chart_data', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        chart_ids: listValue(props.chartIds, 'Chart IDs'),
        account_ids: listValue(props.accountIds, 'Account IDs'),
        from: props.from,
        to: props.to,
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      }),
    })
  },
})

function analyticsPath(base: string, accountId?: unknown): string {
  const id = typeof accountId === 'string' && accountId.trim() ? `/${encodeSegment(accountId)}` : ''
  return `/analytics${id}/${base}`
}

const getPostInsights = createAction({
  name: 'get_post_insights',
  displayName: 'Get Post Insights',
  description: 'Get Publer per-post analytics for an account or all accessible workspace accounts.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: accountIdProp,
    from: fromDateProp,
    to: toDateProp,
    page: pageProp,
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortType: Property.StaticDropdown({ displayName: 'Sort Type', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }, { label: 'Ascending Uppercase', value: 'ASC' }, { label: 'Descending Uppercase', value: 'DESC' }] } }),
    memberId: Property.ShortText({ displayName: 'Member ID', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    competitors: Property.Checkbox({ displayName: 'Competitors', required: false, defaultValue: false }),
    competitorId: Property.ShortText({ displayName: 'Competitor ID', required: false }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, analyticsPath('post_insights', props.accountId), {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        from: props.from,
        to: props.to,
        page: props.page,
        sort_by: props.sortBy,
        sort_type: props.sortType,
        member_id: props.memberId,
        query: props.query,
        competitors: props.competitors === true ? 'true' : undefined,
        competitor_id: props.competitorId,
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      }),
    })
  },
})

const getHashtagAnalytics = createAction({
  name: 'get_hashtag_analytics',
  displayName: 'Get Hashtag Analytics',
  description: 'Get Publer hashtag performance analytics for an account or workspace.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: accountIdProp,
    from: Property.ShortText({ displayName: 'From Date', required: false }),
    to: Property.ShortText({ displayName: 'To Date', required: false }),
    page: pageProp,
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortType: Property.StaticDropdown({ displayName: 'Sort Type', required: false, options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }, { label: 'Ascending Lowercase', value: 'asc' }, { label: 'Descending Lowercase', value: 'desc' }] } }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, analyticsPath('hashtag_insights', props.accountId), {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        from: props.from,
        to: props.to,
        page: props.page,
        query: props.query,
        sort_by: props.sortBy,
        sort_type: props.sortType,
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      }),
    })
  },
})

const getHashtagPerformingPosts = createAction({
  name: 'get_hashtag_performing_posts',
  displayName: 'Get Hashtag Performing Posts',
  description: 'Get top Publer posts for a hashtag with per-post analytics.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: accountIdProp,
    hashtag: Property.ShortText({ displayName: 'Hashtag', description: 'Hashtag including #.', required: true }),
    from: Property.ShortText({ displayName: 'From Date', required: false }),
    to: Property.ShortText({ displayName: 'To Date', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortType: Property.StaticDropdown({ displayName: 'Sort Type', required: false, options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] } }),
    memberId: Property.ShortText({ displayName: 'Member ID', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, analyticsPath('hashtag_performing_posts', props.accountId), {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        hashtag: props.hashtag,
        from: props.from,
        to: props.to,
        sort_by: props.sortBy,
        sort_type: props.sortType,
        member_id: props.memberId,
        query: props.query,
      }),
    })
  },
})

const getBestTimesToPost = createAction({
  name: 'get_best_times_to_post',
  displayName: 'Get Best Times To Post',
  description: 'Get Publer best-time heatmap analytics for a social account.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: requiredAccountIdProp,
    from: fromDateProp,
    to: toDateProp,
    competitors: Property.Checkbox({ displayName: 'Competitors', required: false, defaultValue: false }),
    competitorId: Property.ShortText({ displayName: 'Competitor ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, analyticsPath('best_times', props.accountId), {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        competitors: props.competitors === true ? 'true' : undefined,
        competitor_id: props.competitorId,
        from: props.from,
        to: props.to,
      }),
    })
  },
})

const getMembersAnalytics = createAction({
  name: 'get_members_analytics',
  displayName: 'Get Members Analytics',
  description: 'Get Publer workspace member analytics over a date range.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    from: fromDateProp,
    to: toDateProp,
    accountId: accountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return publerRequest(context.auth, '/analytics/members', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({ from: props.from, to: props.to, account_id: props.accountId }),
    })
  },
})

const listCompetitors = createAction({
  name: 'list_competitors',
  displayName: 'List Competitors',
  description: 'List Publer competitor accounts for a workspace or one social account.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: accountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const suffix = typeof props.accountId === 'string' && props.accountId.trim() ? `/${encodeSegment(props.accountId)}` : ''
    return publerRequest(context.auth, `/competitors${suffix}`, { workspaceIdOverride: props.workspaceIdOverride })
  },
})

const getCompetitorsAnalytics = createAction({
  name: 'get_competitors_analytics',
  displayName: 'Get Competitors Analytics',
  description: 'Get Publer competitor analytics with filtering, sorting, and pagination.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    accountId: accountIdProp,
    competitorId: Property.ShortText({ displayName: 'Competitor ID', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    from: Property.ShortText({ displayName: 'From Date', required: false }),
    to: Property.ShortText({ displayName: 'To Date', required: false }),
    page: pageProp,
    sortBy: Property.ShortText({ displayName: 'Sort By', description: 'followers, reach, engagement, posts_count, videos_count, photos_count, links_count, or statuses_count.', required: false }),
    sortType: Property.StaticDropdown({ displayName: 'Sort Type', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const suffix = typeof props.accountId === 'string' && props.accountId.trim() ? `/${encodeSegment(props.accountId)}` : ''
    return publerRequest(context.auth, `/competitors${suffix}/analytics`, {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({
        account_id: props.accountId,
        competitor_id: props.competitorId,
        query: props.query,
        from: props.from,
        to: props.to,
        page: props.page,
        sort_by: props.sortBy,
        sort_type: props.sortType,
      }),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to Publer API v1.',
  requireAuth: true,
  props: {
    ...workspaceProps(),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /api/v1, for example /posts or /analytics/charts.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    skipWorkspaceHeader: Property.Checkbox({ displayName: 'Skip Workspace Header', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const path = String(props.path ?? '').trim()
    if (!path.startsWith('/')) throw new Error('Publer custom API path must start with /.')
    if (path.startsWith('/../') || path.includes('://')) throw new Error('Publer custom API path must be relative to /api/v1.')
    return publerRequest(context.auth, path, {
      method: props.method as PublerMethod,
      workspaceIdOverride: props.workspaceIdOverride,
      workspaceRequired: props.skipWorkspaceHeader !== true,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function extractItems(response: unknown, key: string): JsonRecord[] {
  if (Array.isArray(response)) return response.filter(isRecord)
  if (isRecord(response) && Array.isArray(response[key])) return response[key].filter(isRecord)
  if (isRecord(response) && isRecord(response.data) && Array.isArray(response.data[key])) return response.data[key].filter(isRecord)
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.id ?? item.post_id ?? item.media_id
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

async function recentPosts(auth: unknown, props: JsonRecord, state?: string): Promise<JsonRecord[]> {
  const response = await publerRequest(auth, '/posts', {
    workspaceIdOverride: props.workspaceIdOverride,
    query: cleanObject({
      state: state ?? props.state,
      page: 0,
      account_ids: listValue(props.accountIds, 'Account IDs'),
      query: props.query,
      postType: props.postType,
      member_id: props.memberId,
    }),
  })
  return extractItems(response, 'posts')
}

function makePostTrigger(name: string, displayName: string, description: string, state: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      ...workspaceProps(),
      accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Optional comma-separated account IDs.', required: false }),
      postType: postTypeProp,
      memberId: Property.ShortText({ displayName: 'Member ID', required: false }),
      query: Property.ShortText({ displayName: 'Search Query', required: false }),
    },
    sampleData: {
      id: '68176f0e8bee9dc9b0ce3427',
      state,
      text: 'New launch post',
      scheduled_at: '2026-06-30T12:00:00.000Z',
    },
    async onEnable(context) {
      const posts = await recentPosts(context.auth, context.propsValue as JsonRecord, state)
      await context.store.put(`${name}:seen`, posts.map(itemId).filter(Boolean))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:seen`)
    },
    async run(context) {
      const posts = await recentPosts(context.auth, context.propsValue as JsonRecord, state)
      const previous = new Set(((await context.store.get(`${name}:seen`)) as string[] | null) ?? [])
      await context.store.put(`${name}:seen`, posts.map(itemId).filter(Boolean))
      return posts.filter(item => {
        const id = itemId(item)
        return id && !previous.has(id)
      })
    },
  })
}

const newScheduledPost = makePostTrigger('new_scheduled_post', 'New Scheduled Post', 'Triggers when a new Publer scheduled post appears.', 'scheduled')
const newPublishedPost = makePostTrigger('new_published_post', 'New Published Post', 'Triggers when a new Publer published post appears.', 'published')
const newFailedPost = makePostTrigger('new_failed_post', 'New Failed Post', 'Triggers when a new Publer failed post appears.', 'failed')
const newDraftPost = makePostTrigger('new_draft_post', 'New Draft Post', 'Triggers when a new Publer draft post appears.', 'draft')

const jobCompleted = createTrigger({
  name: 'job_completed',
  displayName: 'Job Completed',
  description: 'Triggers when a specific Publer async job changes to a terminal/completed status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...workspaceProps(),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: {
    success: true,
    data: {
      status: 'complete',
    },
  },
  async onEnable(context) {
    await context.store.put('lastJobStatus', '')
  },
  async onDisable(context) {
    await context.store.delete('lastJobStatus')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const status = await publerRequest(context.auth, `/job_status/${encodeSegment(props.jobId as string)}`, { workspaceIdOverride: props.workspaceIdOverride })
    const state = isRecord(status) && isRecord(status.data) && typeof status.data.status === 'string'
      ? status.data.status
      : isRecord(status) && typeof status.status === 'string'
        ? status.status
        : ''
    const previous = ((await context.store.get('lastJobStatus')) as string | null) ?? ''
    await context.store.put('lastJobStatus', state)
    const terminal = ['complete', 'completed', 'failed', 'error'].includes(state.toLowerCase())
    return terminal && previous !== state ? [status] : []
  },
})

const newMediaItem = createTrigger({
  name: 'new_media_item',
  displayName: 'New Media Item',
  description: 'Triggers when a new Publer media item appears in the workspace media library.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...workspaceProps(),
    types: Property.ShortText({ displayName: 'Types', description: 'Optional comma-separated types: photo,video,gif.', required: false }),
    source: Property.ShortText({ displayName: 'Sources', required: false }),
  },
  sampleData: {
    id: '6813892b5ec8b1e65235ae9e',
    type: 'photo',
    name: 'launch.png',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const media = await publerRequest(context.auth, '/media', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({ page: 0, types: listValue(props.types, 'Types'), source: listValue(props.source, 'Sources') }),
    })
    await context.store.put('seenMediaIds', extractItems(media, 'media').map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenMediaIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const media = await publerRequest(context.auth, '/media', {
      workspaceIdOverride: props.workspaceIdOverride,
      query: cleanObject({ page: 0, types: listValue(props.types, 'Types'), source: listValue(props.source, 'Sources') }),
    })
    const items = extractItems(media, 'media')
    const previous = new Set(((await context.store.get('seenMediaIds')) as string[] | null) ?? [])
    await context.store.put('seenMediaIds', items.map(itemId).filter(Boolean))
    return items.filter(item => {
      const id = itemId(item)
      return id && !previous.has(id)
    })
  },
})

export const publer = createPiece({
  displayName: 'Publer',
  description: 'Publish, schedule, draft, manage media, and analyze social content across Publer workspaces.',
  logoUrl: 'https://weavz.io/integrations/publer.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Publer API Key',
    description: 'Publer API key and optional default workspace ID.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      workspaceId: Property.ShortText({ displayName: 'Default Workspace ID', required: false }),
    },
  }),
  actions: [
    getCurrentUser,
    listWorkspaces,
    listAccounts,
    listPosts,
    schedulePosts,
    publishPostsNow,
    getJobStatus,
    updatePost,
    deletePosts,
    listMedia,
    uploadMediaFile,
    uploadMediaFromUrl,
    listAnalyticsCharts,
    getAnalyticsChartData,
    getPostInsights,
    getHashtagAnalytics,
    getHashtagPerformingPosts,
    getBestTimesToPost,
    getMembersAnalytics,
    listCompetitors,
    getCompetitorsAnalytics,
    customApiCall,
  ],
  triggers: [
    newScheduledPost,
    newPublishedPost,
    newFailedPost,
    newDraftPost,
    jobCompleted,
    newMediaItem,
  ],
})
