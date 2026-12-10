import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE_URL = 'https://api.typefully.com'

type JsonRecord = Record<string, unknown>
type TypefullyMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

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

function apiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const key = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof key === 'string' && key.trim()) return key.trim()
  }
  throw new Error('Typefully API key is required.')
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value).trim())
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
  const body: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    body[key] = value
  }
  return body
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(path.startsWith('http') ? path : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`)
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

async function typefullyRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: TypefullyMethod
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey(auth)}`,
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
    const detail = isRecord(parsed) ? parsed.detail ?? parsed.error ?? parsed.message ?? parsed : text || response.statusText
    throw new Error(`Typefully API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function draftListQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    status: props.status,
    tag: stringList(props.tags, 'Tags'),
    order_by: props.orderBy,
    limit: props.limit,
    offset: props.offset,
  })
}

function draftBody(props: JsonRecord, allowPartial: boolean): JsonRecord {
  const platforms = props.platforms === undefined || props.platforms === null || props.platforms === ''
    ? undefined
    : jsonObject(props.platforms, 'Platforms')
  if (!allowPartial && !platforms) throw new Error('Platforms JSON is required.')
  return cleanObject({
    platforms,
    draft_title: props.draftTitle,
    scratchpad_text: props.scratchpadText,
    tags: stringList(props.tags, 'Tags'),
    share: props.share,
    publish_at: props.publishAt,
    force_overwrite_comments: props.forceOverwriteComments,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function extractDrafts(result: unknown): JsonRecord[] {
  if (isRecord(result) && Array.isArray(result.results)) return result.results.filter(isRecord)
  if (Array.isArray(result)) return result.filter(isRecord)
  return []
}

function draftId(draft: JsonRecord): string | undefined {
  const id = draft.id ?? draft.draft_id
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function requireBooleanConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const socialSetIdProp = Property.Number({ displayName: 'Social Set ID', required: true })
const draftIdProp = Property.Number({ displayName: 'Draft ID', required: true })
const commentThreadIdProp = Property.Number({ displayName: 'Comment Thread ID', required: true })
const commentIdProp = Property.Number({ displayName: 'Comment ID', required: true })
const mediaIdProp = Property.ShortText({ displayName: 'Media ID', required: true })
const platformProp = Property.StaticDropdown({
  displayName: 'Platform',
  required: true,
  options: {
    options: [
      { label: 'X', value: 'x' },
      { label: 'LinkedIn', value: 'linkedin' },
      { label: 'Threads', value: 'threads' },
      { label: 'Mastodon', value: 'mastodon' },
      { label: 'Bluesky', value: 'bluesky' },
    ],
  },
})
const optionalPlatformProp = Property.StaticDropdown({
  displayName: 'Platform',
  required: false,
  options: {
    options: [
      { label: 'X', value: 'x' },
      { label: 'LinkedIn', value: 'linkedin' },
      { label: 'Threads', value: 'threads' },
      { label: 'Mastodon', value: 'mastodon' },
      { label: 'Bluesky', value: 'bluesky' },
    ],
  },
})
const draftStatusProp = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  options: {
    options: [
      { label: 'Draft', value: 'draft' },
      { label: 'Scheduled', value: 'scheduled' },
      { label: 'Published', value: 'published' },
      { label: 'Publishing', value: 'publishing' },
      { label: 'Error', value: 'error' },
      { label: 'Planned', value: 'planned' },
    ],
  },
})
const orderByProp = Property.StaticDropdown({
  displayName: 'Order By',
  required: false,
  defaultValue: '-updated_at',
  options: {
    options: [
      { label: 'Created At Asc', value: 'created_at' },
      { label: 'Created At Desc', value: '-created_at' },
      { label: 'Updated At Asc', value: 'updated_at' },
      { label: 'Updated At Desc', value: '-updated_at' },
      { label: 'Scheduled Date Asc', value: 'scheduled_date' },
      { label: 'Scheduled Date Desc', value: '-scheduled_date' },
      { label: 'Published At Asc', value: 'published_at' },
      { label: 'Published At Desc', value: '-published_at' },
    ],
  },
})

const pageProps = {
  limit: Property.Number({ displayName: 'Limit', description: 'Maximum items to return. Typefully caps most draft pages at 50.', required: false, defaultValue: 25 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra official Typefully API fields to merge into the request body.',
  required: false,
})

const getCurrentUser = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the current Typefully API user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return typefullyRequest(context.auth, '/v2/me')
  },
})

const listSocialSets = createAction({
  name: 'list_social_sets',
  displayName: 'List Social Sets',
  description: 'List Typefully social sets available to the API key.',
  requireAuth: true,
  props: {
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, '/v2/social-sets', {
      query: cleanObject({ limit: props.limit, offset: props.offset }),
    })
  },
})

const getSocialSet = createAction({
  name: 'get_social_set',
  displayName: 'Get Social Set',
  description: 'Get details for a Typefully social set and its connected platforms.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/`)
  },
})

