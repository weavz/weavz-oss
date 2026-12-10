import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE = 'https://zernio.com/api'
const DEFAULT_SEEN_LIMIT = 2000

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return undefined
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim()).filter(Boolean)
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function bearerToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const value = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Zernio API key is required.')
}

function normalizePath(path: string): string {
  const text = path.trim()
  if (!text) throw new Error('Zernio API path is required.')
  if (/^https?:\/\//i.test(text) && !text.startsWith(`${API_BASE}/`)) {
    throw new Error(`Zernio API path must be relative to ${API_BASE}.`)
  }
  const withoutBase = text.startsWith(API_BASE) ? text.slice(API_BASE.length) : text
  const withoutDuplicateApi = withoutBase.startsWith('/api/v1/') ? withoutBase.slice('/api'.length) : withoutBase
  const normalized = withoutDuplicateApi.startsWith('/') ? withoutDuplicateApi : `/${withoutDuplicateApi}`
  if (!normalized.startsWith('/v1/') || normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Zernio API path must be a relative /v1/ path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isRecord(payload)) {
    const detail = payload.error ?? payload.message ?? payload.body ?? payload.details
    if (typeof detail === 'string') return detail
    if (detail !== undefined) return JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function zernioRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearerToken(auth)}`,
    Accept: 'application/json',
    ...options.headers,
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(requestUrl(path, options.query), init)
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Zernio API error (${response.status}): ${errorText(payload)}`)
  return payload as T
}

async function uploadToUrl(uploadUrl: unknown, file: unknown, contentType?: unknown, filename?: unknown): Promise<JsonRecord> {
  const url = requiredString(uploadUrl, 'Upload URL')
  if (!/^https:\/\//i.test(url)) throw new Error('Upload URL must be HTTPS.')
  const resolved = await resolveFileInput(file, {
    defaultFilename: typeof filename === 'string' && filename.trim() ? filename.trim() : 'zernio-upload',
    defaultMimeType: typeof contentType === 'string' && contentType.trim() ? contentType.trim() : 'application/octet-stream',
  })
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': typeof contentType === 'string' && contentType.trim() ? contentType.trim() : resolved.mimeType || 'application/octet-stream' },
    body: resolved.bytes,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Zernio presigned upload error (${response.status}): ${text || response.statusText}`)
  return { success: true, status: response.status, filename: resolved.filename, contentType: resolved.mimeType, size: resolved.bytes.byteLength }
}

function confirm(value: unknown, label: string): void {
  if (value !== true) throw new Error(`Set ${label} to true before running this action.`)
}

function queryFromProps(props: JsonRecord, keys: string[]): JsonRecord {
  const output: JsonRecord = {}
  for (const key of keys) output[key] = props[key]
  return cleanObject(output)
}

function webhookPayload(context: { payload?: unknown }): JsonRecord {
  const payload = context.payload
  if (isRecord(payload)) return payload
  if (typeof payload === 'string') {
    const parsed = parseJson(payload, 'Webhook payload')
    if (isRecord(parsed)) return parsed
  }
  return { payload }
}

function eventName(payload: JsonRecord): string {
  return String(payload.event ?? payload.type ?? payload.eventType ?? '')
}

function extractItems(payload: unknown, keys: string[] = []): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of [...keys, 'posts', 'accounts', 'profiles', 'conversations', 'comments', 'logs', 'webhooks', 'data', 'items', 'results']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isRecord)
  }
  return [payload]
}

function itemId(item: JsonRecord): string {
  const value = item._id ?? item.id ?? item.postId ?? item.accountId ?? item.conversationId ?? item.commentId ?? item.eventId ?? item.url ?? item.createdAt
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return JSON.stringify(item)
}

function itemSignature(item: JsonRecord): string {
  return JSON.stringify(item)
}

function readStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function readStringMap(value: unknown): Record<string, string> {
  if (!hasValue(value)) return {}
  if (isRecord(value)) {
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) out[key] = String(item)
    return out
  }
  try {
    const parsed = JSON.parse(String(value))
    if (!isRecord(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) out[key] = String(item)
    return out
  } catch {
    return {}
  }
}

const queryJsonProp = Property.Json({ displayName: 'Additional Query Params', required: false })
const bodyJsonProp = Property.Json({ displayName: 'Body JSON', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', required: false })
const metadataProp = Property.Json({ displayName: 'Metadata JSON', required: false })
const pageProp = Property.Number({ displayName: 'Page', required: false })
const limitProp = Property.Number({ displayName: 'Limit', required: false })
const profileIdProp = Property.ShortText({ displayName: 'Profile ID', required: true })
const optionalProfileIdProp = Property.ShortText({ displayName: 'Profile ID', required: false })
const accountIdProp = Property.ShortText({ displayName: 'Account ID', required: true })
const optionalAccountIdProp = Property.ShortText({ displayName: 'Account ID', required: false })
const postIdProp = Property.ShortText({ displayName: 'Post ID', required: true })
const platformProp = Property.StaticDropdown({
  displayName: 'Platform',
  required: false,
  options: {
    options: [
      'twitter', 'instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'pinterest', 'reddit',
      'bluesky', 'threads', 'googlebusiness', 'telegram', 'snapchat', 'discord', 'whatsapp',
      'metaads', 'googleads', 'tiktokads', 'linkedinads', 'pinterestads', 'xads',
    ].map(value => ({ label: value, value })),
  },
})

function apiAction(config: {
  name: string
  displayName: string
  description: string
  method?: HttpMethod | ((props: JsonRecord) => HttpMethod)
  path: string | ((props: JsonRecord) => string)
  props?: PropertyMap
  query?: (props: JsonRecord) => JsonRecord
  body?: (props: JsonRecord) => unknown
  headers?: (props: JsonRecord) => Record<string, string>
  beforeRun?: (props: JsonRecord) => void
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonRecord
      config.beforeRun?.(props)
      const method = typeof config.method === 'function' ? config.method(props) : config.method ?? 'GET'
      return zernioRequest(context.auth, typeof config.path === 'function' ? config.path(props) : config.path, {
        method,
        query: config.query?.(props),
        body: config.body?.(props),
        headers: config.headers?.(props),
      })
    },
  })
}

const listProfiles = apiAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List Zernio profiles/brands available to the API key.',
  path: '/v1/profiles',
  props: { page: pageProp, limit: limitProp, query: queryJsonProp },
  query: props => cleanObject({ ...queryFromProps(props, ['page', 'limit']), ...jsonObject(props.query, 'Additional Query Params') }),
})

const createProfile = apiAction({
  name: 'create_profile',
  displayName: 'Create Profile',
  description: 'Create a Zernio profile/brand container.',
  method: 'POST',
  path: '/v1/profiles',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: additionalFieldsProp,
  },
  body: props => cleanObject({ name: props.name, description: props.description, ...jsonObject(props.additionalFields, 'Additional Fields') }),
})

const getProfile = apiAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Fetch one Zernio profile.',
  path: props => `/v1/profiles/${encodeSegment(props.profileId, 'Profile ID')}`,
  props: { profileId: profileIdProp },
})

const updateProfile = apiAction({
  name: 'update_profile',
  displayName: 'Update Profile',
  description: 'Update a Zernio profile name or description.',
  method: 'PUT',
  path: props => `/v1/profiles/${encodeSegment(props.profileId, 'Profile ID')}`,
  props: {
    profileId: profileIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: additionalFieldsProp,
  },
  body: props => cleanObject({ name: props.name, description: props.description, ...jsonObject(props.additionalFields, 'Additional Fields') }),
})

const deleteProfile = apiAction({
  name: 'delete_profile',
  displayName: 'Delete Profile',
  description: 'Delete a Zernio profile.',
  method: 'DELETE',
  path: props => `/v1/profiles/${encodeSegment(props.profileId, 'Profile ID')}`,
  props: { profileId: profileIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'),
})

const listAccounts = apiAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List connected social accounts, optionally filtered by profile, platform, status, and page.',
  path: '/v1/accounts',
  props: {
    profileId: optionalProfileIdProp,
    platform: platformProp,
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: ['connected', 'disconnected'].map(value => ({ label: value, value })) } }),
    includeOverLimit: Property.Checkbox({ displayName: 'Include Over Limit', required: false, defaultValue: false }),
    page: pageProp,
    limit: limitProp,
  },
  query: props => queryFromProps(props, ['profileId', 'platform', 'status', 'includeOverLimit', 'page', 'limit']),
})

const getAccount = apiAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Fetch one connected social account.',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}`,
  props: { accountId: accountIdProp },
})

