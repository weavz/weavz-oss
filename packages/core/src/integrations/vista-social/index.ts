import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE_URL = 'https://vistasocial.com'
const INTEGRATION_PREFIX = '/api/integration'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>
type VistaMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function safeJsonParse(text: string): unknown {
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

function commaList(value: unknown, label: string): string[] | undefined {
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

function idList(value: unknown, label: string): Array<string | number> | undefined {
  const values = commaList(value, label)
  if (!values) return undefined
  return values.map(item => /^\d+$/.test(item) ? Number(item) : item)
}

function authApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const key = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof key === 'string' && key.trim()) return key.trim()
  }
  throw new Error('Vista Social API key is required.')
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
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

function customPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Vista Social API path is required.')
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed)
    if (url.hostname !== 'vistasocial.com') throw new Error('Vista Social custom API URL must stay on vistasocial.com.')
    if (!url.pathname.startsWith(`${INTEGRATION_PREFIX}/`)) throw new Error('Vista Social custom API URL must stay under /api/integration/.')
    return `${url.pathname}${url.search}`
  }
  const normalized = trimmed.startsWith('/') ? trimmed : `${INTEGRATION_PREFIX}/${trimmed}`
  if (!normalized.startsWith(`${INTEGRATION_PREFIX}/`)) throw new Error('Vista Social custom API path must stay under /api/integration/.')
  return normalized
}

