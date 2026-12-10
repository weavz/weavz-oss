import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE_URL = 'https://api.planable.io/api/v1'

type PlanableMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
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

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function apiToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const token = candidate.apiToken ?? candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof token === 'string' && token.trim()) return token.trim()
  }
  throw new Error('Planable API token is required.')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Planable API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Planable API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (normalized.includes('://') || normalized.includes('..')) throw new Error('Planable API path must be relative and cannot contain traversal.')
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

async function planableRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: PlanableMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiToken(auth)}`,
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, options.query), init)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.error ?? parsed.errors ?? parsed.message ?? parsed : text || response.statusText
    throw new Error(`Planable API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function responseData(response: unknown): unknown {
  if (isRecord(response) && 'data' in response) return response.data
  return response
}

function extractItems(response: unknown): JsonRecord[] {
  const data = responseData(response)
  if (Array.isArray(data)) return data.filter(isRecord)
  if (!isRecord(data)) return []
  for (const key of ['data', 'items', 'results', 'posts', 'campaigns', 'media', 'comments', 'workspaces', 'pages', 'competitors']) {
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
  for (const key of ['id', '_id', 'uuid', 'postId', 'mediaId', 'commentId', 'pageId', 'workspaceId']) {
    const value = item[key]
    if (typeof value === 'string' || typeof value === 'number') return String(value)
  }
  return undefined
}

function itemStatus(item: JsonRecord): string {
  for (const key of ['status', 'state', 'mediaStatus', 'syncStatus', 'approvalStatus']) {
    const value = item[key]
    if (typeof value === 'string' || typeof value === 'number') return String(value)
  }
  return ''
}

function withExtraQuery(query: JsonRecord, props: JsonRecord): JsonRecord {
  return cleanObject({ ...query, ...jsonObject(props.additionalQuery, 'Additional Query Params') })
}

function withExtraBody(body: JsonRecord, props: JsonRecord): JsonRecord {
  return cleanObject({ ...body, ...jsonObject(props.additionalFields, 'Additional Fields') })
}

const workspaceIdProp = Property.ShortText({ displayName: 'Workspace ID', required: true })
const pageIdProp = Property.ShortText({ displayName: 'Page ID', required: true })
const postIdProp = Property.ShortText({ displayName: 'Post ID', required: true })
const campaignIdProp = Property.ShortText({ displayName: 'Campaign ID', required: true })
const mediaIdProp = Property.ShortText({ displayName: 'Media ID', required: true })
const commentIdProp = Property.ShortText({ displayName: 'Comment ID', required: true })
const offsetProp = Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 })
const limitProp = Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 })
const additionalQueryProp = Property.Json({ displayName: 'Additional Query Params', description: 'Optional extra query parameters from the current Planable API.', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional extra fields from the current Planable API request body.', required: false })

const campaignStatusProp = Property.StaticDropdown({
  displayName: 'Campaign Status',
  required: false,
  options: {
    options: [
      { label: 'Active', value: 'active' },
      { label: 'Archived', value: 'archived' },
      { label: 'Paused', value: 'paused' },
      { label: 'Planned', value: 'planned' },
      { label: 'Completed', value: 'completed' },
    ],
  },
})

const labelColorProp = Property.StaticDropdown({
  displayName: 'Label Color',
  required: true,
  options: {
    options: [
      { label: 'Pattens Blue', value: 'pattens-blue' },
      { label: 'Feta', value: 'feta' },
      { label: 'Pink Lace', value: 'pink-lace' },
      { label: 'Pippin', value: 'pippin' },
      { label: 'Peach Cream', value: 'peach-cream' },
      { label: 'Fog', value: 'fog' },
      { label: 'Half And Half', value: 'half-and-half' },
      { label: 'Lime Flourish', value: 'lime-flurish' },
      { label: 'Snowy Mint', value: 'snowy-mint' },
      { label: 'Blue Chalk', value: 'blue-chalk' },
      { label: 'Mabel', value: 'mabel' },
      { label: 'Silver Sand', value: 'silver-sand' },
    ],
  },
})

function listQuery(props: JsonRecord, extra: JsonRecord = {}): JsonRecord {
  return withExtraQuery({
    workspaceId: props.workspaceId,
    offset: props.offset,
    limit: props.limit,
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
      return planableRequest(context.auth, config.path(props), { query: config.query ? config.query(props) : withExtraQuery({}, props) })
    },
  })
}

const healthCheck = createAction({
  name: 'health_check',
  displayName: 'Health Check',
  description: 'Verify the Planable API token with the ping endpoint.',
  props: {},
  async run(context) {
    return planableRequest(context.auth, '/ping')
  },
})

const listWorkspaces = createGetAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Planable workspaces the token can access.',
  path: () => '/workspaces',
})