const updateAccount = apiAction({
  name: 'update_account',
  displayName: 'Update Account',
  description: 'Update a connected account display name, username, or X capability toggles.',
  method: 'PUT',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}`,
  props: {
    accountId: accountIdProp,
    username: Property.ShortText({ displayName: 'Username Override', required: false }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    xCapabilities: Property.Json({ displayName: 'X Capabilities JSON', description: 'Optional X/Twitter usage toggles.', required: false }),
  },
  body: props => cleanObject({ username: props.username, displayName: props.displayName, xCapabilities: jsonObject(props.xCapabilities, 'X Capabilities JSON') }),
})

const moveAccount = apiAction({
  name: 'move_account',
  displayName: 'Move Account',
  description: 'Move a connected social account to another profile.',
  method: 'PATCH',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}`,
  props: { accountId: accountIdProp, profileId: profileIdProp, confirmMove: Property.Checkbox({ displayName: 'Confirm Move', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmMove, 'Confirm Move'),
  body: props => ({ profileId: props.profileId }),
})

const disconnectAccount = apiAction({
  name: 'disconnect_account',
  displayName: 'Disconnect Account',
  description: 'Disconnect and remove a connected social account.',
  method: 'DELETE',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}`,
  props: { accountId: accountIdProp, confirmDisconnect: Property.Checkbox({ displayName: 'Confirm Disconnect', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmDisconnect, 'Confirm Disconnect'),
})

const checkAccountsHealth = apiAction({
  name: 'check_accounts_health',
  displayName: 'Check Accounts Health',
  description: 'Check token, permission, and reconnect health across connected accounts.',
  path: '/v1/accounts/health',
  props: { profileId: optionalProfileIdProp, platform: platformProp, status: Property.ShortText({ displayName: 'Status', required: false }) },
  query: props => queryFromProps(props, ['profileId', 'platform', 'status']),
})

const checkAccountHealth = apiAction({
  name: 'check_account_health',
  displayName: 'Check Account Health',
  description: 'Check token, permission, and reconnect health for one account.',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/health`,
  props: { accountId: accountIdProp },
})

const getFollowerStats = apiAction({
  name: 'get_follower_stats',
  displayName: 'Get Follower Stats',
  description: 'Get follower count history and growth metrics for connected accounts.',
  path: '/v1/accounts/follower-stats',
  props: {
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Comma-separated account IDs.', required: false }),
    profileId: optionalProfileIdProp,
    fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    granularity: Property.ShortText({ displayName: 'Granularity', required: false }),
  },
  query: props => ({ ...queryFromProps(props, ['profileId', 'fromDate', 'toDate', 'granularity']), accountIds: stringList(props.accountIds, 'Account IDs')?.join(',') }),
})