async function vistaRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: VistaMethod
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'api-key': authApiKey(auth),
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(appendQuery(path, options.query), init)
  const text = await response.text()
  const parsed = safeJsonParse(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.error ?? parsed.message ?? parsed.detail ?? parsed : text || response.statusText
    throw new Error(`Vista Social API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function postBody(props: JsonRecord, overrides: JsonRecord = {}): JsonRecord {
  return cleanObject({
    message: props.message,
    profile_id: idList(props.profileIds, 'Profile IDs'),
    publish_at: props.publishAt,
    media_url: commaList(props.mediaUrls, 'Media URLs'),
    draft: props.draft,
    comments: commaList(props.comments, 'Comments'),
    like: props.like,
    labels: commaList(props.labels, 'Labels'),
    facebook_publish_as: props.facebookPublishAs,
    instagram_publish_as: props.instagramPublishAs,
    instagram_collaborators: commaList(props.instagramCollaborators, 'Instagram Collaborators'),
    snapchat_publish_as: props.snapchatPublishAs,
    pinterest_board_name: props.pinterestBoardName,
    pinterest_section_name: props.pinterestSectionName,
    subreddit_name: props.subredditName,
    youtube_title: props.youtubeTitle,
    youtube_category: props.youtubeCategory,
    tags: commaList(props.tags, 'Tags'),
    ...jsonObject(props.additionalFields, 'Additional Fields'),
    ...overrides,
  })
}

function extractItems(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (isRecord(payload)) {
    for (const key of ['data', 'items', 'results', 'posts', 'comments', 'inbox']) {
      const value = payload[key]
      if (Array.isArray(value)) return value.filter(isRecord)
    }
  }
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.id ?? item.post_id ?? item.message_id ?? item.conversation_id ?? item.url
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function itemStatus(item: JsonRecord): string {
  return String(item.status ?? item.state ?? item.publish_status ?? item.published_link ?? item.publish_at ?? '')
}

function readJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function readJsonRecord(value: unknown): Record<string, string> {
  if (isRecord(value)) {
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) out[key] = String(item)
    return out
  }
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value)
    if (!isRecord(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) out[key] = String(item)
    return out
  } catch {
    return {}
  }
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Vista Social API request body.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional extra query parameters from the current Vista Social API.',
  required: false,
})

const profileIdsProp = Property.ShortText({
  displayName: 'Profile IDs',
  description: 'Comma-separated Vista Social profile IDs or a JSON array.',
  required: true,
})

const optionalProfileIdsProp = Property.ShortText({
  displayName: 'Profile IDs',
  description: 'Optional comma-separated Vista Social profile IDs.',
  required: false,
})

const publishAtProp = Property.ShortText({
  displayName: 'Publish At',
  description: 'Use now, queue_next, queue_last, an ISO-like date, or a Unix timestamp accepted by Vista Social.',
  required: true,
  defaultValue: 'now',
})

const postStatusProp = Property.StaticDropdown({
  displayName: 'Post Status',
  required: false,
  options: {
    options: [
      { label: 'Published', value: 'published' },
      { label: 'Scheduled', value: 'scheduled' },
      { label: 'Draft', value: 'draft' },
      { label: 'Failed', value: 'failed' },
    ],
  },
})

const facebookPublishAsProp = Property.StaticDropdown({
  displayName: 'Facebook Publish As',
  required: false,
  options: {
    options: [
      { label: 'Reels', value: 'REELS' },
      { label: 'Story', value: 'STORY' },
      { label: 'Video', value: 'VIDEO' },
      { label: 'Image', value: 'IMAGE' },
    ],
  },
})

const instagramPublishAsProp = Property.StaticDropdown({
  displayName: 'Instagram Publish As',
  required: false,
  options: {
    options: [
      { label: 'Reels', value: 'REELS' },
      { label: 'Story', value: 'STORY' },
      { label: 'Feed', value: 'FEED' },
    ],
  },
})

const snapchatPublishAsProp = Property.StaticDropdown({
  displayName: 'Snapchat Publish As',
  required: false,
  options: {
    options: [
      { label: 'Story', value: 'STORY' },
      { label: 'Saved Story', value: 'SAVED_STORY' },
      { label: 'Spotlight', value: 'SPOTLIGHT' },
    ],
  },
})

function postProps(requirePublishAt = true) {
  const publishAt = requirePublishAt
    ? Property.ShortText({
      displayName: 'Publish At',
      description: 'Use now, queue_next, queue_last, an ISO-like date, or a Unix timestamp accepted by Vista Social.',
      required: true,
      defaultValue: 'now',
    })
    : Property.ShortText({
      displayName: 'Publish At',
      description: 'Optional schedule value. If omitted by wrapper actions, the action will set the intended publish mode.',
      required: false,
    })

  return {
    message: Property.LongText({ displayName: 'Message', description: 'Post caption/message. Required by Vista Social unless media satisfies the target network.', required: false }),
    profileIds: profileIdsProp,
    publishAt,
    mediaUrls: Property.LongText({ displayName: 'Media URLs', description: 'Comma-separated public image, video, document, or GIF URLs.', required: false }),
    comments: Property.LongText({ displayName: 'Extra Comments', description: 'Comma-separated comments or a JSON array. Vista Social currently documents up to 10 comments for API posts.', required: false }),
    like: Property.Checkbox({ displayName: 'Like After Publishing', required: false, defaultValue: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated post labels.', required: false }),
    facebookPublishAs: facebookPublishAsProp,
    instagramPublishAs: instagramPublishAsProp,
    instagramCollaborators: Property.ShortText({ displayName: 'Instagram Collaborators', description: 'Comma-separated public Instagram @handles.', required: false }),
    snapchatPublishAs: snapchatPublishAsProp,
    pinterestBoardName: Property.ShortText({ displayName: 'Pinterest Board Name', required: false }),
    pinterestSectionName: Property.ShortText({ displayName: 'Pinterest Section Name', required: false }),
    subredditName: Property.ShortText({ displayName: 'Subreddit Name', required: false }),
    youtubeTitle: Property.ShortText({ displayName: 'YouTube Title', required: false }),
    youtubeCategory: Property.ShortText({ displayName: 'YouTube Category', required: false }),
    tags: Property.ShortText({ displayName: 'YouTube Tags', description: 'Comma-separated tags or a JSON array.', required: false }),
    additionalFields: additionalFieldsProp,
  }
}

const listProfiles = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List connected Vista Social profiles, optionally filtered by name or profile group.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Profile Name Search', required: false }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/profiles`, {
      query: cleanObject({ q: props.q, group_id: props.groupId }),
    })
  },
})

