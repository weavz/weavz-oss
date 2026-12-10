import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://graph.threads.net/v1.0'

async function threadsRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}access_token=${token}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Threads API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function getToken(context: { auth: unknown }): string {
  return (context.auth as any).access_token
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

// --- Actions ---

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create and publish a new post on Threads',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    media_type: Property.StaticDropdown({
      displayName: 'Media Type', required: false, defaultValue: 'TEXT',
      options: { options: [{ label: 'Text', value: 'TEXT' }, { label: 'Image', value: 'IMAGE' }, { label: 'Video', value: 'VIDEO' }] },
    }),
    image_url: Property.ShortText({ displayName: 'Image URL', description: 'URL of the image (when media type is IMAGE)', required: false }),
    video_url: Property.ShortText({ displayName: 'Video URL', description: 'URL of the video (when media type is VIDEO)', required: false }),
    alt_text: Property.LongText({ displayName: 'Alt Text', description: 'Accessibility alt text for supported media.', required: false }),
    reply_to_id: Property.ShortText({ displayName: 'Reply To ID', description: 'Threads post ID to reply to.', required: false }),
    quote_post_id: Property.ShortText({ displayName: 'Quote Post ID', description: 'Threads post ID to quote.', required: false }),
    reply_control: Property.StaticDropdown({
      displayName: 'Reply Control',
      required: false,
      options: {
        options: [
          { label: 'Everyone', value: 'everyone' },
          { label: 'Accounts You Follow', value: 'accounts_you_follow' },
          { label: 'Mentioned Only', value: 'mentioned_only' },
        ],
      },
    }),
  },
  async run(context) {
    const { text, media_type, image_url, video_url, alt_text, reply_to_id, quote_post_id, reply_control } = context.propsValue as unknown as {
      text: string
      media_type?: string
      image_url?: string
      video_url?: string
      alt_text?: string
      reply_to_id?: string
      quote_post_id?: string
      reply_control?: string
    }
    const token = getToken(context)
    const mediaType = media_type ?? 'TEXT'

    // Step 1: Create media container
    const containerBody: Record<string, unknown> = {
      text,
      media_type: mediaType,
    }
    if (mediaType === 'IMAGE' && image_url) {
      containerBody.image_url = image_url
    }
    if (mediaType === 'VIDEO' && video_url) {
      containerBody.video_url = video_url
    }
    if (alt_text) containerBody.alt_text = alt_text
    if (reply_to_id) containerBody.reply_to_id = reply_to_id
    if (quote_post_id) containerBody.quote_post_id = quote_post_id
    if (reply_control) containerBody.reply_control = reply_control
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(containerBody)) {
      params.set(key, String(value))
    }
    const container = await threadsRequest(token, `/me/threads?${params}`, 'POST') as { id: string }

    // Step 2: Publish
    const publishParams = new URLSearchParams()
    publishParams.set('creation_id', container.id)
    return threadsRequest(token, `/me/threads_publish?${publishParams}`, 'POST')
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a Threads post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated fields to return.',
      required: false,
      defaultValue: 'id,text,timestamp,media_type,media_url,permalink,username,shortcode,thumbnail_url,is_quote_post',
    }),
  },
  async run(context) {
    const { postId, fields } = context.propsValue as unknown as { postId: string; fields?: string }
    const params = new URLSearchParams()
    if (fields) params.set('fields', fields)
    return threadsRequest(getToken(context), `/${encodeURIComponent(postId)}?${params}`)
  },
})

const deletePostAction = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Threads post created by the authenticated user.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    confirmation: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the post ID.',
      required: true,
    }),
  },
  async run(context) {
    const { postId, confirmation } = context.propsValue as unknown as { postId: string; confirmation: string }
    requireConfirmation(confirmation, `DELETE ${postId}`)
    return threadsRequest(getToken(context), `/${encodeURIComponent(postId)}`, 'DELETE')
  },
})

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get the authenticated Threads user profile',
  requireAuth: true,
  props: {},
  async run(context) {
    return threadsRequest(
      getToken(context),
      '/me?fields=id,username,threads_profile_picture_url,threads_biography',
    )
  },
})

