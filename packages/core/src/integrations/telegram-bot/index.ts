import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type TelegramAuth = string | { secret_text?: string; token?: string; access_token?: string }

function getBotToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as Exclude<TelegramAuth, string> | undefined
  const token = value?.secret_text || value?.token || value?.access_token
  if (!token) throw new Error('Telegram bot token is required')
  return token
}

function apiUrl(token: string, methodName: string): string {
  return `https://api.telegram.org/bot${token}/${methodName}`
}

function normalizeObject(value: unknown): Record<string, unknown> | undefined {
  if (!value) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    return JSON.parse(trimmed) as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error('Expected a JSON object')
}

function appendQuery(url: string, query?: Record<string, unknown>): string {
  if (!query) return url
  const parsed = new URL(url)
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null || raw === '') continue
    if (Array.isArray(raw)) {
      for (const item of raw) parsed.searchParams.append(key, String(item))
    } else {
      parsed.searchParams.set(key, String(raw))
    }
  }
  return parsed.toString()
}

async function telegramRequest(
  token: string,
  methodName: string,
  options: { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown> } = {}
): Promise<any> {
  const method = options.method || 'POST'
  const response = await fetch(appendQuery(apiUrl(token, methodName), options.query), {
    method,
    headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok || data.ok === false) {
    throw new Error(`Telegram API error (${response.status}): ${data.description || response.statusText}`)
  }
  return data.result ?? data
}

const telegramBotAuth = PieceAuth.SecretText({
  displayName: 'Bot Token',
  description: 'Telegram bot token from BotFather.',
  required: true,
})

const parseModeDropdown = Property.StaticDropdown({
  displayName: 'Parse Mode',
  required: false,
  defaultValue: '',
  options: {
    options: [
      { label: 'None', value: '' },
      { label: 'HTML', value: 'HTML' },
      { label: 'MarkdownV2', value: 'MarkdownV2' },
      { label: 'Markdown', value: 'Markdown' },
    ],
  },
})

const mediaTypeDropdown = Property.StaticDropdown({
  displayName: 'Media Type',
  required: true,
  defaultValue: 'photo',
  options: {
    options: [
      { label: 'Photo', value: 'photo' },
      { label: 'Video', value: 'video' },
      { label: 'Audio', value: 'audio' },
      { label: 'Document', value: 'document' },
      { label: 'Animation', value: 'animation' },
      { label: 'Voice', value: 'voice' },
      { label: 'Sticker', value: 'sticker' },
    ],
  },
})

const sendTextMessageAction = createAction({
  name: 'send_text_message',
  displayName: 'Send Text Message',
  description: 'Send a Telegram text message.',
  requireAuth: true,
  props: {
    chat_id: Property.ShortText({ displayName: 'Chat ID', required: true }),
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    message_thread_id: Property.Number({ displayName: 'Message Thread ID', required: false }),
    parse_mode: parseModeDropdown,
    disable_web_page_preview: Property.Checkbox({ displayName: 'Disable Web Preview', required: false, defaultValue: false }),
    reply_markup: Property.Json({ displayName: 'Reply Markup', description: 'Optional Telegram reply_markup JSON.', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { chat_id, text, message_thread_id, parse_mode, disable_web_page_preview, reply_markup } = context.propsValue as any
    const body: Record<string, unknown> = {
      chat_id,
      text,
      disable_web_page_preview: !!disable_web_page_preview,
    }
    if (message_thread_id) body.message_thread_id = Number(message_thread_id)
    if (parse_mode) body.parse_mode = parse_mode
    const markup = normalizeObject(reply_markup)
    if (markup) body.reply_markup = markup
    return telegramRequest(token, 'sendMessage', { body })
  },
})

const sendMediaAction = createAction({
  name: 'send_media',
  displayName: 'Send Media',
  description: 'Send media by URL or Telegram file ID.',
  requireAuth: true,
  props: {
    chat_id: Property.ShortText({ displayName: 'Chat ID', required: true }),
    media_type: mediaTypeDropdown,
    media: Property.ShortText({ displayName: 'Media URL Or File ID', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    message_thread_id: Property.Number({ displayName: 'Message Thread ID', required: false }),
    parse_mode: parseModeDropdown,
    reply_markup: Property.Json({ displayName: 'Reply Markup', description: 'Optional Telegram reply_markup JSON.', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { chat_id, media_type, media, caption, message_thread_id, parse_mode, reply_markup } = context.propsValue as any
    const methodByType: Record<string, string> = {
      photo: 'sendPhoto',
      video: 'sendVideo',
      audio: 'sendAudio',
      document: 'sendDocument',
      animation: 'sendAnimation',
      voice: 'sendVoice',
      sticker: 'sendSticker',
    }
    const methodName = methodByType[String(media_type)]
    if (!methodName) throw new Error(`Unsupported media type: ${media_type}`)

    const body: Record<string, unknown> = { chat_id, [String(media_type)]: media }
    if (caption && media_type !== 'sticker') body.caption = caption
    if (message_thread_id) body.message_thread_id = Number(message_thread_id)
    if (parse_mode && media_type !== 'sticker') body.parse_mode = parse_mode
    const markup = normalizeObject(reply_markup)
    if (markup) body.reply_markup = markup
    return telegramRequest(token, methodName, { body })
  },
})

const getChatMemberAction = createAction({
  name: 'get_chat_member',
  displayName: 'Get Chat Member',
  description: 'Get Telegram chat member information.',
  requireAuth: true,
  props: {
    chat_id: Property.ShortText({ displayName: 'Chat ID', required: true }),
    user_id: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { chat_id, user_id } = context.propsValue as any
    return telegramRequest(token, 'getChatMember', { body: { chat_id, user_id } })
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Get Telegram file metadata and a downloadable file URL.',
  requireAuth: true,
  props: {
    file_id: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { file_id } = context.propsValue as any
    const fileInfo = await telegramRequest(token, 'getFile', { body: { file_id } })
    return {
      file_info: fileInfo,
      file_url: fileInfo.file_path ? `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}` : null,
    }
  },
})

const createInviteLinkAction = createAction({
  name: 'create_invite_link',
  displayName: 'Create Invite Link',
  description: 'Create a Telegram chat invite link.',
  requireAuth: true,
  props: {
    chat_id: Property.ShortText({ displayName: 'Chat ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    expire_date: Property.ShortText({ displayName: 'Expire Date', description: 'Unix timestamp in seconds.', required: false }),
    member_limit: Property.Number({ displayName: 'Member Limit', required: false }),
    creates_join_request: Property.Checkbox({ displayName: 'Creates Join Request', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { chat_id, name, expire_date, member_limit, creates_join_request } = context.propsValue as any
    const body: Record<string, unknown> = { chat_id }
    if (name) body.name = name
    if (expire_date) body.expire_date = Number(expire_date)
    if (member_limit) body.member_limit = Number(member_limit)
    if (creates_join_request !== undefined) body.creates_join_request = !!creates_join_request
    return telegramRequest(token, 'createChatInviteLink', { body })
  },
})

const getBotInfoAction = createAction({
  name: 'get_bot_info',
  displayName: 'Get Bot Info',
  description: 'Get basic information about the connected Telegram bot.',
  requireAuth: true,
  props: {},
  async run(context) {
    return telegramRequest(getBotToken(context.auth), 'getMe')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any Telegram Bot API method with the connected bot token.',
  requireAuth: true,
  props: {
    method_name: Property.ShortText({ displayName: 'Method Name', description: 'Example: sendMessage', required: true }),
    http_method: Property.StaticDropdown({
      displayName: 'HTTP Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
      ] },
    }),
    query_params: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { method_name, http_method, query_params, body } = context.propsValue as any
    return telegramRequest(token, method_name, {
      method: http_method,
      query: normalizeObject(query_params),
      body: body === undefined || http_method === 'GET' ? undefined : normalizeObject(body),
    })
  },
})

const newMessageTrigger = createTrigger({
  name: 'new_message',
  displayName: 'New Message',
  description: 'Triggers when Telegram sends a message update to this bot webhook.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {
    update_id: 351114420,
    message: {
      message_id: 21,
      chat: { id: 55169542059, type: 'private', username: 'weavz_user' },
      from: { id: 55169542059, is_bot: false, username: 'weavz_user' },
      text: 'Hello world',
    },
  },
  async onEnable(context) {
    const token = getBotToken(context.auth)
    await telegramRequest(token, 'setWebhook', {
      body: {
        url: context.webhookUrl,
        allowed_updates: ['message'],
      },
    })
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    const token = getBotToken(context.auth)
    const current = await telegramRequest(token, 'getWebhookInfo')
    const storedUrl = await context.store.get('webhookUrl')
    if (!current.url || current.url === context.webhookUrl || current.url === storedUrl) {
      await telegramRequest(token, 'deleteWebhook', { body: { drop_pending_updates: false } })
    }
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const payload = (context as any).payload?.body ?? (context as any).payload
    if (!payload?.message) return []
    return [payload]
  },
  async test(context) {
    const token = getBotToken(context.auth)
    return telegramRequest(token, 'getUpdates', { method: 'GET', query: { offset: -5, limit: 5, allowed_updates: JSON.stringify(['message']) } })
  },
})

export const telegramBot = createPiece({
  displayName: 'Telegram Bot',
  description: 'Send Telegram bot messages and receive message webhooks.',
  logoUrl: 'https://weavz.io/integrations/telegram-bot.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: telegramBotAuth,
  actions: [
    sendTextMessageAction,
    sendMediaAction,
    getChatMemberAction,
    getFileAction,
    createInviteLinkAction,
    getBotInfoAction,
    customApiCallAction,
  ],
  triggers: [newMessageTrigger],
})