const listDrafts = createAction({
  name: 'list_drafts',
  displayName: 'List Drafts',
  description: 'List Typefully drafts by status, tags, ordering, and page.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    status: draftStatusProp,
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tag slugs or JSON array.', required: false }),
    orderBy: orderByProp,
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts`, {
      query: draftListQuery(props),
    })
  },
})

const createDraft = createAction({
  name: 'create_draft',
  displayName: 'Create Draft',
  description: 'Create a Typefully draft for one or more enabled platforms, optionally scheduled or published immediately.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    platforms: Property.Json({ displayName: 'Platforms', description: 'Typefully platforms object, for example { "x": { "enabled": true, "posts": [{ "text": "Hello" }] } }.', required: true }),
    draftTitle: Property.ShortText({ displayName: 'Draft Title', required: false }),
    scratchpadText: Property.LongText({ displayName: 'Scratchpad Text', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated existing tag slugs or JSON array.', required: false }),
    share: Property.Checkbox({ displayName: 'Create Public Share URL', required: false, defaultValue: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', description: 'ISO-8601 datetime, "now", or "next-free-slot". Omit to keep as a draft.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts`, {
      method: 'POST',
      body: draftBody(props, false),
    })
  },
})

const getDraft = createAction({
  name: 'get_draft',
  displayName: 'Get Draft',
  description: 'Get a Typefully draft with platform posts and lifecycle metadata.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    excludeCommentMarkers: Property.Checkbox({ displayName: 'Exclude Comment Markers', description: 'Return plain text without Typefully comment anchors for read-only export flows.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}`, {
      query: cleanObject({ exclude_comment_markers: props.excludeCommentMarkers }),
    })
  },
})

const updateDraft = createAction({
  name: 'update_draft',
  displayName: 'Update Draft',
  description: 'Partially update a Typefully draft, including text, tags, share URL, and publish schedule.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    platforms: Property.Json({ displayName: 'Platforms', description: 'Optional partial Typefully platforms object. Omit to keep platform content unchanged.', required: false }),
    draftTitle: Property.ShortText({ displayName: 'Draft Title', required: false }),
    scratchpadText: Property.LongText({ displayName: 'Scratchpad Text', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tag slugs or JSON array. Empty array clears tags.', required: false }),
    share: Property.Checkbox({ displayName: 'Create Public Share URL', required: false }),
    publishAt: Property.ShortText({ displayName: 'Publish At', description: 'ISO-8601 datetime, "now", "next-free-slot", or null in Additional Fields to clear.', required: false }),
    forceOverwriteComments: Property.Checkbox({ displayName: 'Force Overwrite Comments', description: 'Allow Typefully to resolve removed comment anchors when replacing post text.', required: false, defaultValue: false }),
    excludeCommentMarkers: Property.Checkbox({ displayName: 'Exclude Comment Markers', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}`, {
      method: 'PATCH',
      query: cleanObject({ exclude_comment_markers: props.excludeCommentMarkers }),
      body: draftBody(props, true),
    })
  },
})

const deleteDraft = createAction({
  name: 'delete_draft',
  displayName: 'Delete Draft',
  description: 'Delete a Typefully draft.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Must be checked to delete the draft.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Typefully draft.')
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}`, {
      method: 'DELETE',
    })
  },
})

const createMediaUpload = createAction({
  name: 'create_media_upload',
  displayName: 'Create Media Upload',
  description: 'Create a Typefully media upload ticket for an image, video, GIF, or PDF file.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    fileName: Property.ShortText({ displayName: 'File Name', description: 'Original file name including extension, such as launch.png or demo.mp4.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/media/upload`, {
      method: 'POST',
      body: { file_name: props.fileName },
    })
  },
})

const getMediaStatus = createAction({
  name: 'get_media_status',
  displayName: 'Get Media Status',
  description: 'Get Typefully media upload processing status.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    mediaId: mediaIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/media/${encodeSegment(props.mediaId as string)}`)
  },
})