const getPostInsightsAction = createAction({
  name: 'get_post_insights',
  displayName: 'Get Post Insights',
  description: 'Get metrics for a Threads post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    metrics: Property.ShortText({
      displayName: 'Metrics',
      description: 'Comma-separated metrics such as views,likes,replies,reposts,quotes.',
      required: false,
      defaultValue: 'views,likes,replies,reposts,quotes',
    }),
  },
  async run(context) {
    const { postId, metrics } = context.propsValue as unknown as { postId: string; metrics?: string }
    const params = new URLSearchParams()
    params.set('metric', metrics ?? 'views,likes,replies,reposts,quotes')
    return threadsRequest(getToken(context), `/${encodeURIComponent(postId)}/insights?${params}`)
  },
})

const listPostRepliesAction = createAction({
  name: 'list_post_replies',
  displayName: 'List Post Replies',
  description: 'List replies to a Threads post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,text,timestamp,media_type,permalink,username' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { postId, fields, limit } = context.propsValue as unknown as { postId: string; fields?: string; limit?: number }
    const params = new URLSearchParams()
    if (fields) params.set('fields', fields)
    if (limit) params.set('limit', String(limit))
    return threadsRequest(getToken(context), `/${encodeURIComponent(postId)}/replies?${params}`)
  },
})

const getPostConversationAction = createAction({
  name: 'get_post_conversation',
  displayName: 'Get Post Conversation',
  description: 'Get the conversation thread for a Threads post when available.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,text,timestamp,media_type,permalink,username' }),
  },
  async run(context) {
    const { postId, fields } = context.propsValue as unknown as { postId: string; fields?: string }
    const params = new URLSearchParams()
    if (fields) params.set('fields', fields)
    return threadsRequest(getToken(context), `/${encodeURIComponent(postId)}/conversation?${params}`)
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List posts from the authenticated Threads account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams()
    params.set('fields', 'id,text,timestamp,media_type')
    if (limit) params.set('limit', String(limit))
    return threadsRequest(getToken(context), `/me/threads?${params}`)
  },
})

const getInsightsAction = createAction({
  name: 'get_insights',
  displayName: 'Get Insights',
  description: 'Get insights metrics for the authenticated Threads account',
  requireAuth: true,
  props: {
    since: Property.ShortText({ displayName: 'Since', description: 'Start date (ISO or Unix timestamp)', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'End date (ISO or Unix timestamp)', required: false }),
  },
  async run(context) {
    const { since, until } = context.propsValue as unknown as { since?: string; until?: string }
    const params = new URLSearchParams()
    params.set('metric', 'views,likes,replies,reposts')
    if (since) params.set('since', since)
    if (until) params.set('until', until)
    return threadsRequest(getToken(context), `/me/threads_insights?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Threads API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /me/threads)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, body, confirmMutation } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; confirmMutation?: boolean
    }
    if (method !== 'GET' && confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return threadsRequest(getToken(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newReplyTrigger = createTrigger({
  name: 'new_reply',
  displayName: 'New Reply',
  description: 'Triggers when a new reply is received on a Threads post',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: '12345',
    text: 'Great post!',
    timestamp: '2025-01-15T10:00:00+0000',
    media_type: 'TEXT',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await threadsRequest(
      getToken(context),
      '/me/replies?fields=id,text,timestamp&limit=50',
    ) as { data?: Array<{ timestamp: string; [key: string]: unknown }> }
    const replies = (result.data ?? []).filter(r => new Date(r.timestamp) > new Date(lastPoll))
    await context.store.put('lastPoll', now)
    return replies
  },
})

export const threads = createPiece({
  displayName: 'Threads',
  description: 'Text-based social platform by Meta for sharing ideas and conversations',
  logoUrl: 'https://weavz.io/integrations/threads.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Threads OAuth',
    description: 'Connect your Threads account',
    required: true,
    authUrl: 'https://threads.net/oauth/authorize',
    tokenUrl: 'https://graph.threads.net/oauth/access_token',
    scope: ['threads_basic', 'threads_content_publish', 'threads_read_replies', 'threads_manage_insights', 'threads_delete'],
  }),
  actions: [
    createPostAction,
    getPostAction,
    deletePostAction,
    getProfileAction,
    listPostsAction,
    getInsightsAction,
    getPostInsightsAction,
    listPostRepliesAction,
    getPostConversationAction,
    customApiCallAction,
  ],
  triggers: [newReplyTrigger],
})
