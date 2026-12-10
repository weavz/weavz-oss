import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Slack — Send messages, manage channels, and collaborate with your team
// ============================================================================

// --- Auth ---
// Slack OAuth v2 uses `scope` for bot token and `user_scope` (embedded in authUrl)
// for user token. User token is needed for search, profile updates, etc.

const USER_SCOPES = [
  'search:read',
  'users.profile:write',
  'users.profile:read',
  'reactions:read',
  'channels:history',
  'channels:write',
  'groups:history',
  'groups:write',
  'im:history',
  'im:write',
  'mpim:write',
  'chat:write',
  'bookmarks:read',
  'bookmarks:write',
  'canvases:write',
  'users:read',
  'usergroups:write',
].join(',')

const slackAuth = PieceAuth.OAuth2({
  displayName: 'Slack OAuth2',
  required: true,
  authUrl: `https://slack.com/oauth/v2/authorize?user_scope=${USER_SCOPES}`,
  tokenUrl: 'https://slack.com/api/oauth.v2.access',
  scope: [
    'channels:read',
    'channels:history',
    'channels:manage',
    'channels:join',
    'chat:write',
    'chat:write.customize',
    'bookmarks:read',
    'bookmarks:write',
    'canvases:write',
    'groups:read',
    'groups:write',
    'groups:history',
    'im:read',
    'im:write',
    'im:history',
    'mpim:read',
    'mpim:write',
    'mpim:history',
    'users:read',
    'users:read.email',
    'users.profile:read',
    'files:read',
    'files:write',
    'reactions:read',
    'reactions:write',
    'usergroups:read',
    'usergroups:write',
    'app_mentions:read',
    'channels:write.invites',
    'groups:write.invites',
  ],
})

// --- Helpers ---

const SAFE_RETRY_METHODS = new Set([
  'auth.test',
  'bookmarks.list',
  'canvases.sections.lookup',
  'chat.getPermalink',
  'chat.scheduledMessages.list',
  'conversations.history',
  'conversations.info',
  'conversations.list',
  'conversations.replies',
  'files.info',
  'files.list',
  'search.messages',
  'usergroups.list',
  'users.info',
  'users.list',
  'users.lookupByEmail',
  'users.profile.get',
])

function getToken(context: { auth: unknown }): string {
  if (typeof context.auth === 'string') return context.auth
  const auth = context.auth as any
  const token = auth?.props?.access_token ?? auth?.props?.accessToken ?? auth?.props?.secret_text ?? auth?.access_token ?? auth?.accessToken ?? auth?.secret_text
  if (!token) throw new Error('Slack bot access token is missing.')
  return token
}

function getUserToken(context: { auth: unknown }): string {
  return (context.auth as any).data?.authed_user?.access_token || getToken(context)
}

function retryAfterMs(response: Response, attempt: number): number {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 5000)
  }
  return Math.min(500 * (2 ** attempt), 5000)
}

async function wait(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function readSlackBody(res: Response): Promise<any> {
  const text = await res.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { ok: false, error: text }
  }
}

async function slackRequest(token: string, method: string, params: Record<string, any> = {}): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(params),
    })
    const data = await readSlackBody(res)
    if (res.ok && data.ok) return data
    if (attempt < 2 && SAFE_RETRY_METHODS.has(method) && [429, 503, 504].includes(res.status)) {
      await wait(retryAfterMs(res, attempt))
      continue
    }
    const error = data.error || `http_${res.status}`
    throw new Error(`Slack API error (${method}): ${error}${data.response_metadata?.messages ? ' - ' + data.response_metadata.messages.join(', ') : ''}`)
  }
  throw new Error(`Slack API error (${method}): request failed after retries`)
}

async function slackPaginatedFetch(token: string, method: string, params: Record<string, any>, dataKey: string, maxItems = 1000): Promise<any[]> {
  const results: any[] = []
  let cursor: string | undefined
  while (results.length < maxItems) {
    const data = await slackRequest(token, method, { ...params, limit: 200, ...(cursor ? { cursor } : {}) })
    const items = data[dataKey] || []
    results.push(...items)
    cursor = data.response_metadata?.next_cursor
    if (!cursor) break
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const channelDropdown = Property.Dropdown({
  displayName: 'Channel',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Slack first', options: [] }

    const channels = await slackPaginatedFetch(token, 'conversations.list', { types: 'public_channel,private_channel', exclude_archived: true }, 'channels', 1000)
    return {
      disabled: false,
      options: channels.map((c: any) => ({ label: `#${c.name}`, value: c.id })),
    }
  },
} as any)

const optionalChannelDropdown = Property.Dropdown({
  displayName: 'Channel',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Slack first', options: [] }

    const channels = await slackPaginatedFetch(token, 'conversations.list', { types: 'public_channel,private_channel', exclude_archived: true }, 'channels', 1000)
    return {
      disabled: false,
      options: channels.map((c: any) => ({ label: `#${c.name}`, value: c.id })),
    }
  },
} as any)