const listProfileGroups = createAction({
  name: 'list_profile_groups',
  displayName: 'List Profile Groups',
  description: 'List Vista Social profile groups, optionally filtered by name.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Group Name Search', required: false }),
  },
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/groups`, {
      query: cleanObject({ q: (context.propsValue as JsonRecord).q }),
    })
  },
})

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Vista Social post for immediate publishing, queueing, scheduling, or draft review.',
  requireAuth: true,
  props: {
    ...postProps(),
    draft: Property.Checkbox({ displayName: 'Save As Draft', required: false, defaultValue: false }),
  },
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      method: 'POST',
      body: postBody(context.propsValue as JsonRecord),
    })
  },
})

const schedulePost = createAction({
  name: 'schedule_post',
  displayName: 'Schedule Post',
  description: 'Schedule a Vista Social post at a specific time or queue position.',
  requireAuth: true,
  props: postProps(),
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      method: 'POST',
      body: postBody(context.propsValue as JsonRecord, { draft: false }),
    })
  },
})

const publishPostNow = createAction({
  name: 'publish_post_now',
  displayName: 'Publish Post Now',
  description: 'Publish a Vista Social post immediately to one or more connected profiles.',
  requireAuth: true,
  props: postProps(false),
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      method: 'POST',
      body: postBody(context.propsValue as JsonRecord, { publish_at: 'now', draft: false }),
    })
  },
})

const createDraftPost = createAction({
  name: 'create_draft_post',
  displayName: 'Create Draft Post',
  description: 'Create a Vista Social draft post for review or later scheduling.',
  requireAuth: true,
  props: postProps(false),
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      method: 'POST',
      body: postBody(context.propsValue as JsonRecord, { draft: true }),
    })
  },
})

const listPosts = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List Vista Social scheduled, published, draft, or failed posts.',
  requireAuth: true,
  props: {
    status: postStatusProp,
    postId: Property.ShortText({ displayName: 'Post ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      query: cleanObject({ status: props.status, id: props.postId }),
    })
  },
})

const getPost = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Fetch a Vista Social post by ID using the documented posts endpoint.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, {
      query: { id: (context.propsValue as JsonRecord).postId },
    })
  },
})

const listComments = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List Vista Social comments for a post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/comments`, {
      query: { post_id: (context.propsValue as JsonRecord).postId },
    })
  },
})

const createComment = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create an internal Vista Social comment for a post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts/${encodeSegment(props.postId, 'Post ID')}/comments`, {
      method: 'POST',
      body: { message: props.message },
    })
  },
})

function analyticsProps() {
  return {
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'Required date in YYYYMMDD format.', required: true }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'Required date in YYYYMMDD format.', required: true }),
    profileId: Property.ShortText({ displayName: 'Profile ID', description: 'Required if Group ID is omitted.', required: false }),
    groupId: Property.ShortText({ displayName: 'Group ID', description: 'Required if Profile ID is omitted.', required: false }),
  }
}

const getDailyPerformance = createAction({
  name: 'get_daily_performance',
  displayName: 'Get Daily Performance',
  description: 'Get Vista Social daily owned-profile performance data. This is a premium API endpoint.',
  requireAuth: true,
  props: analyticsProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/data/daily`, {
      query: cleanObject({ date_from: props.dateFrom, date_to: props.dateTo, profile_id: props.profileId, group_id: props.groupId }),
    })
  },
})