const listTags = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Typefully tag slugs for a social set.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/tags`, {
      query: cleanObject({ limit: props.limit, offset: props.offset }),
    })
  },
})

const createTag = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create a Typefully tag for organizing drafts.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    color: Property.ShortText({ displayName: 'Color', description: 'Optional color value accepted by Typefully.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/tags`, {
      method: 'POST',
      body: cleanObject({
        name: props.name,
        color: props.color,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getQueueSchedule = createAction({
  name: 'get_queue_schedule',
  displayName: 'Get Queue Schedule',
  description: 'Get posting slot rules for a Typefully social set.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/queue/schedule`)
  },
})

const replaceQueueSchedule = createAction({
  name: 'replace_queue_schedule',
  displayName: 'Replace Queue Schedule',
  description: 'Fully replace Typefully queue schedule rules for a social set.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    rules: Property.Json({ displayName: 'Rules', description: 'JSON array of queue schedule rules, for example [{ "h": 9, "m": 30, "days": ["mon", "wed"] }].', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/queue/schedule`, {
      method: 'PUT',
      body: { rules: jsonArray(props.rules, 'Rules') },
    })
  },
})

const getQueue = createAction({
  name: 'get_queue',
  displayName: 'Get Queue',
  description: 'Get queued publishing slots and drafts for a Typefully social set.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/queue`)
  },
})

const resolveLinkedinOrganization = createAction({
  name: 'resolve_linkedin_organization',
  displayName: 'Resolve LinkedIn Organization',
  description: 'Resolve a LinkedIn organization URL to the Typefully mention identity used in LinkedIn draft text.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    url: Property.ShortText({ displayName: 'LinkedIn Organization URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/linkedin/organizations/resolve`, {
      query: { url: props.url },
    })
  },
})

const listAnalyticsPosts = createAction({
  name: 'list_analytics_posts',
  displayName: 'List Analytics Posts',
  description: 'List Typefully post analytics for a social set and platform.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    platform: platformProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date in YYYY-MM-DD format.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date in YYYY-MM-DD format.', required: true }),
    includeReplies: Property.Checkbox({ displayName: 'Include X Replies', required: false, defaultValue: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/analytics/${encodeSegment(props.platform as string)}/posts`, {
      query: cleanObject({
        start_date: props.startDate,
        end_date: props.endDate,
        include_replies: props.includeReplies,
        limit: props.limit,
        offset: props.offset,
      }),
    })
  },
})

const getFollowersAnalytics = createAction({
  name: 'get_followers_analytics',
  displayName: 'Get Followers Analytics',
  description: 'Get Typefully follower analytics for a social set and platform.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    platform: platformProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date in YYYY-MM-DD format.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date in YYYY-MM-DD format.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/analytics/${encodeSegment(props.platform as string)}/followers`, {
      query: { start_date: props.startDate, end_date: props.endDate },
    })
  },
})

const listCommentThreads = createAction({
  name: 'list_comment_threads',
  displayName: 'List Comment Threads',
  description: 'List review comment threads on a Typefully draft.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads`)
  },
})

const createCommentThread = createAction({
  name: 'create_comment_thread',
  displayName: 'Create Comment Thread',
  description: 'Create an anchored review comment thread on a Typefully draft post.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    postIndex: Property.Number({ displayName: 'Post Index', description: 'Zero-based post index within the platform posts array.', required: true }),
    platform: optionalPlatformProp,
    selectedText: Property.LongText({ displayName: 'Selected Text', description: 'Exact text span copied from the draft response.', required: true }),
    occurrence: Property.Number({ displayName: 'Occurrence', description: 'Zero-based occurrence of the selected text.', required: false, defaultValue: 0 }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads`, {
      method: 'POST',
      body: cleanObject({
        post_index: props.postIndex,
        platform: props.platform,
        selected_text: props.selectedText,
        occurrence: props.occurrence,
        text: props.text,
      }),
    })
  },
})

const addCommentToThread = createAction({
  name: 'add_comment_to_thread',
  displayName: 'Add Comment To Thread',
  description: 'Add a reply comment to an existing Typefully draft comment thread.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    commentThreadId: commentThreadIdProp,
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads/${encodeSegment(props.commentThreadId as number)}/comments`, {
      method: 'POST',
      body: { text: props.text },
    })
  },
})

