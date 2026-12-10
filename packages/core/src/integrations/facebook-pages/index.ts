import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://graph.facebook.com/v25.0'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function accessToken(auth: unknown): string {
  return oauthAccessToken(auth, 'Facebook OAuth access token')
}

function safeJsonParse(value: string): unknown {
  if (!value) return { success: true }
  try {
    return JSON.parse(value)
  } catch {
    return { body: value }
  }
}

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Facebook Graph API path must be relative, for example /me/accounts.')
  }
  return trimmed
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`https://weavz.local${cleanPath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value))
  }
  return `${url.pathname}${url.search}`
}

function formBody(body?: JsonRecord): string | undefined {
  if (!body) return undefined
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, Array.isArray(value) ? value.join(',') : isRecord(value) ? JSON.stringify(value) : String(value))
  }
  const text = params.toString()
  return text || undefined
}

async function graphRequest(
  authOrToken: unknown,
  path: string,
  options: {
    method?: string
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<any> {
  const method = options.method ?? 'GET'
  const token = typeof authOrToken === 'string' ? authOrToken : accessToken(authOrToken)
  const urlPath = appendQuery(path, { ...(options.query ?? {}), access_token: token })
  const response = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    ...(method !== 'GET' && method !== 'DELETE' ? { body: formBody(options.body) } : {}),
  })
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    throw new Error(`Facebook Graph API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function legacyPageSelection(value: unknown): { id?: string; accessToken?: string } | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim() : undefined
  const accessTokenValue = typeof value.accessToken === 'string'
    ? value.accessToken.trim()
    : typeof value.access_token === 'string'
      ? value.access_token.trim()
      : undefined
  return id || accessTokenValue ? { id, accessToken: accessTokenValue } : null
}

async function resolvePage(
  auth: unknown,
  input: { page?: unknown; pageId?: string; requirePageToken?: boolean },
): Promise<{ id: string; accessToken: string }> {
  const legacy = legacyPageSelection(input.page)
  const id = input.pageId?.trim() || legacy?.id
  if (!id) throw new Error('Provide either Page ID or the legacy Page selection value.')
  if (legacy?.accessToken) return { id, accessToken: legacy.accessToken }

  const pages = await graphRequest(auth, '/me/accounts', {
    query: {
      fields: 'id,name,access_token,tasks,category,picture{url}',
      limit: 100,
    },
  }) as { data?: Array<{ id?: string; access_token?: string }> }
  const page = (pages.data ?? []).find(item => item.id === id)
  if (page?.access_token) return { id, accessToken: page.access_token }

  if (input.requirePageToken !== false) {
    throw new Error(`Could not resolve a Page access token for Page ID ${id}. Reconnect with pages_show_list and the required Page permissions, or pass a legacy Page selection value.`)
  }
  return { id, accessToken: accessToken(auth) }
}

function boundedLimit(value: unknown, fallback = 25, max = 100): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), 1), max)
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}".`)
}

function elementsFrom(data: any): JsonRecord[] {
  if (Array.isArray(data?.data)) return data.data.filter(isRecord)
  if (Array.isArray(data?.elements)) return data.elements.filter(isRecord)
  return []
}

function entityTime(item: JsonRecord, keys = ['updated_time', 'created_time']): number {
  for (const key of keys) {
    const value = item[key]
    if (typeof value === 'string') {
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed)) return parsed
    }
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return 0
}

const pageSelectionProp = Property.Json({
  displayName: 'Page',
  description: 'Legacy Page selection value from older flows, usually { "id": "...", "accessToken": "..." }. Use Page ID for new agent-built flows.',
  required: false,
})

const pageIdProp = Property.ShortText({
  displayName: 'Page ID',
  description: 'Facebook Page ID. If Page is not supplied, Weavz resolves the Page access token from /me/accounts.',
  required: false,
})

const pagePostFields = 'id,message,created_time,updated_time,permalink_url,is_published,attachments,from,story,status_type'
const commentFields = 'id,message,from,created_time,comment_count,is_hidden,can_hide,can_remove,like_count,parent'

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List Facebook Pages the authenticated user can access, including Page access tokens when Meta returns them.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,name,access_token,tasks,category,picture{url}',
    }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; after?: string; fields?: string }
    return graphRequest(context.auth, '/me/accounts', {
      query: {
        fields: props.fields || 'id,name,access_token,tasks,category,picture{url}',
        limit: boundedLimit(props.limit),
        after: props.after,
      },
    })
  },
})

const getPageAction = createAction({
  name: 'get_page',
  displayName: 'Get Page',
  description: 'Get Facebook Page profile details.',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,name,category,link,fan_count,followers_count,verification_status,picture{url}',
    }),
  },
  async run(context) {
    const props = context.propsValue as { pageId: string; fields?: string }
    return graphRequest(context.auth, `/${encodeURIComponent(props.pageId)}`, {
      query: { fields: props.fields || 'id,name,category,link,fan_count,followers_count,verification_status,picture{url}' },
    })
  },
})