const createWorkspace = createAction({
  name: 'create_workspace',
  displayName: 'Create Workspace',
  description: 'Create a Planable workspace.',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    timezone: Property.ShortText({ displayName: 'Timezone', description: 'IANA timezone name.', required: true }),
    approvalSettings: Property.Json({ displayName: 'Approval Settings', description: 'Planable approvalSettings object.', required: true }),
    websiteUrl: Property.ShortText({ displayName: 'Website URL', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, '/workspaces', {
      method: 'POST',
      body: withExtraBody({ name: props.name, timezone: props.timezone, approvalSettings: jsonObject(props.approvalSettings, 'Approval Settings'), websiteUrl: props.websiteUrl }, props),
    })
  },
})

const deleteWorkspace = createAction({
  name: 'delete_workspace',
  displayName: 'Delete Workspace',
  description: 'Delete a Planable workspace.',
  props: {
    workspaceId: workspaceIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Planable workspace.')
    return planableRequest(context.auth, `/workspaces/${encodeSegment(props.workspaceId, 'Workspace ID')}`, { method: 'DELETE' })
  },
})

const listPages = createGetAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List Planable pages.',
  path: () => '/pages',
  props: { workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }), offset: offsetProp, limit: limitProp },
  query: props => listQuery(props),
})

const getPageMetrics = createGetAction({
  name: 'get_page_metrics',
  displayName: 'Get Page Metrics',
  description: 'Get page metrics for a date range.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/metrics`,
  props: {
    pageId: pageIdProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    offset: offsetProp,
    limit: limitProp,
  },
  query: props => withExtraQuery({ startDate: props.startDate, endDate: props.endDate, offset: props.offset, limit: props.limit }, props),
})