const getPostPerformance = createAction({
  name: 'get_post_performance',
  displayName: 'Get Post Performance',
  description: 'Get Vista Social post performance data. This is a premium API endpoint.',
  requireAuth: true,
  props: analyticsProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/data/posts`, {
      query: cleanObject({ date_from: props.dateFrom, date_to: props.dateTo, profile_id: props.profileId, group_id: props.groupId }),
    })
  },
})

const getInbox = createAction({
  name: 'get_inbox',
  displayName: 'Get Inbox',
  description: 'Retrieve Vista Social inbox comments, mentions, messages, and shares. This is a premium API endpoint.',
  requireAuth: true,
  props: {
    profileIds: optionalProfileIdsProp,
    types: Property.ShortText({ displayName: 'Inbox Types', description: 'Comma-separated inbox types such as comment,mention,message,share.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/inbox`, {
      query: cleanObject({ profile_id: commaList(props.profileIds, 'Profile IDs')?.join(','), type: commaList(props.types, 'Inbox Types')?.join(',') }),
    })
  },
})

const replyToInboxItem = createAction({
  name: 'reply_to_inbox_item',
  displayName: 'Reply To Inbox Item',
  description: 'Reply to a Vista Social inbox item such as a comment or message. This is a premium API endpoint.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    message: Property.LongText({ displayName: 'Reply Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return vistaRequest(context.auth, `${INTEGRATION_PREFIX}/reply`, {
      method: 'POST',
      body: { message_id: props.messageId, conversation_id: props.conversationId, message: props.message },
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Vista Social API call under /api/integration using the configured API key.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /api/integration or a full vistasocial.com/api/integration URL.', required: true }),
    query: additionalQueryProp,
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as VistaMethod
    if (method !== 'GET' && props.confirmMutation !== true) {
      throw new Error('Set Confirm Non-GET Mutation to true for Vista Social custom mutation calls.')
    }
    return vistaRequest(context.auth, customPath(String(props.path)), {
      method,
      query: jsonObject(props.query, 'Query'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: PropertyMap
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
    props: config.props ?? {},
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const payload = await vistaRequest(context.auth, config.path, { query: config.query(props) })
      await context.store.put(config.storeKey, JSON.stringify(extractItems(payload).map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const payload = await vistaRequest(context.auth, config.path, { query: config.query(props) })
      const items = extractItems(payload)
      const seen = new Set(readJsonArray(await context.store.get(config.storeKey)))
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id ? !seen.has(id) : false
      })
      const ids = items.map(itemId).filter(Boolean) as string[]
      const next = new Set([...seen, ...ids])
      await context.store.put(config.storeKey, JSON.stringify([...next].slice(-1000)))
      return fresh
    },
  })
}

const newPost = collectionTrigger({
  name: 'new_post',
  displayName: 'New Post',
  description: 'Triggers when a new Vista Social post appears after the initial baseline.',
  path: `${INTEGRATION_PREFIX}/posts`,
  props: { status: postStatusProp },
  query: props => cleanObject({ status: props.status }),
  storeKey: 'vistaSocialPostIds',
  sampleData: { id: '67e264e28882f2b01a79bd01', message: 'Hello world', status: 'scheduled' },
})

const newScheduledPost = collectionTrigger({
  name: 'new_scheduled_post',
  displayName: 'New Scheduled Post',
  description: 'Triggers when a new scheduled Vista Social post appears.',
  path: `${INTEGRATION_PREFIX}/posts`,
  query: () => ({ status: 'scheduled' }),
  storeKey: 'vistaSocialScheduledPostIds',
  sampleData: { id: '67e264e28882f2b01a79bd01', message: 'Hello world', status: 'scheduled' },
})

const newPublishedPost = collectionTrigger({
  name: 'new_published_post',
  displayName: 'New Published Post',
  description: 'Triggers when a new published Vista Social post appears.',
  path: `${INTEGRATION_PREFIX}/posts`,
  query: () => ({ status: 'published' }),
  storeKey: 'vistaSocialPublishedPostIds',
  sampleData: { id: '385540005404700_997550272478908', message: 'Awesome!', status: 'published' },
})

const newFailedPost = collectionTrigger({
  name: 'new_failed_post',
  displayName: 'New Failed Post',
  description: 'Triggers when a new failed Vista Social post appears.',
  path: `${INTEGRATION_PREFIX}/posts`,
  query: () => ({ status: 'failed' }),
  storeKey: 'vistaSocialFailedPostIds',
  sampleData: { id: 'post_123', message: 'Could not publish', status: 'failed' },
})

const postStatusChanged = createTrigger({
  name: 'post_status_changed',
  displayName: 'Post Status Changed',
  description: 'Triggers when a Vista Social post status or publishing state changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { status: postStatusProp },
  sampleData: { id: '67e264e28882f2b01a79bd01', status: 'published', previousStatus: 'scheduled' },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const payload = await vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, { query: cleanObject({ status: props.status }) })
    const state: Record<string, string> = {}
    for (const item of extractItems(payload)) {
      const id = itemId(item)
      if (id) state[id] = itemStatus(item)
    }
    await context.store.put('vistaSocialPostStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('vistaSocialPostStatusMap')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const previous = readJsonRecord(await context.store.get('vistaSocialPostStatusMap'))
    const payload = await vistaRequest(context.auth, `${INTEGRATION_PREFIX}/posts`, { query: cleanObject({ status: props.status }) })
    const changed: JsonRecord[] = []
    const next: Record<string, string> = {}
    for (const item of extractItems(payload)) {
      const id = itemId(item)
      if (!id) continue
      const status = itemStatus(item)
      next[id] = status
      if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...item, previousStatus: previous[id], status })
    }
    await context.store.put('vistaSocialPostStatusMap', JSON.stringify(next))
    return changed
  },
})