const listPagePostsAction = createAction({
  name: 'list_page_posts',
  displayName: 'List Page Posts',
  description: 'List posts from a Facebook Page feed.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: pagePostFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; fields?: string; limit?: number; after?: string }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      query: {
        fields: props.fields || pagePostFields,
        limit: boundedLimit(props.limit),
        after: props.after,
      },
    })
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a Facebook Page post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,message,created_time,updated_time,permalink_url,is_published,attachments,comments.summary(true),reactions.summary(true)',
    }),
  },
  async run(context) {
    const props = context.propsValue as { postId: string; page?: unknown; pageId?: string; fields?: string }
    const token = props.page || props.pageId
      ? (await resolvePage(context.auth, props)).accessToken
      : accessToken(context.auth)
    return graphRequest(token, `/${encodeURIComponent(props.postId)}`, {
      query: {
        fields: props.fields || 'id,message,created_time,updated_time,permalink_url,is_published,attachments,comments.summary(true),reactions.summary(true)',
      },
    })
  },
})

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Page Post',
  description: 'Create a text or link post on a Facebook Page. Keeps the legacy action name from the previous integration.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
    link: Property.ShortText({ displayName: 'Link', required: false }),
    published: Property.Checkbox({ displayName: 'Publish Immediately', required: false, defaultValue: true }),
    scheduledPublishTime: Property.Number({
      displayName: 'Scheduled Publish Time',
      description: 'Optional Unix timestamp for scheduled posts.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      page?: unknown
      pageId?: string
      message: string
      link?: string
      published?: boolean
      scheduledPublishTime?: number
    }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      method: 'POST',
      body: {
        message: props.message,
        link: props.link,
        published: props.published ?? true,
        scheduled_publish_time: props.scheduledPublishTime,
      },
    })
  },
})

const createTextPostAction = createAction({
  name: 'create_text_post',
  displayName: 'Create Text Post',
  description: 'Create a Facebook Page text post.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
    published: Property.Checkbox({ displayName: 'Publish Immediately', required: false, defaultValue: true }),
    scheduledPublishTime: Property.Number({ displayName: 'Scheduled Publish Time', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; message: string; published?: boolean; scheduledPublishTime?: number }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      method: 'POST',
      body: {
        message: props.message,
        published: props.published ?? true,
        scheduled_publish_time: props.scheduledPublishTime,
      },
    })
  },
})

const createLinkPostAction = createAction({
  name: 'create_link_post',
  displayName: 'Create Link Post',
  description: 'Create a Facebook Page post with an attached link.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    message: Property.LongText({ displayName: 'Message', required: false }),
    link: Property.ShortText({ displayName: 'Link', required: true }),
    published: Property.Checkbox({ displayName: 'Publish Immediately', required: false, defaultValue: true }),
    scheduledPublishTime: Property.Number({ displayName: 'Scheduled Publish Time', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; message?: string; link: string; published?: boolean; scheduledPublishTime?: number }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      method: 'POST',
      body: {
        message: props.message,
        link: props.link,
        published: props.published ?? true,
        scheduled_publish_time: props.scheduledPublishTime,
      },
    })
  },
})

const createPhotoPostAction = createAction({
  name: 'create_photo_post',
  displayName: 'Create Page Photo',
  description: 'Create a photo post on a Facebook Page. Keeps the legacy action name from the previous integration.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    photo: Property.ShortText({ displayName: 'Photo URL', description: 'A publicly reachable photo URL.', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    published: Property.Checkbox({ displayName: 'Publish Immediately', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; photo: string; caption?: string; published?: boolean }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/photos`, {
      method: 'POST',
      body: {
        url: props.photo,
        caption: props.caption,
        published: props.published ?? true,
      },
    })
  },
})

const createVideoPostAction = createAction({
  name: 'create_video_post',
  displayName: 'Create Page Video',
  description: 'Create a video post on a Facebook Page from a publicly reachable file URL. Keeps the legacy action name.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    video: Property.ShortText({ displayName: 'Video URL', description: 'A publicly reachable video URL.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    published: Property.Checkbox({ displayName: 'Publish Immediately', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; video: string; title?: string; description?: string; published?: boolean }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/videos`, {
      method: 'POST',
      body: {
        file_url: props.video,
        title: props.title,
        description: props.description,
        published: props.published ?? true,
      },
    })
  },
})

const updatePostAction = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update the message on a Facebook Page post when Meta permits editing that object.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { postId: string; page?: unknown; pageId?: string; message: string }
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.postId)}`, {
      method: 'POST',
      body: { message: props.message },
    })
  },
})