const triggerPageMetricsSync = createAction({
  name: 'trigger_page_metrics_sync',
  displayName: 'Trigger Page Metrics Sync',
  description: 'Trigger page metrics synchronization.',
  props: { pageId: pageIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/pages/${encodeSegment(props.pageId, 'Page ID')}/sync`, { method: 'POST' })
  },
})

const getPageSyncStatus = createGetAction({
  name: 'get_page_sync_status',
  displayName: 'Get Page Sync Status',
  description: 'Get page metrics sync status.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/sync-status`,
  props: { pageId: pageIdProp },
})

const listPageCompetitors = createGetAction({
  name: 'list_page_competitors',
  displayName: 'List Page Competitors',
  description: 'List tracked competitors for a Planable page.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/competitors`,
  props: { pageId: pageIdProp },
})

const comparePageCompetitors = createGetAction({
  name: 'compare_page_competitors',
  displayName: 'Compare Page Competitors',
  description: 'Compare a page against its competitors.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/competitors/comparison`,
  props: {
    pageId: pageIdProp,
    range: Property.ShortText({ displayName: 'Range', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  query: props => withExtraQuery({ range: props.range, startDate: props.startDate, endDate: props.endDate }, props),
})

const getCompetitorMetrics = createGetAction({
  name: 'get_competitor_metrics',
  displayName: 'Get Competitor Metrics',
  description: 'Get follower and engagement trend for a page and selected competitors.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/competitors/metrics`,
  props: {
    pageId: pageIdProp,
    range: Property.ShortText({ displayName: 'Range', required: false }),
    scrapedPageIds: Property.ShortText({ displayName: 'Scraped Page IDs', description: 'Comma-separated competitor page IDs.', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  query: props => withExtraQuery({ range: props.range, scrapedPageIds: stringList(props.scrapedPageIds, 'Scraped Page IDs'), startDate: props.startDate, endDate: props.endDate }, props),
})

const getCompetitorTopPosts = createGetAction({
  name: 'get_competitor_top_posts',
  displayName: 'Get Competitor Top Posts',
  description: 'Get top posts across competitors for a Planable page.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/competitors/top-posts`,
  props: {
    pageId: pageIdProp,
    sortBy: Property.ShortText({ displayName: 'Sort By', required: true }),
    limit: limitProp,
    range: Property.ShortText({ displayName: 'Range', required: false }),
    scrapedPageIds: Property.ShortText({ displayName: 'Scraped Page IDs', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  query: props => withExtraQuery({ sortBy: props.sortBy, limit: props.limit, range: props.range, scrapedPageIds: stringList(props.scrapedPageIds, 'Scraped Page IDs'), startDate: props.startDate, endDate: props.endDate }, props),
})

function postBody(props: JsonRecord, allowRaw: boolean): JsonRecord {
  const raw = allowRaw ? jsonObject(props.body, 'Raw Body') : {}
  if (Object.keys(raw).length > 0) return raw
  return withExtraBody({
    workspaceId: props.workspaceId,
    pageId: props.pageId,
    pageIds: stringList(props.pageIds, 'Page IDs'),
    text: props.text,
    gridPosition: props.gridPosition,
    scheduledAt: props.scheduledAt,
    labels: stringList(props.labels, 'Labels'),
    media: stringList(props.mediaUrls, 'Media URLs'),
    teamOnly: props.teamOnly,
    approved: props.approved,
    approvedBy: props.approvedBy,
    publishAtScheduledDate: props.publishAtScheduledDate,
    firstComment: props.firstComment,
    internalNote: props.internalNote,
    youtubeTitle: props.youtubeTitle,
    linkedinPdfTitle: props.linkedinPdfTitle,
    linkedinVideoTitle: props.linkedinVideoTitle,
    notify: props.notify,
    pinterest: jsonObject(props.pinterest, 'Pinterest'),
    campaignId: props.campaignId,
    videoThumbnail: jsonObject(props.videoThumbnail, 'Video Thumbnail'),
  }, props)
}

const postFields: PropertyMap = {
  workspaceId: workspaceIdProp,
  pageId: Property.ShortText({ displayName: 'Page ID', description: 'Single page ID. Optional when Page IDs is provided.', required: false }),
  pageIds: Property.ShortText({ displayName: 'Page IDs', description: 'Comma-separated page IDs for grouped cross-page posts.', required: false }),
  text: Property.LongText({ displayName: 'Text', required: false }),
  gridPosition: Property.Number({ displayName: 'Grid Position', required: false }),
  scheduledAt: Property.ShortText({ displayName: 'Scheduled At', required: false }),
  labels: Property.ShortText({ displayName: 'Label IDs', required: false }),
  mediaUrls: Property.LongText({ displayName: 'Media URLs', description: 'Comma-separated public image/video URLs.', required: false }),
  teamOnly: Property.Checkbox({ displayName: 'Team Only', required: false }),
  approved: Property.Checkbox({ displayName: 'Approved', required: false }),
  approvedBy: Property.ShortText({ displayName: 'Approved By User ID', required: false }),
  publishAtScheduledDate: Property.Checkbox({ displayName: 'Publish At Scheduled Date', required: false }),
  firstComment: Property.LongText({ displayName: 'First Comment', required: false }),
  internalNote: Property.LongText({ displayName: 'Internal Note', required: false }),
  youtubeTitle: Property.ShortText({ displayName: 'YouTube Title', required: false }),
  linkedinPdfTitle: Property.ShortText({ displayName: 'LinkedIn PDF Title', required: false }),
  linkedinVideoTitle: Property.ShortText({ displayName: 'LinkedIn Video Title', required: false }),
  notify: Property.Checkbox({ displayName: 'Notify Members', required: false, defaultValue: true }),
  pinterest: Property.Json({ displayName: 'Pinterest Options', required: false }),
  campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
  videoThumbnail: Property.Json({ displayName: 'Video Thumbnail', required: false }),
  additionalFields: additionalFieldsProp,
}

const listPosts = createGetAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List Planable posts for a workspace.',
  path: () => '/posts',
  props: {
    workspaceId: workspaceIdProp,
    pageId: Property.ShortText({ displayName: 'Page ID', required: false }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', description: 'Use no-campaign for posts not assigned to any campaign.', required: false }),
    offset: offsetProp,
    limit: limitProp,
  },
  query: props => listQuery(props, { pageId: props.pageId, campaignId: props.campaignId }),
})

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Planable post for one page or grouped cross-page posts.',
  props: {
    ...postFields,
    body: Property.Json({ displayName: 'Raw Body', description: 'Optional full Planable create-post body. When provided, this overrides the structured fields above.', required: false }),
  },
  async run(context) {
    return planableRequest(context.auth, '/posts', { method: 'POST', body: postBody(context.propsValue as JsonRecord, true) })
  },
})

const getPost = createGetAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a Planable post by ID.',
  path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}`,
  props: { postId: postIdProp },
})

const updatePost = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update a mutable Planable post.',
  props: {
    postId: postIdProp,
    ...postFields,
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
    body: Property.Json({ displayName: 'Raw Body', description: 'Optional full Planable update-post body. When provided, this overrides the structured fields above.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}`, { method: 'PATCH', body: postBody(props, true) })
  },
})

const deletePost = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Planable post.',
  props: {
    postId: postIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Planable post.')
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}`, { method: 'DELETE' })
  },
})

const getPostMetrics = createGetAction({ name: 'get_post_metrics', displayName: 'Get Post Metrics', description: 'Get Planable post metrics.', path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/metrics`, props: { postId: postIdProp } })
const triggerPostMetricsSync = createAction({
  name: 'trigger_post_metrics_sync',
  displayName: 'Trigger Post Metrics Sync',
  description: 'Trigger Planable post metrics sync.',
  props: { postId: postIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/sync`, { method: 'POST' })
  },
})
const getPostSyncStatus = createGetAction({ name: 'get_post_sync_status', displayName: 'Get Post Sync Status', description: 'Get Planable post metrics sync status.', path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/sync-status`, props: { postId: postIdProp } })
const createPostShareLink = createAction({
  name: 'create_post_share_link',
  displayName: 'Create Post Share Link',
  description: 'Create a public share link for a Planable post.',
  props: { postId: postIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/share`, { method: 'POST' })
  },
})
const revokePostShareLink = createAction({
  name: 'revoke_post_share_link',
  displayName: 'Revoke Post Share Link',
  description: 'Revoke the public share link for a Planable post.',
  props: { postId: postIdProp, confirmRevoke: Property.Checkbox({ displayName: 'Confirm Revoke', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmRevoke, 'Confirm Revoke must be checked before revoking a Planable share link.')
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/share`, { method: 'DELETE' })
  },
})
const reorderPosts = createAction({
  name: 'reorder_posts',
  displayName: 'Reorder Posts',
  description: 'Reorder Planable posts in the grid.',
  props: {
    workspaceId: workspaceIdProp,
    postIds: Property.LongText({ displayName: 'Post IDs', description: 'Comma-separated or JSON array of post IDs in desired order.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, '/posts/reorder', { method: 'PATCH', body: withExtraBody({ workspaceId: props.workspaceId, postIds: stringList(props.postIds, 'Post IDs') }, props) })
  },
})
const requestPostApproval = createAction({
  name: 'request_post_approval',
  displayName: 'Request Post Approval',
  description: 'Send a Planable post for approval.',
  props: {
    postId: postIdProp,
    approverIds: Property.ShortText({ displayName: 'Approver IDs', description: 'Comma-separated user IDs.', required: true }),
    levelId: Property.ShortText({ displayName: 'Level ID', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/request-approval`, {
      method: 'POST',
      body: withExtraBody({ approverIds: stringList(props.approverIds, 'Approver IDs'), levelId: props.levelId, note: props.note }, props),
    })
  },
})
const countPosts = createGetAction({ name: 'count_posts', displayName: 'Count Posts', description: 'Get the total Planable post count.', path: () => '/posts/count' })

const listCampaigns = createGetAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Planable campaigns for a workspace.',
  path: () => '/campaigns',
  props: { workspaceId: workspaceIdProp, status: campaignStatusProp, offset: offsetProp, limit: limitProp },
  query: props => listQuery(props, { status: props.status }),
})

function campaignBody(props: JsonRecord): JsonRecord {
  return withExtraBody({
    workspaceId: props.workspaceId,
    name: props.name,
    status: props.status,
    icon: props.icon,
    color: props.color,
    startedAt: props.startedAt,
    endedAt: props.endedAt,
    description: props.description,
    links: jsonValue(props.links, 'Links'),
  }, props)
}

const campaignFields: PropertyMap = {
  workspaceId: workspaceIdProp,
  name: Property.ShortText({ displayName: 'Name', required: true }),
  status: campaignStatusProp,
  icon: Property.ShortText({ displayName: 'Icon', required: false }),
  color: Property.ShortText({ displayName: 'Color', required: false }),
  startedAt: Property.ShortText({ displayName: 'Started At', required: false }),
  endedAt: Property.ShortText({ displayName: 'Ended At', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  links: Property.Json({ displayName: 'Links', description: 'Optional array of { url, title } objects.', required: false }),
  additionalFields: additionalFieldsProp,
}

const createCampaign = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a Planable campaign.',
  props: campaignFields,
  async run(context) {
    return planableRequest(context.auth, '/campaigns', { method: 'POST', body: campaignBody(context.propsValue as JsonRecord) })
  },
})
const getCampaign = createGetAction({ name: 'get_campaign', displayName: 'Get Campaign', description: 'Get a Planable campaign by ID.', path: props => `/campaigns/${encodeSegment(props.campaignId, 'Campaign ID')}`, props: { campaignId: campaignIdProp } })
const updateCampaign = createAction({
  name: 'update_campaign',
  displayName: 'Update Campaign',
  description: 'Update a Planable campaign.',
  props: { campaignId: campaignIdProp, ...campaignFields, workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/campaigns/${encodeSegment(props.campaignId, 'Campaign ID')}`, { method: 'PATCH', body: campaignBody(props) })
  },
})
const deleteCampaign = createAction({
  name: 'delete_campaign',
  displayName: 'Delete Campaign',
  description: 'Delete a Planable campaign.',
  props: { campaignId: campaignIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Planable campaign.')
    return planableRequest(context.auth, `/campaigns/${encodeSegment(props.campaignId, 'Campaign ID')}`, { method: 'DELETE' })
  },
})

const listLabels = createGetAction({
  name: 'list_labels',
  displayName: 'List Labels',
  description: 'List Planable labels for a workspace.',
  path: () => '/labels',
  props: { workspaceId: workspaceIdProp },
  query: props => withExtraQuery({ workspaceId: props.workspaceId }, props),
})
const createLabel = createAction({
  name: 'create_label',
  displayName: 'Create Label',
  description: 'Create a Planable label.',
  props: { workspaceId: workspaceIdProp, text: Property.ShortText({ displayName: 'Text', required: true }), color: labelColorProp, additionalFields: additionalFieldsProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, '/labels', { method: 'POST', body: withExtraBody({ workspaceId: props.workspaceId, text: props.text, color: props.color }, props) })
  },
})
const listMembers = createGetAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Planable workspace members.',
  path: () => '/members',
  props: { workspaceId: workspaceIdProp },
  query: props => withExtraQuery({ workspaceId: props.workspaceId }, props),
})