const resolveCommentThread = createAction({
  name: 'resolve_comment_thread',
  displayName: 'Resolve Comment Thread',
  description: 'Resolve a Typefully draft comment thread.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    commentThreadId: commentThreadIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads/${encodeSegment(props.commentThreadId as number)}/resolve`, {
      method: 'POST',
    })
  },
})

const updateComment = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update text for a Typefully draft comment.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    commentThreadId: commentThreadIdProp,
    commentId: commentIdProp,
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads/${encodeSegment(props.commentThreadId as number)}/comments/${encodeSegment(props.commentId as number)}`, {
      method: 'PATCH',
      body: { text: props.text },
    })
  },
})

const deleteComment = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a Typefully draft comment from a thread.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    commentThreadId: commentThreadIdProp,
    commentId: commentIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Typefully comment.')
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads/${encodeSegment(props.commentThreadId as number)}/comments/${encodeSegment(props.commentId as number)}`, {
      method: 'DELETE',
    })
  },
})

const deleteCommentThread = createAction({
  name: 'delete_comment_thread',
  displayName: 'Delete Comment Thread',
  description: 'Delete a Typefully draft comment thread.',
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
    commentThreadId: commentThreadIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Typefully comment thread.')
    return typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads/${encodeSegment(props.commentThreadId as number)}`, {
      method: 'DELETE',
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Typefully v2 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://api.typefully.com, usually starting with /v2/.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const path = String(props.path ?? '').trim()
    if (!path.startsWith('/v2/')) throw new Error('Custom Typefully API calls must use a /v2/ path.')
    return typefullyRequest(context.auth, path, {
      method: props.method as TypefullyMethod,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function pollingDraftProps(defaultStatus?: string) {
  return {
    socialSetId: socialSetIdProp,
    ...(defaultStatus ? {} : { status: draftStatusProp }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tag slugs or JSON array.', required: false }),
  }
}

async function listRecentDrafts(auth: unknown, props: JsonRecord, status?: string): Promise<JsonRecord[]> {
  const response = await typefullyRequest(auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts`, {
    query: cleanObject({
      ...draftListQuery({
        ...props,
        status: status ?? props.status,
        orderBy: '-updated_at',
        limit: 50,
        offset: 0,
      }),
    }),
  })
  return extractDrafts(response)
}