const getTikTokCreatorInfo = apiAction({
  name: 'get_tiktok_creator_info',
  displayName: 'Get TikTok Creator Info',
  description: 'Get TikTok creator privacy levels, posting limits, and commercial-content options.',
  path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/tiktok/creator-info`,
  props: {
    accountId: accountIdProp,
    mediaType: Property.StaticDropdown({ displayName: 'Media Type', required: false, options: { options: ['video', 'photo'].map(value => ({ label: value, value })) } }),
  },
  query: props => queryFromProps(props, ['mediaType']),
})

const getConnectUrl = apiAction({
  name: 'get_connect_url',
  displayName: 'Get Connect URL',
  description: 'Get a Zernio OAuth connect URL for a social platform.',
  path: props => `/v1/connect/${encodeSegment(props.platform, 'Platform')}`,
  props: { platform: Property.ShortText({ displayName: 'Platform', required: true }), profileId: profileIdProp },
  query: props => ({ profileId: props.profileId }),
})

const getAdsConnectUrl = apiAction({
  name: 'get_ads_connect_url',
  displayName: 'Get Ads Connect URL',
  description: 'Get a Zernio OAuth connect URL for a supported ads platform.',
  path: props => `/v1/connect/${encodeSegment(props.platform, 'Platform')}/ads`,
  props: { platform: Property.ShortText({ displayName: 'Ads Platform', required: true }), profileId: profileIdProp },
  query: props => ({ profileId: props.profileId }),
})

const connectTelegram = apiAction({
  name: 'connect_telegram',
  displayName: 'Connect Telegram',
  description: 'Connect a Telegram channel or group by profile ID and chat ID.',
  method: 'POST',
  path: '/v1/connect/telegram',
  props: {
    profileId: profileIdProp,
    chatId: Property.ShortText({ displayName: 'Chat ID', required: true }),
  },
  body: props => ({ profileId: props.profileId, chatId: props.chatId }),
})

const connectBlueskyCredentials = apiAction({
  name: 'connect_bluesky_credentials',
  displayName: 'Connect Bluesky Credentials',
  description: 'Connect Bluesky using a handle and app password.',
  method: 'POST',
  path: '/v1/connect/bluesky/credentials',
  props: {
    profileId: profileIdProp,
    username: Property.ShortText({ displayName: 'Handle', required: true }),
    appPassword: Property.ShortText({ displayName: 'App Password', required: true }),
  },
  body: props => ({ profileId: props.profileId, username: props.username, appPassword: props.appPassword }),
})

const getPendingConnectData = apiAction({
  name: 'get_pending_connect_data',
  displayName: 'Get Pending Connect Data',
  description: 'Get pending connect flow data for platform-specific selection steps.',
  path: '/v1/connect/pending-data',
  props: { query: queryJsonProp },
  query: props => jsonObject(props.query, 'Additional Query Params'),
})

const listFacebookPages = apiAction({ name: 'list_facebook_pages', displayName: 'List Facebook Pages', description: 'List pages available to a Facebook account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/facebook-page`, props: { accountId: accountIdProp } })
const listLinkedInOrganizations = apiAction({ name: 'list_linkedin_organizations', displayName: 'List LinkedIn Organizations', description: 'List LinkedIn organizations available to an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/linkedin-organizations`, props: { accountId: accountIdProp } })
const resolveLinkedInMentions = apiAction({ name: 'resolve_linkedin_mentions', displayName: 'Resolve LinkedIn Mentions', description: 'Resolve LinkedIn mention candidates/URNs for an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/linkedin-mentions`, props: { accountId: accountIdProp, query: queryJsonProp }, query: props => jsonObject(props.query, 'Additional Query Params') })
const listInstagramStories = apiAction({ name: 'list_instagram_stories', displayName: 'List Instagram Stories', description: 'List active Instagram stories for an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/instagram/stories`, props: { accountId: accountIdProp } })
const getInstagramStoryInsights = apiAction({ name: 'get_instagram_story_insights', displayName: 'Get Instagram Story Insights', description: 'Get insights for an Instagram story.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/instagram/stories/${encodeSegment(props.storyId, 'Story ID')}/insights`, props: { accountId: accountIdProp, storyId: Property.ShortText({ displayName: 'Story ID', required: true }) } })
const listPinterestBoards = apiAction({ name: 'list_pinterest_boards', displayName: 'List Pinterest Boards', description: 'List Pinterest boards for an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/pinterest-boards`, props: { accountId: accountIdProp } })
const listYouTubePlaylists = apiAction({ name: 'list_youtube_playlists', displayName: 'List YouTube Playlists', description: 'List YouTube playlists for an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/youtube-playlists`, props: { accountId: accountIdProp } })
const listRedditSubreddits = apiAction({ name: 'list_reddit_subreddits', displayName: 'List Reddit Subreddits', description: 'List subreddits available to a Reddit account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/reddit-subreddits`, props: { accountId: accountIdProp } })
const listRedditFlairs = apiAction({ name: 'list_reddit_flairs', displayName: 'List Reddit Flairs', description: 'List flair options for a subreddit.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/reddit-flairs`, props: { accountId: accountIdProp, subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }) }, query: props => ({ subreddit: props.subreddit }) })
const getDiscordSettings = apiAction({ name: 'get_discord_settings', displayName: 'Get Discord Settings', description: 'Get Discord account/server settings.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/discord-settings`, props: { accountId: accountIdProp } })
const listDiscordChannels = apiAction({ name: 'list_discord_channels', displayName: 'List Discord Channels', description: 'List Discord channels for an account.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/discord-channels`, props: { accountId: accountIdProp } })
const listGoogleBusinessLocations = apiAction({ name: 'list_google_business_locations', displayName: 'List Google Business Locations', description: 'List Google Business Profile locations.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/gmb-locations`, props: { accountId: accountIdProp } })

const listPosts = apiAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List scheduled, draft, published, failed, or external synced posts.',
  path: '/v1/posts',
  props: {
    source: Property.StaticDropdown({ displayName: 'Source', required: false, options: { options: ['zernio', 'external'].map(value => ({ label: value, value })) } }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    platform: platformProp,
    profileId: optionalProfileIdProp,
    accountId: optionalAccountIdProp,
    createdBy: Property.ShortText({ displayName: 'Created By', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    includeHidden: Property.Checkbox({ displayName: 'Include Hidden', required: false, defaultValue: false }),
    page: pageProp,
    limit: limitProp,
  },
  query: props => queryFromProps(props, ['source', 'status', 'platform', 'profileId', 'accountId', 'createdBy', 'dateFrom', 'dateTo', 'includeHidden', 'search', 'sortBy', 'page', 'limit']),
})

function postBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    title: props.title,
    content: props.content,
    mediaItems: jsonArray(props.mediaItems, 'Media Items JSON'),
    platforms: jsonArray(props.platforms, 'Platforms JSON'),
    scheduledFor: props.scheduledFor,
    publishNow: props.publishNow === true ? true : undefined,
    isDraft: props.isDraft === true ? true : undefined,
    timezone: props.timezone,
    tags: stringList(props.tags, 'Tags'),
    hashtags: stringList(props.hashtags, 'Hashtags'),
    mentions: jsonArray(props.mentions, 'Mentions JSON'),
    crosspostingEnabled: props.crosspostingEnabled === true ? true : undefined,
    metadata: jsonObject(props.metadata, 'Metadata JSON'),
    tiktokSettings: jsonObject(props.tiktokSettings, 'TikTok Settings JSON'),
    facebookSettings: jsonObject(props.facebookSettings, 'Facebook Settings JSON'),
    recycling: jsonObject(props.recycling, 'Recycling JSON'),
    queuedFromProfile: props.queuedFromProfile,
    queueId: props.queueId,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

const postProps: PropertyMap = {
  title: Property.ShortText({ displayName: 'Title', required: false }),
  content: Property.LongText({ displayName: 'Content', required: false }),
  mediaItems: Property.Json({ displayName: 'Media Items JSON', description: 'Array of media items, usually objects with url/publicUrl.', required: false }),
  platforms: Property.Json({ displayName: 'Platforms JSON', description: 'Array of target platform/account objects.', required: false }),
  scheduledFor: Property.ShortText({ displayName: 'Scheduled For', required: false }),
  publishNow: Property.Checkbox({ displayName: 'Publish Now', required: false, defaultValue: false }),
  isDraft: Property.Checkbox({ displayName: 'Save As Draft', required: false, defaultValue: false }),
  timezone: Property.ShortText({ displayName: 'Time Zone', required: false }),
  tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated or JSON array.', required: false }),
  hashtags: Property.ShortText({ displayName: 'Hashtags', description: 'Comma-separated or JSON array.', required: false }),
  mentions: Property.Json({ displayName: 'Mentions JSON', required: false }),
  crosspostingEnabled: Property.Checkbox({ displayName: 'Crossposting Enabled', required: false, defaultValue: false }),
  metadata: metadataProp,
  tiktokSettings: Property.Json({ displayName: 'TikTok Settings JSON', required: false }),
  facebookSettings: Property.Json({ displayName: 'Facebook Settings JSON', required: false }),
  recycling: Property.Json({ displayName: 'Recycling JSON', required: false }),
  queuedFromProfile: Property.ShortText({ displayName: 'Queued From Profile', required: false }),
  queueId: Property.ShortText({ displayName: 'Queue ID', required: false }),
  additionalFields: additionalFieldsProp,
}

const createPost = apiAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a draft, schedule a post, queue a post, or publish immediately across social platforms.',
  method: 'POST',
  path: '/v1/posts',
  props: {
    ...postProps,
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'Optional x-request-id for safe retry/idempotency.', required: false }),
  },
  headers: (props): Record<string, string> => {
    const requestId = String(props.requestId ?? '').trim()
    return requestId ? { 'x-request-id': requestId } : {}
  },
  body: postBody,
})

const getPost = apiAction({ name: 'get_post', displayName: 'Get Post', description: 'Fetch one post by ID.', path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp } })

const updatePost = apiAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update a draft, scheduled, failed, partial, or cancelled post.',
  method: 'PUT',
  path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}`,
  props: { postId: postIdProp, ...postProps },
  body: postBody,
})

const deletePost = apiAction({
  name: 'delete_post',
  displayName: 'Delete Draft Or Scheduled Post',
  description: 'Delete a draft or scheduled post from Zernio. Published posts require unpublish.',
  method: 'DELETE',
  path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}`,
  props: { postId: postIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'),
})

const retryPost = apiAction({ name: 'retry_post', displayName: 'Retry Post', description: 'Retry publishing a failed post.', method: 'POST', path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}/retry`, props: { postId: postIdProp } })

const unpublishPost = apiAction({
  name: 'unpublish_post',
  displayName: 'Unpublish Post',
  description: 'Remove a published post from a supported platform.',
  method: 'POST',
  path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}/unpublish`,
  props: { postId: postIdProp, platform: Property.ShortText({ displayName: 'Platform', required: true }), confirmUnpublish: Property.Checkbox({ displayName: 'Confirm Unpublish', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmUnpublish, 'Confirm Unpublish'),
  body: props => ({ platform: props.platform }),
})

const editPublishedPost = apiAction({
  name: 'edit_published_post',
  displayName: 'Edit Published Post',
  description: 'Edit an already-published post where Zernio/the platform supports edits.',
  method: 'POST',
  path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}/edit`,
  props: { postId: postIdProp, body: bodyJsonProp, confirmEdit: Property.Checkbox({ displayName: 'Confirm Edit', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmEdit, 'Confirm Edit'),
  body: props => jsonObject(props.body, 'Body JSON'),
})

const updatePostMetadata = apiAction({
  name: 'update_post_metadata',
  displayName: 'Update Post Metadata',
  description: 'Update published-video metadata, currently documented for YouTube.',
  method: 'POST',
  path: props => `/v1/posts/${encodeSegment(props.postId, 'Post ID')}/update-metadata`,
  props: {
    postId: postIdProp,
    platform: Property.StaticDropdown({ displayName: 'Platform', required: true, defaultValue: 'youtube', options: { options: [{ label: 'youtube', value: 'youtube' }] } }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    accountId: optionalAccountIdProp,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', required: false }),
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    privacyStatus: Property.StaticDropdown({ displayName: 'Privacy Status', required: false, options: { options: ['public', 'private', 'unlisted'].map(value => ({ label: value, value })) } }),
    thumbnailUrl: Property.ShortText({ displayName: 'Thumbnail URL', required: false }),
    madeForKids: Property.Checkbox({ displayName: 'Made For Kids', required: false, defaultValue: false }),
    containsSyntheticMedia: Property.Checkbox({ displayName: 'Contains Synthetic Media', required: false, defaultValue: false }),
    playlistId: Property.ShortText({ displayName: 'Playlist ID', required: false }),
  },
  body: props => cleanObject({ ...queryFromProps(props, ['platform', 'videoId', 'accountId', 'title', 'description', 'categoryId', 'privacyStatus', 'thumbnailUrl', 'madeForKids', 'containsSyntheticMedia', 'playlistId']), tags: stringList(props.tags, 'Tags') }),
})

const getMediaPresign = apiAction({
  name: 'get_media_presign',
  displayName: 'Get Media Presign',
  description: 'Request a presigned upload URL and public media URL.',
  method: 'POST',
  path: '/v1/media/presign',
  props: { filename: Property.ShortText({ displayName: 'Filename', required: true }), contentType: Property.ShortText({ displayName: 'Content Type', required: true }) },
  body: props => ({ filename: props.filename, contentType: props.contentType }),
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Presign and upload a file to Zernio media storage, returning the public URL for posts.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'zernio-upload'), defaultMimeType: String(props.contentType || 'application/octet-stream') })
    const presign = await zernioRequest<JsonRecord>(context.auth, '/v1/media/presign', {
      method: 'POST',
      body: { filename: props.filename || resolved.filename, contentType: props.contentType || resolved.mimeType },
    })
    const upload = await uploadToUrl(presign.uploadUrl, props.file, props.contentType || resolved.mimeType, props.filename || resolved.filename)
    return { ...presign, upload }
  },
})

const validatePost = apiAction({ name: 'validate_post', displayName: 'Validate Post', description: 'Validate a post payload without creating a post.', method: 'POST', path: '/v1/tools/validate/post', props: { body: bodyJsonProp }, body: props => jsonObject(props.body, 'Body JSON') })
const validateMedia = apiAction({ name: 'validate_media', displayName: 'Validate Media', description: 'Validate media URL compatibility.', method: 'POST', path: '/v1/tools/validate/media', props: { mediaUrl: Property.ShortText({ displayName: 'Media URL', required: true }), platform: platformProp, additionalFields: additionalFieldsProp }, body: props => cleanObject({ mediaUrl: props.mediaUrl, platform: props.platform, ...jsonObject(props.additionalFields, 'Additional Fields') }) })
const validateSubreddit = apiAction({ name: 'validate_subreddit', displayName: 'Validate Subreddit', description: 'Validate Reddit subreddit posting metadata.', method: 'POST', path: '/v1/tools/validate/subreddit', props: { subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }), accountId: optionalAccountIdProp, additionalFields: additionalFieldsProp }, body: props => cleanObject({ subreddit: props.subreddit, accountId: props.accountId, ...jsonObject(props.additionalFields, 'Additional Fields') }) })

const analyticsQueryProps: PropertyMap = {
  accountId: optionalAccountIdProp,
  postId: Property.ShortText({ displayName: 'Post ID', required: false }),
  platform: platformProp,
  profileId: optionalProfileIdProp,
  fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', required: false }),
  query: queryJsonProp,
}
function analyticsQuery(props: JsonRecord): JsonRecord {
  return cleanObject({ ...queryFromProps(props, ['accountId', 'postId', 'platform', 'profileId', 'fromDate', 'toDate']), ...jsonObject(props.query, 'Additional Query Params') })
}
const getPostAnalytics = apiAction({ name: 'get_post_analytics', displayName: 'Get Post Analytics', description: 'Get Zernio post analytics or a paginated analytics overview.', path: '/v1/analytics', props: analyticsQueryProps, query: analyticsQuery })
const getDailyMetrics = apiAction({ name: 'get_daily_metrics', displayName: 'Get Daily Metrics', description: 'Get daily aggregate social metrics.', path: '/v1/analytics/daily-metrics', props: analyticsQueryProps, query: analyticsQuery })
const getBestTimeToPost = apiAction({ name: 'get_best_time_to_post', displayName: 'Get Best Time To Post', description: 'Get recommended posting times from historical engagement.', path: '/v1/analytics/best-time', props: analyticsQueryProps, query: analyticsQuery })
const getContentDecay = apiAction({ name: 'get_content_decay', displayName: 'Get Content Decay', description: 'Get engagement accumulation over time after publishing.', path: '/v1/analytics/content-decay', props: analyticsQueryProps, query: analyticsQuery })
const getPostingFrequency = apiAction({ name: 'get_posting_frequency', displayName: 'Get Posting Frequency', description: 'Get posting frequency versus engagement analytics.', path: '/v1/analytics/posting-frequency', props: analyticsQueryProps, query: analyticsQuery })
const getPostTimeline = apiAction({ name: 'get_post_timeline', displayName: 'Get Post Timeline', description: 'Get a daily analytics timeline for a post.', path: '/v1/analytics/post-timeline', props: analyticsQueryProps, query: analyticsQuery })
const getGoogleBusinessPerformance = apiAction({ name: 'get_google_business_performance', displayName: 'Get Google Business Performance', description: 'Get Google Business Profile daily performance metrics.', path: '/v1/analytics/googlebusiness/performance', props: { accountId: accountIdProp, startDate: Property.ShortText({ displayName: 'Start Date', required: false }), endDate: Property.ShortText({ displayName: 'End Date', required: false }) }, query: props => queryFromProps(props, ['accountId', 'startDate', 'endDate']) })
const getGoogleBusinessSearchKeywords = apiAction({ name: 'get_google_business_search_keywords', displayName: 'Get Google Business Search Keywords', description: 'Get Google Business Profile monthly search keywords.', path: '/v1/analytics/googlebusiness/search-keywords', props: { accountId: accountIdProp, startMonth: Property.ShortText({ displayName: 'Start Month', required: false }), endMonth: Property.ShortText({ displayName: 'End Month', required: false }) }, query: props => queryFromProps(props, ['accountId', 'startMonth', 'endMonth']) })
const getInstagramInsights = apiAction({ name: 'get_instagram_insights', displayName: 'Get Instagram Insights', description: 'Get account-level Instagram insights.', path: '/v1/analytics/instagram/account-insights', props: analyticsQueryProps, query: analyticsQuery })
const getInstagramDemographics = apiAction({ name: 'get_instagram_demographics', displayName: 'Get Instagram Demographics', description: 'Get Instagram audience demographics.', path: '/v1/analytics/instagram/demographics', props: analyticsQueryProps, query: analyticsQuery })
const getInstagramFollowerHistory = apiAction({ name: 'get_instagram_follower_history', displayName: 'Get Instagram Follower History', description: 'Get Instagram daily follower history.', path: '/v1/analytics/instagram/follower-history', props: analyticsQueryProps, query: analyticsQuery })
const getFacebookPageInsights = apiAction({ name: 'get_facebook_page_insights', displayName: 'Get Facebook Page Insights', description: 'Get Facebook Page insights.', path: '/v1/analytics/facebook/page-insights', props: analyticsQueryProps, query: analyticsQuery })
const getYouTubeChannelInsights = apiAction({ name: 'get_youtube_channel_insights', displayName: 'Get YouTube Channel Insights', description: 'Get YouTube channel-level analytics.', path: '/v1/analytics/youtube/channel-insights', props: analyticsQueryProps, query: analyticsQuery })
const getYouTubeDailyViews = apiAction({ name: 'get_youtube_daily_views', displayName: 'Get YouTube Daily Views', description: 'Get daily YouTube video views and watch time.', path: '/v1/analytics/youtube/daily-views', props: analyticsQueryProps, query: analyticsQuery })
const getYouTubeDemographics = apiAction({ name: 'get_youtube_demographics', displayName: 'Get YouTube Demographics', description: 'Get YouTube audience demographics.', path: '/v1/analytics/youtube/demographics', props: analyticsQueryProps, query: analyticsQuery })
const getYouTubeVideoRetention = apiAction({ name: 'get_youtube_video_retention', displayName: 'Get YouTube Video Retention', description: 'Get YouTube video retention curve.', path: '/v1/analytics/youtube/video-retention', props: analyticsQueryProps, query: analyticsQuery })
const getTikTokAccountInsights = apiAction({ name: 'get_tiktok_account_insights', displayName: 'Get TikTok Account Insights', description: 'Get TikTok account-level insights.', path: '/v1/analytics/tiktok/account-insights', props: analyticsQueryProps, query: analyticsQuery })
const getLinkedInOrgAnalytics = apiAction({ name: 'get_linkedin_org_analytics', displayName: 'Get LinkedIn Org Analytics', description: 'Get LinkedIn organization-page aggregate analytics.', path: '/v1/analytics/linkedin/org-aggregate-analytics', props: analyticsQueryProps, query: analyticsQuery })
const getLinkedInPostAnalytics = apiAction({ name: 'get_linkedin_post_analytics', displayName: 'Get LinkedIn Post Analytics', description: 'Get LinkedIn post stats.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/linkedin-post-analytics`, props: { accountId: accountIdProp, postUrn: Property.ShortText({ displayName: 'Post URN', required: true }), query: queryJsonProp }, query: props => cleanObject({ postUrn: props.postUrn, ...jsonObject(props.query, 'Additional Query Params') }) })
const getLinkedInPostReactions = apiAction({ name: 'get_linkedin_post_reactions', displayName: 'Get LinkedIn Post Reactions', description: 'Get LinkedIn post reactions for organization posts.', path: props => `/v1/accounts/${encodeSegment(props.accountId, 'Account ID')}/linkedin-post-reactions`, props: { accountId: accountIdProp, postUrn: Property.ShortText({ displayName: 'Post URN', required: true }), query: queryJsonProp }, query: props => cleanObject({ postUrn: props.postUrn, ...jsonObject(props.query, 'Additional Query Params') }) })

const listQueueSchedules = apiAction({ name: 'list_queue_schedules', displayName: 'List Queue Schedules', description: 'List queue schedules for a profile.', path: '/v1/queue/slots', props: { profileId: profileIdProp, queueId: Property.ShortText({ displayName: 'Queue ID', required: false }), all: Property.Checkbox({ displayName: 'All Queues', required: false, defaultValue: false }) }, query: props => cleanObject({ profileId: props.profileId, queueId: props.queueId, all: props.all === true ? 'true' : undefined }) })
const createQueueSchedule = apiAction({ name: 'create_queue_schedule', displayName: 'Create Queue Schedule', description: 'Create an additional queue schedule for a profile.', method: 'POST', path: '/v1/queue/slots', props: { profileId: profileIdProp, name: Property.ShortText({ displayName: 'Name', required: true }), timezone: Property.ShortText({ displayName: 'Time Zone', required: true }), slots: Property.Json({ displayName: 'Slots JSON', required: true }), active: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }) }, body: props => cleanObject({ profileId: props.profileId, name: props.name, timezone: props.timezone, slots: jsonArray(props.slots, 'Slots JSON'), active: props.active !== false }) })
const updateQueueSchedule = apiAction({ name: 'update_queue_schedule', displayName: 'Update Queue Schedule', description: 'Update a queue schedule or make it default.', method: 'PUT', path: '/v1/queue/slots', props: { profileId: profileIdProp, queueId: Property.ShortText({ displayName: 'Queue ID', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), timezone: Property.ShortText({ displayName: 'Time Zone', required: true }), slots: Property.Json({ displayName: 'Slots JSON', required: true }), active: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }), setAsDefault: Property.Checkbox({ displayName: 'Set As Default', required: false, defaultValue: false }), reshuffleExisting: Property.Checkbox({ displayName: 'Reshuffle Existing', required: false, defaultValue: false }) }, body: props => cleanObject({ profileId: props.profileId, queueId: props.queueId, name: props.name, timezone: props.timezone, slots: jsonArray(props.slots, 'Slots JSON'), active: props.active !== false, setAsDefault: props.setAsDefault === true, reshuffleExisting: props.reshuffleExisting === true }) })
const deleteQueueSchedule = apiAction({ name: 'delete_queue_schedule', displayName: 'Delete Queue Schedule', description: 'Delete a queue schedule from a profile.', method: 'DELETE', path: '/v1/queue/slots', props: { profileId: profileIdProp, queueId: Property.ShortText({ displayName: 'Queue ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'), query: props => ({ profileId: props.profileId, queueId: props.queueId }) })
const previewQueue = apiAction({ name: 'preview_queue', displayName: 'Preview Queue', description: 'Preview upcoming queue slot times for a profile.', path: '/v1/queue/preview', props: { profileId: profileIdProp, queueId: Property.ShortText({ displayName: 'Queue ID', required: false }), count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }) }, query: props => queryFromProps(props, ['profileId', 'queueId', 'count']) })
const getNextQueueSlot = apiAction({ name: 'get_next_queue_slot', displayName: 'Get Next Queue Slot', description: 'Get the next available queue slot for preview.', path: '/v1/queue/next-slot', props: { profileId: profileIdProp, queueId: Property.ShortText({ displayName: 'Queue ID', required: false }) }, query: props => queryFromProps(props, ['profileId', 'queueId']) })

const listWebhooks = apiAction({ name: 'list_webhooks', displayName: 'List Webhooks', description: 'List configured Zernio webhooks.', path: '/v1/webhooks/settings' })
const createWebhook = apiAction({ name: 'create_webhook', displayName: 'Create Webhook', description: 'Create a Zernio webhook configuration.', method: 'POST', path: '/v1/webhooks/settings', props: { name: Property.ShortText({ displayName: 'Name', required: true }), url: Property.ShortText({ displayName: 'URL', required: true }), secret: Property.ShortText({ displayName: 'Secret', required: false }), events: Property.ShortText({ displayName: 'Events', description: 'Comma-separated or JSON array, for example post.published,post.failed.', required: true }), isActive: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }), customHeaders: Property.Json({ displayName: 'Custom Headers JSON', required: false }) }, body: props => cleanObject({ name: props.name, url: props.url, secret: props.secret, events: stringList(props.events, 'Events'), isActive: props.isActive !== false, customHeaders: jsonObject(props.customHeaders, 'Custom Headers JSON') }) })
const updateWebhook = apiAction({ name: 'update_webhook', displayName: 'Update Webhook', description: 'Update a Zernio webhook configuration.', method: 'PUT', path: '/v1/webhooks/settings', props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), url: Property.ShortText({ displayName: 'URL', required: false }), secret: Property.ShortText({ displayName: 'Secret', required: false }), events: Property.ShortText({ displayName: 'Events', required: false }), isActive: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }), customHeaders: Property.Json({ displayName: 'Custom Headers JSON', required: false }) }, body: props => cleanObject({ _id: props.webhookId, name: props.name, url: props.url, secret: props.secret, events: stringList(props.events, 'Events'), isActive: props.isActive === true ? true : undefined, customHeaders: jsonObject(props.customHeaders, 'Custom Headers JSON') }) })
const deleteWebhook = apiAction({ name: 'delete_webhook', displayName: 'Delete Webhook', description: 'Delete a Zernio webhook configuration.', method: 'DELETE', path: '/v1/webhooks/settings', props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'), query: props => ({ id: props.webhookId }) })
const listWebhookLogs = apiAction({ name: 'list_webhook_logs', displayName: 'List Webhook Logs', description: 'List webhook delivery logs with filters.', path: '/v1/webhooks/logs', props: { limit: limitProp, skip: Property.Number({ displayName: 'Skip', required: false }), status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: ['success', 'failed'].map(value => ({ label: value, value })) } }), event: Property.ShortText({ displayName: 'Event', required: false }), webhookId: Property.ShortText({ displayName: 'Webhook ID', required: false }), eventId: Property.ShortText({ displayName: 'Event ID', required: false }) }, query: props => queryFromProps(props, ['limit', 'skip', 'status', 'event', 'webhookId', 'eventId']) })
const testWebhook = apiAction({ name: 'test_webhook', displayName: 'Test Webhook', description: 'Send a Zernio test webhook.', method: 'POST', path: '/v1/webhooks/test', props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) }, body: props => ({ webhookId: props.webhookId }) })

const listConversations = apiAction({ name: 'list_conversations', displayName: 'List Conversations', description: 'List DM conversations across supported inbox platforms.', path: '/v1/inbox/conversations', props: { platform: platformProp, accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, limit: limitProp, cursor: Property.ShortText({ displayName: 'Cursor', required: false }), query: queryJsonProp }, query: props => cleanObject({ ...queryFromProps(props, ['platform', 'accountId', 'profileId', 'limit', 'cursor']), ...jsonObject(props.query, 'Additional Query Params') }) })
const getConversation = apiAction({ name: 'get_conversation', displayName: 'Get Conversation', description: 'Fetch one inbox conversation.', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }) } })
const listMessages = apiAction({ name: 'list_messages', displayName: 'List Messages', description: 'List messages in an inbox conversation.', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), limit: limitProp, cursor: Property.ShortText({ displayName: 'Cursor', required: false }) }, query: props => queryFromProps(props, ['limit', 'cursor']) })
const createConversation = apiAction({ name: 'create_conversation', displayName: 'Create Conversation', description: 'Start a new DM conversation or append to an existing thread.', method: 'POST', path: '/v1/inbox/conversations', props: { body: bodyJsonProp }, body: props => jsonObject(props.body, 'Body JSON') })
const sendMessage = apiAction({ name: 'send_message', displayName: 'Send Message', description: 'Send a message in a DM conversation.', method: 'POST', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), body: bodyJsonProp }, body: props => jsonObject(props.body, 'Body JSON') })
const editMessage = apiAction({ name: 'edit_message', displayName: 'Edit Message', description: 'Edit a sent message where the platform supports edits.', method: 'PUT', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages/${encodeSegment(props.messageId, 'Message ID')}`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), messageId: Property.ShortText({ displayName: 'Message ID', required: true }), body: bodyJsonProp, confirmEdit: Property.Checkbox({ displayName: 'Confirm Edit', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmEdit, 'Confirm Edit'), body: props => jsonObject(props.body, 'Body JSON') })
const deleteMessage = apiAction({ name: 'delete_message', displayName: 'Delete Message', description: 'Delete a sent message where supported.', method: 'DELETE', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages/${encodeSegment(props.messageId, 'Message ID')}`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), messageId: Property.ShortText({ displayName: 'Message ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete') })
const markConversationRead = apiAction({ name: 'mark_conversation_read', displayName: 'Mark Conversation Read', description: 'Mark an inbox conversation as read.', method: 'POST', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/read`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }) } })
const sendTypingIndicator = apiAction({ name: 'send_typing_indicator', displayName: 'Send Typing Indicator', description: 'Send a typing indicator in a conversation.', method: 'POST', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/typing`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }) } })
const reactMessage = apiAction({ name: 'react_message', displayName: 'React To Message', description: 'Add a reaction to a message.', method: 'POST', path: props => `/v1/inbox/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages/${encodeSegment(props.messageId, 'Message ID')}/reactions`, props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), messageId: Property.ShortText({ displayName: 'Message ID', required: true }), body: bodyJsonProp }, body: props => jsonObject(props.body, 'Body JSON') })
const listCommentThreads = apiAction({ name: 'list_comment_threads', displayName: 'List Comment Threads', description: 'List posts with comment counts across connected accounts.', path: '/v1/inbox/comments', props: { profileId: optionalProfileIdProp, platform: platformProp, minComments: Property.Number({ displayName: 'Min Comments', required: false }), since: Property.ShortText({ displayName: 'Since', required: false }), sortBy: Property.ShortText({ displayName: 'Sort By', required: false }), sortOrder: Property.ShortText({ displayName: 'Sort Order', required: false }), limit: limitProp, cursor: Property.ShortText({ displayName: 'Cursor', required: false }), accountId: optionalAccountIdProp }, query: props => queryFromProps(props, ['profileId', 'platform', 'minComments', 'since', 'sortBy', 'sortOrder', 'limit', 'cursor', 'accountId']) })
const getPostComments = apiAction({ name: 'get_post_comments', displayName: 'Get Post Comments', description: 'Fetch comments for a post.', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp, accountId: accountIdProp, subreddit: Property.ShortText({ displayName: 'Subreddit', required: false }), limit: limitProp, cursor: Property.ShortText({ displayName: 'Cursor', required: false }), commentId: Property.ShortText({ displayName: 'Comment ID', required: false }) }, query: props => queryFromProps(props, ['accountId', 'subreddit', 'limit', 'cursor', 'commentId']) })
const replyToComment = apiAction({ name: 'reply_to_comment', displayName: 'Reply To Comment', description: 'Post a public reply to a post or comment.', method: 'POST', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp, accountId: accountIdProp, message: Property.LongText({ displayName: 'Message', required: true }), commentId: Property.ShortText({ displayName: 'Comment ID', required: false }), additionalFields: additionalFieldsProp }, body: props => cleanObject({ accountId: props.accountId, message: props.message, commentId: props.commentId, ...jsonObject(props.additionalFields, 'Additional Fields') }) })
const deleteComment = apiAction({ name: 'delete_comment', displayName: 'Delete Comment', description: 'Delete a comment where supported.', method: 'DELETE', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp, accountId: accountIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'), query: props => queryFromProps(props, ['accountId', 'commentId']) })
const hideComment = apiAction({ name: 'hide_comment', displayName: 'Hide Comment', description: 'Hide a comment where supported.', method: 'POST', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}/${encodeSegment(props.commentId, 'Comment ID')}/hide`, props: { postId: postIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), accountId: accountIdProp }, body: props => ({ accountId: props.accountId }) })
const unhideComment = apiAction({ name: 'unhide_comment', displayName: 'Unhide Comment', description: 'Unhide a comment where supported.', method: 'DELETE', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}/${encodeSegment(props.commentId, 'Comment ID')}/hide`, props: { postId: postIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), accountId: accountIdProp }, query: props => ({ accountId: props.accountId }) })
const likeComment = apiAction({ name: 'like_comment', displayName: 'Like Comment', description: 'Like/upvote a comment where supported.', method: 'POST', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}/${encodeSegment(props.commentId, 'Comment ID')}/like`, props: { postId: postIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), accountId: accountIdProp, cid: Property.ShortText({ displayName: 'CID', required: false }) }, body: props => cleanObject({ accountId: props.accountId, cid: props.cid }) })
const unlikeComment = apiAction({ name: 'unlike_comment', displayName: 'Unlike Comment', description: 'Remove a like/upvote from a comment where supported.', method: 'DELETE', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}/${encodeSegment(props.commentId, 'Comment ID')}/like`, props: { postId: postIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), accountId: accountIdProp, likeUri: Property.ShortText({ displayName: 'Like URI', required: false }) }, query: props => queryFromProps(props, ['accountId', 'likeUri']) })
const privateReplyToComment = apiAction({ name: 'private_reply_to_comment', displayName: 'Private Reply To Comment', description: 'Send a private reply to a Facebook or Instagram comment.', method: 'POST', path: props => `/v1/inbox/comments/${encodeSegment(props.postId, 'Post ID')}/${encodeSegment(props.commentId, 'Comment ID')}/private-reply`, props: { postId: postIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), accountId: accountIdProp, message: Property.LongText({ displayName: 'Message', required: true }), quickReplies: Property.Json({ displayName: 'Quick Replies JSON', required: false }), buttons: Property.Json({ displayName: 'Buttons JSON', required: false }) }, body: props => cleanObject({ accountId: props.accountId, message: props.message, quickReplies: jsonArray(props.quickReplies, 'Quick Replies JSON'), buttons: jsonArray(props.buttons, 'Buttons JSON') }) })