const listMedia = createGetAction({
  name: 'list_media',
  displayName: 'List Media',
  description: 'List Planable media uploads.',
  path: () => '/media',
  props: { workspaceId: workspaceIdProp, offset: offsetProp, limit: limitProp },
  query: props => listQuery(props),
})
const uploadMediaFromUrls = createAction({
  name: 'upload_media_from_urls',
  displayName: 'Upload Media From URLs',
  description: 'Upload media to Planable from public image or video URLs.',
  props: {
    workspaceId: workspaceIdProp,
    mediaUrls: Property.LongText({ displayName: 'Media URLs', description: 'Comma-separated or JSON array of 1 to 20 public URLs.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, '/media', { method: 'POST', body: withExtraBody({ workspaceId: props.workspaceId, mediaUrls: stringList(props.mediaUrls, 'Media URLs') }, props) })
  },
})
const getMedia = createGetAction({ name: 'get_media', displayName: 'Get Media', description: 'Get a Planable media upload by ID.', path: props => `/media/${encodeSegment(props.mediaId, 'Media ID')}`, props: { mediaId: mediaIdProp } })

const createStory = createAction({
  name: 'create_story',
  displayName: 'Create Story',
  description: 'Create a Planable story as a single or multi-frame story group.',
  props: {
    workspaceId: workspaceIdProp,
    pageId: pageIdProp,
    mediaUrls: Property.LongText({ displayName: 'Media URLs', description: 'One URL for a single-frame story, or comma-separated URLs for a multi-frame story.', required: true }),
    forceMultiFrame: Property.Checkbox({ displayName: 'Force Multi Frame Array', required: false, defaultValue: false }),
    stickers: Property.Json({ displayName: 'Stickers', required: false }),
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', required: false }),
    labels: Property.ShortText({ displayName: 'Label IDs', required: false }),
    teamOnly: Property.Checkbox({ displayName: 'Team Only', required: false }),
    approved: Property.Checkbox({ displayName: 'Approved', required: false }),
    approvedBy: Property.ShortText({ displayName: 'Approved By User ID', required: false }),
    publishAtScheduledDate: Property.Checkbox({ displayName: 'Publish At Scheduled Date', required: false }),
    notify: Property.Checkbox({ displayName: 'Notify Members', required: false, defaultValue: true }),
    internalNote: Property.LongText({ displayName: 'Internal Note', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const mediaList = stringList(props.mediaUrls, 'Media URLs') ?? []
    const media = props.forceMultiFrame === true || mediaList.length > 1 ? mediaList : mediaList[0]
    return planableRequest(context.auth, '/stories', {
      method: 'POST',
      body: withExtraBody({
        workspaceId: props.workspaceId,
        pageId: props.pageId,
        media,
        stickers: jsonValue(props.stickers, 'Stickers'),
        scheduledAt: props.scheduledAt,
        labels: stringList(props.labels, 'Labels'),
        teamOnly: props.teamOnly,
        approved: props.approved,
        approvedBy: props.approvedBy,
        publishAtScheduledDate: props.publishAtScheduledDate,
        notify: props.notify,
        internalNote: props.internalNote,
      }, props),
    })
  },
})

const listPostComments = createGetAction({
  name: 'list_post_comments',
  displayName: 'List Post Comments',
  description: 'List comments on a Planable post.',
  path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`,
  props: { postId: postIdProp, offset: offsetProp, limit: limitProp, teamOnly: Property.StaticDropdown({ displayName: 'Team Only', required: false, options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] } }) },
  query: props => withExtraQuery({ offset: props.offset, limit: props.limit, teamOnly: props.teamOnly }, props),
})
const addPostComment = createAction({
  name: 'add_post_comment',
  displayName: 'Add Post Comment',
  description: 'Add a comment or threaded reply to a Planable post.',
  props: { postId: postIdProp, text: Property.LongText({ displayName: 'Text', required: true }), teamOnly: Property.Checkbox({ displayName: 'Team Only', required: false }), replyToCommentId: Property.ShortText({ displayName: 'Reply To Comment ID', required: false }), additionalFields: additionalFieldsProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`, { method: 'POST', body: withExtraBody({ text: props.text, teamOnly: props.teamOnly, replyToCommentId: props.replyToCommentId }, props) })
  },
})
const updatePostComment = createAction({
  name: 'update_post_comment',
  displayName: 'Update Post Comment',
  description: 'Update the text of a Planable post comment.',
  props: { postId: postIdProp, commentId: commentIdProp, text: Property.LongText({ displayName: 'Text', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments/${encodeSegment(props.commentId, 'Comment ID')}`, { method: 'PATCH', body: { text: props.text } })
  },
})
const deletePostComment = createAction({
  name: 'delete_post_comment',
  displayName: 'Delete Post Comment',
  description: 'Delete a Planable post comment and its replies.',
  props: { postId: postIdProp, commentId: commentIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Planable comment.')
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments/${encodeSegment(props.commentId, 'Comment ID')}`, { method: 'DELETE' })
  },
})
const toggleCommentReaction = createAction({
  name: 'toggle_comment_reaction',
  displayName: 'Toggle Comment Reaction',
  description: 'Add or remove the token user reaction on a Planable comment.',
  props: {
    postId: postIdProp,
    commentId: commentIdProp,
    emoji: Property.ShortText({ displayName: 'Emoji', required: true }),
    emojiId: Property.ShortText({ displayName: 'Emoji ID', required: true }),
    emojiSkin: Property.Number({ displayName: 'Emoji Skin', required: true, defaultValue: 0 }),
    emojiNative: Property.ShortText({ displayName: 'Emoji Native', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, `/posts/${encodeSegment(props.postId, 'Post ID')}/comments/${encodeSegment(props.commentId, 'Comment ID')}/reactions`, {
      method: 'POST',
      body: withExtraBody({ emoji: props.emoji, emojiId: props.emojiId, emojiSkin: props.emojiSkin, emojiNative: props.emojiNative }, props),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any current Planable Public API endpoint.',
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under https://api.planable.io/api/v1, such as /posts.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return planableRequest(context.auth, requiredString(props.path, 'Path'), {
      method: requiredString(props.method, 'Method') as PlanableMethod,
      query: jsonObject(props.query, 'Query Params'),
      body: jsonObject(props.body, 'Body'),
    })
  },
})

function recentPosts(auth: unknown, props: JsonRecord): Promise<unknown> {
  return planableRequest(auth, '/posts', {
    query: withExtraQuery({
      workspaceId: props.workspaceId,
      pageId: props.pageId,
      campaignId: props.campaignId,
      offset: 0,
      limit: props.limit ?? 20,
    }, props),
  })
}

function makeCollectionTrigger(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  props: PropertyMap
  query: (props: JsonRecord) => JsonRecord
  storeKey: string
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const items = extractItems(await planableRequest(context.auth, config.path(props), { query: config.query(props) }))
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = extractItems(await planableRequest(context.auth, config.path(props), { query: config.query(props) }))
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

const triggerPostListProps: PropertyMap = {
  workspaceId: workspaceIdProp,
  pageId: Property.ShortText({ displayName: 'Page ID', required: false }),
  campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  additionalQuery: additionalQueryProp,
}

const newPost = makeCollectionTrigger({
  name: 'new_post',
  displayName: 'New Post',
  description: 'Triggers when a new Planable post appears in the selected list.',
  path: () => '/posts',
  props: triggerPostListProps,
  query: props => withExtraQuery({ workspaceId: props.workspaceId, pageId: props.pageId, campaignId: props.campaignId, offset: 0, limit: props.limit ?? 20 }, props),
  storeKey: 'planablePostIds',
  sampleData: { id: 'post_123', workspaceId: 'workspace_123', status: 'scheduled', plainText: 'Launch post' },
})

const postStatusChanged = createTrigger({
  name: 'post_status_changed',
  displayName: 'Post Status Changed',
  description: 'Triggers when a Planable post status changes in the selected list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: triggerPostListProps,
  sampleData: { id: 'post_123', previousStatus: 'draft', currentStatus: 'scheduled' },
  async onEnable(context) {
    const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord))
    const state: Record<string, string> = {}
    for (const post of posts) {
      const id = itemId(post)
      if (id) state[id] = itemStatus(post)
    }
    await context.store.put('planablePostStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('planablePostStatusMap')
  },
  async run(context) {
    const posts = extractItems(await recentPosts(context.auth, context.propsValue as JsonRecord))
    const previous = JSON.parse(((await context.store.get('planablePostStatusMap')) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: JsonRecord[] = []
    for (const post of posts) {
      const id = itemId(post)
      if (!id) continue
      const status = itemStatus(post)
      next[id] = status
      if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...post, previousStatus: previous[id], currentStatus: status })
    }
    await context.store.put('planablePostStatusMap', JSON.stringify(next))
    return changed
  },
})

const newCampaign = makeCollectionTrigger({
  name: 'new_campaign',
  displayName: 'New Campaign',
  description: 'Triggers when a new Planable campaign appears.',
  path: () => '/campaigns',
  props: { workspaceId: workspaceIdProp, status: campaignStatusProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), additionalQuery: additionalQueryProp },
  query: props => withExtraQuery({ workspaceId: props.workspaceId, status: props.status, offset: 0, limit: props.limit ?? 20 }, props),
  storeKey: 'planableCampaignIds',
  sampleData: { id: 'campaign_123', name: 'Launch', status: 'active' },
})

const newMediaUpload = makeCollectionTrigger({
  name: 'new_media_upload',
  displayName: 'New Media Upload',
  description: 'Triggers when a new Planable media upload appears.',
  path: () => '/media',
  props: { workspaceId: workspaceIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), additionalQuery: additionalQueryProp },
  query: props => withExtraQuery({ workspaceId: props.workspaceId, offset: 0, limit: props.limit ?? 20 }, props),
  storeKey: 'planableMediaIds',
  sampleData: { id: 'media_123', mediaStatus: 'success' },
})

const newComment = makeCollectionTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new comment appears on a Planable post.',
  path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/comments`,
  props: { postId: postIdProp, teamOnly: Property.StaticDropdown({ displayName: 'Team Only', required: false, options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] } }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), additionalQuery: additionalQueryProp },
  query: props => withExtraQuery({ offset: 0, limit: props.limit ?? 20, teamOnly: props.teamOnly }, props),
  storeKey: 'planableCommentIds',
  sampleData: { id: 'comment_123', postId: 'post_123', text: 'Looks good' },
})

function makeSnapshotTrigger(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  props: PropertyMap
  query?: (props: JsonRecord) => JsonRecord
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const current = await planableRequest(context.auth, config.path(props), { query: config.query ? config.query(props) : undefined })
      await context.store.put(`${config.name}:snapshot`, JSON.stringify(current))
    },
    async onDisable(context) {
      await context.store.delete(`${config.name}:snapshot`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const current = await planableRequest(context.auth, config.path(props), { query: config.query ? config.query(props) : undefined })
      const previous = ((await context.store.get(`${config.name}:snapshot`)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(`${config.name}:snapshot`, next)
      return previous && previous !== next ? [current] : []
    },
  })
}

const postMetricsChanged = makeSnapshotTrigger({
  name: 'post_metrics_changed',
  displayName: 'Post Metrics Changed',
  description: 'Triggers when a Planable post metrics snapshot changes.',
  path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/metrics`,
  props: { postId: postIdProp },
  sampleData: { postId: 'post_123', metrics: {} },
})
const pageMetricsChanged = makeSnapshotTrigger({
  name: 'page_metrics_changed',
  displayName: 'Page Metrics Changed',
  description: 'Triggers when a Planable page metrics snapshot changes.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/metrics`,
  props: { pageId: pageIdProp, startDate: Property.ShortText({ displayName: 'Start Date', required: true }), endDate: Property.ShortText({ displayName: 'End Date', required: true }), limit: limitProp, additionalQuery: additionalQueryProp },
  query: props => withExtraQuery({ startDate: props.startDate, endDate: props.endDate, offset: 0, limit: props.limit }, props),
  sampleData: { pageId: 'page_123', metrics: {} },
})
const competitorTopPostsChanged = makeSnapshotTrigger({
  name: 'competitor_top_posts_changed',
  displayName: 'Competitor Top Posts Changed',
  description: 'Triggers when Planable competitor top-post results change.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/competitors/top-posts`,
  props: { pageId: pageIdProp, sortBy: Property.ShortText({ displayName: 'Sort By', required: true }), limit: limitProp, range: Property.ShortText({ displayName: 'Range', required: false }), scrapedPageIds: Property.ShortText({ displayName: 'Scraped Page IDs', required: false }), startDate: Property.ShortText({ displayName: 'Start Date', required: false }), endDate: Property.ShortText({ displayName: 'End Date', required: false }), additionalQuery: additionalQueryProp },
  query: props => withExtraQuery({ sortBy: props.sortBy, limit: props.limit, range: props.range, scrapedPageIds: stringList(props.scrapedPageIds, 'Scraped Page IDs'), startDate: props.startDate, endDate: props.endDate }, props),
  sampleData: { data: [{ id: 'competitor_post_123' }] },
})
const postSyncStatusChanged = makeSnapshotTrigger({
  name: 'post_sync_status_changed',
  displayName: 'Post Sync Status Changed',
  description: 'Triggers when a Planable post metrics sync status changes.',
  path: props => `/posts/${encodeSegment(props.postId, 'Post ID')}/sync-status`,
  props: { postId: postIdProp },
  sampleData: { status: 'completed' },
})
const pageSyncStatusChanged = makeSnapshotTrigger({
  name: 'page_sync_status_changed',
  displayName: 'Page Sync Status Changed',
  description: 'Triggers when a Planable page metrics sync status changes.',
  path: props => `/pages/${encodeSegment(props.pageId, 'Page ID')}/sync-status`,
  props: { pageId: pageIdProp },
  sampleData: { status: 'completed' },
})