const userDropdown = Property.Dropdown({
  displayName: 'User',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Slack first', options: [] }

    const members = await slackPaginatedFetch(token, 'users.list', {}, 'members', 1000)
    const users = members.filter((u: any) => !u.is_bot && !u.deleted)
    return {
      disabled: false,
      options: users.map((u: any) => ({ label: `${u.real_name || u.name} (@${u.name})`, value: u.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Messaging (7)
// ============================================================================

const sendChannelMessageAction = createAction({
  name: 'send_channel_message',
  displayName: 'Send Channel Message',
  description: 'Send a message to a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    text: Property.LongText({ displayName: 'Message Text', description: 'Message text. Supports Slack mrkdwn formatting.', required: true }),
    blocks: Property.Json({ displayName: 'Blocks', description: 'Block Kit blocks as JSON array', required: false }),
    thread_ts: Property.ShortText({ displayName: 'Thread Timestamp', description: 'Thread timestamp to reply in a thread', required: false }),
    unfurl_links: Property.Checkbox({ displayName: 'Unfurl Links', description: 'Enable unfurling of primarily text-based content', required: false, defaultValue: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, text, blocks, thread_ts, unfurl_links } = context.propsValue as any
    const params: Record<string, any> = { channel, text }
    if (blocks) params.blocks = blocks
    if (thread_ts) params.thread_ts = thread_ts
    if (unfurl_links === false) params.unfurl_links = false
    return slackRequest(token, 'chat.postMessage', params)
  },
})

const sendDirectMessageAction = createAction({
  name: 'send_direct_message',
  displayName: 'Send Direct Message',
  description: 'Send a direct message to a Slack user',
  requireAuth: true,
  props: {
    user: userDropdown,
    text: Property.LongText({ displayName: 'Message Text', description: 'Message text. Supports Slack mrkdwn formatting.', required: true }),
    blocks: Property.Json({ displayName: 'Blocks', description: 'Block Kit blocks as JSON array', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { user, text, blocks } = context.propsValue as any
    const openRes = await slackRequest(token, 'conversations.open', { users: user })
    const dmChannelId = openRes.channel.id
    const params: Record<string, any> = { channel: dmChannelId, text }
    if (blocks) params.blocks = blocks
    return slackRequest(token, 'chat.postMessage', params)
  },
})

const updateMessageAction = createAction({
  name: 'update_message',
  displayName: 'Update Message',
  description: 'Update an existing Slack message',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    timestamp: Property.ShortText({ displayName: 'Message Timestamp', description: 'Message timestamp (ts) to update', required: true }),
    text: Property.LongText({ displayName: 'Message Text', description: 'New message text', required: true }),
    blocks: Property.Json({ displayName: 'Blocks', description: 'Block Kit blocks as JSON array', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, timestamp, text, blocks } = context.propsValue as any
    const params: Record<string, any> = { channel, ts: timestamp, text }
    if (blocks) params.blocks = blocks
    return slackRequest(token, 'chat.update', params)
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete a Slack message',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    timestamp: Property.ShortText({ displayName: 'Message Timestamp', description: 'Message timestamp (ts) to delete', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, timestamp } = context.propsValue as any
    return slackRequest(token, 'chat.delete', { channel, ts: timestamp })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get a specific message from a Slack channel by its timestamp',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    timestamp: Property.ShortText({ displayName: 'Message Timestamp', description: 'Message timestamp', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, timestamp } = context.propsValue as any
    const data = await slackRequest(token, 'conversations.history', { channel, latest: timestamp, inclusive: true, limit: 1 })
    const messages = data.messages || []
    return messages[0] || null
  },
})

const getChannelHistoryAction = createAction({
  name: 'get_channel_history',
  displayName: 'Get Channel History',
  description: 'Get recent messages from a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    limit: Property.Number({ displayName: 'Limit', description: 'Number of messages to retrieve (max 100)', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, limit } = context.propsValue as any
    const data = await slackRequest(token, 'conversations.history', { channel, limit: Math.min(limit ?? 20, 100) })
    return data.messages || []
  },
})

const getThreadRepliesAction = createAction({
  name: 'get_thread_replies',
  displayName: 'Get Thread Replies',
  description: 'Get all replies in a Slack thread',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    thread_ts: Property.ShortText({ displayName: 'Thread Timestamp', description: 'Thread parent timestamp', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, thread_ts } = context.propsValue as any
    const data = await slackRequest(token, 'conversations.replies', { channel, ts: thread_ts })
    return data.messages || []
  },
})

const scheduleMessageAction = createAction({
  name: 'schedule_message',
  displayName: 'Schedule Message',
  description: 'Schedule a Slack message for future delivery',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    post_at: Property.Number({ displayName: 'Post At', description: 'Unix timestamp when Slack should send the message.', required: true }),
    blocks: Property.Json({ displayName: 'Blocks', description: 'Block Kit blocks as JSON array', required: false }),
    thread_ts: Property.ShortText({ displayName: 'Thread Timestamp', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, text, post_at, blocks, thread_ts } = context.propsValue as any
    const params: Record<string, any> = { channel, text, post_at }
    if (blocks) params.blocks = blocks
    if (thread_ts) params.thread_ts = thread_ts
    return slackRequest(token, 'chat.scheduleMessage', params)
  },
})

const listScheduledMessagesAction = createAction({
  name: 'list_scheduled_messages',
  displayName: 'List Scheduled Messages',
  description: 'List pending scheduled Slack messages',
  requireAuth: true,
  props: {
    channel: optionalChannelDropdown,
    latest: Property.ShortText({ displayName: 'Latest', description: 'Latest Unix timestamp to include.', required: false }),
    oldest: Property.ShortText({ displayName: 'Oldest', description: 'Oldest Unix timestamp to include.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, latest, oldest, cursor, limit } = context.propsValue as any
    return slackRequest(token, 'chat.scheduledMessages.list', { channel, latest, oldest, cursor, limit: limit ?? 100 })
  },
})

const deleteScheduledMessageAction = createAction({
  name: 'delete_scheduled_message',
  displayName: 'Delete Scheduled Message',
  description: 'Delete a pending scheduled Slack message',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    scheduled_message_id: Property.ShortText({ displayName: 'Scheduled Message ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, scheduled_message_id } = context.propsValue as any
    return slackRequest(token, 'chat.deleteScheduledMessage', { channel, scheduled_message_id })
  },
})

const getMessagePermalinkAction = createAction({
  name: 'get_message_permalink',
  displayName: 'Get Message Permalink',
  description: 'Get a permalink URL for a Slack message',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    timestamp: Property.ShortText({ displayName: 'Message Timestamp', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, timestamp } = context.propsValue as any
    return slackRequest(token, 'chat.getPermalink', { channel, message_ts: timestamp })
  },
})

const sendEphemeralMessageAction = createAction({
  name: 'send_ephemeral_message',
  displayName: 'Send Ephemeral Message',
  description: 'Send an ephemeral Slack message visible to one user in a channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    user: userDropdown,
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    blocks: Property.Json({ displayName: 'Blocks', description: 'Block Kit blocks as JSON array', required: false }),
    thread_ts: Property.ShortText({ displayName: 'Thread Timestamp', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, user, text, blocks, thread_ts } = context.propsValue as any
    const params: Record<string, any> = { channel, user, text }
    if (blocks) params.blocks = blocks
    if (thread_ts) params.thread_ts = thread_ts
    return slackRequest(token, 'chat.postEphemeral', params)
  },
})

// ============================================================================
// Actions — Search (1)
// ============================================================================

const searchMessagesAction = createAction({
  name: 'search_messages',
  displayName: 'Search Messages',
  description: 'Search for messages across Slack (requires user token)',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search query', required: true }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'score',
      options: { options: [
        { label: 'Relevance', value: 'score' },
        { label: 'Timestamp', value: 'timestamp' },
      ] },
    }),
    count: Property.Number({ displayName: 'Count', description: 'Number of results to return', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const token = getUserToken(context)
    const { query, sort, count } = context.propsValue as any
    const data = await slackRequest(token, 'search.messages', { query, sort: sort || 'score', count: count ?? 20 })
    return data.messages?.matches || []
  },
})

// ============================================================================
// Actions — Users (4)
// ============================================================================

const findUserByEmailAction = createAction({
  name: 'find_user_by_email',
  displayName: 'Find User by Email',
  description: 'Look up a Slack user by their email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Email address to look up', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { email } = context.propsValue as any
    const data = await slackRequest(token, 'users.lookupByEmail', { email })
    return data.user
  },
})

const findUserByHandleAction = createAction({
  name: 'find_user_by_handle',
  displayName: 'Find User by Handle',
  description: 'Look up a Slack user by their @handle (display name)',
  requireAuth: true,
  props: {
    handle: Property.ShortText({ displayName: 'Handle', description: 'Username/handle without @, e.g. john.smith', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { handle } = context.propsValue as any
    const members = await slackPaginatedFetch(token, 'users.list', {}, 'members', 1000)
    const user = members.find((u: any) => u.name === handle || u.profile?.display_name === handle)
    if (!user) throw new Error(`User with handle "${handle}" not found`)
    return user
  },
})

const findUserByIdAction = createAction({
  name: 'find_user_by_id',
  displayName: 'Find User by ID',
  description: 'Get information about a Slack user by their ID',
  requireAuth: true,
  props: {
    user_id: Property.ShortText({ displayName: 'User ID', description: 'Slack user ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { user_id } = context.propsValue as any
    const data = await slackRequest(token, 'users.info', { user: user_id })
    return data.user
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List all users in the Slack workspace',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of users to return', required: false, defaultValue: 100 }),
    include_bots: Property.Checkbox({ displayName: 'Include Bots', description: 'Include bot users in the results', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { limit, include_bots } = context.propsValue as any
    const members = await slackPaginatedFetch(token, 'users.list', {}, 'members', limit ?? 100)
    if (include_bots) return members.filter((u: any) => !u.deleted)
    return members.filter((u: any) => !u.is_bot && !u.deleted)
  },
})

// ============================================================================
// Actions — Reactions (1)
// ============================================================================

const addReactionAction = createAction({
  name: 'add_reaction',
  displayName: 'Add Reaction',
  description: 'Add an emoji reaction to a message',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    timestamp: Property.ShortText({ displayName: 'Message Timestamp', description: 'Message timestamp', required: true }),
    emoji_name: Property.ShortText({ displayName: 'Emoji Name', description: 'Emoji name without colons, e.g. thumbsup', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, timestamp, emoji_name } = context.propsValue as any
    return slackRequest(token, 'reactions.add', { channel, timestamp, name: emoji_name })
  },
})

// ============================================================================
// Actions — Files (2)
// ============================================================================

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a file to Slack',
  requireAuth: true,
  props: {
    channels: Property.ShortText({ displayName: 'Channels', description: 'Comma-separated channel IDs to share the file in', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'File content as text', required: false }),
    file_url: Property.ShortText({ displayName: 'File URL', description: 'URL to download file from', required: false }),
    filename: Property.ShortText({ displayName: 'Filename', description: 'Name for the file', required: true }),
    title: Property.ShortText({ displayName: 'Title', description: 'Title of the file', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channels, content, file_url, filename, title } = context.propsValue as any

    let fileContent = content
    if (file_url && !fileContent) {
      const res = await fetch(file_url)
      fileContent = await res.text()
    }

    if (!fileContent) throw new Error('Either content or file_url must be provided')

    const channelId = channels.split(',')[0].trim()
    const params: Record<string, any> = { channel_id: channelId, content: fileContent, filename }
    if (title) params.title = title
    return slackRequest(token, 'files.uploadV2', params)
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File Info',
  description: 'Get information about a Slack file by its ID',
  requireAuth: true,
  props: {
    file_id: Property.ShortText({ displayName: 'File ID', description: 'Slack file ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { file_id } = context.propsValue as any
    const data = await slackRequest(token, 'files.info', { file: file_id })
    return data.file
  },
})

// ============================================================================
// Actions — Channels (4)
// ============================================================================

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List all channels in the Slack workspace',
  requireAuth: true,
  props: {
    types: Property.StaticDropdown({
      displayName: 'Channel Types',
      required: false,
      defaultValue: 'public_channel,private_channel',
      options: { options: [
        { label: 'Public & Private', value: 'public_channel,private_channel' },
        { label: 'Public Only', value: 'public_channel' },
        { label: 'Private Only', value: 'private_channel' },
        { label: 'All (incl. DMs)', value: 'public_channel,private_channel,im,mpim' },
      ] },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of channels to return', required: false, defaultValue: 100 }),
    exclude_archived: Property.Checkbox({ displayName: 'Exclude Archived', description: 'Exclude archived channels', required: false, defaultValue: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { types, limit, exclude_archived } = context.propsValue as any
    return slackPaginatedFetch(token, 'conversations.list', {
      types: types || 'public_channel,private_channel',
      exclude_archived: exclude_archived !== false,
    }, 'channels', limit ?? 100)
  },
})

const createChannelAction = createAction({
  name: 'create_channel',
  displayName: 'Create Channel',
  description: 'Create a new Slack channel',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Channel Name', description: 'Channel name (lowercase, no spaces)', required: true }),
    is_private: Property.Checkbox({ displayName: 'Private', description: 'Create as a private channel', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, is_private } = context.propsValue as any
    return slackRequest(token, 'conversations.create', { name, is_private: is_private || false })
  },
})

const setChannelTopicAction = createAction({
  name: 'set_channel_topic',
  displayName: 'Set Channel Topic',
  description: 'Set the topic of a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    topic: Property.ShortText({ displayName: 'Topic', description: 'Channel topic text', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, topic } = context.propsValue as any
    return slackRequest(token, 'conversations.setTopic', { channel, topic })
  },
})

const inviteUserToChannelAction = createAction({
  name: 'invite_user_to_channel',
  displayName: 'Invite User to Channel',
  description: 'Invite a user to a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    user: userDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { channel, user } = context.propsValue as any
    return slackRequest(token, 'conversations.invite', { channel, users: user })
  },
})

// ============================================================================
// Actions — Canvases (5)
// ============================================================================

function canvasDocumentContent(markdown?: string): Record<string, string> | undefined {
  return markdown ? { type: 'markdown', markdown } : undefined
}

const createCanvasAction = createAction({
  name: 'create_canvas',
  displayName: 'Create Canvas',
  description: 'Create a standalone Slack canvas',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: false }),
    markdown: Property.LongText({ displayName: 'Markdown Content', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { title, markdown } = context.propsValue as any
    return slackRequest(token, 'canvases.create', {
      title,
      document_content: canvasDocumentContent(markdown),
    })
  },
})

const createChannelCanvasAction = createAction({
  name: 'create_channel_canvas',
  displayName: 'Create Channel Canvas',
  description: 'Create the channel canvas tab for a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    markdown: Property.LongText({ displayName: 'Markdown Content', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, title, markdown } = context.propsValue as any
    return slackRequest(token, 'conversations.canvases.create', {
      channel_id: channel,
      title,
      document_content: canvasDocumentContent(markdown),
    })
  },
})

const editCanvasAction = createAction({
  name: 'edit_canvas',
  displayName: 'Edit Canvas',
  description: 'Apply one Slack canvas edit operation',
  requireAuth: true,
  props: {
    canvas_id: Property.ShortText({ displayName: 'Canvas ID', required: true }),
    operation: Property.StaticDropdown({
      displayName: 'Operation',
      required: true,
      defaultValue: 'insert_at_end',
      options: { options: [
        { label: 'Insert At Start', value: 'insert_at_start' },
        { label: 'Insert At End', value: 'insert_at_end' },
        { label: 'Insert Before Section', value: 'insert_before' },
        { label: 'Insert After Section', value: 'insert_after' },
        { label: 'Replace Section', value: 'replace' },
        { label: 'Delete Section', value: 'delete' },
        { label: 'Rename Canvas', value: 'rename' },
      ] },
    }),
    section_id: Property.ShortText({ displayName: 'Section ID', required: false }),
    markdown: Property.LongText({ displayName: 'Markdown Content', required: false }),
    title: Property.ShortText({ displayName: 'New Title', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { canvas_id, operation, section_id, markdown, title } = context.propsValue as any
    const change: Record<string, any> = { operation }
    if (section_id) change.section_id = section_id
    if (operation === 'rename') change.title_content = { type: 'markdown', markdown: title || '' }
    else if (operation !== 'delete') change.document_content = canvasDocumentContent(markdown || '')
    return slackRequest(token, 'canvases.edit', { canvas_id, changes: [change] })
  },
})

const deleteCanvasAction = createAction({
  name: 'delete_canvas',
  displayName: 'Delete Canvas',
  description: 'Delete a Slack canvas',
  requireAuth: true,
  props: {
    canvas_id: Property.ShortText({ displayName: 'Canvas ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { canvas_id } = context.propsValue as any
    return slackRequest(token, 'canvases.delete', { canvas_id })
  },
})

const listCanvasesAction = createAction({
  name: 'list_canvases',
  displayName: 'List Canvases',
  description: 'List canvases visible through Slack files.list',
  requireAuth: true,
  props: {
    channel: optionalChannelDropdown,
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, count, page } = context.propsValue as any
    return slackRequest(token, 'files.list', { channel, types: 'canvas', count: count ?? 100, page: page ?? 1 })
  },
})

// ============================================================================
// Actions — Bookmarks (4)
// ============================================================================

const listBookmarksAction = createAction({
  name: 'list_bookmarks',
  displayName: 'List Bookmarks',
  description: 'List bookmarks for a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { channel } = context.propsValue as any
    return slackRequest(token, 'bookmarks.list', { channel_id: channel })
  },
})

const addBookmarkAction = createAction({
  name: 'add_bookmark',
  displayName: 'Add Bookmark',
  description: 'Add a link bookmark to a Slack channel',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    link: Property.ShortText({ displayName: 'Link URL', required: true }),
    emoji: Property.ShortText({ displayName: 'Emoji', required: false }),
    parent_id: Property.ShortText({ displayName: 'Parent Bookmark ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, title, link, emoji, parent_id } = context.propsValue as any
    return slackRequest(token, 'bookmarks.add', { channel_id: channel, title, type: 'link', link, emoji, parent_id })
  },
})

const editBookmarkAction = createAction({
  name: 'edit_bookmark',
  displayName: 'Edit Bookmark',
  description: 'Edit a Slack channel bookmark',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    bookmark_id: Property.ShortText({ displayName: 'Bookmark ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    link: Property.ShortText({ displayName: 'Link URL', required: false }),
    emoji: Property.ShortText({ displayName: 'Emoji', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, bookmark_id, title, link, emoji } = context.propsValue as any
    return slackRequest(token, 'bookmarks.edit', { channel_id: channel, bookmark_id, title, link, emoji })
  },
})

const removeBookmarkAction = createAction({
  name: 'remove_bookmark',
  displayName: 'Remove Bookmark',
  description: 'Remove a Slack channel bookmark',
  requireAuth: true,
  props: {
    channel: channelDropdown,
    bookmark_id: Property.ShortText({ displayName: 'Bookmark ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { channel, bookmark_id } = context.propsValue as any
    return slackRequest(token, 'bookmarks.remove', { channel_id: channel, bookmark_id })
  },
})

// ============================================================================
// Actions — User Profile (2)
// ============================================================================

const updateUserStatusAction = createAction({
  name: 'update_user_status',
  displayName: 'Update User Status',
  description: 'Update the status of the authenticated Slack user (requires user token)',
  requireAuth: true,
  props: {
    status_text: Property.ShortText({ displayName: 'Status Text', description: 'Status text', required: true }),
    status_emoji: Property.ShortText({ displayName: 'Status Emoji', description: 'Status emoji, e.g. :house_with_garden:', required: false }),
    expiration: Property.Number({ displayName: 'Expiration', description: 'Unix timestamp for status expiration, 0 for no expiration', required: false }),
  },
  async run(context) {
    const token = getUserToken(context)
    const { status_text, status_emoji, expiration } = context.propsValue as any
    return slackRequest(token, 'users.profile.set', {
      profile: {
        status_text,
        status_emoji: status_emoji || '',
        status_expiration: expiration || 0,
      },
    })
  },
})

const getUserProfileAction = createAction({
  name: 'get_user_profile',
  displayName: 'Get User Profile',
  description: 'Get the full profile of a Slack user',
  requireAuth: true,
  props: {
    user_id: Property.ShortText({ displayName: 'User ID', description: 'Slack user ID (leave empty for authenticated user)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { user_id } = context.propsValue as any
    const params: Record<string, any> = {}
    if (user_id) params.user = user_id
    const data = await slackRequest(token, 'users.profile.get', params)
    return data.profile
  },
})

// ============================================================================
// Actions — Usergroups (1)
// ============================================================================

const listUsergroupsAction = createAction({
  name: 'list_usergroups',
  displayName: 'List User Groups',
  description: 'List all user groups (handles) in the Slack workspace',
  requireAuth: true,
  props: {
    include_users: Property.Checkbox({ displayName: 'Include Users', description: 'Include the list of users for each group', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { include_users } = context.propsValue as any
    const data = await slackRequest(token, 'usergroups.list', { include_users: include_users || false })
    return data.usergroups || []
  },
})

const createUsergroupAction = createAction({
  name: 'create_usergroup',
  displayName: 'Create User Group',
  description: 'Create a Slack user group handle',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    handle: Property.ShortText({ displayName: 'Handle', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    channels: Property.ShortText({ displayName: 'Default Channels', description: 'Comma-separated channel IDs.', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, handle, description, channels } = context.propsValue as any
    return slackRequest(token, 'usergroups.create', { name, handle, description, channels })
  },
})

const updateUsergroupAction = createAction({
  name: 'update_usergroup',
  displayName: 'Update User Group',
  description: 'Update a Slack user group handle',
  requireAuth: true,
  props: {
    usergroup: Property.ShortText({ displayName: 'User Group ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    handle: Property.ShortText({ displayName: 'Handle', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    channels: Property.ShortText({ displayName: 'Default Channels', description: 'Comma-separated channel IDs.', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { usergroup, name, handle, description, channels } = context.propsValue as any
    return slackRequest(token, 'usergroups.update', { usergroup, name, handle, description, channels })
  },
})

const updateUsergroupUsersAction = createAction({
  name: 'update_usergroup_users',
  displayName: 'Update User Group Users',
  description: 'Replace the users assigned to a Slack user group',
  requireAuth: true,
  props: {
    usergroup: Property.ShortText({ displayName: 'User Group ID', required: true }),
    users: Property.ShortText({ displayName: 'Users', description: 'Comma-separated user IDs.', required: true }),
    include_count: Property.Checkbox({ displayName: 'Include Count', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { usergroup, users, include_count } = context.propsValue as any
    return slackRequest(token, 'usergroups.users.update', { usergroup, users, include_count: include_count || false })
  },
})

const enableUsergroupAction = createAction({
  name: 'enable_usergroup',
  displayName: 'Enable User Group',
  description: 'Enable a disabled Slack user group',
  requireAuth: true,
  props: {
    usergroup: Property.ShortText({ displayName: 'User Group ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { usergroup } = context.propsValue as any
    return slackRequest(token, 'usergroups.enable', { usergroup })
  },
})

const disableUsergroupAction = createAction({
  name: 'disable_usergroup',
  displayName: 'Disable User Group',
  description: 'Disable a Slack user group',
  requireAuth: true,
  props: {
    usergroup: Property.ShortText({ displayName: 'User Group ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { usergroup } = context.propsValue as any
    return slackRequest(token, 'usergroups.disable', { usergroup })
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Slack API',
  requireAuth: true,
  props: {
    method_name: Property.ShortText({ displayName: 'Method Name', description: 'Slack API method name, e.g. conversations.list, chat.postMessage', required: true }),
    params: Property.Json({ displayName: 'Parameters', description: 'JSON parameters for the method', required: false }),
    use_user_token: Property.Checkbox({ displayName: 'Use User Token', description: 'Use the user token instead of the bot token', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method_name, params, use_user_token } = context.propsValue as any
    const token = use_user_token ? getUserToken(context) : getToken(context)
    return slackRequest(token, method_name, params || {})
  },
})

// ============================================================================
// Triggers (7 — polling)
// ============================================================================

const newMessageTrigger = createTrigger({
  name: 'new_message',
  displayName: 'New Message in Channel',
  description: 'Triggers when a new message is posted in a specific channel',
  type: TriggerStrategy.POLLING,
  props: {
    channel: channelDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { channel } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(Math.floor(new Date(lastPoll).getTime() / 1000))

    const data = await slackRequest(token, 'conversations.history', { channel, oldest: lastPollUnix, limit: 50 })
    await context.store.put('lastPoll', new Date().toISOString())

    const messages = data.messages || []
    return messages.filter((m: any) => !m.subtype || m.subtype === 'bot_message')
  },
})

const newDirectMessageTrigger = createTrigger({
  name: 'new_direct_message',
  displayName: 'New Direct Message',
  description: 'Triggers when a new direct message is received',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(Math.floor(new Date(lastPoll).getTime() / 1000))

    // Get all open DM conversations
    const channels = await slackPaginatedFetch(token, 'conversations.list', { types: 'im', exclude_archived: true }, 'channels', 100)
    const allMessages: any[] = []

    for (const ch of channels) {
      try {
        const data = await slackRequest(token, 'conversations.history', { channel: ch.id, oldest: lastPollUnix, limit: 10 })
        const msgs = (data.messages || []).map((m: any) => ({ ...m, channel: ch.id }))
        allMessages.push(...msgs)
      } catch {
        // Skip channels we can't read
      }
    }

    await context.store.put('lastPoll', new Date().toISOString())
    return allMessages.filter((m: any) => !m.subtype)
  },
})

const newMentionTrigger = createTrigger({
  name: 'new_mention',
  displayName: 'New Mention',
  description: 'Triggers when the bot is mentioned in a channel',
  type: TriggerStrategy.POLLING,
  props: {
    channel: optionalChannelDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    // Get bot user ID for mention detection
    const token = getToken(context)
    const data = await slackRequest(token, 'auth.test', {})
    await context.store.put('botUserId', data.user_id)
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
    await context.store.delete('botUserId')
  },
  async run(context) {
    const token = getToken(context)
    const { channel } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(Math.floor(new Date(lastPoll).getTime() / 1000))
    const botUserId = (await context.store.get('botUserId')) as string

    let channels: string[]
    if (channel) {
      channels = [channel]
    } else {
      const chList = await slackPaginatedFetch(token, 'conversations.list', { types: 'public_channel,private_channel', exclude_archived: true }, 'channels', 100)
      channels = chList.map((c: any) => c.id)
    }

    const mentions: any[] = []
    for (const chId of channels.slice(0, 20)) {
      try {
        const data = await slackRequest(token, 'conversations.history', { channel: chId, oldest: lastPollUnix, limit: 20 })
        const msgs = (data.messages || [])
          .filter((m: any) => m.text && botUserId && m.text.includes(`<@${botUserId}>`))
          .map((m: any) => ({ ...m, channel: chId }))
        mentions.push(...msgs)
      } catch {
        // Skip channels we can't read
      }
    }

    await context.store.put('lastPoll', new Date().toISOString())
    return mentions
  },
})

const newReactionTrigger = createTrigger({
  name: 'new_reaction',
  displayName: 'New Reaction',
  description: 'Triggers when a new reaction is added to a message in a channel',
  type: TriggerStrategy.POLLING,
  props: {
    channel: channelDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { channel } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(Math.floor(new Date(lastPoll).getTime() / 1000))

    const data = await slackRequest(token, 'conversations.history', { channel, oldest: lastPollUnix, limit: 50 })
    await context.store.put('lastPoll', new Date().toISOString())

    const messages = data.messages || []
    return messages.filter((m: any) => m.reactions && m.reactions.length > 0)
  },
})

const newChannelTrigger = createTrigger({
  name: 'new_channel',
  displayName: 'New Channel',
  description: 'Triggers when a new channel is created',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = Math.floor(new Date(lastPoll).getTime() / 1000)

    const data = await slackRequest(token, 'conversations.list', { types: 'public_channel,private_channel', limit: 50 })
    await context.store.put('lastPoll', new Date().toISOString())

    const channels = data.channels || []
    return channels.filter((c: any) => c.created > lastPollUnix)
  },
})

const newUserTrigger = createTrigger({
  name: 'new_user',
  displayName: 'New User',
  description: 'Triggers when a new user joins the Slack workspace',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const token = getToken(context)
    const members = await slackPaginatedFetch(token, 'users.list', {}, 'members', 1000)
    const userIds = members.filter((u: any) => !u.is_bot && !u.deleted).map((u: any) => u.id)
    await context.store.put('knownUserIds', JSON.stringify(userIds))
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('knownUserIds')
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const knownIdsStr = (await context.store.get('knownUserIds')) as string || '[]'
    const knownIds = new Set(JSON.parse(knownIdsStr) as string[])

    const members = await slackPaginatedFetch(token, 'users.list', {}, 'members', 1000)
    const activeUsers = members.filter((u: any) => !u.is_bot && !u.deleted)

    const newUsers = activeUsers.filter((u: any) => !knownIds.has(u.id))

    const allIds = activeUsers.map((u: any) => u.id)
    await context.store.put('knownUserIds', JSON.stringify(allIds))
    await context.store.put('lastPoll', new Date().toISOString())

    return newUsers
  },
})

const newFileSharedTrigger = createTrigger({
  name: 'new_file_shared',
  displayName: 'New File Shared',
  description: 'Triggers when a new file is shared in Slack',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(Math.floor(new Date(lastPoll).getTime() / 1000))

    const data = await slackRequest(token, 'files.list', { ts_from: lastPollUnix, count: 20 })
    await context.store.put('lastPoll', new Date().toISOString())

    return data.files || []
  },
})

// ============================================================================
// APP_WEBHOOK Triggers (instant, push-based via Slack Events API)
// ============================================================================

const instantNewMessageTrigger = createTrigger({
  name: 'instant_new_message',
  displayName: 'New Message (Instant)',
  description: 'Triggers instantly when a new message is posted in any channel (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'message',
    channel: 'C1234567890',
    user: 'U1234567890',
    text: 'Hello world',
    ts: '1234567890.123456',
    team: 'T1234567890',
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['message.channels', 'message.groups', 'message.im', 'message.mpim'], identifierValue: teamId })
  },
  async onDisable() {
    // Routes are cleaned up when trigger source is deleted
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

const instantNewReactionTrigger = createTrigger({
  name: 'instant_new_reaction',
  displayName: 'New Reaction (Instant)',
  description: 'Triggers instantly when a reaction is added to a message (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'reaction_added',
    user: 'U1234567890',
    reaction: 'thumbsup',
    item: { type: 'message', channel: 'C1234567890', ts: '1234567890.123456' },
    event_ts: '1234567890.123456',
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['reaction_added'], identifierValue: teamId })
  },
  async onDisable() {},
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

const instantNewChannelTrigger = createTrigger({
  name: 'instant_new_channel',
  displayName: 'New Channel (Instant)',
  description: 'Triggers instantly when a new channel is created (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'channel_created',
    channel: { id: 'C1234567890', name: 'new-channel', created: 1234567890, creator: 'U1234567890' },
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['channel_created'], identifierValue: teamId })
  },
  async onDisable() {},
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

const instantNewUserTrigger = createTrigger({
  name: 'instant_new_user',
  displayName: 'New User (Instant)',
  description: 'Triggers instantly when a new user joins the workspace (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'team_join',
    user: { id: 'U1234567890', name: 'new_user', real_name: 'New User' },
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['team_join'], identifierValue: teamId })
  },
  async onDisable() {},
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

const instantNewMentionTrigger = createTrigger({
  name: 'instant_new_mention',
  displayName: 'New App Mention (Instant)',
  description: 'Triggers instantly when the bot is mentioned in a channel (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'app_mention',
    user: 'U1234567890',
    text: '<@U0LAN0Z89> hello',
    channel: 'C1234567890',
    ts: '1234567890.123456',
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['app_mention'], identifierValue: teamId })
  },
  async onDisable() {},
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

const instantFileSharedTrigger = createTrigger({
  name: 'instant_file_shared',
  displayName: 'File Shared (Instant)',
  description: 'Triggers instantly when a file is shared in Slack (via Slack Events API)',
  type: TriggerStrategy.APP_WEBHOOK,
  props: {},
  sampleData: {
    type: 'file_shared',
    file_id: 'F1234567890',
    user_id: 'U1234567890',
    channel_id: 'C1234567890',
    event_ts: '1234567890.123456',
  },
  async onEnable(context) {
    const teamId = (context.auth as any)?.data?.team_id ?? (context.auth as any)?.data?.team?.id
    if (!teamId) throw new Error('Could not extract team_id from Slack OAuth token')
    await context.app.createListeners({ events: ['file_shared'], identifierValue: teamId })
  },
  async onDisable() {},
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const event = body.event as Record<string, unknown> | undefined
    if (!event) return []
    return [event]
  },
})

// ============================================================================
// Events — App-level webhook verification and parsing (Slack Events API)
// ============================================================================

async function hmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('')
}

const slackEvents = {
  async verify({ webhookSecret, payload }: { webhookSecret: string; payload: any; appWebhookUrl: string }): Promise<boolean> {
    const timestamp = payload.headers?.['x-slack-request-timestamp']
    const signature = payload.headers?.['x-slack-signature']
    if (!timestamp || !signature) return false

    // Replay attack prevention: reject timestamps older than 5 minutes
    const now = Math.floor(Date.now() / 1000)
    if (Math.abs(now - Number(timestamp)) > 300) return false

    const rawBody = payload.rawBody ?? (typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body))
    const baseString = `v0:${timestamp}:${rawBody}`
    const expectedHex = await hmacSha256(webhookSecret, baseString)
    const expected = `v0=${expectedHex}`

    // Timing-safe comparison
    if (expected.length !== signature.length) return false
    const a = new TextEncoder().encode(expected)
    const b = new TextEncoder().encode(signature)
    let diff = 0
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
    return diff === 0
  },

  parseAndReply({ payload }: { payload: any; server: { publicUrl: string } }): any {
    const body = payload.body as Record<string, unknown> | undefined
    if (!body) return {}

    // Handle url_verification challenge (Slack sends this when configuring event subscriptions)
    if (body.type === 'url_verification') {
      return {
        reply: {
          body: { challenge: body.challenge },
          headers: {},
        },
      }
    }

    // Handle event_callback (the actual events)
    if (body.type === 'event_callback') {
      const event = body.event as Record<string, unknown> | undefined
      const teamId = (body.team_id as string) || ''
      let eventType = (event?.type as string) || ''
      if (eventType === 'message') {
        const channelType = event?.channel_type as string | undefined
        eventType = channelType === 'im'
          ? 'message.im'
          : channelType === 'mpim'
            ? 'message.mpim'
            : channelType === 'group'
              ? 'message.groups'
              : 'message.channels'
      }

      return {
        event: eventType,
        identifierValue: teamId,
      }
    }

    // Handle interactive payloads (block_actions, etc.) — form-urlencoded with `payload` field
    if (body.payload && typeof body.payload === 'string') {
      try {
        const interactive = JSON.parse(body.payload as string)
        return {
          reply: {
            body: {},
            headers: {},
          },
        }
      } catch {
        // Not valid JSON, ignore
      }
    }

    return {}
  },
}

// ============================================================================
// Piece Export
// ============================================================================

export const slack = createPiece({
  displayName: 'Slack',
  description: 'Send messages, manage channels, and collaborate with your team on Slack',
  logoUrl: 'https://weavz.io/integrations/slack.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: slackAuth,
  events: slackEvents as any, // verify() is async (Web Crypto) — our integration-loader handles Promise<boolean>
  actions: [
    sendChannelMessageAction,
    sendDirectMessageAction,
    updateMessageAction,
    deleteMessageAction,
    getMessageAction,
    getChannelHistoryAction,
    getThreadRepliesAction,
    scheduleMessageAction,
    listScheduledMessagesAction,
    deleteScheduledMessageAction,
    getMessagePermalinkAction,
    sendEphemeralMessageAction,
    searchMessagesAction,
    findUserByEmailAction,
    findUserByHandleAction,
    findUserByIdAction,
    listUsersAction,
    addReactionAction,
    uploadFileAction,
    getFileAction,
    listChannelsAction,
    createChannelAction,
    setChannelTopicAction,
    inviteUserToChannelAction,
    createCanvasAction,
    createChannelCanvasAction,
    editCanvasAction,
    deleteCanvasAction,
    listCanvasesAction,
    listBookmarksAction,
    addBookmarkAction,
    editBookmarkAction,
    removeBookmarkAction,
    updateUserStatusAction,
    getUserProfileAction,
    listUsergroupsAction,
    createUsergroupAction,
    updateUsergroupAction,
    updateUsergroupUsersAction,
    enableUsergroupAction,
    disableUsergroupAction,
    customApiCallAction,
  ],
  triggers: [
    newMessageTrigger,
    newDirectMessageTrigger,
    newMentionTrigger,
    newReactionTrigger,
    newChannelTrigger,
    newUserTrigger,
    newFileSharedTrigger,
    // Instant (APP_WEBHOOK) triggers — Slack Events API
    instantNewMessageTrigger,
    instantNewReactionTrigger,
    instantNewChannelTrigger,
    instantNewUserTrigger,
    instantNewMentionTrigger,
    instantFileSharedTrigger,
  ],
})