const deletePostAction = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Facebook Page post when Meta permits deleting that object.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the post ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { postId: string; page?: unknown; pageId?: string; confirmation: string }
    requireConfirmation(props.confirmation, `DELETE ${props.postId}`)
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.postId)}`, { method: 'DELETE' })
  },
})

const listPostCommentsAction = createAction({
  name: 'list_post_comments',
  displayName: 'List Comments',
  description: 'List comments on a Page post, photo, video, or comment object.',
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', description: 'Post, photo, video, or comment ID.', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    filter: Property.StaticDropdown({
      displayName: 'Filter',
      required: false,
      options: {
        options: [
          { label: 'Top Level', value: 'toplevel' },
          { label: 'Stream', value: 'stream' },
        ],
      },
    }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: commentFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { objectId: string; page?: unknown; pageId?: string; filter?: string; fields?: string; limit?: number; after?: string }
    const token = props.page || props.pageId
      ? (await resolvePage(context.auth, props)).accessToken
      : accessToken(context.auth)
    return graphRequest(token, `/${encodeURIComponent(props.objectId)}/comments`, {
      query: {
        summary: true,
        filter: props.filter || 'toplevel',
        fields: props.fields || commentFields,
        limit: boundedLimit(props.limit),
        after: props.after,
      },
    })
  },
})

const replyToCommentAction = createAction({
  name: 'reply_to_comment',
  displayName: 'Reply To Comment Or Post',
  description: 'Reply to a comment or post using the Page identity.',
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', description: 'Comment or post ID to reply to.', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { objectId: string; page?: unknown; pageId?: string; message: string }
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.objectId)}/comments`, {
      method: 'POST',
      body: { message: props.message },
    })
  },
})

const hideUnhideCommentAction = createAction({
  name: 'hide_unhide_comment',
  displayName: 'Hide Or Unhide Comment',
  description: 'Hide or unhide a Facebook comment.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    hidden: Property.Checkbox({ displayName: 'Hidden', required: true, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; hidden: boolean }
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.commentId)}`, {
      method: 'POST',
      body: { is_hidden: props.hidden },
    })
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a Facebook comment when Meta permits removal by the Page.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the comment ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; confirmation: string }
    requireConfirmation(props.confirmation, `DELETE ${props.commentId}`)
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.commentId)}`, { method: 'DELETE' })
  },
})

const getPageInsightsAction = createAction({
  name: 'get_page_insights',
  displayName: 'Get Page Insights',
  description: 'Get Page insights metrics.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: true, defaultValue: 'page_impressions,page_post_engagements,page_fans' }),
    period: Property.StaticDropdown({
      displayName: 'Period',
      required: false,
      options: {
        options: [
          { label: 'Day', value: 'day' },
          { label: 'Week', value: 'week' },
          { label: 'Days 28', value: 'days_28' },
          { label: 'Lifetime', value: 'lifetime' },
        ],
      },
    }),
    since: Property.ShortText({ displayName: 'Since', description: 'Unix timestamp or date accepted by Meta.', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'Unix timestamp or date accepted by Meta.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; metrics: string; period?: string; since?: string; until?: string }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/insights`, {
      query: {
        metric: props.metrics,
        period: props.period,
        since: props.since,
        until: props.until,
      },
    })
  },
})