export const planable = createPiece({
  displayName: 'Planable',
  description: 'Manage Planable workspaces, posts, stories, campaigns, labels, media, comments, approvals, metrics, and competitors.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://planable.io/wp-content/uploads/2026/05/Planable-Thumbnail-2.png',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Planable public API token, formatted like pln_...',
    required: true,
  }),
  actions: [
    healthCheck,
    listWorkspaces,
    createWorkspace,
    deleteWorkspace,
    listPages,
    getPageMetrics,
    triggerPageMetricsSync,
    getPageSyncStatus,
    listPageCompetitors,
    comparePageCompetitors,
    getCompetitorMetrics,
    getCompetitorTopPosts,
    listPosts,
    createPost,
    getPost,
    updatePost,
    deletePost,
    getPostMetrics,
    triggerPostMetricsSync,
    getPostSyncStatus,
    createPostShareLink,
    revokePostShareLink,
    reorderPosts,
    requestPostApproval,
    countPosts,
    listCampaigns,
    createCampaign,
    getCampaign,
    updateCampaign,
    deleteCampaign,
    listLabels,
    createLabel,
    listMembers,
    listMedia,
    uploadMediaFromUrls,
    getMedia,
    createStory,
    listPostComments,
    addPostComment,
    updatePostComment,
    deletePostComment,
    toggleCommentReaction,
    customApiCall,
  ],
  triggers: [
    newPost,
    postStatusChanged,
    newCampaign,
    newMediaUpload,
    newComment,
    postMetricsChanged,
    pageMetricsChanged,
    competitorTopPostsChanged,
    postSyncStatusChanged,
    pageSyncStatusChanged,
  ],
})