function makeDraftTrigger(name: string, displayName: string, description: string, fixedStatus?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: pollingDraftProps(fixedStatus),
    sampleData: {
      id: 12345,
      status: fixedStatus ?? 'draft',
      preview: 'Launch thread preview',
      updated_at: '2026-06-30T12:00:00Z',
      social_set_id: 67890,
    },
    async onEnable(context) {
      const drafts = await listRecentDrafts(context.auth, context.propsValue as JsonRecord, fixedStatus)
      await context.store.put('seenDraftIds', JSON.stringify(drafts.map(draftId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete('seenDraftIds')
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const drafts = await listRecentDrafts(context.auth, props, fixedStatus)
      const seen = new Set(JSON.parse(((await context.store.get('seenDraftIds')) as string | null) ?? '[]') as string[])
      const fresh = drafts.filter(draft => {
        const id = draftId(draft)
        return id && !seen.has(id)
      })
      for (const draft of drafts) {
        const id = draftId(draft)
        if (id) seen.add(id)
      }
      await context.store.put('seenDraftIds', JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

const newDraftCreated = makeDraftTrigger('new_draft_created', 'New Draft Created', 'Triggers when a new Typefully draft appears in a social set.')
const draftScheduled = makeDraftTrigger('draft_scheduled', 'Draft Scheduled', 'Triggers when a Typefully draft first appears with scheduled status.', 'scheduled')
const draftPublished = makeDraftTrigger('draft_published', 'Draft Published', 'Triggers when a Typefully draft first appears with published status.', 'published')
const draftErrored = makeDraftTrigger('draft_errored', 'Draft Errored', 'Triggers when a Typefully draft first appears with error status.', 'error')

const draftStatusChanged = createTrigger({
  name: 'draft_status_changed',
  displayName: 'Draft Status Changed',
  description: 'Triggers when a Typefully draft status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tag slugs or JSON array.', required: false }),
  },
  sampleData: {
    id: 12345,
    previous_status: 'scheduled',
    status: 'published',
    preview: 'Launch thread preview',
    updated_at: '2026-06-30T12:00:00Z',
  },
  async onEnable(context) {
    const drafts = await listRecentDrafts(context.auth, context.propsValue as JsonRecord)
    const state: Record<string, string> = {}
    for (const draft of drafts) {
      const id = draftId(draft)
      if (id && typeof draft.status === 'string') state[id] = draft.status
    }
    await context.store.put('draftStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('draftStatusMap')
  },
  async run(context) {
    const drafts = await listRecentDrafts(context.auth, context.propsValue as JsonRecord)
    const previous = JSON.parse(((await context.store.get('draftStatusMap')) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: JsonRecord[] = []
    for (const draft of drafts) {
      const id = draftId(draft)
      if (!id || typeof draft.status !== 'string') continue
      next[id] = draft.status
      if (previous[id] && previous[id] !== draft.status) {
        changed.push({ ...draft, previous_status: previous[id] })
      }
    }
    await context.store.put('draftStatusMap', JSON.stringify(next))
    return changed
  },
})

const mediaStatusChanged = createTrigger({
  name: 'media_status_changed',
  displayName: 'Media Status Changed',
  description: 'Triggers when a specific Typefully media upload changes status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    mediaId: mediaIdProp,
  },
  sampleData: {
    id: 'media_123',
    status: 'ready',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const status = await typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/media/${encodeSegment(props.mediaId as string)}`)
    await context.store.put('mediaStatusSnapshot', JSON.stringify(status))
  },
  async onDisable(context) {
    await context.store.delete('mediaStatusSnapshot')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const current = await typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/media/${encodeSegment(props.mediaId as string)}`)
    const previous = ((await context.store.get('mediaStatusSnapshot')) as string | null) ?? ''
    const next = JSON.stringify(current)
    await context.store.put('mediaStatusSnapshot', next)
    return previous && previous !== next ? [current] : []
  },
})

const newCommentThread = createTrigger({
  name: 'new_comment_thread',
  displayName: 'New Comment Thread',
  description: 'Triggers when a new comment thread appears on a Typefully draft.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    socialSetId: socialSetIdProp,
    draftId: draftIdProp,
  },
  sampleData: {
    id: 987,
    text: 'Can we tighten this hook?',
    created_at: '2026-06-30T12:00:00Z',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const response = await typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads`)
    const threads = Array.isArray(response) ? response.filter(isRecord) : isRecord(response) && Array.isArray(response.results) ? response.results.filter(isRecord) : []
    await context.store.put('seenCommentThreadIds', JSON.stringify(threads.map(item => String(item.id ?? '')).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('seenCommentThreadIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const response = await typefullyRequest(context.auth, `/v2/social-sets/${encodeSegment(props.socialSetId as number)}/drafts/${encodeSegment(props.draftId as number)}/comment-threads`)
    const threads = Array.isArray(response) ? response.filter(isRecord) : isRecord(response) && Array.isArray(response.results) ? response.results.filter(isRecord) : []
    const seen = new Set(JSON.parse(((await context.store.get('seenCommentThreadIds')) as string | null) ?? '[]') as string[])
    const fresh = threads.filter(thread => {
      const id = String(thread.id ?? '')
      return id && !seen.has(id)
    })
    for (const thread of threads) {
      const id = String(thread.id ?? '')
      if (id) seen.add(id)
    }
    await context.store.put('seenCommentThreadIds', JSON.stringify([...seen].slice(-1000)))
    return fresh
  },
})

export const typefully = createPiece({
  displayName: 'Typefully',
  description: 'Create, schedule, publish, review, and analyze social posts across X, LinkedIn, Threads, Mastodon, and Bluesky.',
  logoUrl: 'https://weavz.io/integrations/typefully.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Typefully API key used as a bearer token.',
    required: true,
  }),
  actions: [
    getCurrentUser,
    listSocialSets,
    getSocialSet,
    listDrafts,
    createDraft,
    getDraft,
    updateDraft,
    deleteDraft,
    createMediaUpload,
    getMediaStatus,
    listTags,
    createTag,
    getQueueSchedule,
    replaceQueueSchedule,
    getQueue,
    resolveLinkedinOrganization,
    listAnalyticsPosts,
    getFollowersAnalytics,
    listCommentThreads,
    createCommentThread,
    addCommentToThread,
    resolveCommentThread,
    updateComment,
    deleteComment,
    deleteCommentThread,
    customApiCall,
  ],
  triggers: [
    newDraftCreated,
    draftScheduled,
    draftPublished,
    draftErrored,
    draftStatusChanged,
    mediaStatusChanged,
    newCommentThread,
  ],
})
