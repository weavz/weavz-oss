import { mainCompatActions } from './main-compat'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.ayrshare.com/api'

type JsonRecord = Record<string, unknown>
type AyrshareMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
type AyrshareAuth = {
  apiKey?: string
  profileKey?: string
  jwtDomain?: string
  jwtPrivateKey?: string
}
type AyrshareRequestOptions = {
  method?: AyrshareMethod
  query?: JsonRecord
  body?: unknown
  profileKeyOverride?: unknown
  headers?: Record<string, string>
  sendProfileKey?: boolean
}
type AyrshareActionOptions = Pick<AyrshareRequestOptions, 'sendProfileKey'> & {
  omitQueryKeys?: string[]
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function safeJson(text: string): unknown {
  if (!text) return null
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

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function csv(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, 'List').map(String).map(item => item.trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error('List must be a comma-separated string or JSON array.')
}

function authValue(auth: unknown): AyrshareAuth {
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (typeof candidate === 'string') return { apiKey: candidate }
  if (isRecord(candidate)) {
    return {
      apiKey: typeof candidate.apiKey === 'string' ? candidate.apiKey : typeof candidate.secret_text === 'string' ? candidate.secret_text : undefined,
      profileKey: typeof candidate.profileKey === 'string' ? candidate.profileKey : undefined,
      jwtDomain: typeof candidate.jwtDomain === 'string' ? candidate.jwtDomain : undefined,
      jwtPrivateKey: typeof candidate.jwtPrivateKey === 'string' ? candidate.jwtPrivateKey : undefined,
    }
  }
  return {}
}

function apiKey(auth: unknown): string {
  const key = authValue(auth).apiKey?.trim()
  if (!key) throw new Error('Ayrshare API key is required.')
  return key
}

function profileKey(auth: unknown, override?: unknown): string | undefined {
  const value = typeof override === 'string' && override.trim()
    ? override.trim()
    : authValue(auth).profileKey?.trim()
  return value || undefined
}

function queryPath(path: string, query?: JsonRecord): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `${cleanPath}?${serialized}` : cleanPath
}

async function ayrshareRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: AyrshareRequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const resolvedProfileKey = options.sendProfileKey === false ? undefined : profileKey(auth, options.profileKeyOverride)
  const response = await fetch(`${BASE_URL}${queryPath(path, options.query)}`, {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${apiKey(auth)}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      ...(resolvedProfileKey ? { 'Profile-Key': resolvedProfileKey } : {}),
      ...options.headers,
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok || (response.status >= 300 && response.status < 400)) throw new Error(`Ayrshare API error (${response.status})`)
  const text = await response.text()
  return safeJson(text) as T
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

const profileKeyOverrideProp = Property.ShortText({
  displayName: 'Profile Key Override',
  description: 'Optional Ayrshare User Profile key for this call. If omitted, the connection-level Profile Key is used.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Ayrshare API schema.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional extra query parameters from the current Ayrshare API schema.',
  required: false,
})

const platformsProp = Property.ShortText({
  displayName: 'Platforms',
  description: 'Comma-separated platforms, for example instagram,twitter,linkedin,tiktok,youtube,facebook.',
  required: true,
})

const optionalPlatformsProp = Property.ShortText({
  displayName: 'Platforms',
  description: 'Optional comma-separated platforms.',
  required: false,
})

function bodyValueForKey(key: string, value: unknown): unknown {
  if (['allowedSocial', 'disableSocial', 'mediaUrls', 'platforms', 'postIds', 'tags'].includes(key)) return csv(value)
  return value
}

function profileProps() {
  return { profileKeyOverride: profileKeyOverrideProp }
}

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Publish, schedule, or hold a social post across Ayrshare-supported networks.',
  requireAuth: true,
  props: {
    ...profileProps(),
    post: Property.LongText({ displayName: 'Post Text', required: true }),
    platforms: platformsProp,
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', description: 'Optional comma-separated media URLs.', required: false }),
    scheduleDate: Property.ShortText({ displayName: 'Schedule Date', description: 'ISO-8601 UTC date. Omit for immediate publish.', required: false }),
    isVideo: Property.Checkbox({ displayName: 'Is Video', required: false, defaultValue: false }),
    requiresApproval: Property.Checkbox({ displayName: 'Requires Approval', required: false, defaultValue: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
    shortenLinks: Property.Checkbox({ displayName: 'Shorten Links', required: false, defaultValue: false }),
    disableComments: Property.Checkbox({ displayName: 'Disable Comments', required: false, defaultValue: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    firstComment: Property.Json({ displayName: 'First Comment', description: 'Ayrshare firstComment object.', required: false }),
    autoHashtag: Property.Json({ displayName: 'Auto Hashtag', description: 'Boolean true or Ayrshare autoHashtag object.', required: false }),
    platformOptions: Property.Json({ displayName: 'Platform Options', description: 'JSON object containing Ayrshare platform option objects such as instagramOptions, tikTokOptions, youTubeOptions, or linkedInOptions.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/post', {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        post: props.post,
        platforms: csv(props.platforms),
        mediaUrls: csv(props.mediaUrls),
        scheduleDate: props.scheduleDate,
        isVideo: props.isVideo,
        requiresApproval: props.requiresApproval,
        idempotencyKey: props.idempotencyKey,
        shortenLinks: props.shortenLinks,
        disableComments: props.disableComments,
        notes: props.notes,
        firstComment: jsonValue(props.firstComment, 'First Comment'),
        autoHashtag: jsonValue(props.autoHashtag, 'Auto Hashtag'),
        ...jsonObject(props.platformOptions, 'Platform Options'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

function compatiblePostId(props: JsonRecord): string {
  const modern = typeof props.postId === 'string' ? props.postId.trim() : ''
  const legacy = typeof props.id === 'string' ? props.id.trim() : ''
  if (!modern && !legacy) throw new Error('Post ID is required.')
  if (modern && legacy && modern !== legacy) throw new Error('Post IDs must match.')
  return modern || legacy
}

const getPost = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Retrieve an Ayrshare post by Ayrshare post ID.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: false }),
    id: Property.ShortText({ displayName: 'Post ID (legacy)', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, `/post/${encodeURIComponent(compatiblePostId(props))}`, { profileKeyOverride: props.profileKeyOverride })
  },
})

const updatePost = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update a scheduled post date, approval state, pause state, notes, comments setting, or YouTube visibility.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    approved: Property.Checkbox({ displayName: 'Approved', required: false, defaultValue: false }),
    scheduledPause: Property.Checkbox({ displayName: 'Scheduled Pause', required: false, defaultValue: false }),
    disableComments: Property.Checkbox({ displayName: 'Disable Comments', required: false, defaultValue: false }),
    scheduleDate: Property.ShortText({ displayName: 'Schedule Date', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    youTubeOptions: Property.Json({ displayName: 'YouTube Options', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/post', {
      method: 'PATCH',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        id: props.postId,
        approved: props.approved,
        scheduledPause: props.scheduledPause,
        disableComments: props.disableComments,
        scheduleDate: props.scheduleDate,
        notes: props.notes,
        youTubeOptions: jsonObject(props.youTubeOptions, 'YouTube Options'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deletePost = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a scheduled or published post. The postId form requires confirmation; the legacy id form retains its original direct-delete behavior.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: false }),
    id: Property.ShortText({ displayName: 'Post ID (legacy)', required: false }),
    platforms: optionalPlatformsProp,
    searchPlatformId: Property.Checkbox({ displayName: 'Search Platform ID', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the post ID.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const id = compatiblePostId(props)
    if (props.postId || props.confirmation) requireConfirmation(props.confirmation, `DELETE ${id}`)
    return ayrshareRequest(context.auth, '/post', {
      method: 'DELETE',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        id,
        platforms: csv(props.platforms),
        searchPlatformId: props.searchPlatformId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

function bodyAction(name: string, displayName: string, description: string, path: string, method: AyrshareMethod, bodyProps: Record<string, any>, requestOptions: AyrshareActionOptions = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...profileProps(),
      ...bodyProps,
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const body = cleanObject({
        ...Object.fromEntries(Object.keys(bodyProps).filter(key => key !== 'profileKeyOverride').map(key => [key, bodyValueForKey(key, props[key])])),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      })
      const { omitQueryKeys: _omitQueryKeys, ...request } = requestOptions
      return ayrshareRequest(context.auth, path, { method, profileKeyOverride: props.profileKeyOverride, body, ...request })
    },
  })
}

const retryPost = bodyAction('retry_post', 'Retry Post', 'Retry a failed Ayrshare post.', '/post/retry', 'PUT', {
  id: Property.ShortText({ displayName: 'Post ID', required: true }),
})

const copyPost = createAction({
  name: 'copy_post',
  displayName: 'Copy Post',
  description: 'Copy an existing Ayrshare post to new platforms, optionally scheduled.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    platforms: platformsProp,
    scheduleDate: Property.ShortText({ displayName: 'Schedule Date', required: false }),
    shortenLinks: Property.Checkbox({ displayName: 'Shorten Links', required: false, defaultValue: false }),
    disableComments: Property.Checkbox({ displayName: 'Disable Comments', required: false, defaultValue: false }),
    firstComment: Property.Json({ displayName: 'First Comment', required: false }),
    autoHashtag: Property.Json({ displayName: 'Auto Hashtag', required: false }),
    platformOptions: Property.Json({ displayName: 'Platform Options', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/post/copy', {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        postId: props.postId,
        platforms: csv(props.platforms),
        scheduleDate: props.scheduleDate,
        shortenLinks: props.shortenLinks,
        disableComments: props.disableComments,
        firstComment: jsonValue(props.firstComment, 'First Comment'),
        autoHashtag: jsonValue(props.autoHashtag, 'Auto Hashtag'),
        ...jsonObject(props.platformOptions, 'Platform Options'),
        notes: props.notes,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

function getAction(name: string, displayName: string, description: string, pathForProps: (props: JsonRecord) => string, queryProps: Record<string, any> = {}, requestOptions: AyrshareActionOptions = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...profileProps(),
      ...queryProps,
      additionalQuery: additionalQueryProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const { omitQueryKeys = [], ...request } = requestOptions
      const query = cleanObject({
        ...Object.fromEntries(Object.keys(queryProps).filter(key => !omitQueryKeys.includes(key)).map(key => [key, props[key]])),
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      })
      return ayrshareRequest(context.auth, pathForProps(props), { profileKeyOverride: props.profileKeyOverride, query, ...request })
    },
  })
}

const listHistory = getAction('list_history', 'List Post History', 'List Ayrshare post history with date, status, platform, or limit filters.', () => '/history', {
  startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
  endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
  platforms: Property.ShortText({ displayName: 'Platform', description: 'Optional single platform filter.', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
})

const getHistoryById = getAction('get_history_by_id', 'Get History By ID', 'Get Ayrshare history for one post ID.', props => `/history/${encodeURIComponent(String(props.postId))}`, {
  postId: Property.ShortText({ displayName: 'Post ID', required: true }),
}, { omitQueryKeys: ['postId'] })

const listPlatformHistory = getAction('list_platform_history', 'List Platform History', 'List historical posts for one social platform, including posts that did not originate via Ayrshare where supported.', props => `/history/${encodeURIComponent(String(props.platform))}`, {
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
  limit: Property.Number({ displayName: 'Limit', required: false }),
  since: Property.ShortText({ displayName: 'Since', required: false }),
  until: Property.ShortText({ displayName: 'Until', required: false }),
  dataType: Property.ShortText({ displayName: 'Data Type', required: false }),
  next: Property.ShortText({ displayName: 'Next Cursor', required: false }),
}, { omitQueryKeys: ['platform'] })

const getPostAnalytics = createAction({
  name: 'get_post_analytics',
  displayName: 'Get Post Analytics',
  description: 'Get real-time analytics for posts sent via Ayrshare.',
  requireAuth: true,
  props: {
    ...profileProps(),
    id: Property.ShortText({ displayName: 'Ayrshare Post ID', required: true }),
    platforms: optionalPlatformsProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/analytics/post', {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({ id: props.id, platforms: csv(props.platforms), ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})

const getSocialAnalytics = bodyAction('get_social_analytics', 'Get Social Analytics', 'Get analytics and demographics for connected social accounts.', '/analytics/social', 'POST', {
  platforms: Property.ShortText({ displayName: 'Platforms', description: 'Comma-separated platforms.', required: true }),
  quarters: Property.Number({ displayName: 'Quarters', required: false }),
  days: Property.Number({ displayName: 'Days', required: false }),
  userId: Property.ShortText({ displayName: 'X User ID', description: 'X/Twitter only. Use without a Profile Key for public user analytics where Ayrshare supports it.', required: false }),
  userName: Property.ShortText({ displayName: 'X Username', description: 'X/Twitter only. Use without a Profile Key for public user analytics where Ayrshare supports it.', required: false }),
})

const getSocialPostAnalytics = createAction({
  name: 'get_social_post_analytics',
  displayName: 'Get Social Post Analytics',
  description: 'Get analytics for a post using the social network post ID.',
  requireAuth: true,
  props: {
    ...profileProps(),
    id: Property.ShortText({ displayName: 'Social Post ID', description: 'Single social network post ID. Either this or Post IDs is required.', required: false }),
    postIds: Property.ShortText({ displayName: 'Post IDs', description: 'Optional comma-separated social network post IDs, maximum 100.', required: false }),
    platform: Property.ShortText({ displayName: 'Platform', description: 'One platform such as instagram, linkedin, tiktok, twitter, or youtube.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.id && !props.postIds) throw new Error('A Social Post ID or Post IDs list is required.')
    return ayrshareRequest(context.auth, '/analytics/post', {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        id: props.id,
        postIds: csv(props.postIds),
        platforms: [String(props.platform)],
        searchPlatformId: true,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getComments = getAction('get_comments', 'Get Comments', 'Get comments for a top-level post ID.', props => `/comments/${encodeURIComponent(String(props.postId))}`, {
  postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  platform: Property.ShortText({ displayName: 'Platform', required: false }),
  searchPlatformId: Property.Checkbox({ displayName: 'Search Platform ID', required: false, defaultValue: false }),
  videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
}, { omitQueryKeys: ['postId'] })

const createComment = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Add a comment to a published social post.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    platforms: platformsProp,
    comment: Property.LongText({ displayName: 'Comment', required: true }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', required: false }),
    searchPlatformId: Property.Checkbox({ displayName: 'Search Platform ID', required: false, defaultValue: false }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/comments', {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        id: props.postId,
        platforms: csv(props.platforms),
        comment: props.comment,
        mediaUrls: csv(props.mediaUrls),
        searchPlatformId: props.searchPlatformId,
        videoId: props.videoId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const replyToComment = createAction({
  name: 'reply_to_comment',
  displayName: 'Reply To Comment',
  description: 'Reply to an existing social comment.',
  requireAuth: true,
  props: {
    ...profileProps(),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    platforms: platformsProp,
    comment: Property.LongText({ displayName: 'Reply', required: true }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', required: false }),
    searchPlatformId: Property.Checkbox({ displayName: 'Search Platform ID', required: false, defaultValue: false }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, `/comments/reply/${encodeURIComponent(String(props.commentId))}`, {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        platforms: csv(props.platforms),
        comment: props.comment,
        mediaUrls: csv(props.mediaUrls),
        searchPlatformId: props.searchPlatformId,
        videoId: props.videoId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deleteComments = createAction({
  name: 'delete_comments',
  displayName: 'Delete Comments',
  description: 'Delete, hide, or bulk-delete comments on a social post where Ayrshare and the platform support it.',
  requireAuth: true,
  props: {
    ...profileProps(),
    postId: Property.ShortText({ displayName: 'Post or Comment ID', required: true }),
    platforms: optionalPlatformsProp,
    platform: Property.ShortText({ displayName: 'Platform', required: false }),
    searchPlatformId: Property.Checkbox({ displayName: 'Search Platform ID', required: false, defaultValue: false }),
    hide: Property.Checkbox({ displayName: 'Hide Instead Of Delete', required: false, defaultValue: false }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the post or comment ID.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const id = String(props.postId)
    requireConfirmation(props.confirmation, `DELETE ${id}`)
    return ayrshareRequest(context.auth, `/comments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        platforms: csv(props.platforms),
        platform: props.platform,
        searchPlatformId: props.searchPlatformId,
        hide: props.hide,
        videoId: props.videoId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const uploadMedia = createAction({
  name: 'upload_media',
  displayName: 'Upload Media',
  description: 'Upload an image or small video to Ayrshare media storage and return a URL for posts.',
  requireAuth: true,
  props: {
    ...profileProps(),
    file: Property.File({ displayName: 'File', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const file = await resolveFileInput(props.file, { defaultFilename: typeof props.fileName === 'string' ? props.fileName : 'media' })
    return ayrshareRequest(context.auth, '/media/upload', {
      method: 'POST',
      sendProfileKey: false,
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        file: file.base64,
        fileName: props.fileName || file.filename,
        description: props.description,
      }),
    })
  },
})

const listMedia = getAction('list_media', 'List Media', 'Get all images and videos uploaded to Ayrshare media storage.', () => '/media')
const getMediaMetadata = getAction('get_media_metadata', 'Get Media Metadata', 'Get metadata for a media file URL.', () => '/media/meta', {
  url: Property.ShortText({ displayName: 'Media URL', required: true }),
}, { sendProfileKey: false })
const verifyMediaUrl = bodyAction('verify_media_url', 'Verify Media URL', 'Verify that a media file URL exists and is reachable.', '/media/urlExists', 'POST', {
  mediaUrl: Property.ShortText({ displayName: 'Media URL', required: true }),
}, { sendProfileKey: false })
const resizeMedia = createAction({
  name: 'resize_media',
  displayName: 'Resize Media',
  description: 'Resize an image for social dimensions, watermarking, background blur, conversion, or cropping.',
  requireAuth: true,
  props: {
    mediaUrl: Property.ShortText({ displayName: 'Media URL', required: true }),
    platform: Property.ShortText({ displayName: 'Platform Preset', description: 'Optional preset such as facebook, instagram, instagram_landscape, linkedin, pinterest, tiktok, or twitter.', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      options: {
        options: [
          { label: 'Resize', value: 'resize' },
          { label: 'Crop', value: 'crop' },
          { label: 'Blur', value: 'blur' },
        ],
      },
    }),
    dimensions: Property.Json({ displayName: 'Dimensions', description: 'Optional dimensions object with width, height, xCoordinate, or yCoordinate.', required: false }),
    watermark: Property.Json({ displayName: 'Watermark', description: 'Optional Ayrshare watermark object.', required: false }),
    effects: Property.Json({ displayName: 'Effects', description: 'Optional Ayrshare effects object.', required: false }),
    convertToJpg: Property.Checkbox({ displayName: 'Convert To JPG', required: false, defaultValue: false }),
    convertToWebP: Property.Checkbox({ displayName: 'Convert To WebP', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, '/media/resize', {
      method: 'POST',
      sendProfileKey: false,
      body: cleanObject({
        mediaUrl: props.mediaUrl,
        platform: props.platform,
        mode: props.mode,
        dimensions: jsonObject(props.dimensions, 'Dimensions'),
        watermark: jsonObject(props.watermark, 'Watermark'),
        effects: jsonObject(props.effects, 'Effects'),
        convertToJpg: props.convertToJpg,
        convertToWebP: props.convertToWebP,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})
const getLargeMediaUploadUrl = getAction('get_large_media_upload_url', 'Get Large Media Upload URL', 'Get a presigned upload URL for media files larger than 10 MB.', () => '/media/uploadUrl', {
  fileName: Property.ShortText({ displayName: 'File Name', required: true }),
  contentType: Property.ShortText({ displayName: 'Content Type', description: 'File extension or content type accepted by Ayrshare.', required: true }),
}, { sendProfileKey: false })

const listProfiles = getAction('list_profiles', 'List Profiles', 'List Ayrshare User Profiles under the primary profile.', () => '/profiles', {
  refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated include values such as suspension,socialHealth,activity,quota.', required: false }),
})
const createProfile = bodyAction('create_profile', 'Create Profile', 'Create a new Ayrshare User Profile under the primary profile.', '/profiles', 'POST', {
  title: Property.ShortText({ displayName: 'Title', required: true }),
  messagingActive: Property.Checkbox({ displayName: 'Messaging Active', required: false, defaultValue: false }),
  hideTopHeader: Property.Checkbox({ displayName: 'Hide Top Header', required: false, defaultValue: false }),
  hideLogo: Property.Checkbox({ displayName: 'Hide Logo', required: false, defaultValue: false }),
  topHeader: Property.ShortText({ displayName: 'Top Header', required: false }),
  disableSocial: Property.ShortText({ displayName: 'Disabled Social Networks', description: 'Optional comma-separated platform list to hide from linking.', required: false }),
  team: Property.Checkbox({ displayName: 'Team Member', required: false, defaultValue: false }),
  email: Property.ShortText({ displayName: 'Email', description: 'Required by Ayrshare when Team Member is true.', required: false }),
  subHeader: Property.ShortText({ displayName: 'Sub Header', required: false }),
  tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated internal tags.', required: false }),
})
const updateProfile = bodyAction('update_profile', 'Update Profile', 'Update an Ayrshare User Profile.', '/profiles', 'PATCH', {
  title: Property.ShortText({ displayName: 'Title', required: true }),
  messagingActive: Property.Checkbox({ displayName: 'Messaging Active', required: false, defaultValue: false }),
  hideTopHeader: Property.Checkbox({ displayName: 'Hide Top Header', required: false, defaultValue: false }),
  hideLogo: Property.Checkbox({ displayName: 'Hide Logo', required: false, defaultValue: false }),
  topHeader: Property.ShortText({ displayName: 'Top Header', required: false }),
  disableSocial: Property.ShortText({ displayName: 'Disabled Social Networks', description: 'Optional comma-separated platform list to hide from linking.', required: false }),
  tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated internal tags.', required: false }),
})
const deleteProfile = createAction({
  name: 'delete_profile',
  displayName: 'Delete Profile',
  description: 'Delete an Ayrshare User Profile by Profile Key or exact title.',
  requireAuth: true,
  props: {
    profileKeyOverride: profileKeyOverrideProp,
    title: Property.ShortText({ displayName: 'Profile Title', description: 'Required if no Profile Key is sent.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE PROFILE followed by the profile key or title.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const identifier = profileKey(context.auth, props.profileKeyOverride) || String(props.title || '')
    if (!identifier) throw new Error('A Profile Key or Profile Title is required.')
    requireConfirmation(props.confirmation, `DELETE PROFILE ${identifier}`)
    return ayrshareRequest(context.auth, '/profiles', {
      method: 'DELETE',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({ title: props.title, ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})
const generateProfileJwt = createAction({
  name: 'generate_profile_jwt',
  displayName: 'Generate Profile JWT',
  description: 'Generate a JWT social-linking URL for an Ayrshare User Profile.',
  requireAuth: true,
  props: {
    profileKey: Property.ShortText({ displayName: 'Profile Key', description: 'Defaults to the connection-level Profile Key when omitted.', required: false }),
    domain: Property.ShortText({ displayName: 'Domain', description: 'Defaults to the connection-level JWT Domain when omitted.', required: false }),
    privateKey: Property.LongText({ displayName: 'Private Key', description: 'Defaults to the connection-level JWT Private Key when omitted.', required: false }),
    allowedSocial: Property.ShortText({ displayName: 'Allowed Social Networks', description: 'Optional comma-separated network list.', required: false }),
    redirect: Property.ShortText({ displayName: 'Redirect URL', required: false }),
    expiresIn: Property.Number({ displayName: 'Expires In Minutes', required: false }),
    logout: Property.Checkbox({ displayName: 'Logout Current Session', required: false, defaultValue: false }),
    verify: Property.Checkbox({ displayName: 'Verify Token', required: false, defaultValue: false }),
    base64: Property.Checkbox({ displayName: 'Private Key Is Base64', required: false, defaultValue: false }),
    email: Property.Json({ displayName: 'Email Options', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const auth = authValue(context.auth)
    const resolvedProfileKey = typeof props.profileKey === 'string' && props.profileKey.trim() ? props.profileKey.trim() : auth.profileKey?.trim()
    const domain = typeof props.domain === 'string' && props.domain.trim() ? props.domain.trim() : auth.jwtDomain?.trim()
    const privateKey = typeof props.privateKey === 'string' && props.privateKey.trim() ? props.privateKey.trim() : auth.jwtPrivateKey?.trim()
    if (!resolvedProfileKey) throw new Error('Ayrshare Profile Key is required to generate a JWT.')
    if (!domain) throw new Error('Ayrshare JWT Domain is required to generate a JWT.')
    if (!privateKey) throw new Error('Ayrshare JWT Private Key is required to generate a JWT.')
    return ayrshareRequest(context.auth, '/profiles/generateJWT', {
      method: 'POST',
      sendProfileKey: false,
      body: cleanObject({
        profileKey: resolvedProfileKey,
        domain,
        privateKey: privateKey.replace(/\\n/g, '\n'),
        allowedSocial: csv(props.allowedSocial),
        redirect: props.redirect,
        expiresIn: props.expiresIn,
        logout: props.logout,
        verify: props.verify,
        base64: props.base64,
        email: jsonValue(props.email, 'Email Options'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})
const unlinkSocialNetwork = bodyAction('unlink_social_network', 'Unlink Social Network', 'Unlink a social network from a User Profile.', '/profiles/social', 'DELETE', {
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
})
const getUserProfile = getAction('get_user_profile', 'Get User Profile', 'Get information on the primary or selected Ayrshare User Profile, including linked social networks.', () => '/user', {
  instagramDetails: Property.Checkbox({ displayName: 'Instagram Details', required: false, defaultValue: false }),
})
const updateUser = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update account or social user data for a platform such as Google Business Profile.',
  requireAuth: true,
  props: {
    ...profileProps(),
    platform: Property.ShortText({ displayName: 'Platform', description: 'Currently gbp in Ayrshare docs.', required: true }),
    phoneNumbers: Property.Json({ displayName: 'Phone Numbers', required: false }),
    name: Property.ShortText({ displayName: 'Location Name', required: false }),
    adPhone: Property.ShortText({ displayName: 'Ad Phone', required: false }),
    storeCode: Property.ShortText({ displayName: 'Store Code', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    websiteUrl: Property.ShortText({ displayName: 'Website URL', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Optional comma-separated labels.', required: false }),
    latlng: Property.Json({ displayName: 'Latitude/Longitude', required: false }),
    profile: Property.Json({ displayName: 'Profile', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, `/user/${encodeURIComponent(String(props.platform))}`, {
      method: 'PATCH',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        phoneNumbers: jsonValue(props.phoneNumbers, 'Phone Numbers'),
        name: props.name,
        adPhone: props.adPhone,
        storeCode: props.storeCode,
        title: props.title,
        websiteUrl: props.websiteUrl,
        labels: csv(props.labels),
        latlng: jsonValue(props.latlng, 'Latitude/Longitude'),
        profile: jsonValue(props.profile, 'Profile'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getMessages = getAction('get_messages', 'Get Messages', 'Get messages or conversations for a messaging platform.', props => `/messages/${encodeURIComponent(String(props.platform))}`, {
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
  conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false }),
}, { omitQueryKeys: ['platform'] })
const sendMessage = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a direct message on Facebook, Instagram, or X/Twitter where enabled by Ayrshare.',
  requireAuth: true,
  props: {
    ...profileProps(),
    platform: Property.ShortText({ displayName: 'Platform', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, `/messages/${encodeURIComponent(String(props.platform))}`, {
      method: 'POST',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({
        recipientId: props.recipientId,
        message: props.message,
        mediaUrls: csv(props.mediaUrls),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})
const updateMessageConversation = createAction({
  name: 'update_message_conversation',
  displayName: 'Update Message Conversation',
  description: 'Update the status of a messaging conversation.',
  requireAuth: true,
  props: {
    ...profileProps(),
    platform: Property.ShortText({ displayName: 'Platform', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ayrshareRequest(context.auth, `/messages/${encodeURIComponent(String(props.platform))}/${encodeURIComponent(String(props.conversationId))}`, {
      method: 'PUT',
      profileKeyOverride: props.profileKeyOverride,
      body: cleanObject({ status: props.status, ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})
const getAutoResponse = getAction('get_auto_response', 'Get Auto Response', 'Get the current message auto-response setting.', () => '/messages/autoresponse')
const setAutoResponse = bodyAction('set_auto_response', 'Set Auto Response', 'Set automatic message response behavior.', '/messages/autoresponse', 'POST', {
  autoResponseActive: Property.Checkbox({ displayName: 'Auto Response Active', required: false, defaultValue: false }),
  autoResponseWaitSeconds: Property.Number({ displayName: 'Auto Response Wait Seconds', required: false }),
  autoResponseMessage: Property.LongText({ displayName: 'Auto Response Message', required: false }),
})

const listReviews = getAction('list_reviews', 'List Reviews', 'Retrieve reviews for a connected review platform such as Google Business Profile.', () => '/reviews', {
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
})
const getReview = getAction('get_review', 'Get Review', 'Retrieve one review.', props => `/reviews/${encodeURIComponent(String(props.reviewId))}`, {
  reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
}, { omitQueryKeys: ['reviewId'] })
const replyToReview = bodyAction('reply_to_review', 'Reply To Review', 'Reply to a review on a connected social account.', '/reviews', 'POST', {
  platform: Property.ShortText({ displayName: 'Platform', required: true }),
  reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
  reply: Property.LongText({ displayName: 'Reply', required: true }),
})
const deleteReviewReply = createAction({
  name: 'delete_review_reply',
  displayName: 'Delete Review Reply',
  description: 'Delete a reply on a review.',
  requireAuth: true,
  props: {
    ...profileProps(),
    platform: Property.ShortText({ displayName: 'Platform', required: true }),
    reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE REVIEW REPLY followed by the review ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmation, `DELETE REVIEW REPLY ${props.reviewId}`)
    return ayrshareRequest(context.auth, '/reviews', {
      method: 'DELETE',
      profileKeyOverride: props.profileKeyOverride,
      body: { platform: props.platform, reviewId: props.reviewId },
    })
  },
})

const registerWebhook = bodyAction('register_webhook', 'Register Webhook', 'Register an Ayrshare webhook URL for an action such as scheduled, social, messages, mentions, comments, feed, batch, or automations.', '/hook/webhook', 'POST', {
  action: Property.ShortText({ displayName: 'Webhook Action', required: true }),
  url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
  secret: Property.ShortText({ displayName: 'HMAC Secret', description: 'Optional Ayrshare HMAC secret. Ayrshare uses the same secret across webhook actions.', required: false }),
})
const listWebhooks = getAction('list_webhooks', 'List Webhooks', 'List registered Ayrshare webhooks.', () => '/hook/webhook', {
  allWebhooks: Property.Checkbox({ displayName: 'All Webhooks', required: false, defaultValue: false }),
})
const unregisterWebhook = createAction({
  name: 'unregister_webhook',
  displayName: 'Unregister Webhook',
  description: 'Unregister an Ayrshare webhook associated with an action.',
  requireAuth: true,
  props: {
    ...profileProps(),
    action: Property.ShortText({ displayName: 'Webhook Action', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type UNREGISTER followed by the webhook action.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmation, `UNREGISTER ${props.action}`)
    return ayrshareRequest(context.auth, '/hook/webhook', {
      method: 'DELETE',
      profileKeyOverride: props.profileKeyOverride,
      body: { action: props.action },
    })
  },
})
const getWebhookHistory = getAction('get_webhook_history', 'Get Webhook History', 'Get Ayrshare webhook delivery history grouped by action.', () => '/hook/webhook/history', {
  action: Property.ShortText({ displayName: 'Webhook Action', required: false }),
})

const getFacebookAdAccounts = getAction('get_facebook_ad_accounts', 'Get Facebook Ad Accounts', 'Get connected Facebook ad accounts.', () => '/ads/facebook/accounts', {
  limit: Property.Number({ displayName: 'Limit', required: false }),
})
const boostFacebookPost = bodyAction('boost_facebook_post', 'Boost Facebook Post', 'Boost an existing Facebook post through Ayrshare Ads API.', '/ads/facebook/boost', 'POST', {
  accountId: Property.ShortText({ displayName: 'Ad Account ID', required: true }),
  adName: Property.ShortText({ displayName: 'Ad Name', required: true }),
  bidAmount: Property.Number({ displayName: 'Bid Amount', required: true }),
  budget: Property.Number({ displayName: 'Budget', required: true }),
  fbPostId: Property.ShortText({ displayName: 'Facebook Post ID', required: true }),
  postId: Property.ShortText({ displayName: 'Ayrshare Post ID', required: true }),
  goal: Property.ShortText({ displayName: 'Goal', required: true, defaultValue: 'engagement' }),
  status: Property.ShortText({ displayName: 'Status', required: true, defaultValue: 'active' }),
})
const listBoostedAds = getAction('list_boosted_ads', 'List Boosted Ads', 'List or retrieve boosted Facebook ads.', () => '/ads/facebook/ads', {
  adId: Property.ShortText({ displayName: 'Ad ID', required: false }),
})
const updateFacebookAd = bodyAction('update_facebook_ad', 'Update Facebook Ad', 'Update a boosted Facebook ad status.', '/ads/facebook/ads', 'PUT', {
  adId: Property.ShortText({ displayName: 'Ad ID', required: true }),
  status: Property.ShortText({ displayName: 'Status', required: true }),
})
const getFacebookAdSpend = getAction('get_facebook_ad_spend', 'Get Facebook Ad Spend', 'Get historical daily Facebook ad spend and analytics.', () => '/ads/facebook/spend', {
  accountId: Property.ShortText({ displayName: 'Ad Account ID', required: false }),
  adId: Property.ShortText({ displayName: 'Ad ID', required: false }),
  postId: Property.ShortText({ displayName: 'Ayrshare Post ID', required: false }),
  fbPostId: Property.ShortText({ displayName: 'Facebook Post ID', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false }),
  startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
  endDate: Property.ShortText({ displayName: 'End Date', required: false }),
})

const generatePostText = bodyAction('generate_post_text', 'Generate Post Text', 'Generate AI social post text with Ayrshare.', '/generate/post', 'POST', {
  text: Property.LongText({ displayName: 'Prompt Text', required: true }),
}, { sendProfileKey: false })
const rewritePost = bodyAction('rewrite_post', 'Rewrite Post', 'Generate variations of a social post.', '/generate/rewrite', 'POST', {
  post: Property.LongText({ displayName: 'Post Text', required: true }),
}, { sendProfileKey: false })
const translatePost = bodyAction('translate_post', 'Translate Post', 'Translate text for a social post.', '/generate/translate', 'POST', {
  text: Property.LongText({ displayName: 'Text', required: true }),
  language: Property.ShortText({ displayName: 'Language', required: true }),
}, { sendProfileKey: false })
const generateImageAltText = bodyAction('generate_image_alt_text', 'Generate Image Alt Text', 'Generate alt text for an image URL.', '/generate/altText', 'POST', {
  url: Property.ShortText({ displayName: 'Image URL', required: true }),
}, { sendProfileKey: false })
const analyzeSentiment = bodyAction('analyze_sentiment', 'Analyze Sentiment', 'Analyze sentiment for social text or a comment.', '/generate/sentiment', 'POST', {
  text: Property.LongText({ displayName: 'Text', required: true }),
}, { sendProfileKey: false })
const transcribeVideo = bodyAction('transcribe_video', 'Transcribe Video', 'Transcribe and title a video file using Ayrshare AI utilities.', '/generate/transcription', 'POST', {
  videoUrl: Property.ShortText({ displayName: 'Video URL', required: true }),
}, { sendProfileKey: false })

const recommendHashtags = getAction('recommend_hashtags', 'Recommend Hashtags', 'Recommend hashtags from a keyword.', () => '/hashtags/recommend', {
  keyword: Property.ShortText({ displayName: 'Keyword', required: true }),
}, { sendProfileKey: false })
const checkBannedHashtag = getAction('check_banned_hashtag', 'Check Banned Hashtag', 'Check whether an Instagram hashtag is banned.', () => '/hashtags/banned', {
  hashtag: Property.ShortText({ displayName: 'Hashtag', required: true }),
}, { sendProfileKey: false })
const searchHashtags = getAction('search_hashtags', 'Search Hashtags', 'Search Instagram public media tagged with a hashtag.', () => '/hashtags/search', {
  keyword: Property.ShortText({ displayName: 'Keyword', required: true }),
  searchType: Property.ShortText({ displayName: 'Search Type', required: false }),
}, { sendProfileKey: false })
const validatePost = bodyAction('validate_post', 'Validate Post', 'Validate a social post JSON payload before publishing.', '/validate/post', 'POST', {
  post: Property.LongText({ displayName: 'Post Text', required: true }),
  platforms: platformsProp,
  mediaUrls: Property.ShortText({ displayName: 'Media URLs', description: 'Optional comma-separated media URLs.', required: false }),
}, { sendProfileKey: false })
const checkPostLength = bodyAction('check_post_length', 'Check Post Length', 'Calculate weighted post length for target platforms.', '/post/checkPostWeight', 'POST', {
  post: Property.LongText({ displayName: 'Post Text', required: true }),
  platforms: platformsProp,
}, { sendProfileKey: false })

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Ayrshare API call. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    ...profileProps(),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Ayrshare API path, for example /post or /history.', required: true }),
    query: additionalQueryProp,
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.ShortText({ displayName: 'Confirm Mutation', description: 'For non-GET calls, type the HTTP method.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as AyrshareMethod
    if (method !== 'GET') requireConfirmation(props.confirmMutation, method)
    const path = String(props.path || '')
    if (!path.startsWith('/')) throw new Error('Path must start with /.')
    return ayrshareRequest(context.auth, path, {
      method,
      profileKeyOverride: props.profileKeyOverride,
      query: jsonObject(props.query, 'Query'),
      body: method === 'GET' ? undefined : jsonValue(props.body, 'Body'),
    })
  },
})

function historyItems(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of ['posts', 'history', 'items', 'data']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isRecord)
  }
  return []
}

function postKey(item: JsonRecord): string {
  return String(item.id ?? item.postId ?? item.refId ?? item.created ?? JSON.stringify(item))
}

function historyTrigger(name: string, displayName: string, description: string, status?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      profileKeyOverride: profileKeyOverrideProp,
      platform: Property.ShortText({ displayName: 'Platform', description: 'Optional platform filter.', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    },
    sampleData: {
      id: 'TBEAAqAMMJoweA9wKHUl',
      status: status || 'success',
      platform: 'instagram',
    },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const query = cleanObject({ platforms: props.platform, limit: props.limit ?? 25 })
      const payload = await ayrshareRequest(context.auth, '/history', { profileKeyOverride: props.profileKeyOverride, query })
      await context.store.put(`${name}:seen`, historyItems(payload).map(postKey))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:seen`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const query = cleanObject({ platforms: props.platform, limit: props.limit ?? 25 })
      const payload = await ayrshareRequest(context.auth, '/history', { profileKeyOverride: props.profileKeyOverride, query })
      const items = historyItems(payload)
      const previous = new Set((await context.store.get(`${name}:seen`) as string[] | null) ?? [])
      await context.store.put(`${name}:seen`, items.map(postKey))
      return items.filter(item => !previous.has(postKey(item)) && (!status || item.status === status))
    },
  })
}

export const ayrshare = createPiece({
  displayName: 'Ayrshare',
  description: 'Publish, schedule, analyze, and manage social media content across Ayrshare-supported networks',
  logoUrl: 'https://weavz.io/integrations/ayrshare.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Ayrshare API Key',
    description: 'Ayrshare API key, plus optional User Profile key and JWT defaults for profile-scoped calls.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      profileKey: PieceAuth.SecretText({ displayName: 'Profile Key', required: false }),
      jwtDomain: Property.ShortText({ displayName: 'JWT Domain', description: 'Optional default domain for Generate Profile JWT.', required: false }),
      jwtPrivateKey: PieceAuth.SecretText({ displayName: 'JWT Private Key', description: 'Optional default private key for Generate Profile JWT.', required: false }),
    },
  }),
  actions: [
    ...mainCompatActions,
    createPost,
    getPost,
    updatePost,
    deletePost,
    retryPost,
    copyPost,
    listHistory,
    getHistoryById,
    listPlatformHistory,
    getPostAnalytics,
    getSocialAnalytics,
    getSocialPostAnalytics,
    getComments,
    createComment,
    replyToComment,
    deleteComments,
    uploadMedia,
    listMedia,
    getMediaMetadata,
    verifyMediaUrl,
    resizeMedia,
    getLargeMediaUploadUrl,
    listProfiles,
    createProfile,
    updateProfile,
    deleteProfile,
    generateProfileJwt,
    unlinkSocialNetwork,
    getUserProfile,
    updateUser,
    getMessages,
    sendMessage,
    updateMessageConversation,
    getAutoResponse,
    setAutoResponse,
    listReviews,
    getReview,
    replyToReview,
    deleteReviewReply,
    registerWebhook,
    listWebhooks,
    unregisterWebhook,
    getWebhookHistory,
    getFacebookAdAccounts,
    boostFacebookPost,
    listBoostedAds,
    updateFacebookAd,
    getFacebookAdSpend,
    generatePostText,
    rewritePost,
    translatePost,
    generateImageAltText,
    analyzeSentiment,
    transcribeVideo,
    recommendHashtags,
    checkBannedHashtag,
    searchHashtags,
    validatePost,
    checkPostLength,
    customApiCall,
  ],
  triggers: [
    historyTrigger('new_history_post', 'New History Post', 'Poll Ayrshare history and emit new post records after the initial baseline.'),
    historyTrigger('post_succeeded', 'Post Succeeded', 'Poll Ayrshare history and emit new successful post records after the initial baseline.', 'success'),
    historyTrigger('post_failed', 'Post Failed', 'Poll Ayrshare history and emit new failed/error post records after the initial baseline.', 'error'),
  ],
})