const listAds = apiAction({ name: 'list_ads', displayName: 'List Ads', description: 'List ads with filters.', path: '/v1/ads', props: { accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, platform: platformProp, status: Property.ShortText({ displayName: 'Status', required: false }), limit: limitProp, query: queryJsonProp }, query: props => cleanObject({ ...queryFromProps(props, ['accountId', 'profileId', 'platform', 'status', 'limit']), ...jsonObject(props.query, 'Additional Query Params') }) })
const listAdCampaigns = apiAction({ name: 'list_ad_campaigns', displayName: 'List Ad Campaigns', description: 'List ad campaigns with metrics rollups.', path: '/v1/ads/campaigns', props: { accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, platform: platformProp, status: Property.ShortText({ displayName: 'Status', required: false }), adAccountId: Property.ShortText({ displayName: 'Ad Account ID', required: false }), fromDate: Property.ShortText({ displayName: 'From Date', required: false }), toDate: Property.ShortText({ displayName: 'To Date', required: false }), limit: limitProp }, query: props => queryFromProps(props, ['accountId', 'profileId', 'platform', 'status', 'adAccountId', 'fromDate', 'toDate', 'limit']) })
const getAd = apiAction({ name: 'get_ad', displayName: 'Get Ad', description: 'Fetch one ad.', path: props => `/v1/ads/${encodeSegment(props.adId, 'Ad ID')}`, props: { adId: Property.ShortText({ displayName: 'Ad ID', required: true }) } })
const updateAd = apiAction({ name: 'update_ad', displayName: 'Update Ad', description: 'Patch status, budget, targeting, creative, or name where supported.', method: 'PATCH', path: props => `/v1/ads/${encodeSegment(props.adId, 'Ad ID')}`, props: { adId: Property.ShortText({ displayName: 'Ad ID', required: true }), body: bodyJsonProp, confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmUpdate, 'Confirm Update'), body: props => jsonObject(props.body, 'Body JSON') })
const cancelAd = apiAction({ name: 'cancel_ad', displayName: 'Cancel Ad', description: 'Cancel an ad on the platform and preserve history.', method: 'DELETE', path: props => `/v1/ads/${encodeSegment(props.adId, 'Ad ID')}`, props: { adId: Property.ShortText({ displayName: 'Ad ID', required: true }), confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmCancel, 'Confirm Cancel') })
const listAdAccounts = apiAction({ name: 'list_ad_accounts', displayName: 'List Ad Accounts', description: 'List platform ad accounts available for a social account.', path: '/v1/ads/accounts', props: { accountId: accountIdProp, adAccountId: Property.ShortText({ displayName: 'Ad Account ID', required: false }), limit: limitProp }, query: props => queryFromProps(props, ['accountId', 'adAccountId', 'limit']) })
const listCustomAudiences = apiAction({ name: 'list_custom_audiences', displayName: 'List Custom Audiences', description: 'List ad custom audiences for a connected account.', path: '/v1/ads/audiences', props: { accountId: accountIdProp, adAccountId: Property.ShortText({ displayName: 'Ad Account ID', required: true }), platform: platformProp, type: Property.ShortText({ displayName: 'Type', required: false }) }, query: props => queryFromProps(props, ['accountId', 'adAccountId', 'platform', 'type']) })
const createCustomAudience = apiAction({ name: 'create_custom_audience', displayName: 'Create Custom Audience', description: 'Create a custom audience or saved targeting spec.', method: 'POST', path: '/v1/ads/audiences', props: { body: bodyJsonProp, confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmCreate, 'Confirm Create'), body: props => jsonObject(props.body, 'Body JSON') })
const addUsersToAudience = apiAction({ name: 'add_users_to_audience', displayName: 'Add Users To Audience', description: 'Upload users to a custom audience.', method: 'POST', path: props => `/v1/ads/audiences/${encodeSegment(props.audienceId, 'Audience ID')}/users`, props: { audienceId: Property.ShortText({ displayName: 'Audience ID', required: true }), body: bodyJsonProp, confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmUpload, 'Confirm Upload'), body: props => jsonObject(props.body, 'Body JSON') })
const getAdsTimeline = apiAction({ name: 'get_ads_timeline', displayName: 'Get Ads Timeline', description: 'Get daily ad metrics for a social account.', path: '/v1/ads/timeline', props: { accountId: accountIdProp, adAccountId: Property.ShortText({ displayName: 'Ad Account ID', required: false }), fromDate: Property.ShortText({ displayName: 'From Date', required: false }), toDate: Property.ShortText({ displayName: 'To Date', required: false }), platform: platformProp }, query: props => queryFromProps(props, ['accountId', 'adAccountId', 'fromDate', 'toDate', 'platform']) })
const boostPostAsAd = apiAction({ name: 'boost_post_as_ad', displayName: 'Boost Post As Ad', description: 'Create a paid ad campaign from an existing published post.', method: 'POST', path: '/v1/ads/boost', props: { body: bodyJsonProp, confirmSpend: Property.Checkbox({ displayName: 'Confirm Spend', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmSpend, 'Confirm Spend'), body: props => jsonObject(props.body, 'Body JSON') })
const createStandaloneAd = apiAction({ name: 'create_standalone_ad', displayName: 'Create Standalone Ad', description: 'Create a standalone paid ad from image, video, or creative data.', method: 'POST', path: '/v1/ads/create', props: { body: bodyJsonProp, confirmSpend: Property.Checkbox({ displayName: 'Confirm Spend', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmSpend, 'Confirm Spend'), body: props => jsonObject(props.body, 'Body JSON') })

const customApiCall = apiAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to documented Zernio /v1 API paths.',
  method: props => String(props.method || 'GET').toUpperCase() as HttpMethod,
  path: props => normalizePath(String(props.path || '')),
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative /v1 path such as /v1/posts or /v1/analytics.', required: true }),
    query: queryJsonProp,
    body: bodyJsonProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  beforeRun: props => {
    const path = normalizePath(String(props.path || ''))
    const allowed = ['/v1/profiles', '/v1/accounts', '/v1/connect', '/v1/posts', '/v1/media', '/v1/tools', '/v1/analytics', '/v1/queue', '/v1/webhooks', '/v1/inbox', '/v1/ads']
    if (!allowed.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) throw new Error(`Zernio custom API path must start with one of: ${allowed.join(', ')}.`)
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Set Confirm Mutation to true for non-GET custom calls.')
  },
  query: props => jsonObject(props.query, 'Additional Query Params'),
  body: props => props.method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
  headers: () => ({}),
})

function webhookTrigger(name: string, displayName: string, description: string, events?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: { event: events?.[0] ?? 'post.published', eventId: 'evt_123', post: { _id: 'post_123', status: 'published' } },
    async onEnable(context) {
      await context.store.put(`zernio:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`zernio:${name}:webhookUrl`)
    },
    async run(context) {
      const payload = webhookPayload(context)
      if (!events?.length) return [payload]
      return events.includes(eventName(payload)) ? [payload] : []
    },
  })
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
  itemKeys?: string[]
  changed?: boolean
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: { id: 'item_123', status: 'published' },
    async onEnable(context) {
      const items = extractItems(await config.request(context.auth, context.propsValue as JsonRecord), config.itemKeys)
      const value = config.changed
        ? Object.fromEntries(items.map(item => [itemId(item), itemSignature(item)]))
        : items.map(itemId)
      await context.store.put(`zernio:${config.name}`, JSON.stringify(value))
    },
    async onDisable(context) {
      await context.store.delete(`zernio:${config.name}`)
    },
    async run(context) {
      const items = extractItems(await config.request(context.auth, context.propsValue as JsonRecord), config.itemKeys)
      if (config.changed) {
        const previous = readStringMap(await context.store.get(`zernio:${config.name}`))
        const next: Record<string, string> = {}
        const changed: JsonRecord[] = []
        for (const item of items) {
          const id = itemId(item)
          const signature = itemSignature(item)
          next[id] = signature
          if (previous[id] !== undefined && previous[id] !== signature) changed.push({ ...item, changed: true })
        }
        await context.store.put(`zernio:${config.name}`, JSON.stringify(next))
        return changed
      }
      const seen = new Set(readStringArray(await context.store.get(`zernio:${config.name}`)))
      const fresh = items.filter(item => !seen.has(itemId(item)))
      const next = new Set<string>(Array.from(seen))
      for (const item of items) next.add(itemId(item))
      await context.store.put(`zernio:${config.name}`, JSON.stringify(Array.from(next).slice(-DEFAULT_SEEN_LIMIT)))
      return fresh
    },
  })
}

const webhookReceived = webhookTrigger('webhook_received', 'Webhook Received', 'Receive parsed Zernio webhook payloads. Verified X-Zernio-Signature HMAC checking requires raw-body/header support before trigger dispatch.')
const webhookPostPublished = webhookTrigger('webhook_post_published', 'Webhook Post Published', 'Receive parsed post.published webhook payloads.', ['post.published'])
const webhookPostFailed = webhookTrigger('webhook_post_failed', 'Webhook Post Failed', 'Receive parsed post.failed webhook payloads.', ['post.failed'])
const webhookInboxEvent = webhookTrigger('webhook_inbox_event', 'Webhook Inbox Event', 'Receive parsed inbox/comment/review/message webhook payloads.', ['message.received', 'message.sent', 'comment.created', 'comment.reply', 'review.created'])

const newPostPolling = pollingTrigger({
  name: 'new_post_polling',
  displayName: 'New Post Polling',
  description: 'Poll Zernio posts and emit posts first seen after the initial baseline.',
  props: { status: Property.ShortText({ displayName: 'Status', required: false }), platform: platformProp, accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, source: Property.ShortText({ displayName: 'Source', required: false }), limit: limitProp },
  itemKeys: ['posts'],
  request: (auth, props) => zernioRequest(auth, '/v1/posts', { query: queryFromProps(props, ['status', 'platform', 'accountId', 'profileId', 'source', 'limit']) }),
})

const postChangedPolling = pollingTrigger({
  name: 'post_changed_polling',
  displayName: 'Post Changed Polling',
  description: 'Poll Zernio posts and emit posts whose response changed after the initial baseline.',
  props: { status: Property.ShortText({ displayName: 'Status', required: false }), platform: platformProp, accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, limit: limitProp },
  itemKeys: ['posts'],
  changed: true,
  request: (auth, props) => zernioRequest(auth, '/v1/posts', { query: queryFromProps(props, ['status', 'platform', 'accountId', 'profileId', 'limit']) }),
})

const newConversationPolling = pollingTrigger({
  name: 'new_conversation_polling',
  displayName: 'New Conversation Polling',
  description: 'Poll inbox conversations and emit newly observed conversations.',
  props: { platform: platformProp, accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, limit: limitProp },
  itemKeys: ['conversations'],
  request: (auth, props) => zernioRequest(auth, '/v1/inbox/conversations', { query: queryFromProps(props, ['platform', 'accountId', 'profileId', 'limit']) }),
})

const newCommentThreadPolling = pollingTrigger({
  name: 'new_comment_thread_polling',
  displayName: 'New Comment Thread Polling',
  description: 'Poll commented posts and emit newly observed comment threads.',
  props: { platform: platformProp, accountId: optionalAccountIdProp, profileId: optionalProfileIdProp, minComments: Property.Number({ displayName: 'Min Comments', required: false }), limit: limitProp },
  itemKeys: ['data'],
  request: (auth, props) => zernioRequest(auth, '/v1/inbox/comments', { query: queryFromProps(props, ['platform', 'accountId', 'profileId', 'minComments', 'limit']) }),
})

const newWebhookFailurePolling = pollingTrigger({
  name: 'new_webhook_failure_polling',
  displayName: 'New Webhook Failure Polling',
  description: 'Poll webhook logs and emit newly observed failed deliveries.',
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: false }), event: Property.ShortText({ displayName: 'Event', required: false }), limit: limitProp },
  itemKeys: ['logs'],
  request: (auth, props) => zernioRequest(auth, '/v1/webhooks/logs', { query: cleanObject({ status: 'failed', ...queryFromProps(props, ['webhookId', 'event', 'limit']) }) }),
})

export const zernio = createPiece({
  displayName: 'Zernio',
  description: 'Unified social publishing, accounts, analytics, inbox, webhooks, queues, and ads API for 14+ platforms.',
  logoUrl: 'https://zernio.com/icon.png?v=3',
  authors: ['weavz'],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Zernio API key. Send it as Authorization: Bearer.',
    required: true,
  }),
  minimumSupportedRelease: '0.36.1',
  actions: [
    listProfiles, createProfile, getProfile, updateProfile, deleteProfile,
    listAccounts, getAccount, updateAccount, moveAccount, disconnectAccount, checkAccountsHealth, checkAccountHealth, getFollowerStats, getTikTokCreatorInfo,
    getConnectUrl, getAdsConnectUrl, connectTelegram, connectBlueskyCredentials, getPendingConnectData,
    listFacebookPages, listLinkedInOrganizations, resolveLinkedInMentions, listInstagramStories, getInstagramStoryInsights, listPinterestBoards, listYouTubePlaylists, listRedditSubreddits, listRedditFlairs, getDiscordSettings, listDiscordChannels, listGoogleBusinessLocations,
    listPosts, createPost, getPost, updatePost, deletePost, retryPost, unpublishPost, editPublishedPost, updatePostMetadata,
    getMediaPresign, uploadMediaFile, validatePost, validateMedia, validateSubreddit,
    getPostAnalytics, getDailyMetrics, getBestTimeToPost, getContentDecay, getPostingFrequency, getPostTimeline, getGoogleBusinessPerformance, getGoogleBusinessSearchKeywords, getInstagramInsights, getInstagramDemographics, getInstagramFollowerHistory, getFacebookPageInsights, getYouTubeChannelInsights, getYouTubeDailyViews, getYouTubeDemographics, getYouTubeVideoRetention, getTikTokAccountInsights, getLinkedInOrgAnalytics, getLinkedInPostAnalytics, getLinkedInPostReactions,
    listQueueSchedules, createQueueSchedule, updateQueueSchedule, deleteQueueSchedule, previewQueue, getNextQueueSlot,
    listWebhooks, createWebhook, updateWebhook, deleteWebhook, listWebhookLogs, testWebhook,
    listConversations, getConversation, listMessages, createConversation, sendMessage, editMessage, deleteMessage, markConversationRead, sendTypingIndicator, reactMessage, listCommentThreads, getPostComments, replyToComment, deleteComment, hideComment, unhideComment, likeComment, unlikeComment, privateReplyToComment,
    listAds, listAdCampaigns, getAd, updateAd, cancelAd, listAdAccounts, listCustomAudiences, createCustomAudience, addUsersToAudience, getAdsTimeline, boostPostAsAd, createStandaloneAd,
    customApiCall,
  ],
  triggers: [
    webhookReceived,
    webhookPostPublished,
    webhookPostFailed,
    webhookInboxEvent,
    newPostPolling,
    postChangedPolling,
    newConversationPolling,
    newCommentThreadPolling,
    newWebhookFailurePolling,
  ],
})