const newComment = collectionTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new Vista Social comment appears on a specific post.',
  path: `${INTEGRATION_PREFIX}/comments`,
  props: { postId: Property.ShortText({ displayName: 'Post ID', required: true }) },
  query: props => ({ post_id: props.postId }),
  storeKey: 'vistaSocialCommentIds',
  sampleData: { id: '67e3b1a44c94cce0b54d6e4e', message: 'awesome', created_at: '2025-03-26T07:49:56.519Z' },
})

const newInboxItem = collectionTrigger({
  name: 'new_inbox_item',
  displayName: 'New Inbox Item',
  description: 'Triggers when a new Vista Social inbox item appears after the initial baseline.',
  path: `${INTEGRATION_PREFIX}/inbox`,
  props: {
    profileIds: optionalProfileIdsProp,
    types: Property.ShortText({ displayName: 'Inbox Types', description: 'Optional comma-separated types such as comment,mention,message,share.', required: false }),
  },
  query: props => cleanObject({ profile_id: commaList(props.profileIds, 'Profile IDs')?.join(','), type: commaList(props.types, 'Inbox Types')?.join(',') }),
  storeKey: 'vistaSocialInboxItemIds',
  sampleData: { id: '18078359080972895', network: 'instagram', type: 'comment', message: 'Nice post' },
})

export const vistaSocial = createPiece({
  displayName: 'Vista Social',
  description: 'Schedule social posts, read profiles/groups, fetch analytics, manage comments, and monitor inbox/post changes in Vista Social.',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Vista Social Integration API key. Public docs say to pass it in the api-key header.',
    required: true,
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.BUSINESS_INTELLIGENCE],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://vistasocial.com/favicon.ico',
  authors: ['weavz'],
  actions: [
    listProfiles,
    listProfileGroups,
    createPost,
    schedulePost,
    publishPostNow,
    createDraftPost,
    listPosts,
    getPost,
    listComments,
    createComment,
    getDailyPerformance,
    getPostPerformance,
    getInbox,
    replyToInboxItem,
    customApiCall,
  ],
  triggers: [
    newPost,
    newScheduledPost,
    newPublishedPost,
    newFailedPost,
    postStatusChanged,
    newComment,
    newInboxItem,
  ],
})