const getPostInsightsAction = createAction({
  name: 'get_post_insights',
  displayName: 'Get Post Insights',
  description: 'Get insights metrics for a Page post, photo, or video.',
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: true, defaultValue: 'post_impressions,post_engaged_users,post_clicks' }),
    period: Property.StaticDropdown({
      displayName: 'Period',
      required: false,
      options: {
        options: [
          { label: 'Day', value: 'day' },
          { label: 'Lifetime', value: 'lifetime' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as { objectId: string; page?: unknown; pageId?: string; metrics: string; period?: string }
    const token = (await resolvePage(context.auth, props)).accessToken
    return graphRequest(token, `/${encodeURIComponent(props.objectId)}/insights`, {
      query: {
        metric: props.metrics,
        period: props.period,
      },
    })
  },
})

const listSubscribedAppsAction = createAction({
  name: 'list_subscribed_apps',
  displayName: 'List Subscribed Apps',
  description: 'List apps subscribed to receive updates for a Facebook Page.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/subscribed_apps`)
  },
})

const subscribePageWebhooksAction = createAction({
  name: 'subscribe_page_webhooks',
  displayName: 'Subscribe Page Webhooks',
  description: 'Subscribe the connected Meta app to Page webhook fields. Delivery still depends on the app webhook configuration in Meta.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    subscribedFields: Property.ShortText({ displayName: 'Subscribed Fields', required: true, defaultValue: 'feed' }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; subscribedFields: string }
    const page = await resolvePage(context.auth, props)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/subscribed_apps`, {
      method: 'POST',
      body: { subscribed_fields: props.subscribedFields },
    })
  },
})

const unsubscribePageWebhooksAction = createAction({
  name: 'unsubscribe_page_webhooks',
  displayName: 'Unsubscribe Page Webhooks',
  description: 'Remove the connected Meta app subscription from a Facebook Page.',
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type UNSUBSCRIBE followed by the Page ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; confirmation: string }
    const page = await resolvePage(context.auth, props)
    requireConfirmation(props.confirmation, `UNSUBSCRIBE ${page.id}`)
    return graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/subscribed_apps`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Facebook Graph API call. Mutating methods require an exact confirmation string.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Graph API path, for example /me/accounts.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    pageAccessToken: Property.ShortText({ displayName: 'Page Access Token', description: 'Optional explicit Page access token for Page-scoped calls.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'For non-GET calls, type METHOD followed by the path, for example DELETE /123.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      method: string
      path: string
      query?: JsonRecord
      body?: JsonRecord
      pageAccessToken?: string
      confirmation?: string
    }
    if (props.method !== 'GET') requireConfirmation(props.confirmation, `${props.method} ${props.path}`)
    return graphRequest(props.pageAccessToken?.trim() || context.auth, props.path, {
      method: props.method,
      query: isRecord(props.query) ? props.query : undefined,
      body: isRecord(props.body) ? props.body : undefined,
    })
  },
})

const newPagePostTrigger = createTrigger({
  name: 'new_page_post',
  displayName: 'New Page Post',
  description: 'Triggers when a Facebook Page has a new feed post.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
  },
  sampleData: {
    id: '123456789_987654321',
    message: 'New Page post',
    created_time: '2026-01-01T12:00:00+0000',
    permalink_url: 'https://www.facebook.com/123456789/posts/987654321',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string }
    const page = await resolvePage(context.auth, props)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      query: { fields: pagePostFields, limit: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item, ['created_time']) > lastPoll)
  },
})

const newOrUpdatedPagePostTrigger = createTrigger({
  name: 'new_or_updated_page_post',
  displayName: 'New Or Updated Page Post',
  description: 'Triggers when a Facebook Page post is created or updated.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: pageSelectionProp,
    pageId: pageIdProp,
  },
  sampleData: {
    id: '123456789_987654321',
    message: 'Updated Page post',
    created_time: '2026-01-01T12:00:00+0000',
    updated_time: '2026-01-02T12:00:00+0000',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string }
    const page = await resolvePage(context.auth, props)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(page.accessToken, `/${encodeURIComponent(page.id)}/feed`, {
      query: { fields: pagePostFields, limit: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newPostCommentTrigger = createTrigger({
  name: 'new_post_comment',
  displayName: 'New Post Comment',
  description: 'Triggers when a Facebook post, photo, video, or comment object receives a new comment.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', description: 'Post, photo, video, or comment ID.', required: true }),
    page: pageSelectionProp,
    pageId: pageIdProp,
  },
  sampleData: {
    id: '123456789',
    message: 'New comment',
    created_time: '2026-01-01T12:05:00+0000',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { objectId: string; page?: unknown; pageId?: string }
    const token = props.page || props.pageId
      ? (await resolvePage(context.auth, props)).accessToken
      : accessToken(context.auth)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(token, `/${encodeURIComponent(props.objectId)}/comments`, {
      query: {
        fields: commentFields,
        filter: 'stream',
        summary: true,
        limit: 100,
      },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item, ['created_time']) > lastPoll)
  },
})

export const facebookPages = createPiece({
  displayName: 'Facebook Pages',
  description: 'Publish, update, delete, moderate, inspect, and monitor Facebook Page content with the Meta Graph API.',
  logoUrl: 'https://weavz.io/integrations/facebook-pages.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Facebook OAuth2',
    required: true,
    authUrl: 'https://www.facebook.com/v25.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v25.0/oauth/access_token',
    scope: [
      'pages_show_list',
      'pages_read_engagement',
      'pages_read_user_content',
      'pages_manage_posts',
      'pages_manage_engagement',
      'pages_manage_metadata',
      'read_insights',
    ],
  }),
  actions: [
    listPagesAction,
    getPageAction,
    listPagePostsAction,
    getPostAction,
    createPostAction,
    createTextPostAction,
    createLinkPostAction,
    createPhotoPostAction,
    createVideoPostAction,
    updatePostAction,
    deletePostAction,
    listPostCommentsAction,
    replyToCommentAction,
    hideUnhideCommentAction,
    deleteCommentAction,
    getPageInsightsAction,
    getPostInsightsAction,
    listSubscribedAppsAction,
    subscribePageWebhooksAction,
    unsubscribePageWebhooksAction,
    customApiCallAction,
  ],
  triggers: [
    newPagePostTrigger,
    newOrUpdatedPagePostTrigger,
    newPostCommentTrigger,
  ],
})
